import {
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramTable,
  type TableField,
} from "../entities/diagram.js";
import {
  formatSqlDefaultValue,
  resolveAllForeignKeys,
} from "../../infrastructure/dialects/BaseSqlDialectAdapter.js";
import { defaultSqlDialectRegistry } from "../../infrastructure/dialects/SqlDialectRegistry.js";

export interface MigrationDiffResult {
  dialect: DatabaseDialect;
  changesCount: number;
  summary: string[];
  sql: string;
}

function formatColType(field: TableField): string {
  const base = (field.type || "VARCHAR").trim().toUpperCase();
  const sized =
    field.size != null && String(field.size).trim() !== ""
      ? `${base}(${field.size})`
      : base;
  return field.isArray ? `${sized}[]` : sized;
}

function buildSingleTableCreateSql(
  table: DiagramTable,
  dialect: DatabaseDialect,
): string {
  const adapter = defaultSqlDialectRegistry.get(dialect);
  const singleDoc: DiagramDocument = {
    database: dialect,
    tables: [table],
    references: [],
    notes: [],
    areas: [],
    views: [],
    enums: [],
    types: [],
    sqlHeader: "",
    pan: { x: 0, y: 0 },
    zoom: 1,
  };
  return adapter.exportSql(singleDoc);
}

/**
 * Computes a deterministic incremental SQL migration script transforming
 * `fromDoc` into `toDoc` (added/dropped tables, columns, indexes, and FKs).
 */
