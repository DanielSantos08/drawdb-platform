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

  if (field.type === "SET" || field.type === "ENUM") {
    res += `${field.values ? "(" + field.values.map((value) => "'" + escapeQuotes(String(value)) + "'").join(", ") + ")" : ""}`;
  }

  if (
    dbToTypes[DB.MYSQL][field.type].isSized ||
    dbToTypes[DB.MYSQL][field.type].hasPrecision
  ) {
    res += `${field.size && field.size !== "" ? "(" + field.size + ")" : ""}`;
  }

  return res;
}

function tablesToMySQL(diagram) {
  return `${diagram.tables
    .map(
      (table) =>
        `CREATE TABLE IF NOT EXISTS \`${table.name}\` (\n${table.fields
          .map(
            (field) =>
              `\t\`${field.name}\` ${parseType(field)}${
                dbToTypes[DB.MYSQL][field.type]?.signed && field.unsigned
                  ? " UNSIGNED"
                  : ""
              }${field.notNull ? " NOT NULL" : ""}${
                field.increment ? " AUTO_INCREMENT" : ""
              }${field.unique ? " UNIQUE" : ""}${
                field.default !== ""
                  ? ` DEFAULT ${parseDefault(field, diagram.database)}`
                  : ""
              }${
                field.check === "" ||
                !dbToTypes[diagram.database][field.type].hasCheck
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
        }${uniqueConstraintClause(table, (s) => `\`${s}\``)}\n)${table.comment ? ` COMMENT='${escapeQuotes(table.comment)}'` : ""};\n${`\n${table.indices
          .map(
            (i) =>
              `\nCREATE ${i.unique ? "UNIQUE " : ""}INDEX \`${
                i.name
              }\`\nON \`${table.name}\` (${i.fields
                .map((f) => `\`${f}\``)
                .join(", ")});`,
          )
          .join("")}`}`,
    )
    .join("\n")}\n${diagram.references
    .map((r) => {
      const fk = resolveForeignKey(r, diagram.tables);
      if (!fk) return "";
      const ref = (t) =>
        t.schema ? `\`${t.schema}\`.\`${t.name}\`` : `\`${t.name}\``;

      return `ALTER TABLE ${ref(fk.fkTable)}\nADD FOREIGN KEY(${fk.fkColumns
        .map((c) => `\`${c}\``)
        .join(", ")}) REFERENCES ${ref(fk.refTable)}(${fk.refColumns
        .map((c) => `\`${c}\``)
        .join(
          ", ",
        )})\nON UPDATE ${r.updateConstraint.toUpperCase()} ON DELETE ${r.deleteConstraint.toUpperCase()};`;
    })
    .filter(Boolean)
    .join("\n")}`;
}

export function toMySQL(diagram) {
  return appendViews(tablesToMySQL(diagram), diagram);
}
