import { appendViews } from "../views";
import {
  escapeQuotes,
  parseDefault,
  uniqueConstraintClause,
  resolveForeignKey,
} from "./shared";

import { dbToTypes } from "../../data/datatypes";
import { DB } from "../../data/constants";

function parseType(field) {
  let res = field.type;
  const meta = dbToTypes[DB.MARIADB][field.type];

  if (field.type === "SET" || field.type === "ENUM") {
    res += `${field.values ? "(" + field.values.map((value) => "'" + escapeQuotes(String(value)) + "'").join(", ") + ")" : ""}`;
  }

  if (meta && (meta.isSized || meta.hasPrecision)) {
    res += `${field.size && field.size !== "" ? "(" + field.size + ")" : ""}`;
  }

  return res;
}

function formatMariaDbTableName(table) {
  return table.schema
    ? `\`${table.schema}\`.\`${table.name}\``
    : `\`${table.name}\``;
}

function tablesToMariaDB(diagram) {
  return `${diagram.tables
    .map(
      (table) =>
        `CREATE OR REPLACE TABLE ${formatMariaDbTableName(table)} (\n${table.fields
          .map(
            (field) =>
              `\t\`${field.name}\` ${parseType(field)}${field.unsigned ? " UNSIGNED" : ""}${field.notNull ? " NOT NULL" : ""}${
                field.increment ? " AUTO_INCREMENT" : ""
              }${field.unique ? " UNIQUE" : ""}${
                field.default !== ""
                  ? ` DEFAULT ${parseDefault(field, diagram.database)}`
                  : ""
              }${
                field.check === "" ||
                !dbToTypes[diagram.database][field.type]?.hasCheck
                  ? ""
                  : ` CHECK(${field.check})`
              }${field.comment ? ` COMMENT '${escapeQuotes(field.comment)}'` : ""}`,
          )
          .join(",\n")}${
          table.fields.filter((f) => f.primary).length > 0
            ? `,\n\tPRIMARY KEY(${table.fields
                .filter((f) => f.primary)
                .map((f) => `\`${f.name}\``)
                .join(", ")})`
            : ""
        }${uniqueConstraintClause(table, (s) => `\`${s}\``)}\n)${table.options?.systemVersioning ? " WITH SYSTEM VERSIONING" : ""}${table.comment ? ` COMMENT='${escapeQuotes(table.comment)}'` : ""};${`\n${table.indices
          .map(
            (i) =>
              `\nCREATE ${i.unique ? "UNIQUE " : ""}INDEX \`${
                i.name
              }\`\nON ${formatMariaDbTableName(table)} (${i.fields
                .map((f) => `\`${f}\``)
                .join(", ")});`,
          )
          .join("")}`}`,
    )
    .join("\n")}\n${diagram.references
    .map((r) => {
      const fk = resolveForeignKey(r, diagram.tables);
      if (!fk) return "";

      return `ALTER TABLE ${formatMariaDbTableName(fk.fkTable)}\nADD FOREIGN KEY(${fk.fkColumns
        .map((c) => `\`${c}\``)
        .join(
          ", ",
        )}) REFERENCES ${formatMariaDbTableName(fk.refTable)}(${fk.refColumns
        .map((c) => `\`${c}\``)
        .join(
          ", ",
        )})\nON UPDATE ${r.updateConstraint.toUpperCase()} ON DELETE ${r.deleteConstraint.toUpperCase()};`;
    })
    .filter(Boolean)
    .join("\n")}`;
}

export function toMariaDB(diagram) {
  return appendViews(tablesToMariaDB(diagram), diagram);
}
