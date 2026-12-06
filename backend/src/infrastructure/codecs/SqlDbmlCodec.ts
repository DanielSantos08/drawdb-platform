import { Parser, importer } from "@dbml/core";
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
import {
  defaultSqlDialectRegistry,
  type SqlDialectRegistry,
} from "../dialects/SqlDialectRegistry.js";

function escapeIdentifier(name: string): string {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)
    ? name
    : `"${name.replace(/"/g, '""')}"`;
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/'/g, "\\'");
}

function formatDbmlTableRef(table: Pick<DiagramTable, "name" | "schema">): string {
  return table.schema?.trim()
    ? `${escapeIdentifier(table.schema.trim())}.${escapeIdentifier(table.name)}`
    : escapeIdentifier(table.name);
}

/**
 * Clean Codec adapter implementing bidirectional conversion between
 * DiagramDocument and DBML / SQL DDL (via SqlDialectRegistry) / Mermaid ERD.
 */
export class SqlDbmlCodec implements ISchemaCodec {
  constructor(
    private readonly dialectRegistry: SqlDialectRegistry = defaultSqlDialectRegistry,
  ) {}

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

      lines.push(`Table ${formatDbmlTableRef(table)} {`);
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
        `Ref${refName}: ${formatDbmlTableRef(startTable)}.${startSpec} ${operator} ${formatDbmlTableRef(endTable)}.${endSpec}${actionSuffix}`,
      );
    }

    return lines.join("\n").trim();
  }

  exportSql(
    document: DiagramDocument,
    dialectOverride?: DatabaseDialect,
  ): string {
    const targetDialect = dialectOverride ?? document.database;
    const adapter = this.dialectRegistry.get(targetDialect);
    return adapter.exportSql(document);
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
    const doc = createEmptyDiagramDocument(targetDialect);
    const schemas = databaseAst.schemas ?? [];
    if (schemas.length === 0) return doc;

    const tableByName = new Map<string, DiagramTable>();

    for (const schema of schemas) {
      const schemaName =
        schema.name && schema.name.toLowerCase() !== "public"
          ? schema.name
          : undefined;

      for (const enumAst of schema.enums ?? []) {
        doc.enums.push({
          id: nanoid(10),
          name: enumAst.name,
          values: (enumAst.values ?? []).map((v: { name: string }) => v.name),
        });
      }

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
            const rawTypeName = String(
              fAst.type?.type_name ?? "VARCHAR",
            ).toUpperCase();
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
          ...(schemaName ? { schema: schemaName } : {}),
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
        if (schemaName) {
          tableByName.set(
            `${schemaName.toLowerCase()}.${table.name.toLowerCase()}`,
            table,
          );
        }
      }
    }

    const isManyRel = (rel?: string) => Boolean(rel && rel.includes("*"));
    const isOptionalOneRel = (rel?: string) => rel === "0..1";

    for (const schema of schemas) {
      for (const refAst of schema.refs ?? []) {
        const endpoints = refAst.endpoints ?? [];
        if (endpoints.length < 2) continue;
        const ep0 = endpoints[0]!;
        const ep1 = endpoints[1]!;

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

        const startTable =
          tableByName.get(String(epStart.tableName).toLowerCase()) ??
          (epStart.schemaName
            ? tableByName.get(
                `${String(epStart.schemaName).toLowerCase()}.${String(epStart.tableName).toLowerCase()}`,
              )
            : undefined);
        const endTable =
          tableByName.get(String(epEnd.tableName).toLowerCase()) ??
          (epEnd.schemaName
            ? tableByName.get(
                `${String(epEnd.schemaName).toLowerCase()}.${String(epEnd.tableName).toLowerCase()}`,
              )
            : undefined);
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
    }

    return arrangeDiagramTables(doc);
  }

  importSql(
    sqlSource: string,
    dialect: DatabaseDialect = "postgresql",
  ): DiagramDocument {
    const adapter = this.dialectRegistry.get(dialect);
    const prep = adapter.preprocessImportSql(sqlSource);
    if (!prep.sanitizedSql.trim()) {
      const empty = createEmptyDiagramDocument(dialect);
      return adapter.hydrateImportedDocument(empty, prep);
    }
    const convertedDbml = importer.import(
      prep.sanitizedSql,
      prep.dbmlImportFormat,
    );
    const doc = this.importDbml(convertedDbml, dialect);
    return adapter.hydrateImportedDocument(doc, prep);
  }
}
