import { isFunction, isKeyword, getRelationshipFields } from "../utils";

import { Cardinality, DB } from "../../data/constants";
import { dbToTypes } from "../../data/datatypes";

export function getFkColumnNames(relationship, startTable, endTable) {
  const pairs = getRelationshipFields(relationship);
  const startColumns = pairs.map(
    (p) => startTable?.fields.find((f) => f.id === p.startFieldId)?.name,
  );
  const endColumns = pairs.map(
    (p) => endTable?.fields.find((f) => f.id === p.endFieldId)?.name,
  );
  return { startColumns, endColumns };
}

/**
 * Resolves which table physically holds the FOREIGN KEY constraint.
 * drawDB stores one_to_many links as parent(start) -> child(end), so the
 * constraint must be emitted on the end table in that case.
 * Returns null when the relationship cannot be resolved completely.
 */
export function resolveForeignKey(relationship, tables) {
  const startTable = tables.find((t) => t.id === relationship.startTableId);
  const endTable = tables.find((t) => t.id === relationship.endTableId);
  if (!startTable || !endTable) return null;

  const { startColumns, endColumns } = getFkColumnNames(
    relationship,
    startTable,
    endTable,
  );
  const reversed = relationship.cardinality === Cardinality.ONE_TO_MANY;
  const fkColumns = reversed ? endColumns : startColumns;
  const refColumns = reversed ? startColumns : endColumns;
  if (
    fkColumns.length === 0 ||
    fkColumns.some((c) => !c) ||
    refColumns.some((c) => !c)
  ) {
    return null;
  }

  return {
    fkTable: reversed ? endTable : startTable,
    refTable: reversed ? startTable : endTable,
    fkColumns,
    refColumns,
  };
}

export function parseDefault(field, database = DB.GENERIC) {
  if (typeof field.default !== "string") {
    return field.default;
  }

  const typeInfo = dbToTypes[database][field.type];
  if (
    isFunction(field.default) ||
    isKeyword(field.default) ||
    (typeInfo && !typeInfo.hasQuotes)
  ) {
    return field.default;
  }

  return `'${escapeQuotes(field.default)}'`;
}

export function escapeQuotes(str) {
  return str.replace(/[']/g, "'$&");
}

export function exportFieldComment(comment) {
  if (comment === "") {
    return "";
  }

  return comment
    .split("\n")
    .map((commentLine) => `\t-- ${commentLine}\n`)
    .join("");
}

export function uniqueConstraintClause(table, quote) {
  const constraints = (table.uniqueConstraints || []).filter(
    (uc) => Array.isArray(uc.fields) && uc.fields.length > 0,
  );
  if (constraints.length === 0) return "";

  return (
    ",\n" +
    constraints
      .map(
        (uc) =>
          `\tCONSTRAINT ${quote(uc.name)} UNIQUE (${uc.fields
            .map((f) => quote(f))
            .join(", ")})`,
      )
      .join(",\n")
  );
}

export function getInlineFK(table, obj) {
  let fks = [];
  obj.references.forEach((r) => {
    const fk = resolveForeignKey(r, obj.tables);
    if (!fk || fk.fkTable.id !== table.id) return;
    fks.push(
      `\tFOREIGN KEY (${fk.fkColumns
        .map((c) => `"${c}"`)
        .join(", ")}) REFERENCES "${fk.refTable.name}"(${fk.refColumns
        .map((c) => `"${c}"`)
        .join(
          ", ",
        )})\n\tON UPDATE ${r.updateConstraint.toUpperCase()} ON DELETE ${r.deleteConstraint.toUpperCase()}`,
    );
  });
  return fks.join(",\n");
}
