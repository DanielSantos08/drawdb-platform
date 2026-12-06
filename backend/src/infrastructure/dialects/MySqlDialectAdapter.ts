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

const MYSQL_UNSIZED_TYPES = new Set([
  "TINYTEXT",
  "TEXT",
  "MEDIUMTEXT",
  "LONGTEXT",
  "TINYBLOB",
  "BLOB",
  "MEDIUMBLOB",
  "LONGBLOB",
  "JSON",
  "DATE",
  "BOOLEAN",
  "BOOL",
]);

export class MySqlDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "mysql";
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: true,
    supportsEnums: false,
    supportsCompositeTypes: false,
    supportsSystemVersioning: false,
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

        const engineMatch = parsed.tail.match(/\bENGINE\s*=\s*([a-zA-Z0-9_]+)/i);
        if (engineMatch?.[1]) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            engine: engineMatch[1],
          };
        }
        const charsetMatch = parsed.tail.match(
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

          if (/^(?:FULLTEXT|SPATIAL)\s+(?:KEY|INDEX)\b/i.test(trimmedItem)) {
            warnings.push(
              `Skipped MySQL FULLTEXT/SPATIAL index on "${parsed.tableName}".`,
            );
            continue;
          }

          const colParsed = parseColumnNameAndRest(trimmedItem);
          if (!colParsed) {
            sanitizedItems.push(
              trimmedItem
                .replace(/\bUSING\s+(?:BTREE|HASH)\b/gi, "")
                .replace(/\b(?:VISIBLE|INVISIBLE)\b/gi, "")
                .replace(
                  /\bREFERENCES\s+(?:`[^`]+`|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
                  "REFERENCES ",
                ),
            );
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          const genClause = extractBalancedClause(
            rest,
            /\b(?:GENERATED\s+ALWAYS\s+)?AS\s*\(/i,
          );
          if (genClause) {
            const afterGen = rest.slice(genClause.endIndex);
            const storageMatch = afterGen.match(/^\s*(STORED|VIRTUAL)\b/i);
            colMeta.generated = {
              expression: genClause.inner,
              stored: storageMatch
                ? storageMatch[1]!.toUpperCase() === "STORED"
                : false,
            };
            rest =
              rest.slice(0, genClause.startIndex) +
              afterGen.slice(storageMatch ? storageMatch[0].length : 0);
          }

          const checkClause = extractBalancedClause(rest, /\bCHECK\s*\(/i);
          if (checkClause) {
            colMeta.check = checkClause.inner;
            rest =
              rest.slice(0, checkClause.startIndex) +
              rest.slice(checkClause.endIndex);
          }

          if (/\bUNSIGNED\b/i.test(rest)) colMeta.unsigned = true;

          // MySQL 9.0+ VECTOR(N)
          const vectorMatch = rest.match(/^VECTOR\s*\(\s*(\d+)\s*\)/i);
          if (vectorMatch) {
            colMeta.type = "VECTOR";
            colMeta.size = Number(vectorMatch[1]);
            rest = "BLOB" + rest.slice(vectorMatch[0].length);
          }

          rest = rest
            .replace(/\bCHARACTER\s+SET\s+[a-zA-Z0-9_]+/gi, "")
            .replace(/\bCOLLATE\s+[a-zA-Z0-9_]+/gi, "")
            .replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP(?:\(\d*\))?/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          sanitizedItems.push(`${colParsed.rawColumnToken} ${rest}`);
        }

        const tableCommentMatch = parsed.tail.match(
          /\bCOMMENT\s*=?\s*'((?:''|[^'])*)'/i,
        );
        const sanitizedTail = tableCommentMatch
          ? ` COMMENT='${tableCommentMatch[1]}'`
          : "";

        keptStatements.push(
          `CREATE TABLE \`${parsed.tableName}\` (\n  ${sanitizedItems.join(",\n  ")}\n)${sanitizedTail};`,
        );
        continue;
      }

      if (/^ALTER\s+TABLE\b/i.test(clean)) {
        if (
          /\bADD\s+(?:CONSTRAINT\b|FOREIGN\s+KEY\b|PRIMARY\s+KEY\b|UNIQUE\b)/i.test(
            clean,
          )
        ) {
          keptStatements.push(`${clean};`);
        }
        continue;
      }

      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean)) {
        keptStatements.push(`${clean};`);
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
        const typeStr = this.formatFieldType(field, MYSQL_UNSIZED_TYPES);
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
      if (table.comment?.trim()) {
        tailParts.push(`COMMENT='${escapeSqlString(table.comment.trim())}'`);
      }
      const tailSql = tailParts.length > 0 ? ` ${tailParts.join(" ")}` : "";

      statements.push(
        `CREATE TABLE IF NOT EXISTS ${tableRef} (\n${colLines.join(",\n")}\n)${tailSql};`,
      );

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX ${this.quoteIdentifier(idxName)} ON ${tableRef} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")});`,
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
