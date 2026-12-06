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
} from "./BaseSqlDialectAdapter.js";
import type {
  DialectCapabilities,
  IndexMetadataPatch,
  SqlPreprocessResult,
} from "./types.js";

const MARIADB_UNSIZED_TYPES = new Set([
  "TINYTEXT",
  "TEXT",
  "MEDIUMTEXT",
  "LONGTEXT",
  "TINYBLOB",
  "BLOB",
  "MEDIUMBLOB",
  "LONGBLOB",
  "UUID",
  "INET4",
  "INET6",
  "JSON",
  "DATE",
  "BOOLEAN",
  "BOOL",
]);

export class MariaDbDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "mariadb";
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: true,
    supportsEnums: false,
    supportsCompositeTypes: false,
    supportsSystemVersioning: true,
    supportsOnUpdateFk: true,
    supportsMaterializedViews: false,
    supportsVectors: true,
    supportsUnsigned: true,
    supportsTableStrictOptions: false,
    quoteChar: "`",
  };

  preprocessImportSql(rawSql: string): SqlPreprocessResult {
    const tableMetadata = new Map();
    const indexMetadata: IndexMetadataPatch[] = [];
    const extensions: string[] = [];
    const warnings: string[] = [];
    const keptStatements: string[] = [];

    const statements = splitSqlStatements(rawSql);

    for (const rawStmt of statements) {
      const clean = stripLeadingComments(rawStmt);
      if (!clean) continue;

      if (this.shouldSkipNoiseStatement(clean)) continue;
      if (/^CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\b/i.test(clean)) {
        warnings.push("Skipped raw SQL VIEW statement during table import.");
        continue;
      }

      const parsed = parseCreateTableStatement(clean);
      if (parsed) {
        const tableMeta = this.ensureTableMeta(tableMetadata, parsed.tableName);
        if (parsed.schema) tableMeta.schema = parsed.schema;

        const tail = parsed.tail;
        if (/\bWITH\s+SYSTEM\s+VERSIONING\b/i.test(tail)) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            systemVersioning: true,
          };
        }
        const engineMatch = tail.match(/\bENGINE\s*=\s*([a-zA-Z0-9_]+)/i);
        if (engineMatch?.[1]) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            engine: engineMatch[1],
          };
        }
        const charsetMatch = tail.match(
          /\b(?:DEFAULT\s+)?(?:CHARSET|CHARACTER\s+SET)\s*=?\s*([a-zA-Z0-9_]+)/i,
        );
        if (charsetMatch?.[1]) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            charset: charsetMatch[1],
          };
        }

        const rawItems = splitTopLevelCommaItems(parsed.body);
        const sanitizedItems: string[] = [];

        for (const item of rawItems) {
          const trimmedItem = stripLeadingComments(item).trim();
          if (!trimmedItem) continue;

          // MariaDB temporal table period declaration: PERIOD FOR SYSTEM_TIME (row_start, row_end)
          if (/^PERIOD\s+FOR\s+SYSTEM_TIME\b/i.test(trimmedItem)) {
            tableMeta.options = {
              ...(tableMeta.options ?? {}),
              systemVersioning: true,
            };
            continue;
          }

          // Skip MariaDB VECTOR/FULLTEXT/SPATIAL index declarations that @dbml/core rejects
          if (/^(?:VECTOR|FULLTEXT|SPATIAL)\s+(?:KEY|INDEX)\b/i.test(trimmedItem)) {
            warnings.push(
              `Skipped specialized MariaDB index declaration on "${parsed.tableName}".`,
            );
            continue;
          }

          const colParsed = parseColumnNameAndRest(trimmedItem);
          if (!colParsed) {
            // Table constraint: strip MariaDB-only WITH SYSTEM VERSIONING / WITHOUT OVERLAPS & schema prefix
            const sanitizedConstraint = trimmedItem
              .replace(/\bWITHOUT\s+OVERLAPS\b/gi, "")
              .replace(/\bUSING\s+(?:BTREE|HASH)\b/gi, "")
              .replace(
                /\bREFERENCES\s+(?:`[^`]+`|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
                "REFERENCES ",
              );
            sanitizedItems.push(sanitizedConstraint);
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          // MariaDB ROW START / ROW END temporal columns
          if (/\bGENERATED\s+ALWAYS\s+AS\s+ROW\s+(?:START|END)\b/i.test(rest)) {
            tableMeta.options = {
              ...(tableMeta.options ?? {}),
              systemVersioning: true,
            };
            rest = rest.replace(
              /\bGENERATED\s+ALWAYS\s+AS\s+ROW\s+(?:START|END)\b/gi,
              "",
            );
          }

          // Generated columns: GENERATED ALWAYS AS (expr) STORED|VIRTUAL|PERSISTENT
          const genClause = extractBalancedClause(
            rest,
            /\b(?:GENERATED\s+ALWAYS\s+)?AS\s*\(/i,
          );
          if (genClause) {
            const afterGen = rest.slice(genClause.endIndex);
            const storageMatch = afterGen.match(
              /^\s*(STORED|PERSISTENT|VIRTUAL)\b/i,
            );
            const stored = storageMatch
              ? storageMatch[1]!.toUpperCase() !== "VIRTUAL"
              : true;
            colMeta.generated = { expression: genClause.inner, stored };
            rest =
              rest.slice(0, genClause.startIndex) +
              afterGen.slice(storageMatch ? storageMatch[0].length : 0);
          }

          // Extract CHECK (...) cleanly
          const checkClause = extractBalancedClause(rest, /\bCHECK\s*\(/i);
          if (checkClause) {
            colMeta.check = checkClause.inner;
            rest =
              rest.slice(0, checkClause.startIndex) +
              rest.slice(checkClause.endIndex);
          }

          // Detect UNSIGNED
          if (/\bUNSIGNED\b/i.test(rest)) {
            colMeta.unsigned = true;
          }

          // MariaDB native types not understood by @dbml/core's MySQL grammar:
          // UUID, INET4, INET6, VECTOR(N)
          const vectorMatch = rest.match(/^VECTOR\s*\(\s*(\d+)\s*\)/i);
          if (vectorMatch) {
            colMeta.type = "VECTOR";
            colMeta.size = Number(vectorMatch[1]);
            rest = "BLOB" + rest.slice(vectorMatch[0].length);
          } else if (/^UUID\b/i.test(rest)) {
            colMeta.type = "UUID";
            rest = rest.replace(/^UUID\b/i, "VARCHAR(36)");
          } else if (/^INET4\b/i.test(rest)) {
            colMeta.type = "INET4";
            rest = rest.replace(/^INET4\b/i, "VARCHAR(15)");
          } else if (/^INET6\b/i.test(rest)) {
            colMeta.type = "INET6";
            rest = rest.replace(/^INET6\b/i, "VARCHAR(39)");
          }

          // Preserve MariaDB function defaults like DEFAULT UUID() / DEFAULT (UUID())
          const defaultFuncMatch = rest.match(
            /\bDEFAULT\s+\(?\s*(UUID|SYS_GUID|UUID_SHORT|CURRENT_TIMESTAMP)\s*\(\s*\)\s*\)?/i,
          );
          if (defaultFuncMatch) {
            colMeta.defaultValue = `${defaultFuncMatch[1]!.toUpperCase()}()`;
            rest = rest.replace(defaultFuncMatch[0], "");
          }

          // Strip MariaDB-only column modifiers that choke @dbml/core
          rest = rest
            .replace(/\bINVISIBLE\b/gi, "")
            .replace(/\bCOMPRESSED\b/gi, "")
            .replace(/\bCHARACTER\s+SET\s+[a-zA-Z0-9_]+/gi, "")
            .replace(/\bCOLLATE\s+[a-zA-Z0-9_]+/gi, "")
            .replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP(?:\(\d*\))?/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          sanitizedItems.push(`${colParsed.rawColumnToken} ${rest}`);
        }

        // Preserve comment from table tail if present
        const tableCommentMatch = tail.match(/\bCOMMENT\s*=?\s*'((?:''|[^'])*)'/i);
        const sanitizedTail = tableCommentMatch
          ? ` COMMENT='${tableCommentMatch[1]}'`
          : "";

        keptStatements.push(
          `CREATE TABLE \`${parsed.tableName}\` (\n  ${sanitizedItems.join(",\n  ")}\n)${sanitizedTail};`,
        );
        continue;
      }

      // ALTER TABLE ... ADD [CONSTRAINT ...] FOREIGN KEY ...
      if (/^ALTER\s+TABLE\b/i.test(clean)) {
        if (/\bADD\s+(?:CONSTRAINT\b|FOREIGN\s+KEY\b|PRIMARY\s+KEY\b|UNIQUE\b)/i.test(clean)) {
          // Strip schema prefix from ALTER TABLE `schema`.`tbl` so @dbml/core matches tableName
          const sanitizedAlter = clean
            .replace(
              /^ALTER\s+TABLE\s+(?:`[^`]+`|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
              "ALTER TABLE ",
            )
            .replace(
              /\bREFERENCES\s+(?:`[^`]+`|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
              "REFERENCES ",
            );
          keptStatements.push(`${sanitizedAlter};`);
        }
        continue;
      }

      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean)) {
        const sanitizedIdx = clean
          .replace(/\bIF\s+NOT\s+EXISTS\b/gi, "")
          .replace(
            /\bON\s+(?:`[^`]+`|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
            "ON ",
          );
        keptStatements.push(`${sanitizedIdx};`);
      }
    }

    return {
      sanitizedSql: keptStatements.join("\n\n"),
      dbmlImportFormat: "mysql",
      tableMetadata,
      indexMetadata,
      extensions,
      warnings,
    };
  }

  exportSql(doc: DiagramDocument): string {
    const statements: string[] = [];
    if (doc.sqlHeader?.trim()) statements.push(doc.sqlHeader.trim());

    const orderedTables = orderTablesTopologically(doc.tables, doc.references);

    for (const table of orderedTables) {
      const tableRef = this.formatTableName(table);
      const colLines: string[] = [];

      for (const field of table.fields) {
        const typeStr = this.formatFieldType(field, MARIADB_UNSIZED_TYPES);
        const parts = [`  ${this.quoteIdentifier(field.name)} ${typeStr}`];
        if (field.unsigned) parts.push("UNSIGNED");
        if (field.notNull) parts.push("NOT NULL");
        if (field.generated?.expression) {
          parts.push(
            `GENERATED ALWAYS AS (${field.generated.expression}) ${field.generated.stored ? "STORED" : "VIRTUAL"}`,
          );
        } else {
          if (field.increment) parts.push("AUTO_INCREMENT");
          if (field.default?.trim()) {
            parts.push(`DEFAULT ${formatSqlDefaultValue(field.default)}`);
          }
        }
        if (field.unique && !field.primary) parts.push("UNIQUE");
        if (field.check?.trim()) parts.push(`CHECK (${field.check.trim()})`);
        if (field.comment?.trim()) {
          parts.push(`COMMENT '${escapeSqlString(field.comment.trim())}'`);
        }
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

      const tailParts: string[] = [];
      if (table.options?.engine) tailParts.push(`ENGINE=${table.options.engine}`);
      if (table.options?.charset) {
        tailParts.push(`DEFAULT CHARSET=${table.options.charset}`);
      }
      if (table.options?.systemVersioning) {
        tailParts.push("WITH SYSTEM VERSIONING");
      }
      if (table.comment?.trim()) {
        tailParts.push(`COMMENT='${escapeSqlString(table.comment.trim())}'`);
      }
      const tailSql = tailParts.length > 0 ? ` ${tailParts.join(" ")}` : "";

      statements.push(
        `CREATE OR REPLACE TABLE ${tableRef} (\n${colLines.join(",\n")}\n)${tailSql};`,
      );

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        const methodClause = idx.method ? ` USING ${idx.method}` : "";
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX ${this.quoteIdentifier(idxName)} ON ${tableRef} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")})${methodClause};`,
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
