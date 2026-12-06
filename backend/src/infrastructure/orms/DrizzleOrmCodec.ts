import type {
  DatabaseDialect,
  DiagramDocument,
  TableField,
} from "../../domain/entities/diagram.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toCamelCase, type IOrmCodec } from "./types.js";

type DrizzleFlavor = "pg" | "mysql" | "sqlite";

function resolveDrizzleFlavor(dialect: DatabaseDialect): DrizzleFlavor {
  if (dialect === "mysql" || dialect === "mariadb") return "mysql";
  if (dialect === "sqlite") return "sqlite";
  return "pg";
}

function mapDrizzleColumn(
  field: TableField,
  flavor: DrizzleFlavor,
  imports: Set<string>,
): string {
  const upper = (field.type || "VARCHAR").trim().toUpperCase();
  let expr = "";

  if (flavor === "pg") {
    if (["SERIAL"].includes(upper)) {
      imports.add("serial");
      expr = `serial("${field.name}")`;
    } else if (["BIGSERIAL"].includes(upper)) {
      imports.add("bigserial");
      expr = `bigserial("${field.name}", { mode: "number" })`;
    } else if (["INT", "INTEGER", "INT4", "SMALLINT", "MEDIUMINT"].includes(upper)) {
      imports.add("integer");
      expr = `integer("${field.name}")`;
    } else if (["BIGINT", "INT8"].includes(upper)) {
      imports.add("bigint");
      expr = `bigint("${field.name}", { mode: "number" })`;
    } else if (["DECIMAL", "NUMERIC", "MONEY"].includes(upper)) {
      imports.add("numeric");
      expr = `numeric("${field.name}")`;
    } else if (["FLOAT", "DOUBLE", "REAL"].includes(upper)) {
      imports.add("doublePrecision");
      expr = `doublePrecision("${field.name}")`;
    } else if (["BOOL", "BOOLEAN"].includes(upper)) {
      imports.add("boolean");
      expr = `boolean("${field.name}")`;
    } else if (["UUID"].includes(upper)) {
      imports.add("uuid");
      expr = `uuid("${field.name}")`;
    } else if (["TIMESTAMPTZ", "TIMESTAMP"].includes(upper)) {
      imports.add("timestamp");
      expr =
        upper === "TIMESTAMPTZ"
          ? `timestamp("${field.name}", { withTimezone: true })`
          : `timestamp("${field.name}")`;
    } else if (["JSON", "JSONB"].includes(upper)) {
      const fn = upper === "JSONB" ? "jsonb" : "json";
      imports.add(fn);
      expr = `${fn}("${field.name}")`;
    } else if (["VARCHAR"].includes(upper) && field.size) {
      imports.add("varchar");
      expr = `varchar("${field.name}", { length: ${field.size} })`;
    } else {
      imports.add("text");
      expr = `text("${field.name}")`;
    }
  } else if (flavor === "mysql") {
    if (["INT", "INTEGER", "MEDIUMINT", "SMALLINT", "TINYINT"].includes(upper)) {
      imports.add("int");
      expr = `int("${field.name}")`;
    } else if (["BIGINT"].includes(upper)) {
      imports.add("bigint");
      expr = `bigint("${field.name}", { mode: "number" })`;
    } else if (["DECIMAL", "NUMERIC"].includes(upper)) {
      imports.add("decimal");
      expr = `decimal("${field.name}")`;
    } else if (["BOOL", "BOOLEAN"].includes(upper)) {
      imports.add("boolean");
      expr = `boolean("${field.name}")`;
    } else if (["TIMESTAMP", "DATETIME"].includes(upper)) {
      const fn = upper === "DATETIME" ? "datetime" : "timestamp";
      imports.add(fn);
      expr = `${fn}("${field.name}")`;
    } else if (["JSON"].includes(upper)) {
      imports.add("json");
      expr = `json("${field.name}")`;
    } else if (["VARCHAR", "UUID", "INET4", "INET6"].includes(upper)) {
      imports.add("varchar");
      const len =
        upper === "UUID"
          ? 36
          : upper === "INET4"
            ? 15
            : upper === "INET6"
              ? 39
              : field.size || 255;
      expr = `varchar("${field.name}", { length: ${len} })`;
    } else {
      imports.add("text");
      expr = `text("${field.name}")`;
    }
  } else {
    // sqlite
    if (["INT", "INTEGER", "BIGINT", "SMALLINT", "BOOLEAN", "BOOL"].includes(upper)) {
      imports.add("integer");
      expr = `integer("${field.name}")`;
    } else if (["REAL", "FLOAT", "DOUBLE", "DECIMAL", "NUMERIC"].includes(upper)) {
      imports.add("real");
      expr = `real("${field.name}")`;
    } else if (["BLOB"].includes(upper)) {
      imports.add("blob");
      expr = `blob("${field.name}")`;
    } else {
      imports.add("text");
      expr = `text("${field.name}")`;
    }
  }

  return expr;
}

