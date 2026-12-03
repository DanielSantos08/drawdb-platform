import { Parser, exporter, importer } from "@dbml/core";
import { nanoid } from "nanoid";
import {
  createEmptyDiagramDocument,
  type Cardinality,
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramRelationship,
  type DiagramTable,
  type TableField,
} from "../../domain/entities/diagram.js";
import type { ISchemaCodec } from "../../domain/ports/repositories.js";
import { arrangeDiagramTables } from "../../domain/services/autoLayout.js";

type DbmlExporterFormat =
  | "postgres"
  | "mysql"
  | "mssql"
  | "oracle"
  | "dbml";

type DbmlImporterFormat =
  | "postgres"
  | "mysql"
  | "mssql"
  | "oracle"
  | "dbml";

function mapDialectToDbmlExportFormat(
  dialect: DatabaseDialect,
): DbmlExporterFormat {
  switch (dialect) {
    case "postgresql":
      return "postgres";
    case "mysql":
    case "mariadb":
    case "sqlite":
      return "mysql";
    case "transactsql":
      return "mssql";
    case "oraclesql":
      return "oracle";
    case "generic":
    default:
      return "postgres";
  }
}

function mapDialectToDbmlImportFormat(
  dialect: DatabaseDialect,
): DbmlImporterFormat {
  switch (dialect) {
    case "postgresql":
      return "postgres";
    case "mysql":
    case "mariadb":
    case "sqlite":
      return "mysql";
    case "transactsql":
      return "mssql";
    case "oraclesql":
      return "oracle";
    case "generic":
    default:
      return "postgres";
  }
}

function escapeIdentifier(name: string): string {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "\\'");
}

function quoteSqlIdentifier(name: string, dialect: DatabaseDialect): string {
  if (dialect === "mysql" || dialect === "mariadb") {
    return `\`${name.replace(/`/g, "``")}\``;
  }
  if (dialect === "transactsql") {
    return `[${name.replace(/]/g, "]]")}]`;
  }
  return `"${name.replace(/"/g, '""')}"`;
}

function renderCustomTypesSql(
  doc: DiagramDocument,
  dialect: DatabaseDialect,
): string {
  if (!doc.types?.length) return "";
  if (dialect !== "postgresql" && dialect !== "generic") return "";
  const q = (s: string) => quoteSqlIdentifier(s, dialect);
  return doc.types
    .filter((t) => t.name?.trim())
    .map((t) => {
      const cols = (t.fields ?? [])
        .filter((f) => f.name?.trim())
        .map((f) => {
          const typeStr =
            f.size != null && String(f.size).trim() !== ""
              ? `${f.type || "VARCHAR"}(${f.size})`
              : f.type || "VARCHAR";
          return `  ${q(f.name)} ${typeStr}`;
        })
        .join(",\n");
      const stmt = `CREATE TYPE ${q(t.name)} AS (\n${cols}\n);`;
      return t.comment?.trim()
        ? `/* ${t.comment.trim()} */\n${stmt}`
        : stmt;
    })
    .join("\n\n");
}

