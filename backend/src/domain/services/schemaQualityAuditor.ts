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

export type SchemaAuditRule = (
  doc: DiagramDocument,
  tableById: Map<string, DiagramTable>,
) => SchemaAuditFinding[];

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
  if (
    ["VARCHAR", "VARCHAR2", "CHARACTER VARYING", "NVARCHAR", "TEXT", "STRING"].includes(
      upper,
    )
  ) {
    return "STRING";
  }
  if (["BOOL", "BOOLEAN"].includes(upper)) {
    return "BOOLEAN";
  }
  if (
    ["TIMESTAMPTZ", "TIMESTAMP WITH TIME ZONE", "TIMESTAMP", "DATETIME", "DATETIMEOFFSET"].includes(
      upper,
    )
  ) {
    return "TIMESTAMP";
  }
  if (["DECIMAL", "NUMERIC", "MONEY", "NUMBER"].includes(upper)) {
    return "DECIMAL";
  }
  if (["UUID", "UNIQUEIDENTIFIER"].includes(upper)) {
    return "UUID";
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

  const pkCols = table.fields
    .filter((f) => f.primary)
    .map((f) => f.name.toLowerCase());
  if (
    pkCols.length >= target.length &&
    target.every((col, i) => pkCols[i] === col)
  ) {
    return true;
  }

  if (target.length === 1) {
    const field = table.fields.find((f) => f.name.toLowerCase() === target[0]);
    if (field?.unique) return true;
  }

  const uniqueMatch = (table.uniqueConstraints ?? []).some((uc) => {
    if (!Array.isArray(uc.fields) || uc.fields.length < target.length) {
      return false;
    }
    return target.every((col, i) => uc.fields[i]!.toLowerCase() === col);
  });
  if (uniqueMatch) return true;

  return (table.indices ?? []).some((idx) => {
    if (!Array.isArray(idx.fields) || idx.fields.length < target.length) {
      return false;
    }
    return target.every((col, i) => idx.fields[i]!.toLowerCase() === col);
  });
}

function isExactUniqueOrPkSet(
  table: DiagramTable,
  columnNames: string[],
): boolean {
  if (columnNames.length === 0) return false;
  const targetSet = new Set(columnNames.map((c) => c.toLowerCase()));

  const pkCols = table.fields
    .filter((f) => f.primary)
    .map((f) => f.name.toLowerCase());
  if (
    pkCols.length === targetSet.size &&
    pkCols.every((col) => targetSet.has(col))
  ) {
    return true;
  }

  if (targetSet.size === 1) {
    const [only] = targetSet;
    const field = table.fields.find((f) => f.name.toLowerCase() === only);
    if (field?.unique) return true;
  }

  if (
    (table.uniqueConstraints ?? []).some((uc) => {
      if (!Array.isArray(uc.fields) || uc.fields.length !== targetSet.size) {
        return false;
      }
      return uc.fields.every((c) => targetSet.has(c.toLowerCase()));
    })
  ) {
    return true;
  }

  return (table.indices ?? []).some((idx) => {
    if (!idx.unique || !Array.isArray(idx.fields) || idx.fields.length !== targetSet.size) {
      return false;
    }
    return idx.fields.every((c) => targetSet.has(c.toLowerCase()));
  });
}

const MYSQL_UNSIZED_TEXT_BLOBS = new Set([
  "TINYTEXT",
  "MEDIUMTEXT",
  "LONGTEXT",
  "TINYBLOB",
  "BLOB",
  "MEDIUMBLOB",
  "LONGBLOB",
]);

/**
 * Core Rule 1: Table primary keys, nullability, orphans, checks, duplicate indexes, and audit timestamps.
 */
