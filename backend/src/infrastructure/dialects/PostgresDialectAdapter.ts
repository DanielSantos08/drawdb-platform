import type {
  DatabaseDialect,
  DiagramDocument,
} from "../../domain/entities/diagram.js";
import {
  BaseSqlDialectAdapter,
  escapeSqlString,
  extractBalancedClause,
  formatSqlDefaultValue,
  orderTablesTopologically,
  parseColumnNameAndRest,
  parseCreateTableStatement,
  renderViewsSql,
  resolveAllForeignKeys,
  splitSqlStatements,
  splitTopLevelCommaItems,
  stripLeadingComments,
  unquoteIdentifier,
} from "./BaseSqlDialectAdapter.js";
import type { DialectCapabilities, SqlPreprocessResult } from "./types.js";

export class PostgresDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "postgresql";
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: true,
    supportsEnums: true,
    supportsCompositeTypes: true,
    supportsSystemVersioning: false,
    supportsOnUpdateFk: true,
    supportsMaterializedViews: true,
    supportsVectors: true,
    supportsUnsigned: false,
    supportsTableStrictOptions: false,
    quoteChar: '"',
  };

  preprocessImportSql(rawSql: string): SqlPreprocessResult {
    const tableMetadata = new Map();
    const indexMetadata = [];
    const extensions: string[] = [];
    const warnings: string[] = [];
    const keptStatements: string[] = [];

    const statements = splitSqlStatements(rawSql);

    for (const rawStmt of statements) {
      const clean = stripLeadingComments(rawStmt);
      if (!clean) continue;

      // Capture CREATE EXTENSION IF NOT EXISTS "vector"
      const extMatch = clean.match(
        /^CREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"|[a-zA-Z_][a-zA-Z0-9_-]*)/i,
      );
      if (extMatch?.[1]) {
        extensions.push(unquoteIdentifier(extMatch[1]));
        continue;
      }

      if (this.shouldSkipNoiseStatement(clean)) continue;

      // Skip ALTER TABLE ... OWNER TO ... / ENABLE ROW LEVEL SECURITY / ATTACH PARTITION
      if (
        /^ALTER\s+TABLE\s+(?:ONLY\s+)?[\s\S]*?\b(?:OWNER\s+TO|ENABLE\s+ROW\s+LEVEL\s+SECURITY|DISABLE\s+ROW\s+LEVEL\s+SECURITY|FORCE\s+ROW\s+LEVEL\s+SECURITY|ATTACH\s+PARTITION|CLUSTER\s+ON|REPLICA\s+IDENTITY)\b/i.test(
          clean,
        )
      ) {
        continue;
      }

      if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\b/i.test(clean)) {
        warnings.push("Skipped raw SQL VIEW statement during table import.");
        continue;
      }

      // Preserve CREATE TYPE ... AS ENUM (...)
      if (/^CREATE\s+TYPE\b[\s\S]*\bAS\s+ENUM\b/i.test(clean)) {
        const sanitizedEnum = clean.replace(
          /^CREATE\s+TYPE\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
          "CREATE TYPE ",
        );
        keptStatements.push(`${sanitizedEnum};`);
        continue;
      }

      const parsed = parseCreateTableStatement(clean);
      if (parsed) {
        const tableMeta = this.ensureTableMeta(tableMetadata, parsed.tableName);
        if (parsed.schema && parsed.schema.toLowerCase() !== "public") {
          tableMeta.schema = parsed.schema;
        }

        // Capture INHERITS (...) and PARTITION BY ... from table tail
        const inheritsClause = extractBalancedClause(
          parsed.tail,
          /\bINHERITS\s*\(/i,
        );
        if (inheritsClause) {
          tableMeta.inherits = inheritsClause.inner
            .split(",")
            .map((s) => unquoteIdentifier(s))
            .filter(Boolean);
        }
        const partitionMatch = parsed.tail.match(
          /\bPARTITION\s+BY\s+([A-Z]+\s*\([^)]+\))/i,
        );
        if (partitionMatch?.[1]) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            partitionBy: partitionMatch[1].trim(),
          };
        }

        const rawItems = splitTopLevelCommaItems(parsed.body);
        const sanitizedItems: string[] = [];

        for (const item of rawItems) {
          const trimmedItem = stripLeadingComments(item).trim();
          if (!trimmedItem) continue;

          // Skip PostgreSQL EXCLUDE USING ... constraints
          if (/^(?:CONSTRAINT\s+\S+\s+)?EXCLUDE\s+USING\b/i.test(trimmedItem)) {
            warnings.push(
              `Skipped EXCLUDE constraint on "${parsed.tableName}".`,
            );
            continue;
          }

          const colParsed = parseColumnNameAndRest(trimmedItem);
          if (!colParsed) {
            // Table-level constraint: strip schema qualifiers from REFERENCES "schema"."tbl"
            const sanitizedConstraint = trimmedItem.replace(
              /\bREFERENCES\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
              "REFERENCES ",
            );
            sanitizedItems.push(sanitizedConstraint);
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          // GENERATED ALWAYS AS (expr) STORED
          const genClause = extractBalancedClause(
            rest,
            /\bGENERATED\s+ALWAYS\s+AS\s*\(/i,
          );
          if (genClause) {
            const afterGen = rest.slice(genClause.endIndex);
            const storedMatch = afterGen.match(/^\s*(STORED|VIRTUAL)\b/i);
            colMeta.generated = {
              expression: genClause.inner,
              stored: storedMatch
                ? storedMatch[1]!.toUpperCase() !== "VIRTUAL"
                : true,
            };
            rest =
              rest.slice(0, genClause.startIndex) +
              afterGen.slice(storedMatch ? storedMatch[0].length : 0);
          }

          // GENERATED {BY DEFAULT | ALWAYS} AS IDENTITY
          if (
            /\bGENERATED\s+(?:BY\s+DEFAULT|ALWAYS)\s+AS\s+IDENTITY\b/i.test(rest)
          ) {
            colMeta.increment = true;
            rest = rest.replace(
              /\bGENERATED\s+(?:BY\s+DEFAULT|ALWAYS)\s+AS\s+IDENTITY(?:\s*\([^)]*\))?/gi,
              "",
            );
          }

          // Extract CHECK (...)
          const checkClause = extractBalancedClause(rest, /\bCHECK\s*\(/i);
          if (checkClause) {
            colMeta.check = checkClause.inner;
            rest =
              rest.slice(0, checkClause.startIndex) +
              rest.slice(checkClause.endIndex);
          }

          // Preserve TIMESTAMPTZ / TIMETZ (handles pg_dump "timestamp with time zone")
          if (/^TIMESTAMP(?:\(\d+\))?\s+WITH\s+TIME\s+ZONE\b/i.test(rest)) {
            colMeta.type = "TIMESTAMPTZ";
            rest = rest.replace(
              /^TIMESTAMP(?:\(\d+\))?\s+WITH\s+TIME\s+ZONE\b/i,
              "TIMESTAMP",
            );
          } else if (/^TIMESTAMPTZ\b/i.test(rest)) {
            colMeta.type = "TIMESTAMPTZ";
            rest = rest.replace(/^TIMESTAMPTZ\b/i, "TIMESTAMP");
          } else if (/^TIME(?:\(\d+\))?\s+WITH\s+TIME\s+ZONE\b/i.test(rest)) {
            colMeta.type = "TIMETZ";
            rest = rest.replace(
              /^TIME(?:\(\d+\))?\s+WITH\s+TIME\s+ZONE\b/i,
              "TIME",
            );
          } else if (/^TIMETZ\b/i.test(rest)) {
            colMeta.type = "TIMETZ";
            rest = rest.replace(/^TIMETZ\b/i, "TIME");
          }

          // Modern Postgres extension types: VECTOR(N), HALFVEC(N), SPARSEVEC(N),
          // GEOGRAPHY(...), GEOMETRY(...), LTREE, ULID
          const vecMatch = rest.match(
            /^(VECTOR|HALFVEC|SPARSEVEC)\s*\(\s*(\d+)\s*\)/i,
          );
          if (vecMatch) {
            colMeta.type = vecMatch[1]!.toUpperCase();
            colMeta.size = Number(vecMatch[2]);
            rest = "TEXT" + rest.slice(vecMatch[0].length);
          } else {
            const gisMatch = rest.match(
              /^(GEOGRAPHY|GEOMETRY)(?:\s*\(([^)]+)\))?/i,
            );
            if (gisMatch) {
              colMeta.type = gisMatch[1]!.toUpperCase();
              if (gisMatch[2]?.trim()) colMeta.size = gisMatch[2].trim();
              rest = "TEXT" + rest.slice(gisMatch[0].length);
            } else if (/^(LTREE|ULID)\b/i.test(rest)) {
              const m = rest.match(/^(LTREE|ULID)\b/i)!;
              colMeta.type = m[1]!.toUpperCase();
              rest = rest.replace(/^(LTREE|ULID)\b/i, "TEXT");
            }
          }

          // Detect array columns like TEXT[] or VARCHAR(50)[] or INTEGER ARRAY
          const arrMatch = rest.match(
            /^([a-zA-Z_][a-zA-Z0-9_]*(?:\s*\([^)]+\))?)\s*(?:\[\]|\bARRAY\b)/i,
          );
          if (arrMatch) {
            colMeta.isArray = true;
            rest = arrMatch[1]! + rest.slice(arrMatch[0].length);
          }

          // Strip schema-qualified references inside inline column REFERENCES
          rest = rest
            .replace(
              /\bREFERENCES\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
              "REFERENCES ",
            )
            .replace(/\s+/g, " ")
            .trim();

          sanitizedItems.push(`${colParsed.rawColumnToken} ${rest}`);
        }

        keptStatements.push(
          `CREATE TABLE "${parsed.tableName}" (\n  ${sanitizedItems.join(",\n  ")}\n);`,
        );
        continue;
      }

      // ALTER TABLE [ONLY] [schema.]tbl ADD [CONSTRAINT ...] FOREIGN KEY / PRIMARY KEY / UNIQUE
      if (/^ALTER\s+TABLE\b/i.test(clean)) {
        if (
          /\bADD\s+(?:CONSTRAINT\b|FOREIGN\s+KEY\b|PRIMARY\s+KEY\b|UNIQUE\b)/i.test(
            clean,
          )
        ) {
          const sanitizedAlter = clean
            .replace(/^ALTER\s+TABLE\s+ONLY\s+/i, "ALTER TABLE ")
            .replace(
              /^ALTER\s+TABLE\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
              "ALTER TABLE ",
            )
            .replace(
              /\bREFERENCES\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
              "REFERENCES ",
            )
            .replace(/\bNOT\s+VALID\b/gi, "");
          keptStatements.push(`${sanitizedAlter};`);
        }
        continue;
      }

      // CREATE [UNIQUE] INDEX ... ON [schema.]table [USING method] (...) [WHERE ...]
      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean)) {
        const idxMatch = clean.match(
          /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s+ON\s+(?:ONLY\s+)?(?:(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*)?("[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*(?:USING\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*)?\(([^;]+)\)(?:\s+WHERE\s+([\s\S]+))?$/i,
        );
        if (idxMatch) {
          const isUnique = Boolean(idxMatch[1]);
          const idxName = unquoteIdentifier(idxMatch[2]!);
          const tblName = unquoteIdentifier(idxMatch[3]!);
          const method = idxMatch[4]?.toUpperCase();
          const colsExpr = idxMatch[5]!.trim();
          const whereClause = idxMatch[6]?.trim();

          // Skip expression indexes like (lower(email)) which break @dbml/core
          if (/[()]/.test(colsExpr)) {
            warnings.push(
              `Skipped PostgreSQL expression index "${idxName}" on "${tblName}".`,
            );
            continue;
          }

          if (method || whereClause) {
            indexMetadata.push({
              tableName: tblName,
              indexName: idxName,
              ...(method ? { method } : {}),
              ...(whereClause ? { where: whereClause } : {}),
            });
          }

          // Strip ASC/DESC/NULLS LAST and operator classes (e.g. vector_cosine_ops)
          const cleanCols = colsExpr
            .split(",")
            .map((part) => {
              const firstToken = part.trim().split(/\s+/)[0] ?? "";
              return firstToken;
            })
            .filter(Boolean)
            .join(", ");

          keptStatements.push(
            `CREATE ${isUnique ? "UNIQUE " : ""}INDEX "${idxName}" ON "${tblName}" (${cleanCols});`,
          );
        }
        continue;
      }

      // Preserve COMMENT ON TABLE / COLUMN
      if (/^COMMENT\s+ON\s+(?:TABLE|COLUMN)\b/i.test(clean)) {
        const sanitizedComment = clean.replace(
          /^COMMENT\s+ON\s+(TABLE|COLUMN)\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*(?=(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)(?:\s+IS\b|\s*\.))/i,
          "COMMENT ON $1 ",
        );
        keptStatements.push(`${sanitizedComment};`);
      }
    }

    return {
      sanitizedSql: keptStatements.join("\n\n"),
      dbmlImportFormat: "postgres",
      tableMetadata,
      indexMetadata,
      extensions,
      warnings,
    };
  }

  exportSql(doc: DiagramDocument): string {
    const statements: string[] = [];
    if (doc.sqlHeader?.trim()) statements.push(doc.sqlHeader.trim());

    // Emit CREATE SCHEMA for non-public schemas
    const schemas = Array.from(
      new Set(
        doc.tables
          .map((t) => t.schema?.trim())
          .filter((s): s is string => Boolean(s && s.toLowerCase() !== "public")),
      ),
    );
    for (const s of schemas) {
      statements.push(`CREATE SCHEMA IF NOT EXISTS ${this.quoteIdentifier(s)};`);
    }

    // Emit CREATE EXTENSION statements
    for (const ext of doc.extensions ?? []) {
      if (ext.trim()) {
        statements.push(
          `CREATE EXTENSION IF NOT EXISTS ${this.quoteIdentifier(ext.trim())};`,
        );
      }
    }

    // Emit Enums
    for (const e of doc.enums ?? []) {
      if (!e.name?.trim() || !e.values?.length) continue;
      const vals = e.values
        .map((v) => `  '${escapeSqlString(String(v))}'`)
        .join(",\n");
      statements.push(
        `CREATE TYPE ${this.quoteIdentifier(e.name.trim())} AS ENUM (\n${vals}\n);`,
      );
    }

    // Emit Composite Types (consistently quoted)
    for (const t of doc.types ?? []) {
      if (!t.name?.trim()) continue;
      const cols = (t.fields ?? [])
        .filter((f) => f.name?.trim())
        .map((f) => {
          const typeStr =
            f.size != null && String(f.size).trim() !== ""
              ? `${f.type || "VARCHAR"}(${f.size})`
              : f.type || "VARCHAR";
          return `  ${this.quoteIdentifier(f.name)} ${typeStr}`;
        })
        .join(",\n");
      const typeIdent = this.quoteIdentifier(t.name.trim());
      let block = `CREATE TYPE ${typeIdent} AS (\n${cols}\n);`;
      if (t.comment?.trim()) {
        block += `\nCOMMENT ON TYPE ${typeIdent} IS '${escapeSqlString(t.comment.trim())}';`;
      }
      statements.push(block);
    }

    const orderedTables = orderTablesTopologically(doc.tables, doc.references);

    for (const table of orderedTables) {
      const tableRef = this.formatTableName(table);
      const colLines: string[] = [];

      for (const field of table.fields) {
        const typeStr = this.formatFieldType(field);
        const parts = [
          `  ${this.quoteIdentifier(field.name)} ${typeStr}${field.isArray ? "[]" : ""}`,
        ];
        if (field.notNull) parts.push("NOT NULL");
        if (field.unique && !field.primary) parts.push("UNIQUE");
        if (field.generated?.expression) {
          parts.push(
            `GENERATED ALWAYS AS (${field.generated.expression}) STORED`,
          );
        } else {
          if (field.increment) parts.push("GENERATED BY DEFAULT AS IDENTITY");
          if (field.default?.trim()) {
            parts.push(`DEFAULT ${formatSqlDefaultValue(field.default)}`);
          }
        }
        if (field.check?.trim()) parts.push(`CHECK (${field.check.trim()})`);
        colLines.push(parts.join(" "));
      }

      const pkFields = table.fields.filter((f) => f.primary);
      if (pkFields.length > 0) {
        colLines.push(
          `  PRIMARY KEY (${pkFields.map((f) => this.quoteIdentifier(f.name)).join(", ")})`,
        );
      }

      for (const uc of table.uniqueConstraints ?? []) {
        if (!uc.fields?.length) continue;
        const prefix = uc.name?.trim()
          ? `CONSTRAINT ${this.quoteIdentifier(uc.name.trim())} `
          : "";
        colLines.push(
          `  ${prefix}UNIQUE (${uc.fields.map((c) => this.quoteIdentifier(c)).join(", ")})`,
        );
      }

      const inheritsList = table.inherits?.length
        ? table.inherits
        : table.options?.inherits;
      const inheritsSql = inheritsList?.length
        ? ` INHERITS (${inheritsList.map((p) => this.quoteIdentifier(p)).join(", ")})`
        : "";
      const partitionSql = table.options?.partitionBy
        ? ` PARTITION BY ${table.options.partitionBy}`
        : "";

      statements.push(
        `CREATE TABLE IF NOT EXISTS ${tableRef} (\n${colLines.join(",\n")}\n)${inheritsSql}${partitionSql};`,
      );

      // Comments
      const commentStmts: string[] = [];
      if (table.comment?.trim()) {
        commentStmts.push(
          `COMMENT ON TABLE ${tableRef} IS '${escapeSqlString(table.comment.trim())}';`,
        );
      }
      for (const field of table.fields) {
        if (field.comment?.trim()) {
          commentStmts.push(
            `COMMENT ON COLUMN ${tableRef}.${this.quoteIdentifier(field.name)} IS '${escapeSqlString(field.comment.trim())}';`,
          );
        }
      }
      if (commentStmts.length > 0) statements.push(commentStmts.join("\n"));

      // Indexes
      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        const methodClause = idx.method ? ` USING ${idx.method}` : "";
        const whereClause = idx.where ? ` WHERE ${idx.where}` : "";
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${this.quoteIdentifier(idxName)} ON ${tableRef}${methodClause} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")})${whereClause};`,
        );
      }
    }

    for (const fk of resolveAllForeignKeys(doc)) {
      const constraintPrefix = fk.relationship.name?.trim()
        ? `CONSTRAINT ${this.quoteIdentifier(fk.relationship.name.trim())} `
        : "";
      let stmt = `ALTER TABLE ${this.formatTableName(fk.fkTable)}\n  ADD ${constraintPrefix}FOREIGN KEY (${fk.fkColumns.map((c) => this.quoteIdentifier(c)).join(", ")})\n  REFERENCES ${this.formatTableName(fk.refTable)} (${fk.refColumns.map((c) => this.quoteIdentifier(c)).join(", ")})`;
      if (
        fk.relationship.updateConstraint &&
        fk.relationship.updateConstraint !== "No action"
      ) {
        stmt += `\n  ON UPDATE ${fk.relationship.updateConstraint.toUpperCase()}`;
      }
      if (
        fk.relationship.deleteConstraint &&
        fk.relationship.deleteConstraint !== "No action"
      ) {
        stmt += `\n  ON DELETE ${fk.relationship.deleteConstraint.toUpperCase()}`;
      }
      statements.push(`${stmt};`);
    }

    const viewsSql = renderViewsSql(
      doc,
      this.dialect,
      (n) => this.quoteIdentifier(n),
      (t) => this.formatTableName(t),
    );
    if (viewsSql) statements.push(viewsSql);

    return statements.join("\n\n");
  }
}
