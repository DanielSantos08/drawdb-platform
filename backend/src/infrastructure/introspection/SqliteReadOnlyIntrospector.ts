import { DatabaseSync } from "node:sqlite";
import { nanoid } from "nanoid";
import {
  createEmptyDiagramDocument,
  type DiagramDocument,
  type DiagramRelationship,
  type DiagramTable,
  type RelationshipFieldPair,
  type TableField,
  type TableIndex,
} from "../../domain/entities/diagram.js";
import { arrangeDiagramTables } from "../../domain/services/autoLayout.js";
import type { IDatabaseIntrospector, IntrospectionResult } from "./types.js";

export interface SqliteIntrospectionConfig {
  filePath: string;
}

interface SqliteTableInfoRow {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface SqliteFkRow {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
}

function normalizeSqliteAction(raw: string): string {
  switch (String(raw ?? "").toUpperCase()) {
    case "CASCADE":
      return "Cascade";
    case "RESTRICT":
      return "Restrict";
    case "SET NULL":
      return "Set null";
    case "SET DEFAULT":
      return "Set default";
    default:
      return "No action";
  }
}

/**
 * Strictly read-only live SQLite schema introspector powered by Node 22 native
 * `node:sqlite`. Preserves composite PKs, composite FKs (grouped by PRAGMA id),
 * secondary indexes, STRICT / WITHOUT ROWID table options, and AUTOINCREMENT.
 */
export class SqliteReadOnlyIntrospector
  implements IDatabaseIntrospector<SqliteIntrospectionConfig>
{
  readonly dialect = "sqlite" as const;

  introspect(config: SqliteIntrospectionConfig): IntrospectionResult {
    const db = new DatabaseSync(config.filePath, { readOnly: true });
    try {
      const doc: DiagramDocument = createEmptyDiagramDocument("sqlite");
      const tableRows = db
        .prepare(
          `SELECT name, sql FROM sqlite_master
           WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
           ORDER BY name ASC;`,
        )
        .all() as Array<{ name: string; sql: string | null }>;

      const tableByName = new Map<string, DiagramTable>();

      for (const row of tableRows) {
        const tableName = row.name;
        const createSql = row.sql ?? "";
        const escapedTable = tableName.replace(/'/g, "''");

        const colRows = db
          .prepare(`PRAGMA table_info('${escapedTable}');`)
          .all() as unknown as SqliteTableInfoRow[];

        const pkCount = colRows.filter((c) => c.pk > 0).length;
        const hasAutoInc =
          pkCount === 1 && /\bAUTOINCREMENT\b/i.test(createSql);

        const fields: TableField[] = colRows.map((col) => {
          const rawType = (col.type || "TEXT").trim();
          const typeMatch = rawType.match(/^([a-zA-Z0-9_ ]+?)(?:\(([^)]+)\))?$/);
          const baseType = (typeMatch?.[1] ?? rawType).trim().toUpperCase();
          const size = typeMatch?.[2]?.trim();
          const isPk = col.pk > 0;
          return {
            id: nanoid(10),
            name: col.name,
            type: baseType,
            ...(size ? { size } : {}),
            default: col.dflt_value != null ? String(col.dflt_value) : "",
            check: "",
            primary: isPk,
            unique: false,
            notNull: Boolean(col.notnull) || isPk,
            increment: isPk && hasAutoInc,
            comment: "",
          };
        });

        // Introspect explicit secondary indexes
        const indexList = db
          .prepare(`PRAGMA index_list('${escapedTable}');`)
          .all() as Array<{
          seq: number;
          name: string;
          unique: number;
          origin: string;
        }>;

        const indices: TableIndex[] = [];
        for (const idx of indexList) {
          if (idx.origin === "pk") continue;
          const idxCols = db
            .prepare(`PRAGMA index_info('${idx.name.replace(/'/g, "''")}');`)
            .all() as Array<{ seqno: number; name: string | null }>;
          const colNames = idxCols
            .sort((a, b) => a.seqno - b.seqno)
            .map((c) => c.name)
            .filter((n): n is string => Boolean(n));
          if (colNames.length === 0) continue;

          if (idx.origin === "u" && colNames.length === 1) {
            const targetField = fields.find(
              (f) => f.name.toLowerCase() === colNames[0]!.toLowerCase(),
            );
            if (targetField) {
              targetField.unique = true;
              continue;
            }
          }

          indices.push({
            id: indices.length,
            name: idx.name,
            unique: Boolean(idx.unique),
            fields: colNames,
          });
        }

        const options = {
          ...( /\bSTRICT\b/i.test(createSql) ? { strict: true } : {}),
          ...( /\bWITHOUT\s+ROWID\b/i.test(createSql)
            ? { withoutRowId: true }
            : {}),
        };

        const table: DiagramTable = {
          id: nanoid(10),
          name: tableName,
          x: 0,
          y: 0,
          locked: false,
          fields,
          comment: "",
          indices,
          uniqueConstraints: [],
          ...(Object.keys(options).length > 0 ? { options } : {}),
          color: "#175e7a",
          collapsed: false,
        };

        doc.tables.push(table);
        tableByName.set(tableName.toLowerCase(), table);
      }

      // Introspect foreign keys grouped by PRAGMA foreign_key_list `id` (preserving composite FKs)
      for (const table of doc.tables) {
        const escapedTable = table.name.replace(/'/g, "''");
        const fkRows = db
          .prepare(`PRAGMA foreign_key_list('${escapedTable}');`)
          .all() as unknown as SqliteFkRow[];

        const grouped = new Map<number, SqliteFkRow[]>();
        for (const fk of fkRows) {
          const list = grouped.get(fk.id) ?? [];
          list.push(fk);
          grouped.set(fk.id, list);
        }

        for (const [, rows] of grouped) {
          rows.sort((a, b) => a.seq - b.seq);
          const first = rows[0]!;
          const targetTable = tableByName.get(first.table.toLowerCase());
          if (!targetTable) continue;

          const pairs: RelationshipFieldPair[] = [];
          for (const r of rows) {
            const sf = table.fields.find(
              (f) => f.name.toLowerCase() === r.from.toLowerCase(),
            );
            const ef = targetTable.fields.find(
              (f) => f.name.toLowerCase() === r.to.toLowerCase(),
            );
            if (!sf || !ef) break;
            pairs.push({ startFieldId: sf.id, endFieldId: ef.id });
          }

          if (pairs.length !== rows.length || pairs.length === 0) continue;

          const rel: DiagramRelationship = {
            id: nanoid(10),
            name: `fk_${table.name}_${rows.map((r) => r.from).join("_")}_${targetTable.name}`,
            startTableId: table.id,
            startFieldId: pairs[0]!.startFieldId,
            endTableId: targetTable.id,
            endFieldId: pairs[0]!.endFieldId,
            fields: pairs,
            cardinality: "many_to_one",
            updateConstraint: normalizeSqliteAction(first.on_update),
            deleteConstraint: normalizeSqliteAction(first.on_delete),
          };
          doc.references.push(rel);
        }
      }

      const arranged = arrangeDiagramTables(doc);
      return {
        dialect: "sqlite",
        tableCount: arranged.tables.length,
        relationshipCount: arranged.references.length,
        document: arranged,
      };
    } finally {
      db.close();
    }
  }
}
