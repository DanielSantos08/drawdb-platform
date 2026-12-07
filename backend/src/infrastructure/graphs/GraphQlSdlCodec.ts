import type {
  DiagramDocument,
  TableField,
} from "../../domain/entities/diagram.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toCamelCase, toPascalCase } from "../orms/types.js";

function mapGraphQlType(
  field: TableField,
  enumNames: Set<string>,
  usedScalars: Set<string>,
): string {
  const upper = (field.type || "VARCHAR").trim().toUpperCase();
  if (enumNames.has(field.type.toLowerCase())) {
    return toPascalCase(field.type);
  }
  if (field.primary && ["UUID", "ULID", "UNIQUEIDENTIFIER", "INT", "INTEGER", "BIGINT", "SERIAL", "BIGSERIAL"].includes(upper)) {
    return "ID";
  }
  if (["UUID", "UNIQUEIDENTIFIER"].includes(upper)) {
    usedScalars.add("UUID");
    return "UUID";
  }
  if (["INT", "INTEGER", "INT4", "SERIAL", "SMALLINT", "TINYINT", "MEDIUMINT", "BIGINT", "INT8", "BIGSERIAL"].includes(upper)) {
    return "Int";
  }
  if (["DECIMAL", "NUMERIC", "MONEY", "NUMBER", "FLOAT", "DOUBLE", "REAL"].includes(upper)) {
    return "Float";
  }
  if (["BOOL", "BOOLEAN", "BIT"].includes(upper)) {
    return "Boolean";
  }
  if (["TIMESTAMP", "TIMESTAMPTZ", "DATETIME", "DATETIME2", "DATETIMEOFFSET", "DATE"].includes(upper)) {
    usedScalars.add("DateTime");
    return "DateTime";
  }
  if (["JSON", "JSONB"].includes(upper)) {
    usedScalars.add("JSON");
    return "JSON";
  }
  if (["VECTOR", "HALFVEC", "SPARSEVEC"].includes(upper)) {
    return "[Float!]";
  }
  return "String";
}

/**
 * Generates an idiomatic GraphQL SDL schema (.graphql) from a relational ERD:
 * custom scalars, enums, object types with 1:1 / 1:N relations, Create/Update
 * input types, and root Query / Mutation definitions.
 */
export class GraphQlSdlCodec {
  exportGraphQlSdl(doc: DiagramDocument): string {
    const usedScalars = new Set<string>();
    const enumNames = new Set((doc.enums ?? []).map((e) => e.name.toLowerCase()));
    const allFks = resolveAllForeignKeys(doc);

    const blocks: string[] = [];

    for (const e of doc.enums ?? []) {
      if (!e.name?.trim() || !e.values?.length) continue;
      const vals = e.values.map((v) => `  ${v.replace(/[^a-zA-Z0-9_]/g, "_").toUpperCase()}`);
      blocks.push(`enum ${toPascalCase(e.name)} {\n${vals.join("\n")}\n}`);
    }

    const queryFields: string[] = [];
    const mutationFields: string[] = [];

    for (const table of doc.tables) {
      const typeName = toPascalCase(table.name);
      const camelName = toCamelCase(table.name);
      const typeLines: string[] = [];
      const createInputLines: string[] = [];
      const updateInputLines: string[] = [];
      const usedFieldNames = new Set<string>();

      for (const field of table.fields) {
        const gqlBase = mapGraphQlType(field, enumNames, usedScalars);
        const listWrapped = field.isArray ? `[${gqlBase}!]` : gqlBase;
        const nonNull = field.notNull || field.primary;
        const fieldName = toCamelCase(field.name);
        usedFieldNames.add(fieldName);

        const commentLine = field.comment?.trim()
          ? `  """${field.comment.trim().replace(/"""/g, '\\"\\"\\"')}"""\n`
          : "";
        typeLines.push(
          `${commentLine}  ${fieldName}: ${listWrapped}${nonNull ? "!" : ""}`,
        );

        if (!(field.primary && field.increment)) {
          const reqOnCreate = nonNull && !field.default?.trim();
          createInputLines.push(
            `  ${fieldName}: ${listWrapped}${reqOnCreate ? "!" : ""}`,
          );
          updateInputLines.push(`  ${fieldName}: ${listWrapped}`);
        }
      }

      // Outgoing FKs (many_to_one / one_to_one -> single related object)
      for (const fk of allFks.filter((f) => f.fkTable.id === table.id)) {
        const refType = toPascalCase(fk.refTable.name);
        let relName = toCamelCase(fk.refTable.name);
        if (usedFieldNames.has(relName)) relName = `${relName}Ref`;
        usedFieldNames.add(relName);
        const nullable = fk.fkColumns.some((c) => {
          const f = table.fields.find((x) => x.name === c);
          return f && !f.notNull && !f.primary;
        });
        typeLines.push(`  ${relName}: ${refType}${nullable ? "" : "!"}`);
      }

      // Incoming FKs (one_to_many -> list of child objects)
      for (const fk of allFks.filter((f) => f.refTable.id === table.id)) {
        const childType = toPascalCase(fk.fkTable.name);
        let backName = toCamelCase(fk.fkTable.name);
        if (usedFieldNames.has(backName)) backName = `${backName}List`;
        usedFieldNames.add(backName);
        const isOneToOne = fk.relationship.cardinality === "one_to_one";
        typeLines.push(
          isOneToOne
            ? `  ${backName}: ${childType}`
            : `  ${backName}: [${childType}!]!`,
        );
      }

      const tableDesc = table.comment?.trim()
        ? `"""${table.comment.trim().replace(/"""/g, '\\"\\"\\"')}"""\n`
        : "";
      blocks.push(`${tableDesc}type ${typeName} {\n${typeLines.join("\n")}\n}`);

      if (createInputLines.length > 0) {
        blocks.push(
          `input Create${typeName}Input {\n${createInputLines.join("\n")}\n}`,
        );
        blocks.push(
          `input Update${typeName}Input {\n${updateInputLines.join("\n")}\n}`,
        );
      }

      const pkFields = table.fields.filter((f) => f.primary);
      const pkArgs = pkFields
        .map((pk) => {
          const pkType = mapGraphQlType(pk, enumNames, usedScalars);
          return `${toCamelCase(pk.name)}: ${pkType}!`;
        })
        .join(", ");

      if (pkArgs) {
        queryFields.push(`  ${camelName}(${pkArgs}): ${typeName}`);
      }
      queryFields.push(
        `  ${camelName}List(limit: Int = 50, offset: Int = 0): [${typeName}!]!`,
      );

      if (createInputLines.length > 0) {
        mutationFields.push(
          `  create${typeName}(input: Create${typeName}Input!): ${typeName}!`,
        );
        if (pkArgs) {
          mutationFields.push(
            `  update${typeName}(${pkArgs}, input: Update${typeName}Input!): ${typeName}`,
          );
          mutationFields.push(`  delete${typeName}(${pkArgs}): Boolean!`);
        }
      }
    }

    if (queryFields.length > 0) {
      blocks.push(`type Query {\n${queryFields.join("\n")}\n}`);
    }
    if (mutationFields.length > 0) {
      blocks.push(`type Mutation {\n${mutationFields.join("\n")}\n}`);
    }

    const scalarLines = Array.from(usedScalars)
      .sort()
      .map((s) => `scalar ${s}`);

    const header =
      scalarLines.length > 0 ? `${scalarLines.join("\n")}\n\n` : "";
    return `${header}${blocks.join("\n\n")}\n`;
  }
}

export const defaultGraphQlSdlCodec = new GraphQlSdlCodec();
