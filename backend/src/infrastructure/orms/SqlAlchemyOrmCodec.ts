import type {
  DiagramDocument,
  TableField,
} from "../../domain/entities/diagram.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toPascalCase, toSafeSnake, type IOrmCodec } from "./types.js";

function mapSqlAlchemyType(field: TableField): {
  pyType: string;
  saType: string;
  saImports: string[];
} {
  const upper = (field.type || "VARCHAR").trim().toUpperCase();
  if (["INT", "INTEGER", "INT4", "SERIAL", "SMALLINT", "TINYINT"].includes(upper)) {
    return { pyType: "int", saType: "Integer", saImports: ["Integer"] };
  }
  if (["BIGINT", "INT8", "BIGSERIAL"].includes(upper)) {
    return { pyType: "int", saType: "BigInteger", saImports: ["BigInteger"] };
  }
  if (["DECIMAL", "NUMERIC", "MONEY", "NUMBER"].includes(upper)) {
    const args = field.size ? `(${field.size})` : "";
    return { pyType: "float", saType: `Numeric${args}`, saImports: ["Numeric"] };
  }
  if (["FLOAT", "DOUBLE", "REAL"].includes(upper)) {
    return { pyType: "float", saType: "Float", saImports: ["Float"] };
  }
  if (["BOOL", "BOOLEAN"].includes(upper)) {
    return { pyType: "bool", saType: "Boolean", saImports: ["Boolean"] };
  }
  if (["TIMESTAMP", "TIMESTAMPTZ", "DATETIME", "DATETIMEOFFSET"].includes(upper)) {
    return {
      pyType: "datetime",
      saType: upper === "TIMESTAMPTZ" ? "DateTime(timezone=True)" : "DateTime",
      saImports: ["DateTime"],
    };
  }
  if (["DATE"].includes(upper)) {
    return { pyType: "date", saType: "Date", saImports: ["Date"] };
  }
  if (["JSON", "JSONB"].includes(upper)) {
    return { pyType: "dict", saType: "JSON", saImports: ["JSON"] };
  }
  if (["TEXT", "LONGTEXT", "MEDIUMTEXT", "CLOB"].includes(upper)) {
    return { pyType: "str", saType: "Text", saImports: ["Text"] };
  }
  if (["BYTEA", "BLOB", "VARBINARY"].includes(upper)) {
    return { pyType: "bytes", saType: "LargeBinary", saImports: ["LargeBinary"] };
  }
  const len = field.size && /^\d+$/.test(String(field.size)) ? `(${field.size})` : "";
  return { pyType: "str", saType: `String${len}`, saImports: ["String"] };
}

export class SqlAlchemyOrmCodec implements IOrmCodec {
  readonly format = "sqlalchemy" as const;
  readonly displayName = "SQLAlchemy 2.0 (Python)";
  readonly fileExtension = "py";
  readonly defaultFileName = "models.sqlalchemy.py";

  exportOrm(doc: DiagramDocument): string {
    const saImports = new Set<string>(["ForeignKeyConstraint", "Index"]);
    let needsDatetime = false;
    let needsDate = false;
    let needsOptional = false;

    const allFks = resolveAllForeignKeys(doc);
    const modelBlocks: string[] = [];

    for (const table of doc.tables) {
      const className = toPascalCase(table.name);
      const lines: string[] = [`class ${className}(Base):`];
      lines.push(`    __tablename__ = "${table.name}"`);

      const tableArgs: string[] = [];
      const outgoing = allFks.filter((fk) => fk.fkTable.id === table.id);
      for (const fk of outgoing) {
        const refPrefix = fk.refTable.schema
          ? `${fk.refTable.schema}.${fk.refTable.name}`
          : fk.refTable.name;
        const localCols = fk.fkColumns.map((c) => `"${c}"`).join(", ");
        const refCols = fk.refColumns
          .map((c) => `"${refPrefix}.${c}"`)
          .join(", ");
        const extraOpts: string[] = [];
        if (fk.relationship.name) extraOpts.push(`name="${fk.relationship.name}"`);
        if (
          fk.relationship.deleteConstraint &&
          fk.relationship.deleteConstraint !== "No action"
        ) {
          extraOpts.push(
            `ondelete="${fk.relationship.deleteConstraint.toUpperCase()}"`,
          );
        }
        const optSuffix = extraOpts.length > 0 ? `, ${extraOpts.join(", ")}` : "";
        tableArgs.push(
          `        ForeignKeyConstraint([${localCols}], [${refCols}]${optSuffix}),`,
        );
      }

      for (const idx of table.indices ?? []) {
        if (!idx.fields?.length) continue;
        const idxName =
          idx.name?.trim() || `${table.name}_${idx.fields.join("_")}_idx`;
        const cols = idx.fields.map((c) => `"${c}"`).join(", ");
        tableArgs.push(
          `        Index("${idxName}", ${cols}${idx.unique ? ", unique=True" : ""}),`,
        );
      }

      if (table.schema?.trim()) {
        tableArgs.push(`        {"schema": "${table.schema.trim()}"},`);
      }

      if (tableArgs.length > 0) {
        lines.push("    __table_args__ = (");
        lines.push(...tableArgs);
        lines.push("    )");
      }
      lines.push("");

      for (const field of table.fields) {
        const mapped = mapSqlAlchemyType(field);
        for (const imp of mapped.saImports) saImports.add(imp);
        if (mapped.pyType === "datetime") needsDatetime = true;
        if (mapped.pyType === "date") needsDate = true;

        const isNullable = !field.notNull && !field.primary;
        if (isNullable) needsOptional = true;

        const pyAnnotation = isNullable
          ? `Optional[${mapped.pyType}]`
          : mapped.pyType;
        const colOpts: string[] = [mapped.saType];
        if (field.primary) colOpts.push("primary_key=True");
        if (field.increment) colOpts.push("autoincrement=True");
        if (field.unique && !field.primary) colOpts.push("unique=True");
        colOpts.push(`nullable=${isNullable ? "True" : "False"}`);

        lines.push(
          `    ${toSafeSnake(field.name)}: Mapped[${pyAnnotation}] = mapped_column(${colOpts.join(", ")})`,
        );
      }

      modelBlocks.push(lines.join("\n"));
    }

    const headerLines: string[] = [];
    if (needsDatetime || needsDate) {
      const dtImports = [
        ...(needsDate ? ["date"] : []),
        ...(needsDatetime ? ["datetime"] : []),
      ];
      headerLines.push(`from datetime import ${dtImports.join(", ")}`);
    }
    if (needsOptional) {
      headerLines.push("from typing import Optional");
    }
    headerLines.push(
      `from sqlalchemy import ${Array.from(saImports).sort().join(", ")}`,
    );
    headerLines.push(
      "from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column",
    );
    headerLines.push("");
    headerLines.push("");
    headerLines.push("class Base(DeclarativeBase):");
    headerLines.push("    pass");
    headerLines.push("");
    headerLines.push("");

    return `${headerLines.join("\n")}${modelBlocks.join("\n\n\n")}\n`;
  }
}
