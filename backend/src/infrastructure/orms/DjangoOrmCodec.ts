import type {
  DiagramDocument,
  TableField,
} from "../../domain/entities/diagram.js";
import { resolveAllForeignKeys } from "../dialects/BaseSqlDialectAdapter.js";
import { toPascalCase, toSafeSnake, type IOrmCodec } from "./types.js";

function mapDjangoField(field: TableField): string {
  const upper = (field.type || "VARCHAR").trim().toUpperCase();
  const opts: string[] = [];
  if (field.primary) opts.push("primary_key=True");
  if (field.unique && !field.primary) opts.push("unique=True");
  if (!field.notNull && !field.primary) {
    opts.push("null=True", "blank=True");
  }

  let fieldClass = "models.CharField";
  if (field.primary && field.increment) {
    fieldClass = ["BIGINT", "BIGSERIAL"].includes(upper)
      ? "models.BigAutoField"
      : "models.AutoField";
  } else if (["INT", "INTEGER", "INT4", "SMALLINT", "TINYINT"].includes(upper)) {
    fieldClass = "models.IntegerField";
  } else if (["BIGINT", "INT8"].includes(upper)) {
    fieldClass = "models.BigIntegerField";
  } else if (["DECIMAL", "NUMERIC", "MONEY", "NUMBER"].includes(upper)) {
    fieldClass = "models.DecimalField";
    opts.unshift("max_digits=12", "decimal_places=2");
  } else if (["FLOAT", "DOUBLE", "REAL"].includes(upper)) {
    fieldClass = "models.FloatField";
  } else if (["BOOL", "BOOLEAN"].includes(upper)) {
    fieldClass = "models.BooleanField";
  } else if (["UUID", "UNIQUEIDENTIFIER"].includes(upper)) {
    fieldClass = "models.UUIDField";
  } else if (["TIMESTAMP", "TIMESTAMPTZ", "DATETIME", "DATETIMEOFFSET"].includes(upper)) {
    fieldClass = "models.DateTimeField";
  } else if (["DATE"].includes(upper)) {
    fieldClass = "models.DateField";
  } else if (["JSON", "JSONB"].includes(upper)) {
    fieldClass = "models.JSONField";
  } else if (["TEXT", "LONGTEXT", "MEDIUMTEXT", "CLOB"].includes(upper)) {
    fieldClass = "models.TextField";
  } else if (["BYTEA", "BLOB", "VARBINARY"].includes(upper)) {
    fieldClass = "models.BinaryField";
  } else {
    const maxLen =
      field.size && /^\d+$/.test(String(field.size)) ? field.size : 255;
    opts.unshift(`max_length=${maxLen}`);
  }

  return `${fieldClass}(${opts.join(", ")})`;
}

function mapDjangoOnDelete(action?: string): string {
  switch (String(action ?? "").toLowerCase()) {
    case "cascade":
      return "models.CASCADE";
    case "set null":
      return "models.SET_NULL";
    case "restrict":
      return "models.RESTRICT";
    case "set default":
      return "models.SET_DEFAULT";
    default:
      return "models.DO_NOTHING";
  }
}

export class DjangoOrmCodec implements IOrmCodec {
  readonly format = "django" as const;
  readonly displayName = "Django Models (Python)";
  readonly fileExtension = "py";
  readonly defaultFileName = "models.django.py";

  exportOrm(doc: DiagramDocument): string {
    const allFks = resolveAllForeignKeys(doc);
    const lines: string[] = ["from django.db import models", ""];

    for (const table of doc.tables) {
      const className = toPascalCase(table.name);
      const outgoing = allFks.filter((fk) => fk.fkTable.id === table.id);
      const singleFkByCol = new Map(
        outgoing
          .filter((fk) => fk.fkColumns.length === 1)
          .map((fk) => [fk.fkColumns[0]!.toLowerCase(), fk]),
      );
      const compositeFks = outgoing.filter((fk) => fk.fkColumns.length > 1);
      const pkFields = table.fields.filter((f) => f.primary);

      lines.push("");
      lines.push(`class ${className}(models.Model):`);

      for (const field of table.fields) {
        const singleFk = singleFkByCol.get(field.name.toLowerCase());
        if (singleFk) {
          const refModel = toPascalCase(singleFk.refTable.name);
          const relClass =
            singleFk.relationship.cardinality === "one_to_one"
              ? "models.OneToOneField"
              : "models.ForeignKey";
          const fieldAttr = toSafeSnake(field.name.replace(/_id$/i, "") || field.name);
          const opts = [
            `"${refModel}"`,
            `on_delete=${mapDjangoOnDelete(singleFk.relationship.deleteConstraint)}`,
            `db_column="${field.name}"`,
          ];
          if (!field.notNull && !field.primary) opts.push("null=True", "blank=True");
          lines.push(`    ${fieldAttr} = ${relClass}(${opts.join(", ")})`);
          continue;
        }
        lines.push(`    ${toSafeSnake(field.name)} = ${mapDjangoField(field)}`);
      }

      for (const cfk of compositeFks) {
        lines.push(
          `    # Composite FK "${cfk.relationship.name}": (${cfk.fkColumns.join(", ")}) -> ${cfk.refTable.name}(${cfk.refColumns.join(", ")})`,
        );
      }

      lines.push("");
      lines.push("    class Meta:");
      lines.push(`        db_table = "${table.name}"`);

      if (pkFields.length > 1) {
        lines.push(
          `        # Composite primary key: (${pkFields.map((f) => f.name).join(", ")})`,
        );
      }

      if ((table.indices?.length ?? 0) > 0) {
        lines.push("        indexes = [");
        for (const idx of table.indices ?? []) {
          if (!idx.fields?.length) continue;
          const cols = idx.fields.map((c) => `"${c}"`).join(", ");
          lines.push(
            `            models.Index(fields=[${cols}], name="${idx.name || `${table.name}_idx`}"),`,
          );
        }
        lines.push("        ]");
      }
    }

    return `${lines.join("\n").trim()}\n`;
  }
}
