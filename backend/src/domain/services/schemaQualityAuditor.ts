import {
  getRelationshipFieldPairs,
  type DiagramDocument,
  type DiagramTable,
} from "../entities/diagram.js";

export type SchemaAuditSeverity = "error" | "warning" | "info";

export interface SchemaAuditFinding {
  severity: SchemaAuditSeverity;
  rule: string;
  table?: string;
  column?: string;
  relationship?: string;
  message: string;
  suggestion: string;
}

export interface SchemaAuditReport {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  database: string;
  stats: {
    tables: number;
    columns: number;
    relationships: number;
    indices: number;
    enums: number;
    areas: number;
    errors: number;
    warnings: number;
    infos: number;
  };
  findings: SchemaAuditFinding[];
}

function normalizeComparableType(rawType: string): string {
  const upper = rawType.trim().toUpperCase().replace(/\(.*\)$/, "");
  if (["SERIAL", "INT", "INT4", "INTEGER", "MEDIUMINT"].includes(upper)) {
    return "INT";
  }
  if (["BIGSERIAL", "BIGINT", "INT8"].includes(upper)) {
    return "BIGINT";
  }
  if (["SMALLSERIAL", "SMALLINT", "INT2"].includes(upper)) {
    return "SMALLINT";
  }
  if (["VARCHAR", "CHARACTER VARYING", "NVARCHAR", "TEXT", "STRING"].includes(upper)) {
    return "STRING";
  }
  if (["BOOL", "BOOLEAN"].includes(upper)) {
    return "BOOLEAN";
  }
  if (["TIMESTAMPTZ", "TIMESTAMP WITH TIME ZONE", "TIMESTAMP", "DATETIME"].includes(upper)) {
    return "TIMESTAMP";
  }
  if (["DECIMAL", "NUMERIC", "MONEY"].includes(upper)) {
    return "DECIMAL";
  }
  return upper;
}

function isSnakeCase(name: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(name);
}

function isCamelOrPascalCase(name: string): boolean {
  return /[a-z][A-Z]/.test(name) || /^[A-Z][a-z]/.test(name);
}

function hasIndexCoveringColumns(
  table: DiagramTable,
  columnNames: string[],
): boolean {
  if (columnNames.length === 0) return true;
  const target = columnNames.map((c) => c.toLowerCase());

  // Composite/single PK covers any ordered prefix of its columns
  const pkCols = table.fields
    .filter((f) => f.primary)
    .map((f) => f.name.toLowerCase());
  if (
    pkCols.length >= target.length &&
    target.every((col, i) => pkCols[i] === col)
  ) {
    return true;
  }

  // Single-column UNIQUE covers a single-column FK
  if (target.length === 1) {
    const field = table.fields.find((f) => f.name.toLowerCase() === target[0]);
    if (field?.unique) return true;
  }

  // Table-level unique constraints
  const uniqueMatch = (table.uniqueConstraints ?? []).some((uc) => {
    if (!Array.isArray(uc.fields) || uc.fields.length < target.length) {
      return false;
    }
    return target.every((col, i) => uc.fields[i]!.toLowerCase() === col);
  });
  if (uniqueMatch) return true;

  // Secondary indexes whose leading columns match the FK columns in order
  return (table.indices ?? []).some((idx) => {
    if (!Array.isArray(idx.fields) || idx.fields.length < target.length) {
      return false;
    }
    return target.every((col, i) => idx.fields[i]!.toLowerCase() === col);
  });
}

/**
 * Pure deterministic database schema quality auditor.
 * Inspects primary keys, foreign-key type alignment & indexing, naming consistency,
 * orphan tables, dialect type constraints, and audit timestamp conventions.
 */