const tableStructureRule: SchemaAuditRule = (doc) => {
  const findings: SchemaAuditFinding[] = [];
  const connectedTableIds = new Set<string>();
  for (const rel of doc.references) {
    connectedTableIds.add(rel.startTableId);
    connectedTableIds.add(rel.endTableId);
  }

  for (const table of doc.tables) {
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
      if (col.check && /\[object Object\]/i.test(col.check)) {
        findings.push({
          severity: "error",
          rule: "CORRUPT_CHECK_EXPRESSION",
          table: table.name,
          column: col.name,
          message: `Column "${table.name}.${col.name}" has a corrupted CHECK expression ("${col.check}").`,
          suggestion: `Replace the CHECK constraint on "${table.name}.${col.name}" with a valid SQL boolean expression.`,
        });
      }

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

    // Detect duplicate / PK-redundant indexes
    const pkSig = pkFields.map((f) => f.name.toLowerCase()).join(",");
    const seenIndexSigs = new Set<string>();
    for (const idx of table.indices ?? []) {
      if (!Array.isArray(idx.fields) || idx.fields.length === 0) continue;
      const sig = idx.fields.map((c) => c.toLowerCase()).join(",");
      if (pkSig && sig === pkSig) {
        findings.push({
          severity: "warning",
          rule: "DUPLICATE_INDEX",
          table: table.name,
          column: idx.fields.join(", "),
          message: `Index "${idx.name}" on "${table.name}(${idx.fields.join(", ")})" duplicates the table primary key.`,
          suggestion: `Remove redundant index "${idx.name}" to reduce write overhead.`,
        });
        continue;
      }
      if (seenIndexSigs.has(sig)) {
        findings.push({
          severity: "warning",
          rule: "DUPLICATE_INDEX",
          table: table.name,
          column: idx.fields.join(", "),
          message: `Duplicate index "${idx.name}" on "${table.name}(${idx.fields.join(", ")})".`,
          suggestion: `Consolidate duplicate indexes on "${table.name}(${idx.fields.join(", ")})".`,
        });
      } else {
        seenIndexSigs.add(sig);
      }
    }

    if (doc.tables.length >= 2 && !connectedTableIds.has(table.id)) {
      findings.push({
        severity: "info",
        rule: "ORPHAN_TABLE",
        table: table.name,
        message: `Table "${table.name}" has no relationships to any other table.`,
        suggestion: `Verify whether "${table.name}" is intentionally standalone or needs a foreign key.`,
      });
    }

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

  return findings;
};

/**
 * Core Rule 2: Foreign-key type alignment, target uniqueness, child indexing, and CASCADE cycle detection.
 */
const foreignKeyIntegrityRule: SchemaAuditRule = (doc, tableById) => {
  const findings: SchemaAuditFinding[] = [];
  const cascadeAdj = new Map<string, Set<string>>();

  for (const rel of doc.references) {
    const startTable = tableById.get(rel.startTableId);
    const endTable = tableById.get(rel.endTableId);
    if (!startTable || !endTable) continue;

    const pairs = getRelationshipFieldPairs(rel);
    const resolvedPairs: Array<{
      start: DiagramTable["fields"][number];
      end: DiagramTable["fields"][number];
    }> = [];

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

    const reversed = rel.cardinality === "one_to_many";
    const childTable = reversed ? endTable : startTable;
    const parentTable = reversed ? startTable : endTable;
    const childCols = resolvedPairs.map((p) =>
      reversed ? p.end.name : p.start.name,
    );
    const parentCols = resolvedPairs.map((p) =>
      reversed ? p.start.name : p.end.name,
    );

    if (!isExactUniqueOrPkSet(parentTable, parentCols)) {
      const parentLabel = parentCols.join(", ");
      findings.push({
        severity: "error",
        rule: "FK_TARGET_NOT_UNIQUE",
        table: parentTable.name,
        column: parentLabel,
        relationship: rel.name,
        message: `Foreign key "${rel.name}" references "${parentTable.name}(${parentLabel})", which is neither a PRIMARY KEY nor UNIQUE.`,
        suggestion: `Add a PRIMARY KEY or UNIQUE constraint on "${parentTable.name}(${parentLabel})" so the database accepts the foreign key.`,
      });
    }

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

    if (
      String(rel.deleteConstraint ?? "").toLowerCase() === "cascade" &&
      parentTable.id !== childTable.id
    ) {
      if (!cascadeAdj.has(parentTable.id)) {
        cascadeAdj.set(parentTable.id, new Set());
      }
      cascadeAdj.get(parentTable.id)!.add(childTable.id);
    }
  }

  // Detect ON DELETE CASCADE cycles via 3-color DFS
  const color = new Map<string, 0 | 1 | 2>();
  const reportedCycles = new Set<string>();
  const dfs = (nodeId: string, stack: string[]) => {
    color.set(nodeId, 1);
    for (const nextId of cascadeAdj.get(nodeId) ?? []) {
      const nextColor = color.get(nextId) ?? 0;
      if (nextColor === 1) {
        const cycleStart = stack.indexOf(nextId);
        const cycleIds =
          cycleStart >= 0 ? [...stack.slice(cycleStart), nextId] : [nodeId, nextId];
        const cycleNames = cycleIds.map(
          (id) => tableById.get(id)?.name ?? id,
        );
        const cycleKey = [...new Set(cycleNames)].sort().join("->");
        if (!reportedCycles.has(cycleKey)) {
          reportedCycles.add(cycleKey);
          findings.push({
            severity: "error",
            rule: "CASCADE_CYCLE",
            table: cycleNames[0],
            message: `Circular ON DELETE CASCADE path detected: ${cycleNames.join(" -> ")}.`,
            suggestion: `Break the cascade cycle by changing at least one relationship to Restrict or Set null.`,
          });
        }
      } else if (nextColor === 0) {
        dfs(nextId, [...stack, nextId]);
      }
    }
    color.set(nodeId, 2);
  };

  for (const nodeId of cascadeAdj.keys()) {
    if ((color.get(nodeId) ?? 0) === 0) {
      dfs(nodeId, [nodeId]);
    }
  }

  return findings;
};

/**
 * Core Rule 3: Consistent snake_case vs camelCase naming across tables and columns.
 */
const namingConsistencyRule: SchemaAuditRule = (doc) => {
  const findings: SchemaAuditFinding[] = [];
  let snakeTableCount = 0;
  let camelTableCount = 0;
  let snakeColCount = 0;
  let camelColCount = 0;

  for (const table of doc.tables) {
    if (isSnakeCase(table.name)) snakeTableCount += 1;
    else if (isCamelOrPascalCase(table.name)) camelTableCount += 1;

    for (const col of table.fields) {
      if (isSnakeCase(col.name)) snakeColCount += 1;
      else if (isCamelOrPascalCase(col.name)) camelColCount += 1;
    }
  }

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
      message: `Mixed column naming styles detected (${snakeColCount} snake_case vs ${camelColCount} camelCase/PascalCase).`,
      suggestion:
        "Standardize column names consistently across all tables (e.g. snake_case).",
    });
  }
  return findings;
};

