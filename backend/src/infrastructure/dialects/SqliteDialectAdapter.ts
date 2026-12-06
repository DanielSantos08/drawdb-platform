import type {
  DatabaseDialect,
  DiagramDocument,
} from "../../domain/entities/diagram.js";
import {
  BaseSqlDialectAdapter,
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

export class SqliteDialectAdapter extends BaseSqlDialectAdapter {
  readonly dialect: DatabaseDialect = "sqlite";
  readonly capabilities: DialectCapabilities = {
    supportsSchemas: false,
    supportsEnums: false,
    supportsCompositeTypes: false,
    supportsSystemVersioning: false,
    supportsOnUpdateFk: true,
    supportsMaterializedViews: false,
    supportsVectors: false,
    supportsUnsigned: false,
    supportsTableStrictOptions: true,
    quoteChar: '"',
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
      if (/^CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\b/i.test(clean)) {
        warnings.push("Skipped raw SQLite VIEW statement during table import.");
        continue;
      }

      const parsed = parseCreateTableStatement(clean);
      if (parsed) {
        const tableMeta = this.ensureTableMeta(tableMetadata, parsed.tableName);
        if (/\bSTRICT\b/i.test(parsed.tail)) {
          tableMeta.options = { ...(tableMeta.options ?? {}), strict: true };
        }
        if (/\bWITHOUT\s+ROWID\b/i.test(parsed.tail)) {
          tableMeta.options = {
            ...(tableMeta.options ?? {}),
            withoutRowId: true,
          };
        }

        const rawItems = splitTopLevelCommaItems(parsed.body);
        const sanitizedItems: string[] = [];

        for (const item of rawItems) {
          const trimmedItem = stripLeadingComments(item).trim();
          if (!trimmedItem) continue;

          const colParsed = parseColumnNameAndRest(trimmedItem);
          if (!colParsed) {
            sanitizedItems.push(
              trimmedItem.replace(
                /\bON\s+CONFLICT\s+(?:ROLLBACK|ABORT|FAIL|IGNORE|REPLACE)\b/gi,
                "",
              ),
            );
            continue;
          }

          const colMeta = this.ensureColumnMeta(tableMeta, colParsed.columnName);
          let rest = colParsed.rest;

          if (/\bAUTOINCREMENT\b/i.test(rest)) {
            colMeta.increment = true;
            rest = rest.replace(/\bAUTOINCREMENT\b/gi, "AUTO_INCREMENT");
          }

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

          rest = rest
            .replace(
              /\bON\s+CONFLICT\s+(?:ROLLBACK|ABORT|FAIL|IGNORE|REPLACE)\b/gi,
              "",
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

      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(clean)) {
        const sanitizedIdx = clean
          .replace(/\bIF\s+NOT\s+EXISTS\b/gi, "")
          .replace(/\s+WHERE\s+[\s\S]+$/i, "");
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
    const allFks = resolveAllForeignKeys(doc);

    for (const table of orderedTables) {
      const colLines: string[] = [];
      const pkFields = table.fields.filter((f) => f.primary);
      const isCompositePk = pkFields.length > 1;

      for (const field of table.fields) {
        const isInlineAutoInc = field.increment && field.primary && !isCompositePk;
        const typeStr = isInlineAutoInc
          ? "INTEGER"
          : this.formatFieldType(field);
        const parts = [`  ${this.quoteIdentifier(field.name)} ${typeStr}`];
        if (field.primary && !isCompositePk) parts.push("PRIMARY KEY");
        if (isInlineAutoInc) parts.push("AUTOINCREMENT");
        if (
          (field.notNull && !field.primary) ||
          (field.primary && isCompositePk)
        ) {
          parts.push("NOT NULL");
        }
        if (field.unique && !field.primary) parts.push("UNIQUE");
        if (field.generated?.expression) {
          parts.push(
            `GENERATED ALWAYS AS (${field.generated.expression}) ${field.generated.stored ? "STORED" : "VIRTUAL"}`,
          );
        } else if (field.default?.trim()) {
          parts.push(`DEFAULT ${formatSqlDefaultValue(field.default)}`);
        }
        if (field.check?.trim()) parts.push(`CHECK (${field.check.trim()})`);
        colLines.push(parts.join(" "));
      }

      if (isCompositePk) {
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

      for (const fk of allFks.filter((f) => f.fkTable.id === table.id)) {
        const constraintPrefix = fk.relationship.name?.trim()
          ? `CONSTRAINT ${this.quoteIdentifier(fk.relationship.name.trim())} `
          : "";
        let fkSql = `  ${constraintPrefix}FOREIGN KEY (${fk.fkColumns.map((c) => this.quoteIdentifier(c)).join(", ")}) REFERENCES ${this.quoteIdentifier(fk.refTable.name)} (${fk.refColumns.map((c) => this.quoteIdentifier(c)).join(", ")})`;
        if (
          fk.relationship.deleteConstraint &&
          fk.relationship.deleteConstraint !== "No action"
        ) {
          fkSql += ` ON DELETE ${fk.relationship.deleteConstraint.toUpperCase()}`;
        }
        if (
          fk.relationship.updateConstraint &&
          fk.relationship.updateConstraint !== "No action"
        ) {
          fkSql += ` ON UPDATE ${fk.relationship.updateConstraint.toUpperCase()}`;
        }
        colLines.push(fkSql);
      }

      const tailOptions = [
        table.options?.withoutRowId ? "WITHOUT ROWID" : "",
        table.options?.strict ? "STRICT" : "",
      ]
        .filter(Boolean)
        .join(", ");

      statements.push(
        `CREATE TABLE ${this.quoteIdentifier(table.name)} (\n${colLines.join(",\n")}\n)${tailOptions ? ` ${tailOptions}` : ""};`,
      );

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        const whereClause = idx.where ? ` WHERE ${idx.where}` : "";
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${this.quoteIdentifier(idxName)} ON ${this.quoteIdentifier(table.name)} (${idx.fields.map((f) => this.quoteIdentifier(f)).join(", ")})${whereClause};`,
        );
      }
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