function renderViewsSql(
  doc: DiagramDocument,
  dialect: DatabaseDialect,
): string {
  if (!doc.views?.length) return "";
  const q = (s: string) => quoteSqlIdentifier(s, dialect);
  const tableById = new Map(doc.tables.map((t) => [t.id, t]));
  const lookupCol = (tableId: string | null, fieldId: string | null) => {
    if (!tableId || !fieldId) return null;
    const t = tableById.get(tableId);
    const f = t?.fields.find((x) => String(x.id) === String(fieldId));
    return t && f ? { table: t, field: f } : null;
  };
  const qualify = (tableId: string | null, fieldId: string | null) => {
    const found = lookupCol(tableId, fieldId);
    return found ? `${q(found.table.name)}.${q(found.field.name)}` : null;
  };

  const supportsMaterialized =
    dialect === "postgresql" || dialect === "oraclesql";
  const useOrAlter = dialect === "transactsql";
  const useIfNotExists = dialect === "sqlite";
  const useOrReplace = !useOrAlter && !useIfNotExists;

  const statements: string[] = [];
  for (const view of doc.views) {
    if (!view.name?.trim() || !view.baseTableId) continue;
    const baseTable = tableById.get(view.baseTableId);
    if (!baseTable) continue;

    const selectCols = (view.columns ?? [])
      .map((c) => {
        const expr = qualify(c.tableId, c.fieldId);
        if (!expr) return null;
        return c.alias?.trim() ? `${expr} AS ${q(c.alias.trim())}` : expr;
      })
      .filter((x): x is string => Boolean(x));

    const lines: string[] = [
      selectCols.length > 0
        ? `SELECT\n${selectCols.map((c) => `  ${c}`).join(",\n")}`
        : "SELECT *",
      `FROM ${q(baseTable.name)}`,
    ];

    for (const join of view.joins ?? []) {
      const jt = join.tableId ? tableById.get(join.tableId) : null;
      if (!jt) continue;
      const left = join.on
        ? qualify(join.on.leftTableId, join.on.leftFieldId)
        : null;
      const right = join.on ? qualify(join.tableId, join.on.rightFieldId) : null;
      const onClause = left && right ? ` ON ${left} = ${right}` : "";
      lines.push(`${join.type || "INNER"} JOIN ${q(jt.name)}${onClause}`);
    }

    const whereClauses = (view.conditions ?? [])
      .map((cond, idx) => {
        const expr = qualify(cond.tableId, cond.fieldId);
        if (!expr) return null;
        const valueless =
          cond.operator === "IS NULL" || cond.operator === "IS NOT NULL";
        const rawVal = String(cond.value ?? "").trim();
        const formattedVal =
          /^['"(]/.test(rawVal) ||
          /^-?\d+(\.\d+)?$/.test(rawVal) ||
          /^(true|false|null)$/i.test(rawVal)
            ? rawVal
            : `'${rawVal.replace(/'/g, "''")}'`;
        const part = valueless
          ? `${expr} ${cond.operator}`
          : `${expr} ${cond.operator} ${formattedVal}`;
        return idx === 0 ? part : `${cond.connector ?? "AND"} ${part}`;
      })
      .filter((x): x is string => Boolean(x));

    if (whereClauses.length > 0) {
      lines.push(`WHERE ${whereClauses.join("\n  ")}`);
    }

    const isMat = Boolean(view.materialized) && supportsMaterialized;
    const keyword = isMat ? "MATERIALIZED VIEW" : "VIEW";
    const prefix = isMat
      ? "CREATE"
      : useOrAlter
        ? "CREATE OR ALTER"
        : useOrReplace
          ? "CREATE OR REPLACE"
          : "CREATE";
    const existsClause = !isMat && useIfNotExists ? " IF NOT EXISTS" : "";
    const viewName = q(view.name.trim());
    const parts: string[] = [];
    if (view.comment?.trim() && dialect !== "postgresql") {
      parts.push(`/* ${view.comment.trim()} */`);
    }
    parts.push(`${prefix} ${keyword}${existsClause} ${viewName} AS\n${lines.join("\n")};`);
    if (view.comment?.trim() && dialect === "postgresql") {
      parts.push(
        `COMMENT ON ${keyword} ${viewName} IS '${view.comment.trim().replace(/'/g, "''")}';`,
      );
    }
    statements.push(parts.join("\n"));
  }

  return statements.join("\n\n");
}

/**
 * Clean Codec adapter implementing bidirectional conversion between
 * DiagramDocument and DBML / SQL DDL / Mermaid ERD.
 */
export class SqlDbmlCodec implements ISchemaCodec {
  exportDbml(doc: DiagramDocument): string {
    const lines: string[] = [];

    for (const enumDef of doc.enums ?? []) {
      if (!enumDef.name || !enumDef.values?.length) continue;
      lines.push(`Enum ${escapeIdentifier(enumDef.name)} {`);
      for (const val of enumDef.values) {
        lines.push(`  ${escapeIdentifier(val)}`);
      }
      lines.push(`}\n`);
    }

    const tableMap = new Map(doc.tables.map((t) => [t.id, t]));

    for (const table of doc.tables) {
      lines.push(`Table ${escapeIdentifier(table.name)} {`);
      for (const field of table.fields) {
        const rawType = (field.type || "VARCHAR").replace(/\s+/g, "_");
        const typeStr =
          field.size != null && String(field.size).trim() !== ""
            ? `${rawType}(${field.size})`
            : rawType;

        const settings: string[] = [];
        if (field.primary) settings.push("pk");
        if (field.increment) settings.push("increment");
        if (field.notNull && !field.primary) settings.push("not null");
        if (field.unique && !field.primary) settings.push("unique");
        if (field.default && field.default.trim() !== "") {
          settings.push(`default: \`${field.default}\``);
        }
        if (field.comment && field.comment.trim() !== "") {
          settings.push(`note: '${escapeSingleQuotes(field.comment)}'`);
        }

        const attrBlock = settings.length > 0 ? ` [${settings.join(", ")}]` : "";
        lines.push(`  ${escapeIdentifier(field.name)} ${typeStr}${attrBlock}`);
      }

      if (table.indices && table.indices.length > 0) {
        lines.push("");
        lines.push("  Indexes {");
        for (const idx of table.indices) {
          if (!idx.fields?.length) continue;
          const cols =
            idx.fields.length === 1
              ? escapeIdentifier(idx.fields[0]!)
              : `(${idx.fields.map(escapeIdentifier).join(", ")})`;
          const idxOpts: string[] = [];
          if (idx.unique) idxOpts.push("unique");
          if (idx.name) idxOpts.push(`name: '${escapeSingleQuotes(idx.name)}'`);
          const optBlock = idxOpts.length > 0 ? ` [${idxOpts.join(", ")}]` : "";
          lines.push(`    ${cols}${optBlock}`);
        }
        lines.push("  }");
      }

      if (table.comment && table.comment.trim() !== "") {
        lines.push(`  Note: '${escapeSingleQuotes(table.comment)}'`);
      }

      lines.push(`}\n`);
    }

    for (const ref of doc.references) {
      const startTable = tableMap.get(ref.startTableId);
      const endTable = tableMap.get(ref.endTableId);
      if (!startTable || !endTable) continue;

      const startField = startTable.fields.find(
        (f) => String(f.id) === String(ref.startFieldId),
      );
      const endField = endTable.fields.find(
        (f) => String(f.id) === String(ref.endFieldId),
      );
      if (!startField || !endField) continue;

      const operator =
        ref.cardinality === "one_to_one"
          ? "-"
          : ref.cardinality === "one_to_many"
            ? "<"
            : ">";

      const actions: string[] = [];
      if (ref.deleteConstraint && ref.deleteConstraint !== "No action") {
        actions.push(`delete: ${ref.deleteConstraint.toLowerCase()}`);
      }
      if (ref.updateConstraint && ref.updateConstraint !== "No action") {
        actions.push(`update: ${ref.updateConstraint.toLowerCase()}`);
      }
      const actionSuffix = actions.length > 0 ? ` [${actions.join(", ")}]` : "";
      const refName = ref.name ? ` ${escapeIdentifier(ref.name)}` : "";

      lines.push(
        `Ref${refName}: ${escapeIdentifier(startTable.name)}.${escapeIdentifier(startField.name)} ${operator} ${escapeIdentifier(endTable.name)}.${escapeIdentifier(endField.name)}${actionSuffix}`,
      );
    }

    return lines.join("\n").trim();
  }

  exportSql(
    document: DiagramDocument,
    dialectOverride?: DatabaseDialect,
  ): string {
    const targetDialect = dialectOverride ?? document.database;
    let baseSql = "";
    if (targetDialect === "sqlite") {
      baseSql = this.exportSqliteDdl(document);
    } else {
      const dbml = this.exportDbml(document);
      const header = document.sqlHeader?.trim();
      const customTypes = renderCustomTypesSql(document, targetDialect);
      if (!dbml.trim()) {
        baseSql = [header, customTypes].filter(Boolean).join("\n\n");
      } else {
        const format = mapDialectToDbmlExportFormat(targetDialect);
        const body = exporter.export(dbml, format);
        baseSql = [header, customTypes, body].filter(Boolean).join("\n\n");
      }
    }

    const viewsSql = renderViewsSql(document, targetDialect);
    return [baseSql.trim(), viewsSql.trim()].filter(Boolean).join("\n\n");
  }

  private exportSqliteDdl(doc: DiagramDocument): string {
    const tableMap = new Map(doc.tables.map((t) => [t.id, t]));
    const statements: string[] = [];
    if (doc.sqlHeader?.trim()) {
      statements.push(doc.sqlHeader.trim());
    }

    for (const table of doc.tables) {
      const colLines: string[] = [];
      for (const field of table.fields) {
        const typeStr =
          field.increment && field.primary
            ? "INTEGER"
            : field.size != null && String(field.size) !== ""
              ? `${field.type}(${field.size})`
              : field.type;
        const parts = [`  "${field.name}" ${typeStr}`];
        if (field.primary) parts.push("PRIMARY KEY");
        if (field.increment && field.primary) parts.push("AUTOINCREMENT");
        if (field.notNull && !field.primary) parts.push("NOT NULL");
        if (field.unique && !field.primary) parts.push("UNIQUE");
        if (field.default) parts.push(`DEFAULT ${field.default}`);
        colLines.push(parts.join(" "));
      }

      const outgoingRefs = doc.references.filter(
        (r) => r.startTableId === table.id,
      );
      for (const ref of outgoingRefs) {
        const targetTable = tableMap.get(ref.endTableId);
        const startField = table.fields.find(
          (f) => String(f.id) === String(ref.startFieldId),
        );
        const endField = targetTable?.fields.find(
          (f) => String(f.id) === String(ref.endFieldId),
        );
        if (targetTable && startField && endField) {
          let fk = `  FOREIGN KEY ("${startField.name}") REFERENCES "${targetTable.name}" ("${endField.name}")`;
          if (ref.deleteConstraint && ref.deleteConstraint !== "No action") {
            fk += ` ON DELETE ${ref.deleteConstraint.toUpperCase()}`;
          }
          if (ref.updateConstraint && ref.updateConstraint !== "No action") {
            fk += ` ON UPDATE ${ref.updateConstraint.toUpperCase()}`;
          }
          colLines.push(fk);
        }
      }

      statements.push(
        `CREATE TABLE "${table.name}" (\n${colLines.join(",\n")}\n);`,
      );
    }

    return statements.join("\n\n");
  }

  exportMermaid(doc: DiagramDocument): string {
    const lines: string[] = ["erDiagram"];
    const tableMap = new Map(doc.tables.map((t) => [t.id, t]));

    for (const table of doc.tables) {
      const safeTable = table.name.replace(/[^a-zA-Z0-9_]/g, "_");
      lines.push(`  ${safeTable} {`);
      for (const f of table.fields) {
        const safeType = (f.type || "string").replace(/[^a-zA-Z0-9_]/g, "_");
        const safeName = f.name.replace(/[^a-zA-Z0-9_]/g, "_");
        const keyFlag = f.primary ? " PK" : f.unique ? " UK" : "";
        lines.push(`    ${safeType} ${safeName}${keyFlag}`);
      }
      lines.push("  }");
    }

    for (const ref of doc.references) {
      const start = tableMap.get(ref.startTableId);
      const end = tableMap.get(ref.endTableId);
      if (!start || !end) continue;
      const connector =
        ref.cardinality === "one_to_one"
          ? "||--||"
          : ref.cardinality === "one_to_many"
            ? "||--o{"
            : "}o--||";
      lines.push(
        `  ${start.name.replace(/[^a-zA-Z0-9_]/g, "_")} ${connector} ${end.name.replace(/[^a-zA-Z0-9_]/g, "_")} : "${ref.name || "relates"}"`,
      );
    }

    return lines.join("\n");
  }

  importDbml(
    dbmlSource: string,
    targetDialect: DatabaseDialect = "postgresql",
  ): DiagramDocument {
    const parser = new Parser();
    const databaseAst = parser.parse(dbmlSource, "dbmlv2");
    const schema = databaseAst.schemas[0];
    const doc = createEmptyDiagramDocument(targetDialect);
    if (!schema) return doc;

    for (const enumAst of schema.enums ?? []) {
      doc.enums.push({
        id: nanoid(10),
        name: enumAst.name,
        values: (enumAst.values ?? []).map((v: { name: string }) => v.name),
      });
    }

    const tableByName = new Map<string, DiagramTable>();

    for (const tAst of schema.tables ?? []) {
      const fields: TableField[] = (tAst.fields ?? []).map(
        (fAst: {
          name: string;
          type?: { type_name?: string; args?: string | null };
          pk?: boolean;
          unique?: boolean;
          not_null?: boolean;
          increment?: boolean;
          dbdefault?: { value?: unknown };
          note?: { value?: string } | string;
        }) => {
          const rawTypeName = String(fAst.type?.type_name ?? "VARCHAR").toUpperCase();
          const typeMatch = rawTypeName.match(/^([A-Z0-9_]+)(?:\(([^)]+)\))?$/);
          const cleanType = typeMatch?.[1] ?? rawTypeName;
          const size = fAst.type?.args ?? typeMatch?.[2] ?? undefined;
          const noteText =
            typeof fAst.note === "string"
              ? fAst.note
              : fAst.note?.value ?? "";

          return {
            id: nanoid(10),
            name: fAst.name,
            type: cleanType,
            ...(size !== undefined ? { size } : {}),
            default:
              fAst.dbdefault?.value != null ? String(fAst.dbdefault.value) : "",
            check: "",
            primary: Boolean(fAst.pk),
            unique: Boolean(fAst.unique),
            notNull: Boolean(fAst.not_null || fAst.pk),
            increment: Boolean(fAst.increment),
            comment: noteText,
          };
        },
      );

      const indices = (tAst.indexes ?? []).map(
        (
          idxAst: {
            name?: string;
            unique?: boolean;
            columns?: Array<{ value?: string }>;
          },
          i: number,
        ) => ({
          id: i,
          name: idxAst.name || `${tAst.name}_idx_${i}`,
          unique: Boolean(idxAst.unique),
          fields: (idxAst.columns ?? [])
            .map((c) => c.value ?? "")
            .filter(Boolean),
        }),
      );

      const commentText =
        typeof tAst.note === "string"
          ? tAst.note
          : (tAst.note as { value?: string } | undefined)?.value ?? "";

      const table: DiagramTable = {
        id: nanoid(10),
        name: tAst.name,
        x: 0,
        y: 0,
        locked: false,
        fields,
        comment: commentText,
        indices,
        uniqueConstraints: [],
        color: "#175e7a",
        collapsed: false,
      };

      doc.tables.push(table);
      tableByName.set(table.name.toLowerCase(), table);
    }

    for (const refAst of schema.refs ?? []) {
      const endpoints = refAst.endpoints ?? [];
      if (endpoints.length < 2) continue;
      const epStart = endpoints[0]!;
      const epEnd = endpoints[1]!;

      const startTable = tableByName.get(String(epStart.tableName).toLowerCase());
      const endTable = tableByName.get(String(epEnd.tableName).toLowerCase());
      if (!startTable || !endTable) continue;

      const startColName = epStart.fieldNames?.[0];
      const endColName = epEnd.fieldNames?.[0];
      const startField = startTable.fields.find(
        (f) => f.name.toLowerCase() === String(startColName).toLowerCase(),
      );
      const endField = endTable.fields.find(
        (f) => f.name.toLowerCase() === String(endColName).toLowerCase(),
      );
      if (!startField || !endField) continue;

      let cardinality: Cardinality = "many_to_one";
      if (epStart.relation === "1" && epEnd.relation === "1") {
        cardinality = "one_to_one";
      } else if (epStart.relation === "1" && epEnd.relation === "*") {
        cardinality = "one_to_many";
      } else {
        cardinality = "many_to_one";
      }

      const normalizeAction = (raw?: string): string => {
        if (!raw) return "No action";
        const lower = raw.toLowerCase();
        if (lower === "cascade") return "Cascade";
        if (lower === "restrict") return "Restrict";
        if (lower === "set null") return "Set null";
        if (lower === "set default") return "Set default";
        return "No action";
      };

      const relationship: DiagramRelationship = {
        id: nanoid(10),
        name:
          refAst.name ||
          `fk_${startTable.name}_${startField.name}_${endTable.name}`,
        startTableId: startTable.id,
        startFieldId: startField.id,
        endTableId: endTable.id,
        endFieldId: endField.id,
        cardinality,
        updateConstraint: normalizeAction(refAst.onUpdate),
        deleteConstraint: normalizeAction(refAst.onDelete),
      };

      doc.references.push(relationship);
    }

    return arrangeDiagramTables(doc);
  }

  importSql(
    sqlSource: string,
    dialect: DatabaseDialect = "postgresql",
  ): DiagramDocument {
    const importFormat = mapDialectToDbmlImportFormat(dialect);
    const convertedDbml = importer.import(sqlSource, importFormat);
    return this.importDbml(convertedDbml, dialect);
  }
}