export class DrizzleOrmCodec implements IOrmCodec {
  readonly format = "drizzle" as const;
  readonly displayName = "Drizzle ORM (TypeScript)";
  readonly fileExtension = "ts";
  readonly defaultFileName = "schema.drizzle.ts";

  exportOrm(doc: DiagramDocument): string {
    const flavor = resolveDrizzleFlavor(doc.database);
    const pkg =
      flavor === "pg"
        ? "drizzle-orm/pg-core"
        : flavor === "mysql"
          ? "drizzle-orm/mysql-core"
          : "drizzle-orm/sqlite-core";
    const tableFn =
      flavor === "pg"
        ? "pgTable"
        : flavor === "mysql"
          ? "mysqlTable"
          : "sqliteTable";

    const imports = new Set<string>([tableFn]);
    const bodyLines: string[] = [];
    const allFks = resolveAllForeignKeys(doc);

    if (flavor === "pg" && (doc.enums?.length ?? 0) > 0) {
      imports.add("pgEnum");
      for (const e of doc.enums ?? []) {
        if (!e.name?.trim() || !e.values?.length) continue;
        bodyLines.push(
          `export const ${toCamelCase(e.name)}Enum = pgEnum("${e.name}", [${e.values.map((v) => `"${v}"`).join(", ")}]);`,
        );
      }
      if (bodyLines.length > 0) bodyLines.push("");
    }

    for (const table of doc.tables) {
      const varName = toCamelCase(table.name);
      const pkFields = table.fields.filter((f) => f.primary);
      const isCompositePk = pkFields.length > 1;
      const outgoingFks = allFks.filter((fk) => fk.fkTable.id === table.id);

      const colDefs: string[] = [];
      for (const field of table.fields) {
        let chain = mapDrizzleColumn(field, flavor, imports);
        if (field.primary && !isCompositePk) {
          chain +=
            field.increment && flavor === "sqlite"
              ? ".primaryKey({ autoIncrement: true })"
              : ".primaryKey()";
        }
        if (field.increment && flavor === "mysql") {
          chain += ".autoincrement()";
        }
        if (field.notNull && !field.primary) chain += ".notNull()";
        if (field.unique && !field.primary) chain += ".unique()";
        colDefs.push(`    ${toCamelCase(field.name)}: ${chain},`);
      }

      const extraConstraints: string[] = [];
      if (isCompositePk) {
        imports.add("primaryKey");
        extraConstraints.push(
          `    primaryKey({ columns: [${pkFields.map((f) => `table.${toCamelCase(f.name)}`).join(", ")}] }),`,
        );
      }

      for (const fk of outgoingFks) {
        imports.add("foreignKey");
        const refVar = toCamelCase(fk.refTable.name);
        const fkColsExpr = fk.fkColumns
          .map((c) => `table.${toCamelCase(c)}`)
          .join(", ");
        const refColsExpr = fk.refColumns
          .map((c) => `${refVar}.${toCamelCase(c)}`)
          .join(", ");
        let fkChain = `foreignKey({\n      columns: [${fkColsExpr}],\n      foreignColumns: [${refColsExpr}],\n      name: "${fk.relationship.name}",\n    })`;
        if (
          fk.relationship.deleteConstraint &&
          fk.relationship.deleteConstraint !== "No action"
        ) {
          fkChain += `.onDelete("${fk.relationship.deleteConstraint.toLowerCase()}")`;
        }
        if (
          fk.relationship.updateConstraint &&
          fk.relationship.updateConstraint !== "No action"
        ) {
          fkChain += `.onUpdate("${fk.relationship.updateConstraint.toLowerCase()}")`;
        }
        extraConstraints.push(`    ${fkChain},`);
      }

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const fn = idx.unique ? "uniqueIndex" : "index";
        imports.add(fn);
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        extraConstraints.push(
          `    ${fn}("${idxName}").on(${idx.fields.map((c) => `table.${toCamelCase(c)}`).join(", ")}),`,
        );
      }

      if (extraConstraints.length > 0) {
        bodyLines.push(`export const ${varName} = ${tableFn}(`);
        bodyLines.push(`  "${table.name}",`);
        bodyLines.push("  {");
        bodyLines.push(...colDefs);
        bodyLines.push("  },");
        bodyLines.push("  (table) => [");
        bodyLines.push(...extraConstraints);
        bodyLines.push("  ],");
        bodyLines.push(");");
      } else {
        bodyLines.push(`export const ${varName} = ${tableFn}("${table.name}", {`);
        bodyLines.push(...colDefs);
        bodyLines.push("});");
      }
      bodyLines.push("");
    }

    const importLine = `import {\n  ${Array.from(imports).sort().join(",\n  ")},\n} from "${pkg}";\n`;
    return `${importLine}\n${bodyLines.join("\n").trim()}\n`;
  }
}
