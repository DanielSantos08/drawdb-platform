import type {
  DatabaseDialect,
  DiagramDocument,
  TableField,
} from "../../domain/entities/diagram.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toCamelCase, toPascalCase, type IOrmCodec } from "./types.js";

function mapPrismaProvider(dialect: DatabaseDialect): string {
  switch (dialect) {
    case "mysql":
    case "mariadb":
      return "mysql";
    case "sqlite":
      return "sqlite";
    case "transactsql":
      return "sqlserver";
    case "postgresql":
    case "oraclesql":
    case "generic":
    default:
      return "postgresql";
  }
}

function mapPrismaFieldType(
  field: TableField,
  enumNames: Set<string>,
): { prismaType: string; nativeAttr?: string } {
  const raw = (field.type || "VARCHAR").trim().toUpperCase();
  if (enumNames.has(field.type.toLowerCase())) {
    return { prismaType: toPascalCase(field.type) };
  }
  if (["VECTOR", "HALFVEC", "SPARSEVEC", "GEOGRAPHY", "GEOMETRY", "LTREE"].includes(raw)) {
    const dim = field.size ? `(${field.size})` : "";
    return { prismaType: `Unsupported("${raw.toLowerCase()}${dim}")` };
  }
  if (["INT", "INTEGER", "INT4", "SERIAL", "SMALLINT", "TINYINT", "MEDIUMINT"].includes(raw)) {
    return { prismaType: "Int" };
  }
  if (["BIGINT", "INT8", "BIGSERIAL"].includes(raw)) {
    return { prismaType: "BigInt" };
  }
  if (["DECIMAL", "NUMERIC", "MONEY", "NUMBER"].includes(raw)) {
    return { prismaType: "Decimal" };
  }
  if (["FLOAT", "DOUBLE", "REAL", "DOUBLE PRECISION"].includes(raw)) {
    return { prismaType: "Float" };
  }
  if (["BOOL", "BOOLEAN", "BIT"].includes(raw)) {
    return { prismaType: "Boolean" };
  }
  if (["TIMESTAMP", "TIMESTAMPTZ", "DATETIME", "DATETIME2", "DATETIMEOFFSET", "DATE"].includes(raw)) {
    return { prismaType: "DateTime" };
  }
  if (["JSON", "JSONB"].includes(raw)) {
    return { prismaType: "Json" };
  }
  if (["BYTEA", "BLOB", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB", "BINARY", "VARBINARY", "RAW"].includes(raw)) {
    return { prismaType: "Bytes" };
  }
  if (["UUID", "UNIQUEIDENTIFIER"].includes(raw)) {
    return { prismaType: "String", nativeAttr: "@db.Uuid" };
  }
  return { prismaType: "String" };
}

function mapPrismaAction(action?: string): string | null {
  switch (String(action ?? "").toLowerCase()) {
    case "cascade":
      return "Cascade";
    case "restrict":
      return "Restrict";
    case "set null":
      return "SetNull";
    case "set default":
      return "SetDefault";
    default:
      return null;
  }
}

export class PrismaOrmCodec implements IOrmCodec {
  readonly format = "prisma" as const;
  readonly displayName = "Prisma Schema";
  readonly fileExtension = "prisma";
  readonly defaultFileName = "schema.prisma";

  exportOrm(doc: DiagramDocument): string {
    const lines: string[] = [];
    const provider = mapPrismaProvider(doc.database);
    const schemas = Array.from(
      new Set(doc.tables.map((t) => t.schema?.trim()).filter(Boolean)),
    );

    lines.push("generator client {");
    lines.push('  provider = "prisma-client-js"');
    lines.push("}");
    lines.push("");
    lines.push("datasource db {");
    lines.push(`  provider = "${provider}"`);
    lines.push('  url      = env("DATABASE_URL")');
    if (schemas.length > 0 && provider === "postgresql") {
      lines.push(
        `  schemas  = [${Array.from(new Set(["public", ...schemas])).map((s) => `"${s}"`).join(", ")}]`,
      );
    }
    lines.push("}");

    const enumNames = new Set((doc.enums ?? []).map((e) => e.name.toLowerCase()));
    for (const e of doc.enums ?? []) {
      if (!e.name?.trim() || !e.values?.length) continue;
      lines.push("");
      lines.push(`enum ${toPascalCase(e.name)} {`);
      for (const v of e.values) {
        lines.push(`  ${v.replace(/[^a-zA-Z0-9_]/g, "_")}`);
      }
      lines.push("}");
    }

    const allFks = resolveAllForeignKeys(doc);

    for (const table of doc.tables) {
      const modelName = toPascalCase(table.name);
      const pkFields = table.fields.filter((f) => f.primary);
      const isCompositePk = pkFields.length > 1;

      lines.push("");
      lines.push(`model ${modelName} {`);

      for (const field of table.fields) {
        const { prismaType, nativeAttr } = mapPrismaFieldType(field, enumNames);
        const typeSuffix = field.isArray
          ? "[]"
          : !field.notNull && !field.primary
            ? "?"
            : "";
        const attrs: string[] = [];
        if (field.primary && !isCompositePk) attrs.push("@id");
        if (field.unique && !field.primary) attrs.push("@unique");
        if (field.increment && !isCompositePk) {
          attrs.push("@default(autoincrement())");
        } else if (field.default?.trim()) {
          const defLower = field.default.trim().toLowerCase();
          if (defLower === "now()" || defLower === "current_timestamp") {
            attrs.push("@default(now())");
          } else if (defLower === "uuid()" || defLower === "gen_random_uuid()") {
            attrs.push("@default(uuid())");
          } else if (/^-?\d+(\.\d+)?$/.test(field.default.trim()) || /^(true|false)$/i.test(field.default.trim())) {
            attrs.push(`@default(${field.default.trim().toLowerCase()})`);
          } else {
            const stripped = field.default.trim().replace(/^'|'$/g, "");
            attrs.push(`@default("${stripped.replace(/"/g, '\\"')}")`);
          }
        }
        if (nativeAttr && provider === "postgresql") attrs.push(nativeAttr);

        const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
        lines.push(`  ${field.name} ${prismaType}${typeSuffix}${attrStr}`);
      }

      // Outgoing foreign keys on this model
      const outgoing = allFks.filter((fk) => fk.fkTable.id === table.id);
      const usedRelNames = new Set(table.fields.map((f) => f.name));
      for (const fk of outgoing) {
        const refModel = toPascalCase(fk.refTable.name);
        let relField = toCamelCase(fk.refTable.name);
        if (usedRelNames.has(relField)) relField = `${relField}Ref`;
        usedRelNames.add(relField);

        const relArgs: string[] = [
          `fields: [${fk.fkColumns.join(", ")}]`,
          `references: [${fk.refColumns.join(", ")}]`,
        ];
        const onDelete = mapPrismaAction(fk.relationship.deleteConstraint);
        const onUpdate = mapPrismaAction(fk.relationship.updateConstraint);
        if (onDelete) relArgs.push(`onDelete: ${onDelete}`);
        if (onUpdate) relArgs.push(`onUpdate: ${onUpdate}`);

        const nullable = fk.fkColumns.some((colName) => {
          const f = table.fields.find((x) => x.name === colName);
          return f && !f.notNull && !f.primary;
        });

        lines.push(
          `  ${relField} ${refModel}${nullable ? "?" : ""} @relation(${relArgs.join(", ")})`,
        );
      }

      // Back-relations for incoming FKs
      const incoming = allFks.filter((fk) => fk.refTable.id === table.id);
      for (const fk of incoming) {
        const childModel = toPascalCase(fk.fkTable.name);
        let backField = toCamelCase(fk.fkTable.name);
        if (usedRelNames.has(backField)) backField = `${backField}Items`;
        usedRelNames.add(backField);
        const suffix = fk.relationship.cardinality === "one_to_one" ? "?" : "[]";
        lines.push(`  ${backField} ${childModel}${suffix}`);
      }

      // Block-level attributes: composite @@id, @@unique, @@index, @@map, @@schema
      const blockAttrs: string[] = [];
      if (isCompositePk) {
        blockAttrs.push(`  @@id([${pkFields.map((f) => f.name).join(", ")}])`);
      }
      for (const uc of table.uniqueConstraints ?? []) {
        if (uc.fields?.length) {
          blockAttrs.push(`  @@unique([${uc.fields.join(", ")}])`);
        }
      }
      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const directive = idx.unique ? "@@unique" : "@@index";
        blockAttrs.push(`  ${directive}([${idx.fields.join(", ")}])`);
      }
      if (table.name !== modelName) {
        blockAttrs.push(`  @@map("${table.name}")`);
      }
      if (table.schema?.trim() && provider === "postgresql") {
        blockAttrs.push(`  @@schema("${table.schema.trim()}")`);
      }

      if (blockAttrs.length > 0) {
        lines.push("");
        lines.push(...blockAttrs);
      }

      lines.push("}");
    }

    return lines.join("\n").trim() + "\n";
  }
}