export function generateSchemaMigrationDiff(
  fromDoc: DiagramDocument,
  toDoc: DiagramDocument,
  dialectOverride?: DatabaseDialect,
): MigrationDiffResult {
  const dialect = dialectOverride ?? toDoc.database;
  const adapter = defaultSqlDialectRegistry.get(dialect);
  const q = (n: string) => adapter.quoteIdentifier(n);
  const tblRef = (t: Pick<DiagramTable, "name" | "schema">) =>
    adapter.formatTableName(t);

  const summary: string[] = [];
  const statements: string[] = [];

  const fromTables = new Map(
    fromDoc.tables.map((t) => [t.name.toLowerCase(), t]),
  );
  const toTables = new Map(toDoc.tables.map((t) => [t.name.toLowerCase(), t]));

  // 1. Added tables
  for (const [key, toTable] of toTables) {
    if (!fromTables.has(key)) {
      summary.push(`+ CREATE TABLE ${toTable.name}`);
      statements.push(buildSingleTableCreateSql(toTable, dialect));
    }
  }

  // 2. Modified tables (added/dropped/altered columns + indexes)
  for (const [key, toTable] of toTables) {
    const fromTable = fromTables.get(key);
    if (!fromTable) continue;

    const fromCols = new Map(
      fromTable.fields.map((f) => [f.name.toLowerCase(), f]),
    );
    const toCols = new Map(
      toTable.fields.map((f) => [f.name.toLowerCase(), f]),
    );

    for (const [colKey, toCol] of toCols) {
      if (!fromCols.has(colKey)) {
        summary.push(`+ ADD COLUMN ${toTable.name}.${toCol.name}`);
        const parts = [
          `ALTER TABLE ${tblRef(toTable)} ADD COLUMN ${q(toCol.name)} ${formatColType(toCol)}`,
        ];
        if (toCol.notNull) parts.push("NOT NULL");
        if (toCol.default?.trim()) {
          parts.push(`DEFAULT ${formatSqlDefaultValue(toCol.default)}`);
        }
        statements.push(`${parts.join(" ")};`);
      }
    }

    for (const [colKey, toCol] of toCols) {
      const fromCol = fromCols.get(colKey);
      if (!fromCol) continue;
      const fromType = formatColType(fromCol);
      const toType = formatColType(toCol);
      if (fromType !== toType || fromCol.notNull !== toCol.notNull) {
        summary.push(
          `~ ALTER COLUMN ${toTable.name}.${toCol.name} (${fromType} -> ${toType})`,
        );
        if (dialect === "mysql" || dialect === "mariadb") {
          statements.push(
            `ALTER TABLE ${tblRef(toTable)} MODIFY COLUMN ${q(toCol.name)} ${toType}${toCol.notNull ? " NOT NULL" : " NULL"};`,
          );
        } else if (dialect === "postgresql" || dialect === "generic") {
          if (fromType !== toType) {
            statements.push(
              `ALTER TABLE ${tblRef(toTable)} ALTER COLUMN ${q(toCol.name)} TYPE ${toType};`,
            );
          }
          if (fromCol.notNull !== toCol.notNull) {
            statements.push(
              `ALTER TABLE ${tblRef(toTable)} ALTER COLUMN ${q(toCol.name)} ${toCol.notNull ? "SET NOT NULL" : "DROP NOT NULL"};`,
            );
          }
        } else if (dialect === "transactsql") {
          statements.push(
            `ALTER TABLE ${tblRef(toTable)} ALTER COLUMN ${q(toCol.name)} ${toType}${toCol.notNull ? " NOT NULL" : " NULL"};`,
          );
        } else {
          statements.push(
            `-- Manual table rebuild required in ${dialect} to alter ${toTable.name}.${toCol.name} (${fromType} -> ${toType})`,
          );
        }
      }
    }

    for (const [colKey, fromCol] of fromCols) {
      if (!toCols.has(colKey)) {
        summary.push(`- DROP COLUMN ${toTable.name}.${fromCol.name}`);
        statements.push(
          `ALTER TABLE ${tblRef(toTable)} DROP COLUMN ${q(fromCol.name)};`,
        );
      }
    }

    // Index diff
    const fromIdxMap = new Map(
      (fromTable.indices ?? []).map((i) => [
        (i.name || i.fields.join("_")).toLowerCase(),
        i,
      ]),
    );
    const toIdxMap = new Map(
      (toTable.indices ?? []).map((i) => [
        (i.name || i.fields.join("_")).toLowerCase(),
        i,
      ]),
    );

    for (const [idxKey, toIdx] of toIdxMap) {
      if (!fromIdxMap.has(idxKey) && toIdx.fields.length > 0) {
        const idxName =
          toIdx.name || `${toTable.name}_${toIdx.fields.join("_")}_idx`;
        summary.push(`+ CREATE INDEX ${idxName} ON ${toTable.name}`);
        statements.push(
          `CREATE ${toIdx.unique ? "UNIQUE " : ""}INDEX ${q(idxName)} ON ${tblRef(toTable)} (${toIdx.fields.map(q).join(", ")});`,
        );
      }
    }

    for (const [idxKey, fromIdx] of fromIdxMap) {
      if (!toIdxMap.has(idxKey)) {
        const idxName =
          fromIdx.name || `${toTable.name}_${fromIdx.fields.join("_")}_idx`;
        summary.push(`- DROP INDEX ${idxName}`);
        if (dialect === "mysql" || dialect === "mariadb") {
          statements.push(`DROP INDEX ${q(idxName)} ON ${tblRef(toTable)};`);
        } else {
          statements.push(`DROP INDEX IF EXISTS ${q(idxName)};`);
        }
      }
    }
  }

  // 3. Foreign-key diff
  const fkSignature = (fk: ReturnType<typeof resolveAllForeignKeys>[number]) =>
    `${fk.fkTable.name.toLowerCase()}(${fk.fkColumns.join(",").toLowerCase()})->${fk.refTable.name.toLowerCase()}(${fk.refColumns.join(",").toLowerCase()})`;

  const fromFks = new Map(
    resolveAllForeignKeys(fromDoc).map((fk) => [fkSignature(fk), fk]),
  );
  const toFks = new Map(
    resolveAllForeignKeys(toDoc).map((fk) => [fkSignature(fk), fk]),
  );

  for (const [sig, fk] of toFks) {
    if (!fromFks.has(sig)) {
      summary.push(`+ ADD FK ${fk.relationship.name}`);
      if (dialect === "sqlite") {
        statements.push(
          `-- SQLite requires table rebuild to add foreign key "${fk.relationship.name}" on "${fk.fkTable.name}"`,
        );
      } else {
        const prefix = fk.relationship.name
          ? `CONSTRAINT ${q(fk.relationship.name)} `
          : "";
        let stmt = `ALTER TABLE ${tblRef(fk.fkTable)} ADD ${prefix}FOREIGN KEY (${fk.fkColumns.map(q).join(", ")}) REFERENCES ${tblRef(fk.refTable)} (${fk.refColumns.map(q).join(", ")})`;
        if (
          fk.relationship.deleteConstraint &&
          fk.relationship.deleteConstraint !== "No action"
        ) {
          stmt += ` ON DELETE ${fk.relationship.deleteConstraint.toUpperCase()}`;
        }
        statements.push(`${stmt};`);
      }
    }
  }

  for (const [sig, fk] of fromFks) {
    if (!toFks.has(sig) && toTables.has(fk.fkTable.name.toLowerCase())) {
      summary.push(`- DROP FK ${fk.relationship.name}`);
      if (dialect === "mysql" || dialect === "mariadb") {
        statements.push(
          `ALTER TABLE ${tblRef(fk.fkTable)} DROP FOREIGN KEY ${q(fk.relationship.name)};`,
        );
      } else if (dialect !== "sqlite") {
        statements.push(
          `ALTER TABLE ${tblRef(fk.fkTable)} DROP CONSTRAINT IF EXISTS ${q(fk.relationship.name)};`,
        );
      }
    }
  }

  // 4. Dropped tables
  for (const [key, fromTable] of fromTables) {
    if (!toTables.has(key)) {
      summary.push(`- DROP TABLE ${fromTable.name}`);
      statements.push(`DROP TABLE IF EXISTS ${tblRef(fromTable)};`);
    }
  }

  const sql =
    statements.length > 0
      ? `-- Migration diff (${dialect}): ${summary.length} change(s)\n\n${statements.join("\n\n")}\n`
      : `-- No schema changes detected (${dialect}).\n`;

  return {
    dialect,
    changesCount: summary.length,
    summary,
    sql,
  };
}