/**
 * Dialect-Specific Rules: PostgreSQL, MySQL, MariaDB, SQLite, Oracle.
 */
const dialectSpecificRule: SchemaAuditRule = (doc) => {
  const findings: SchemaAuditFinding[] = [];

  if (doc.database === "postgresql") {
    for (const table of doc.tables) {
      for (const col of table.fields) {
        const upper = col.type.toUpperCase();
        if (["SERIAL", "BIGSERIAL", "SMALLSERIAL"].includes(upper)) {
          findings.push({
            severity: "info",
            rule: "PG_LEGACY_SERIAL",
            table: table.name,
            column: col.name,
            message: `Column "${table.name}.${col.name}" uses legacy ${upper} in PostgreSQL.`,
            suggestion: `Prefer standard INTEGER/BIGINT with GENERATED BY DEFAULT AS IDENTITY for PostgreSQL 10+.`,
          });
        }
        if (upper === "TIMESTAMP" && /_at$/i.test(col.name)) {
          findings.push({
            severity: "info",
            rule: "PG_NAIVE_TIMESTAMP",
            table: table.name,
            column: col.name,
            message: `Timestamp column "${table.name}.${col.name}" lacks time zone awareness (TIMESTAMP).`,
            suggestion: `Use TIMESTAMPTZ (TIMESTAMP WITH TIME ZONE) for "${table.name}.${col.name}" to avoid UTC drift.`,
          });
        }
      }
    }
  }

  if (doc.database === "mysql" || doc.database === "mariadb") {
    for (const table of doc.tables) {
      for (const col of table.fields) {
        const upper = col.type.toUpperCase();
        if (
          MYSQL_UNSIZED_TEXT_BLOBS.has(upper) &&
          col.size !== undefined &&
          String(col.size).trim() !== ""
        ) {
          findings.push({
            severity: "error",
            rule: "MYSQL_TEXT_BLOB_WITH_SIZE",
            table: table.name,
            column: col.name,
            message: `Column "${table.name}.${col.name}" declares ${upper}(${col.size}), which is invalid in ${doc.database}.`,
            suggestion: `Remove the explicit size from "${table.name}.${col.name}" (${upper} does not accept a length).`,
          });
        }
      }

      if (doc.database === "mariadb" && table.options?.systemVersioning) {
        const reserved = table.fields.filter((f) =>
          ["row_start", "row_end"].includes(f.name.toLowerCase()),
        );
        for (const col of reserved) {
          const upper = col.type.toUpperCase();
          if (!["TIMESTAMP", "DATETIME"].includes(upper)) {
            findings.push({
              severity: "warning",
              rule: "MARIADB_SYSTEM_VERSIONING_COLUMN_CONFLICT",
              table: table.name,
              column: col.name,
              message: `System-versioned table "${table.name}" defines "${col.name}" as ${upper} instead of TIMESTAMP/DATETIME.`,
              suggestion: `Use TIMESTAMP(6) for explicit ROW_START/ROW_END columns or let MariaDB manage them implicitly.`,
            });
          }
        }
      }
    }
  }

  if (doc.database === "oraclesql") {
    for (const rel of doc.references) {
      if (
        rel.updateConstraint &&
        rel.updateConstraint.toLowerCase() !== "no action"
      ) {
        findings.push({
          severity: "warning",
          rule: "ORACLE_UNSUPPORTED_ON_UPDATE",
          relationship: rel.name,
          message: `Relationship "${rel.name}" specifies ON UPDATE ${rel.updateConstraint}, which Oracle SQL does not support on foreign keys.`,
          suggestion: `Set ON UPDATE to "No action" for Oracle compatibility.`,
        });
      }
    }
  }

  if (doc.database === "sqlite") {
    for (const table of doc.tables) {
      const pkFields = table.fields.filter((f) => f.primary);
      for (const col of table.fields) {
        if (!col.increment) continue;
        if (pkFields.length > 1 || !col.primary) {
          findings.push({
            severity: "error",
            rule: "SQLITE_INVALID_AUTOINCREMENT",
            table: table.name,
            column: col.name,
            message: `SQLite AUTOINCREMENT on "${table.name}.${col.name}" is only valid on a single-column INTEGER PRIMARY KEY.`,
            suggestion: `Remove AUTOINCREMENT from "${table.name}.${col.name}" or use a single INTEGER PRIMARY KEY column.`,
          });
        }
      }
    }
  }

  return findings;
};

const AUDIT_RULES: SchemaAuditRule[] = [
  tableStructureRule,
  foreignKeyIntegrityRule,
  namingConsistencyRule,
  dialectSpecificRule,
];

/**
 * Pure deterministic, dialect-aware database schema quality auditor.
 */
export function auditSchemaQuality(doc: DiagramDocument): SchemaAuditReport {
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

  const findings: SchemaAuditFinding[] = [];
  for (const rule of AUDIT_RULES) {
    findings.push(...rule(doc, tableById));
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
