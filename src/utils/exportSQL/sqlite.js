import { appendViews } from "../views";
import {
  exportFieldComment,
  getInlineFK,
  parseDefault,
  uniqueConstraintClause,
} from "./shared";

import { dbToTypes } from "../../data/datatypes";

function tablesToSqlite(diagram) {
  return diagram.tables
    .map((table) => {
      const inlineFK = getInlineFK(table, diagram);
      const pkFields = table.fields.filter((f) => f.primary);
      const hasInlineAutoIncPk =
        pkFields.length === 1 && Boolean(pkFields[0].increment);
      const tableOptions = [
        table.options?.withoutRowId ? "WITHOUT ROWID" : "",
        table.options?.strict ? "STRICT" : "",
      ]
        .filter(Boolean)
        .join(", ");

      return `${
        table.comment === "" ? "" : `/* ${table.comment} */\n`
      }CREATE TABLE IF NOT EXISTS "${table.name}" (\n${table.fields
        .map((field) => {
          const isInlineAutoInc = hasInlineAutoIncPk && field.primary;
          const fieldType = isInlineAutoInc ? "INTEGER" : field.type;
          return `${exportFieldComment(field.comment)}\t"${
            field.name
          }" ${fieldType}${
            isInlineAutoInc ? " PRIMARY KEY AUTOINCREMENT" : ""
          }${field.notNull && !isInlineAutoInc ? " NOT NULL" : ""}${
            field.unique && !isInlineAutoInc ? " UNIQUE" : ""
          }${
            field.default !== ""
              ? ` DEFAULT ${parseDefault(field, diagram.database)}`
              : ""
          }${
            field.check === "" ||
            !dbToTypes[diagram.database][field.type]?.hasCheck
              ? ""
              : ` CHECK(${field.check})`
          }`;
        })
        .join(",\n")}${
        pkFields.length > 0 && !hasInlineAutoIncPk
          ? `,\n\tPRIMARY KEY(${pkFields.map((f) => `"${f.name}"`).join(", ")})`
          : ""
      }${inlineFK !== "" ? ",\n" : ""}${inlineFK}${uniqueConstraintClause(table, (s) => `"${s}"`)}\n)${tableOptions ? ` ${tableOptions}` : ""};\n${table.indices
        .map(
          (i) =>
            `\nCREATE ${i.unique ? "UNIQUE " : ""}INDEX IF NOT EXISTS "${
              i.name
            }"\nON "${table.name}" (${i.fields
              .map((f) => `"${f}"`)
              .join(", ")});`,
        )
        .join("\n")}`;
    })
    .join("\n");
}

export function toSqlite(diagram) {
  return appendViews(tablesToSqlite(diagram), diagram);
}