export function auditSchemaQuality(doc: DiagramDocument): SchemaAuditReport {
  const findings: SchemaAuditFinding[] = [];
  const tableById = new Map(doc.tables.map((t) => [t.id, t]));
  const totalColumns = doc.tables.reduce((acc, t) => acc + t.fields.length, 0);
  const totalIndices = doc.tables.reduce(
    (acc, t) => acc + (t.indices?.length ?? 0),
    0,
  );

  if (doc.tables.length === 0) {
    return {
      score: 100,
      grade: "A",
      database: doc.database,
      stats: {
        tables: 0,
        columns: 0,
        relationships: 0,
        indices: 0,
        enums: doc.enums.length,
        areas: doc.areas.length,
        errors: 0,
        warnings: 0,
        infos: 0,
      },
      findings: [
        {
          severity: "info",
          rule: "EMPTY_SCHEMA",
          message: "Diagram has no tables yet.",
          suggestion:
            "Create tables or import SQL/DBML/JSON to begin schema design.",
        },
      ],
    };
  }

  let snakeTableCount = 0;
  let camelTableCount = 0;
  let snakeColCount = 0;
  let camelColCount = 0;

  const connectedTableIds = new Set<string>();
  for (const rel of doc.references) {
    connectedTableIds.add(rel.startTableId);
    connectedTableIds.add(rel.endTableId);
  }

  for (const table of doc.tables) {
    if (isSnakeCase(table.name)) snakeTableCount += 1;
    else if (isCamelOrPascalCase(table.name)) camelTableCount += 1;

    const pkFields = table.fields.filter((f) => f.primary);
    if (pkFields.length === 0) {
      findings.push({
        severity: "error",
        rule: "MISSING_PRIMARY_KEY",
        table: table.name,
        message: `Table "${table.name}" has no primary key defined.`,
        suggestion: `Add a primary key column (e.g. id UUID/BIGINT) to "${table.name}".`,
      });
    }

    for (const pk of pkFields) {
      if (!pk.notNull) {
        findings.push({
          severity: "warning",
          rule: "NULLABLE_PRIMARY_KEY",
          table: table.name,
          column: pk.name,
          message: `Primary key "${table.name}.${pk.name}" is marked nullable.`,
          suggestion: `Mark "${table.name}.${pk.name}" as NOT NULL.`,
        });
      }
    }

    for (const col of table.fields) {
      if (isSnakeCase(col.name)) snakeColCount += 1;
      else if (isCamelOrPascalCase(col.name)) camelColCount += 1;

      if (
        (doc.database === "mysql" ||
          doc.database === "mariadb" ||
          doc.database === "transactsql" ||
          doc.database === "oraclesql") &&
        col.type.toUpperCase() === "VARCHAR" &&
        (col.size === undefined || String(col.size).trim() === "")
      ) {
        findings.push({
          severity: "info",
          rule: "VARCHAR_WITHOUT_SIZE",
          table: table.name,
          column: col.name,
          message: `Column "${table.name}.${col.name}" uses VARCHAR without an explicit length in ${doc.database}.`,
          suggestion: `Specify a length (e.g. VARCHAR(255)) for "${table.name}.${col.name}".`,
        });
      }
    }

    // Check orphan table (only meaningful when >= 2 tables exist)
    if (doc.tables.length >= 2 && !connectedTableIds.has(table.id)) {
      findings.push({
        severity: "info",
        rule: "ORPHAN_TABLE",
        table: table.name,
        message: `Table "${table.name}" has no relationships to any other table.`,
        suggestion: `Verify whether "${table.name}" is intentionally standalone or needs a foreign key.`,
      });
    }

    // Check audit timestamps on non-trivial entities (> 2 columns)
    if (table.fields.length > 2) {
      const colNames = new Set(table.fields.map((f) => f.name.toLowerCase()));
      const hasCreated =
        colNames.has("created_at") ||
        colNames.has("createdat") ||
        colNames.has("created_on");
      if (!hasCreated) {
        findings.push({
          severity: "info",
          rule: "MISSING_AUDIT_TIMESTAMPS",
          table: table.name,
          message: `Table "${table.name}" has no created_at audit timestamp column.`,
          suggestion: `Consider adding created_at / updated_at columns to "${table.name}" for operational observability.`,
        });
      }
    }
  }

  // Foreign-key integrity & indexing checks (supports both single and composite FKs)
  for (const rel of doc.references) {
    const startTable = tableById.get(rel.startTableId);
    const endTable = tableById.get(rel.endTableId);
    if (!startTable || !endTable) continue;

    const pairs = getRelationshipFieldPairs(rel);
    const resolvedPairs: Array<{ start: DiagramTable["fields"][number]; end: DiagramTable["fields"][number] }> = [];
    for (const pair of pairs) {
      const startField = startTable.fields.find(
        (f) => String(f.id) === String(pair.startFieldId),
      );
      const endField = endTable.fields.find(
        (f) => String(f.id) === String(pair.endFieldId),
      );
      if (!startField || !endField) continue;
      resolvedPairs.push({ start: startField, end: endField });

      const normStart = normalizeComparableType(startField.type);
      const normEnd = normalizeComparableType(endField.type);
      if (normStart !== normEnd) {
        findings.push({
          severity: "error",
          rule: "FK_TYPE_MISMATCH",
          table: startTable.name,
          column: startField.name,
          relationship: rel.name,
          message: `Foreign key "${startTable.name}.${startField.name}" (${startField.type}) does not match referenced column "${endTable.name}.${endField.name}" (${endField.type}).`,
          suggestion: `Align the data types between "${startTable.name}.${startField.name}" and "${endTable.name}.${endField.name}".`,
        });
      }
    }

    if (resolvedPairs.length === 0) continue;

    // Child FK column(s) should be covered by a PK, UNIQUE, or index in order
    const childTable =
      rel.cardinality === "one_to_many" ? endTable : startTable;
    const childCols = resolvedPairs.map((p) =>
      rel.cardinality === "one_to_many" ? p.end.name : p.start.name,
    );
    if (!hasIndexCoveringColumns(childTable, childCols)) {
      const colLabel = childCols.join(", ");
      findings.push({
        severity: "warning",
        rule: "FK_UNINDEXED",
        table: childTable.name,
        column: colLabel,
        relationship: rel.name,
        message:
          childCols.length > 1
            ? `Composite foreign key "${childTable.name}(${colLabel})" has no supporting index.`
            : `Foreign key column "${childTable.name}.${colLabel}" has no supporting index.`,
        suggestion: `Add an index on "${childTable.name}(${colLabel})" using add_index to accelerate JOINs and CASCADE deletes.`,
      });
    }
  }

  // Naming style consistency check
  if (snakeTableCount > 0 && camelTableCount > 0) {
    findings.push({
      severity: "warning",
      rule: "INCONSISTENT_TABLE_NAMING",
      message: `Mixed table naming styles detected (${snakeTableCount} snake_case vs ${camelTableCount} camelCase/PascalCase).`,
      suggestion:
        "Standardize all table names to one convention (snake_case is recommended for SQL databases).",
    });
  }
  if (snakeColCount > 0 && camelColCount > 0) {
    findings.push({
      severity: "warning",
      rule: "INCONSISTENT_COLUMN_NAMING",
      message: `Mixed column naming styles detected (${snakeColCount} snake_case vs ${camelColCount} camelCase).`,
      suggestion:
        "Standardize column names consistently across all tables (e.g. snake_case).",
    });
  }

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  const infos = findings.filter((f) => f.severity === "info").length;

  const rawScore = 100 - errors * 15 - warnings * 6 - infos * 2;
  const score = Math.max(0, Math.min(100, rawScore));
  const grade: SchemaAuditReport["grade"] =
    score >= 90
      ? "A"
      : score >= 75
        ? "B"
        : score >= 60
          ? "C"
          : score >= 40
            ? "D"
            : "F";

  return {
    score,
    grade,
    database: doc.database,
    stats: {
      tables: doc.tables.length,
      columns: totalColumns,
      relationships: doc.references.length,
      indices: totalIndices,
      enums: doc.enums.length,
      areas: doc.areas.length,
      errors,
      warnings,
      infos,
    },
    findings,
  };
}
