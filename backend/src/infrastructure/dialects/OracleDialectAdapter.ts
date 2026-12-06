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

function oracleDeleteClause(raw?: string): string {
  const lower = String(raw ?? "").toLowerCase();
  if (lower === "cascade") return "\n  ON DELETE CASCADE";
  if (lower === "set null") return "\n  ON DELETE SET NULL";
  return "";
}

export class OracleDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "oraclesql";
  private pendingFkDeleteActions = new WeakMap<
    SqlPreprocessResult,
    Map<string, string>
  >();
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: true,
    supportsEnums: false,
    supportsCompositeTypes: false,
    supportsSystemVersioning: false,
    supportsOnUpdateFk: false,
    supportsMaterializedViews: true,
    supportsVectors: true,
    supportsUnsigned: false,
    supportsTableStrictOptions: false,
    quoteChar: '"',
  };

  preprocessImportSql(rawSql: string): SqlPreprocessResult {
    const tableMetadata = new Map();
    const indexMetadata: IndexMetadataPatch[] = [];
    const fkDeleteActions = new Map<string, string>();
    const extensions: string[] = [];
    const warnings: string[] = [];
    const keptStatements: string[] = [];

    const captureOracleDeleteAction = (constraintSql: string) => {
      const nameMatch = constraintSql.match(
        /\bCONSTRAINT\s+("[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)/i,
      );
      const delMatch = constraintSql.match(
        /\bON\s+DELETE\s+(CASCADE|SET\s+NULL)\b/i,
      );
      if (nameMatch?.[1] && delMatch?.[1]) {
        const cleanName = nameMatch[1].replace(/^"|"$/g, "").toLowerCase();
        const normalized =
          delMatch[1].toUpperCase() === "CASCADE" ? "Cascade" : "Set null";
        fkDeleteActions.set(cleanName, normalized);
      }
    };

    const statements = splitSqlStatements(rawSql);

    for (const rawStmt of statements) {
      const clean = stripLeadingComments(rawStmt);
      if (!clean) continue;
      if (this.shouldSkipNoiseStatement(clean)) continue;
      if (
        /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\b/i.test(clean)
      ) {
        warnings.push("Skipped raw Oracle VIEW statement during table import.");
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
            captureOracleDeleteAction(trimmedItem);
            const sanitizedConstraint = trimmedItem
              .replace(/\b(?:ENABLE|DISABLE|VALIDATE|NOVALIDATE|RELY|NORELY)\b/gi, "")
              .replace(/\bUSING\s+INDEX\b[\s\S]*$/i, "")
              .replace(
                /\bREFERENCES\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
                "REFERENCES ",
              )
              .replace(/\s+/g, " ")
              .trim();
            sanitizedItems.push(sanitizedConstraint);
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          if (
            /\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT(?:\s+ON\s+NULL)?)\s+AS\s+IDENTITY\b/i.test(
              rest,
            )
          ) {
            colMeta.increment = true;
            rest = rest.replace(
              /\bGENERATED\s+(?:ALWAYS|BY\s+DEFAULT(?:\s+ON\s+NULL)?)\s+AS\s+IDENTITY(?:\s*\([^)]*\))?/gi,
              "",
            );
          }

          const checkClause = extractBalancedClause(rest, /\bCHECK\s*\(/i);
          if (checkClause) {
            colMeta.check = checkClause.inner;
            rest =
              rest.slice(0, checkClause.startIndex) +
              rest.slice(checkClause.endIndex);
          }

          // Normalize VARCHAR2(255 CHAR|BYTE) -> VARCHAR2(255)
          const varchar2Match = rest.match(
            /^(N?VARCHAR2)\s*\(\s*(\d+)\s*(?:CHAR|BYTE)?\s*\)/i,
          );
          if (varchar2Match) {
            colMeta.type = varchar2Match[1]!.toUpperCase();
            colMeta.size = Number(varchar2Match[2]);
            rest = `VARCHAR(${varchar2Match[2]})` + rest.slice(varchar2Match[0].length);
          } else {
            const vecMatch = rest.match(/^VECTOR\s*\(\s*(\d+)[^)]*\)/i);
            if (vecMatch) {
              colMeta.type = "VECTOR";
              colMeta.size = Number(vecMatch[1]);
              rest = "CLOB" + rest.slice(vecMatch[0].length);
            } else if (/^TIMESTAMP(?:\(\d+\))?\s+WITH\s+(?:LOCAL\s+)?TIME\s+ZONE\b/i.test(rest)) {
              colMeta.type = "TIMESTAMPTZ";
              rest = rest.replace(
                /^TIMESTAMP(?:\(\d+\))?\s+WITH\s+(?:LOCAL\s+)?TIME\s+ZONE\b/i,
                "TIMESTAMP",
              );
            }
          }

          rest = rest
            .replace(/\b(?:ENABLE|DISABLE|VALIDATE|NOVALIDATE)\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          sanitizedItems.push(`${colParsed.rawColumnToken} ${rest}`);
        }

        keptStatements.push(
          `CREATE TABLE "${parsed.tableName}" (\n  ${sanitizedItems.join(",\n  ")}\n);`,
        );
        continue;
      }

      if (/^ALTER\s+TABLE\b/i.test(clean)) {
        if (
          /\bADD\s+(?:CONSTRAINT\b|FOREIGN\s+KEY\b|PRIMARY\s+KEY\b|UNIQUE\b)/i.test(
            clean,
          )
        ) {
          captureOracleDeleteAction(clean);
          const sanitizedAlter = clean
            .replace(
              /^ALTER\s+TABLE\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
              "ALTER TABLE ",
            )
            .replace(
              /\bREFERENCES\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/gi,
              "REFERENCES ",
            )
            .replace(/\b(?:ENABLE|DISABLE|VALIDATE|NOVALIDATE)\b/gi, "");
          keptStatements.push(`${sanitizedAlter};`);
        }
        continue;
      }

      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean)) {
        const sanitizedIdx = clean
          .replace(
            /\bON\s+(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)\s*\.\s*/i,
            "ON ",
          )
          .replace(/\bTABLESPACE\s+\S+/gi, "");
        keptStatements.push(`${sanitizedIdx};`);
      }
    }

    const result: SqlPreprocessResult = {
      sanitizedSql: keptStatements.join("\n\n"),
      dbmlImportFormat: "oracle",
      tableMetadata,
      indexMetadata,
      extensions,
      warnings,
    };
    if (fkDeleteActions.size > 0) {
      this.pendingFkDeleteActions.set(result, fkDeleteActions);
    }
    return result;
  }

  override hydrateImportedDocument(
    doc: DiagramDocument,
    prep: SqlPreprocessResult,
  ): DiagramDocument {
    super.hydrateImportedDocument(doc, prep);
    const deleteActions = this.pendingFkDeleteActions.get(prep);
    if (deleteActions) {
      for (const ref of doc.references) {
        const match = deleteActions.get(ref.name.toLowerCase());
        if (match) ref.deleteConstraint = match;
      }
    }
    return doc;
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
          parts.push(`GENERATED ALWAYS AS (${field.generated.expression}) VIRTUAL`);
        } else {
          if (field.increment) parts.push("GENERATED BY DEFAULT AS IDENTITY");
          if (field.default?.trim()) {
            parts.push(`DEFAULT ${formatSqlDefaultValue(field.default)}`);
          }
        }
        if (field.notNull) parts.push("NOT NULL");
        if (field.unique && !field.primary) parts.push("UNIQUE");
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

      statements.push(`CREATE TABLE ${tableRef} (\n${colLines.join(",\n")}\n);`);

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

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX ${this.quoteIdentifier(idxName)} ON ${tableRef} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")});`,
        );
      }
    }

    // Oracle does NOT support ON UPDATE on foreign keys — only ON DELETE CASCADE / SET NULL
    for (const fk of resolveAllForeignKeys(doc)) {
      const constraintPrefix = fk.relationship.name?.trim()
        ? `CONSTRAINT ${this.quoteIdentifier(fk.relationship.name.trim())} `
        : "";
      const stmt = `ALTER TABLE ${this.formatTableName(fk.fkTable)}\n  ADD ${constraintPrefix}FOREIGN KEY (${fk.fkColumns.map((c) => this.quoteIdentifier(c)).join(", ")})\n  REFERENCES ${this.formatTableName(fk.refTable)} (${fk.refColumns.map((c) => this.quoteIdentifier(c)).join(", ")})${oracleDeleteClause(fk.relationship.deleteConstraint)};`;
      statements.push(stmt);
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
