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

function renderExtendedProperty(
  value: string,
  schemaName: string,
  tableName: string,
  columnName?: string,
): string {
  const escapedVal = escapeSqlString(value.replace(/\r?\n/g, " ").trim());
  const escapedSchema = escapeSqlString(schemaName || "dbo");
  const escapedTable = escapeSqlString(tableName);
  if (columnName) {
    return `EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'${escapedVal}', @level0type=N'SCHEMA', @level0name=N'${escapedSchema}', @level1type=N'TABLE', @level1name=N'${escapedTable}', @level2type=N'COLUMN', @level2name=N'${escapeSqlString(columnName)}';\nGO`;
  }
  return `EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'${escapedVal}', @level0type=N'SCHEMA', @level0name=N'${escapedSchema}', @level1type=N'TABLE', @level1name=N'${escapedTable}';\nGO`;
}

export class MssqlDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "transactsql";
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: true,
    supportsEnums: false,
    supportsCompositeTypes: false,
    supportsSystemVersioning: false,
    supportsOnUpdateFk: true,
    supportsMaterializedViews: false,
    supportsVectors: false,
    supportsUnsigned: false,
    supportsTableStrictOptions: false,
    quoteChar: "[",
  };

  preprocessImportSql(rawSql: string): SqlPreprocessResult {
    const tableMetadata = new Map();
    const indexMetadata: IndexMetadataPatch[] = [];
    const extensions: string[] = [];
    const warnings: string[] = [];
    const keptStatements: string[] = [];

    const statements = splitSqlStatements(rawSql, { splitOnGo: true });

    for (const rawStmt of statements) {
      const clean = stripLeadingComments(rawStmt);
      if (!clean) continue;
      if (
        this.shouldSkipNoiseStatement(clean) ||
        /^(?:EXEC(?:UTE)?\s+|PRINT\s+|IF\s+OBJECT_ID\b)/i.test(clean)
      ) {
        continue;
      }
      if (/^CREATE\s+(?:OR\s+ALTER\s+)?VIEW\b/i.test(clean)) {
        warnings.push("Skipped raw MSSQL VIEW statement during table import.");
        continue;
      }

      const parsed = parseCreateTableStatement(clean);
      if (parsed) {
        const tableMeta = this.ensureTableMeta(tableMetadata, parsed.tableName);
        if (parsed.schema) tableMeta.schema = parsed.schema;

        const rawItems = splitTopLevelCommaItems(parsed.body);
        const sanitizedItems: string[] = [];

        for (const item of rawItems) {
          const trimmedItem = stripLeadingComments(item).trim();
          if (!trimmedItem) continue;

          const colParsed = parseColumnNameAndRest(trimmedItem);
          if (!colParsed) {
            // Strip CLUSTERED/NONCLUSTERED, WITH (PAD_INDEX...), ON [PRIMARY], schema refs
            const sanitizedConstraint = trimmedItem
              .replace(/\b(?:NON)?CLUSTERED\b/gi, "")
              .replace(/\bWITH\s*\([^)]*\)/gi, "")
              .replace(/\bON\s+\[?[a-zA-Z0-9_]+\]?/gi, "")
              .replace(
                /\bREFERENCES\s+(?:\[[^\]]+\]|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
                "REFERENCES ",
              )
              .replace(/\s+/g, " ")
              .trim();
            sanitizedItems.push(sanitizedConstraint);
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          const checkClause = extractBalancedClause(rest, /\bCHECK\s*\(/i);
          if (checkClause) {
            colMeta.check = checkClause.inner;
            rest =
              rest.slice(0, checkClause.startIndex) +
              rest.slice(checkClause.endIndex);
          }

          // Handle NVARCHAR(MAX) / VARCHAR(MAX) / VARBINARY(MAX)
          const maxMatch = rest.match(
            /^\[?(N?VARCHAR|VARBINARY)\]?\s*\(\s*MAX\s*\)/i,
          );
          if (maxMatch) {
            colMeta.type = maxMatch[1]!.toUpperCase();
            colMeta.size = "MAX";
            rest =
              (colMeta.type === "VARBINARY" ? "VARBINARY(8000)" : "NVARCHAR(4000)") +
              rest.slice(maxMatch[0].length);
          } else if (/^\[?DATETIMEOFFSET\]?(?:\s*\(\d+\))?/i.test(rest)) {
            colMeta.type = "DATETIMEOFFSET";
            rest = rest.replace(
              /^\[?DATETIMEOFFSET\]?(?:\s*\(\d+\))?/i,
              "DATETIME2",
            );
          } else if (/^\[?UNIQUEIDENTIFIER\]?\b/i.test(rest)) {
            colMeta.type = "UNIQUEIDENTIFIER";
            rest = rest.replace(/^\[?UNIQUEIDENTIFIER\]?\b/i, "NVARCHAR(36)");
          } else if (/^\[?HIERARCHYID\]?\b/i.test(rest)) {
            colMeta.type = "HIERARCHYID";
            rest = rest.replace(/^\[?HIERARCHYID\]?\b/i, "NVARCHAR(255)");
          } else if (/^\[?ROWVERSION\]?\b/i.test(rest)) {
            colMeta.type = "ROWVERSION";
            rest = rest.replace(/^\[?ROWVERSION\]?\b/i, "BINARY(8)");
          }

          if (/\bIDENTITY\b/i.test(rest)) {
            colMeta.increment = true;
          }

          rest = rest
            .replace(/\bSPARSE\b/gi, "")
            .replace(/\bCOLLATE\s+[a-zA-Z0-9_]+/gi, "")
            .replace(/\b(?:NON)?CLUSTERED\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          sanitizedItems.push(`${colParsed.rawColumnToken} ${rest}`);
        }

        keptStatements.push(
          `CREATE TABLE [${parsed.tableName}] (\n  ${sanitizedItems.join(",\n  ")}\n);`,
        );
        continue;
      }

      if (/^ALTER\s+TABLE\b/i.test(clean)) {
        if (
          /\bADD\s+(?:CONSTRAINT\b|FOREIGN\s+KEY\b|PRIMARY\s+KEY\b|UNIQUE\b)/i.test(
            clean,
          )
        ) {
          const sanitizedAlter = clean
            .replace(/\bWITH\s+(?:NO)?CHECK\b/gi, "")
            .replace(
              /^ALTER\s+TABLE\s+(?:\[[^\]]+\]|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
              "ALTER TABLE ",
            )
            .replace(
              /\bREFERENCES\s+(?:\[[^\]]+\]|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
              "REFERENCES ",
            );
          keptStatements.push(`${sanitizedAlter};`);
        }
        continue;
      }

      if (/^CREATE\s+(?:UNIQUE\s+)?(?:(?:NON)?CLUSTERED\s+)?INDEX\b/i.test(clean)) {
        const sanitizedIdx = clean
          .replace(/\b(?:NON)?CLUSTERED\b/gi, "")
          .replace(
            /\bON\s+(?:\[[^\]]+\]|"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
            "ON ",
          )
          .replace(/\bWITH\s*\([^)]*\)/gi, "")
          .replace(/\bON\s+\[?[a-zA-Z0-9_]+\]?$/gi, "");
        keptStatements.push(`${sanitizedIdx};`);
      }
    }

    return {
      sanitizedSql: keptStatements.join("\n\n"),
      dbmlImportFormat: "mssql",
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
        const typeStr = this.formatFieldType(field);
        const parts = [`  ${this.quoteIdentifier(field.name)} ${typeStr}`];
        if (field.generated?.expression) {
          parts.push(
            `AS (${field.generated.expression})${field.generated.stored ? " PERSISTED" : ""}`,
          );
        } else {
          if (field.increment) parts.push("IDENTITY(1,1)");
          if (field.notNull) parts.push("NOT NULL");
          if (field.unique && !field.primary) parts.push("UNIQUE");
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

      statements.push(
        `CREATE TABLE ${tableRef} (\n${colLines.join(",\n")}\n);\nGO`,
      );

      const schemaName = table.schema?.trim() || "dbo";
      if (table.comment?.trim()) {
        statements.push(
          renderExtendedProperty(table.comment, schemaName, table.name),
        );
      }
      for (const field of table.fields) {
        if (field.comment?.trim()) {
          statements.push(
            renderExtendedProperty(
              field.comment,
              schemaName,
              table.name,
              field.name,
            ),
          );
        }
      }

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        const whereClause = idx.where ? ` WHERE ${idx.where}` : "";
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX ${this.quoteIdentifier(idxName)} ON ${tableRef} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")})${whereClause};\nGO`,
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
      statements.push(`${stmt};\nGO`);
    }

    const viewsSql = renderViewsSql(
      doc,
      this.dialect,
      (n) => this.quoteIdentifier(n),
      (t) => this.formatTableName(t),
    );
    if (viewsSql) statements.push(`${viewsSql}\nGO`);

    return statements.join("\n\n");
  }
}
