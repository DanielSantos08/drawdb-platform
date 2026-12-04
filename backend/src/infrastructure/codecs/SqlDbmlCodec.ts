import { Parser, exporter, importer } from "@dbml/core";
import { nanoid } from "nanoid";
import {
  createEmptyDiagramDocument,
  getRelationshipFieldPairs,
  type Cardinality,
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramRelationship,
  type DiagramTable,
  type RelationshipFieldPair,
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
      const pkFields = table.fields.filter((f) => f.primary);
      const isCompositePk = pkFields.length > 1;

      lines.push(`Table ${escapeIdentifier(table.name)} {`);
      for (const field of table.fields) {
        const rawType = (field.type || "VARCHAR").replace(/\s+/g, "_");
        const typeStr =
          field.size != null && String(field.size).trim() !== ""
            ? `${rawType}(${field.size})`
            : rawType;

        const settings: string[] = [];
        if (field.primary && !isCompositePk) settings.push("pk");
        if (field.increment && !isCompositePk) settings.push("increment");
        if (
          (field.notNull && !field.primary) ||
          (field.primary && isCompositePk)
        ) {
          settings.push("not null");
        }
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

      const pkColKey = isCompositePk
        ? pkFields.map((f) => f.name.toLowerCase()).join(",")
        : "";
      const nonPkIndices = (table.indices ?? []).filter((idx) => {
        if (!idx.fields?.length) return false;
        if (
          isCompositePk &&
          idx.fields.map((c) => c.toLowerCase()).join(",") === pkColKey
        ) {
          return false;
        }
        return true;
      });

      if (isCompositePk || nonPkIndices.length > 0) {
        lines.push("");
        lines.push("  Indexes {");
        if (isCompositePk) {
          lines.push(
            `    (${pkFields.map((f) => escapeIdentifier(f.name)).join(", ")}) [pk]`,
          );
        }
        for (const idx of nonPkIndices) {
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

      const pairs = getRelationshipFieldPairs(ref);
      const resolvedPairs: Array<{ start: TableField; end: TableField }> = [];
      for (const pair of pairs) {
        const startField = startTable.fields.find(
          (f) => String(f.id) === String(pair.startFieldId),
        );
        const endField = endTable.fields.find(
          (f) => String(f.id) === String(pair.endFieldId),
        );
        if (!startField || !endField) break;
        resolvedPairs.push({ start: startField, end: endField });
      }
      if (resolvedPairs.length === 0 || resolvedPairs.length !== pairs.length) {
        continue;
      }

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

      const startSpec =
        resolvedPairs.length === 1
          ? escapeIdentifier(resolvedPairs[0]!.start.name)
          : `(${resolvedPairs.map((p) => escapeIdentifier(p.start.name)).join(", ")})`;
      const endSpec =
        resolvedPairs.length === 1
          ? escapeIdentifier(resolvedPairs[0]!.end.name)
          : `(${resolvedPairs.map((p) => escapeIdentifier(p.end.name)).join(", ")})`;

      lines.push(
        `Ref${refName}: ${escapeIdentifier(startTable.name)}.${startSpec} ${operator} ${escapeIdentifier(endTable.name)}.${endSpec}${actionSuffix}`,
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

    // Order parent tables before child tables when acyclic
    const deps = new Map<string, Set<string>>();
    for (const t of doc.tables) deps.set(t.id, new Set());
    for (const ref of doc.references) {
      const childId =
        ref.cardinality === "one_to_many" ? ref.endTableId : ref.startTableId;
      const parentId =
        ref.cardinality === "one_to_many" ? ref.startTableId : ref.endTableId;
      if (childId !== parentId && tableMap.has(childId) && tableMap.has(parentId)) {
        deps.get(childId)!.add(parentId);
      }
    }
    const orderedTables: DiagramTable[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const visit = (table: DiagramTable) => {
      if (visited.has(table.id) || visiting.has(table.id)) return;
      visiting.add(table.id);
      for (const depId of deps.get(table.id) ?? []) {
        const depTable = tableMap.get(depId);
        if (depTable) visit(depTable);
      }
      visiting.delete(table.id);
      visited.add(table.id);
      orderedTables.push(table);
    };
    for (const t of doc.tables) visit(t);

    for (const table of orderedTables) {
      const colLines: string[] = [];
      const pkFields = table.fields.filter((f) => f.primary);
      const isCompositePk = pkFields.length > 1;

      for (const field of table.fields) {
        const typeStr =
          field.increment && field.primary && !isCompositePk
            ? "INTEGER"
            : field.size != null && String(field.size) !== ""
              ? `${field.type}(${field.size})`
              : field.type;
        const parts = [`  ${quoteSqlIdentifier(field.name, "sqlite")} ${typeStr}`];
        if (field.primary && !isCompositePk) parts.push("PRIMARY KEY");
        if (field.increment && field.primary && !isCompositePk) {
          parts.push("AUTOINCREMENT");
        }
        if ((field.notNull && !field.primary) || (field.primary && isCompositePk)) {
          parts.push("NOT NULL");
        }
        if (field.unique && !field.primary) parts.push("UNIQUE");
        if (field.default) parts.push(`DEFAULT ${field.default}`);
        colLines.push(parts.join(" "));
      }

      if (isCompositePk) {
        colLines.push(
          `  PRIMARY KEY (${pkFields.map((f) => quoteSqlIdentifier(f.name, "sqlite")).join(", ")})`,
        );
      }

      for (const uc of table.uniqueConstraints ?? []) {
        if (!uc.fields?.length) continue;
        const prefix = uc.name?.trim()
          ? `CONSTRAINT ${quoteSqlIdentifier(uc.name.trim(), "sqlite")} `
          : "";
        colLines.push(
          `  ${prefix}UNIQUE (${uc.fields.map((c) => quoteSqlIdentifier(c, "sqlite")).join(", ")})`,
        );
      }

      const outgoingRefs = doc.references.filter(
        (r) =>
          (r.startTableId === table.id && r.cardinality !== "one_to_many") ||
          (r.endTableId === table.id && r.cardinality === "one_to_many"),
      );
      for (const ref of outgoingRefs) {
        const reversed = ref.cardinality === "one_to_many";
        const parentTable = tableMap.get(
          reversed ? ref.startTableId : ref.endTableId,
        );
        if (!parentTable) continue;

        const pairs = getRelationshipFieldPairs(ref);
        const childCols: string[] = [];
        const parentCols: string[] = [];
        for (const pair of pairs) {
          const childFieldId = reversed ? pair.endFieldId : pair.startFieldId;
          const parentFieldId = reversed ? pair.startFieldId : pair.endFieldId;
          const cf = table.fields.find((f) => String(f.id) === String(childFieldId));
          const pf = parentTable.fields.find(
            (f) => String(f.id) === String(parentFieldId),
          );
          if (!cf || !pf) break;
          childCols.push(quoteSqlIdentifier(cf.name, "sqlite"));
          parentCols.push(quoteSqlIdentifier(pf.name, "sqlite"));
        }

        if (childCols.length > 0 && childCols.length === pairs.length) {
          const constraintPrefix = ref.name?.trim()
            ? `CONSTRAINT ${quoteSqlIdentifier(ref.name.trim(), "sqlite")} `
            : "";
          let fk = `  ${constraintPrefix}FOREIGN KEY (${childCols.join(", ")}) REFERENCES ${quoteSqlIdentifier(parentTable.name, "sqlite")} (${parentCols.join(", ")})`;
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
        `CREATE TABLE ${quoteSqlIdentifier(table.name, "sqlite")} (\n${colLines.join(",\n")}\n);`,
      );

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName = idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        statements.push(
          `CREATE ${idx.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${quoteSqlIdentifier(idxName, "sqlite")} ON ${quoteSqlIdentifier(table.name, "sqlite")} (${idx.fields.map((f) => quoteSqlIdentifier(f, "sqlite")).join(", ")});`,
        );
      }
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

      const compositePkColNames = new Set<string>();
      const rawIndexes = tAst.indexes ?? [];
      for (const idxAst of rawIndexes) {
        if (Boolean(idxAst.pk)) {
          for (const col of idxAst.columns ?? []) {
            if (col.value) compositePkColNames.add(col.value.toLowerCase());
          }
        }
      }

      if (compositePkColNames.size > 0) {
        for (const field of fields) {
          if (compositePkColNames.has(field.name.toLowerCase())) {
            field.primary = true;
            field.notNull = true;
          }
        }
      }

      const indices = rawIndexes
        .filter((idxAst) => !idxAst.pk)
        .map((idxAst, i: number) => ({
          id: i,
          name: idxAst.name || `${tAst.name}_idx_${i}`,
          unique: Boolean(idxAst.unique),
          fields: (idxAst.columns ?? [])
            .map((c) => c.value ?? "")
            .filter(Boolean),
        }));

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

    const isManyRel = (rel?: string) => Boolean(rel && rel.includes("*"));
    const isOptionalOneRel = (rel?: string) => rel === "0..1";

    for (const refAst of schema.refs ?? []) {
      const endpoints = refAst.endpoints ?? [];
      if (endpoints.length < 2) continue;
      const ep0 = endpoints[0]!;
      const ep1 = endpoints[1]!;

      // Normalize direction so startTable is the FK-holding child table and
      // endTable is the referenced parent table (matching drawDB's convention).
      let epStart = ep0;
      let epEnd = ep1;
      let cardinality: Cardinality = "many_to_one";

      if (ep0.relation === "1" && isManyRel(ep1.relation)) {
        epStart = ep1;
        epEnd = ep0;
        cardinality = "many_to_one";
      } else if (isManyRel(ep0.relation) && ep1.relation === "1") {
        epStart = ep0;
        epEnd = ep1;
        cardinality = "many_to_one";
      } else if (ep0.relation === "1" && isOptionalOneRel(ep1.relation)) {
        epStart = ep1;
        epEnd = ep0;
        cardinality = "one_to_one";
      } else if (isOptionalOneRel(ep0.relation) && ep1.relation === "1") {
        epStart = ep0;
        epEnd = ep1;
        cardinality = "one_to_one";
      } else if (ep0.relation === "1" && ep1.relation === "1") {
        epStart = ep0;
        epEnd = ep1;
        cardinality = "one_to_one";
      } else if (isManyRel(ep1.relation) && !isManyRel(ep0.relation)) {
        epStart = ep1;
        epEnd = ep0;
        cardinality = "many_to_one";
      }

      const startTable = tableByName.get(String(epStart.tableName).toLowerCase());
      const endTable = tableByName.get(String(epEnd.tableName).toLowerCase());
      if (!startTable || !endTable) continue;

      const startColNames = epStart.fieldNames ?? [];
      const endColNames = epEnd.fieldNames ?? [];
      if (
        startColNames.length === 0 ||
        startColNames.length !== endColNames.length
      ) {
        continue;
      }

      const fieldPairs: RelationshipFieldPair[] = [];
      let firstStartField: TableField | undefined;
      for (let i = 0; i < startColNames.length; i++) {
        const sf = startTable.fields.find(
          (f) => f.name.toLowerCase() === String(startColNames[i]).toLowerCase(),
        );
        const ef = endTable.fields.find(
          (f) => f.name.toLowerCase() === String(endColNames[i]).toLowerCase(),
        );
        if (!sf || !ef) break;
        if (!firstStartField) firstStartField = sf;
        fieldPairs.push({ startFieldId: sf.id, endFieldId: ef.id });
      }
      if (fieldPairs.length !== startColNames.length || !firstStartField) {
        continue;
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
          `fk_${startTable.name}_${firstStartField.name}_${endTable.name}`,
        startTableId: startTable.id,
        startFieldId: fieldPairs[0]!.startFieldId,
        endTableId: endTable.id,
        endFieldId: fieldPairs[0]!.endFieldId,
        fields: fieldPairs,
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
    const normalizedSql =
      dialect === "sqlite"
        ? sqlSource
            .replace(/\bAUTOINCREMENT\b/gi, "AUTO_INCREMENT")
            .replace(/\bWITHOUT\s+ROWID\b/gi, "")
            .replace(/\)\s*STRICT\s*;/gi, ");")
        : sqlSource;
    const convertedDbml = importer.import(normalizedSql, importFormat);
    return this.importDbml(convertedDbml, dialect);
  }
}
