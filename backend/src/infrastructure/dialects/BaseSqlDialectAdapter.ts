import {
  getRelationshipFieldPairs,
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramRelationship,
  type DiagramTable,
  type TableField,
} from "../../domain/entities/diagram.js";
import type {
  ColumnMetadataPatch,
  DialectCapabilities,
  ISqlDialectAdapter,
  SqlPreprocessResult,
  TableMetadataPatch,
} from "./types.js";

export interface ParsedCreateTable {
  fullMatch: string;
  schema?: string;
  tableName: string;
  body: string;
  tail: string;
}

export interface ResolvedForeignKey {
  relationship: DiagramRelationship;
  fkTable: DiagramTable;
  refTable: DiagramTable;
  fkColumns: string[];
  refColumns: string[];
}

export function unquoteIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1).replace(/""/g, '"').replace(/``/g, "`");
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1).replace(/\]\]/g, "]");
  }
  return trimmed;
}

export function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''");
}

const SQL_DEFAULT_KEYWORDS = new Set([
  "CURRENT_TIMESTAMP",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "LOCALTIME",
  "LOCALTIMESTAMP",
  "NULL",
  "TRUE",
  "FALSE",
  "SYSDATE",
  "SYSTIMESTAMP",
  "USER",
  "CURRENT_USER",
]);

/**
 * Formats a column default value safely. Distinguishes genuine SQL functions
 * (like NOW(), UUID(), gen_random_uuid(), CURRENT_TIMESTAMP(6)) from plain-text
 * strings that merely end with parenthetical text like "active (default)".
 */
export function formatSqlDefaultValue(rawDefault: string): string {
  const trimmed = rawDefault.trim();
  if (!trimmed) return "";
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    /^-?\d+(\.\d+)?$/.test(trimmed) ||
    SQL_DEFAULT_KEYWORDS.has(trimmed.toUpperCase())
  ) {
    return trimmed;
  }
  // Real SQL function call: identifier(...) with optional ::cast or nested parens,
  // no leading spaces/words before the function name.
  if (
    /^[a-zA-Z_][a-zA-Z0-9_.]*\s*\([^;]*\)(::[a-zA-Z0-9_[\] ]+)?$/.test(
      trimmed,
    ) ||
    /^\([^;]*\)$/.test(trimmed)
  ) {
    return trimmed;
  }
  // Postgres typed literal like `'{}'::jsonb` or `'[]'::text[]`
  if (/^'[^']*'::[a-zA-Z0-9_[\] ]+$/.test(trimmed)) {
    return trimmed;
  }
  return `'${escapeSqlString(trimmed)}'`;
}

/**
 * Splits a SQL script into top-level statements while respecting quotes,
 * comments, dollar-quoted Postgres blocks ($$...$$ / $tag$...$tag$), and
 * optional MSSQL GO batch separators.
 */
export function splitSqlStatements(
  sql: string,
  options: { splitOnGo?: boolean } = {},
): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Line comment -- ... or # ...
    if ((ch === "-" && next === "-") || ch === "#") {
      const nl = sql.indexOf("\n", i);
      if (nl === -1) {
        current += sql.slice(i);
        break;
      }
      current += sql.slice(i, nl + 1);
      i = nl + 1;
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) {
        current += sql.slice(i);
        break;
      }
      current += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // Single-quoted string
    if (ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (sql[j] === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      current += sql.slice(i, j);
      i = j;
      continue;
    }

    // Double-quoted or backtick identifier
    if (ch === '"' || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (sql[j] === quote) {
          if (sql[j + 1] === quote) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      current += sql.slice(i, j);
      i = j;
      continue;
    }

    // Postgres dollar-quoted block: $$ ... $$ or $tag$ ... $tag$
    if (ch === "$") {
      const tagMatch = sql.slice(i).match(/^\$[a-zA-Z0-9_]*\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end !== -1) {
          current += sql.slice(i, end + tag.length);
          i = end + tag.length;
          continue;
        }
      }
    }

    // Standalone GO line for MSSQL
    if (
      options.splitOnGo &&
      (ch === "G" || ch === "g") &&
      (i === 0 || sql[i - 1] === "\n" || sql[i - 1] === "\r")
    ) {
      const goMatch = sql.slice(i).match(/^GO(?:\s+\d+)?[ \t]*(?:\r?\n|$)/i);
      if (goMatch) {
        if (current.trim()) statements.push(current.trim());
        current = "";
        i += goMatch[0].length;
        continue;
      }
    }

    if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  if (current.trim()) {
    statements.push(current.trim());
  }
  return statements;
}

/**
 * Strips leading SQL comments from a statement for keyword inspection.
 */
export function stripLeadingComments(stmt: string): string {
  let s = stmt.trimStart();
  while (s.length > 0) {
    if (s.startsWith("--") || s.startsWith("#")) {
      const nl = s.indexOf("\n");
      s = nl === -1 ? "" : s.slice(nl + 1).trimStart();
    } else if (s.startsWith("/*")) {
      const end = s.indexOf("*/");
      s = end === -1 ? "" : s.slice(end + 2).trimStart();
    } else {
      break;
    }
  }
  return s;
}

/**
 * Parses a CREATE TABLE statement using balanced parenthesis scanning.
 */
export function parseCreateTableStatement(
  stmt: string,
): ParsedCreateTable | null {
  const clean = stripLeadingComments(stmt);
  const headerMatch = clean.match(
    /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP(?:ORARY)?\s+)?(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-zA-Z_][a-zA-Z0-9_$]*))\s*\.\s*)?((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-zA-Z_][a-zA-Z0-9_$]*))\s*\(/i,
  );
  if (!headerMatch) return null;

  const openParenIdx = headerMatch[0].length - 1;
  let depth = 0;
  let closeParenIdx = -1;
  let i = openParenIdx;

  while (i < clean.length) {
    const ch = clean[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      i += 1;
      while (i < clean.length) {
        if (q === "'" && clean[i] === "\\" && i + 1 < clean.length) {
          i += 2;
          continue;
        }
        if (clean[i] === q) {
          if (clean[i + 1] === q) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        closeParenIdx = i;
        break;
      }
    }
    i += 1;
  }

  if (closeParenIdx === -1) return null;

  const schema = headerMatch[1] ? unquoteIdentifier(headerMatch[1]) : undefined;
  const tableName = unquoteIdentifier(headerMatch[2]!);
  const body = clean.slice(openParenIdx + 1, closeParenIdx);
  const tail = clean.slice(closeParenIdx + 1).trim();

  return {
    fullMatch: clean,
    schema,
    tableName,
    body,
    tail,
  };
}

/**
 * Splits comma-separated items inside CREATE TABLE (...) at parenthesis depth 0.
 */
export function splitTopLevelCommaItems(body: string): string[] {
  const items: string[] = [];
  let current = "";
  let depth = 0;
  let i = 0;

  while (i < body.length) {
    const ch = body[i]!;
    const next = body[i + 1];

    if (ch === "-" && next === "-") {
      const nl = body.indexOf("\n", i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = body.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      let j = i + 1;
      while (j < body.length) {
        if (q === "'" && body[j] === "\\" && j + 1 < body.length) {
          j += 2;
          continue;
        }
        if (body[j] === q) {
          if (body[j + 1] === q) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      current += body.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  if (current.trim()) items.push(current.trim());
  return items;
}

/**
 * Extracts a balanced parenthesized clause starting after a keyword pattern
 * (e.g., CHECK (...), GENERATED ALWAYS AS (...) STORED|VIRTUAL).
 */
export function extractBalancedClause(
  source: string,
  startRegex: RegExp,
): {
  fullMatch: string;
  inner: string;
  startIndex: number;
  endIndex: number;
} | null {
  const m = startRegex.exec(source);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  if (source[openIdx] !== "(") return null;

  let depth = 0;
  let i = openIdx;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "'") {
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\" && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (source[i] === "'") {
          if (source[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          fullMatch: source.slice(m.index, i + 1),
          inner: source.slice(openIdx + 1, i).trim(),
          startIndex: m.index,
          endIndex: i + 1,
        };
      }
    }
    i += 1;
  }
  return null;
}

export function isTableConstraintLine(item: string): boolean {
  const clean = stripLeadingComments(item).trimStart();
  return /^(?:CONSTRAINT\s+|PRIMARY\s+KEY\b|FOREIGN\s+KEY\b|UNIQUE\b|CHECK\b|INDEX\b|KEY\b|FULLTEXT\b|SPATIAL\b|EXCLUDE\b|PERIOD\s+FOR\b)/i.test(
    clean,
  );
}

export function parseColumnNameAndRest(
  item: string,
): { columnName: string; rawColumnToken: string; rest: string } | null {
  const clean = stripLeadingComments(item).trim();
  if (!clean || isTableConstraintLine(clean)) return null;
  const match = clean.match(
    /^((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[a-zA-Z_][a-zA-Z0-9_$]*))\s+([\s\S]+)$/,
  );
  if (!match) return null;
  return {
    rawColumnToken: match[1]!,
    columnName: unquoteIdentifier(match[1]!),
    rest: match[2]!.trim(),
  };
}

export function orderTablesTopologically(
  tables: DiagramTable[],
  references: DiagramRelationship[],
): DiagramTable[] {
  const tableMap = new Map(tables.map((t) => [t.id, t]));
  const deps = new Map<string, Set<string>>();
  for (const t of tables) deps.set(t.id, new Set());

  for (const ref of references) {
    const childId =
      ref.cardinality === "one_to_many" ? ref.endTableId : ref.startTableId;
    const parentId =
      ref.cardinality === "one_to_many" ? ref.startTableId : ref.endTableId;
    if (
      childId !== parentId &&
      tableMap.has(childId) &&
      tableMap.has(parentId)
    ) {
      deps.get(childId)!.add(parentId);
    }
  }

  const ordered: DiagramTable[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (table: DiagramTable) => {
    if (visited.has(table.id) || visiting.has(table.id)) return;
    visiting.add(table.id);
    for (const depId of deps.get(table.id) ?? []) {
      const depTable = tableMap.get(depId);
      if (depTable) visit(depTable);
    }
    visiting.delete(table.id);
    visited.add(table.id);
    ordered.push(table);
  };

  for (const t of tables) visit(t);
  return ordered;
}

export function resolveAllForeignKeys(
  doc: DiagramDocument,
): ResolvedForeignKey[] {
  const tableMap = new Map(doc.tables.map((t) => [String(t.id), t]));
  const lookupTable = (id: string | number): DiagramTable | undefined => {
    const key = String(id);
    return (
      tableMap.get(key) ??
      (/^\d+$/.test(key) ? doc.tables[Number(key)] : undefined)
    );
  };
  const lookupField = (table: DiagramTable, id: string | number) => {
    const key = String(id);
    return (
      table.fields.find((f) => String(f.id) === key) ??
      (/^\d+$/.test(key) ? table.fields[Number(key)] : undefined)
    );
  };
  const result: ResolvedForeignKey[] = [];

  for (const ref of doc.references) {
    const startTable = lookupTable(ref.startTableId);
    const endTable = lookupTable(ref.endTableId);
    if (!startTable || !endTable) continue;

    const reversed = ref.cardinality === "one_to_many";
    const fkTable = reversed ? endTable : startTable;
    const refTable = reversed ? startTable : endTable;
    const pairs = getRelationshipFieldPairs(ref);
    const fkColumns: string[] = [];
    const refColumns: string[] = [];

    for (const pair of pairs) {
      const fkFieldId = reversed ? pair.endFieldId : pair.startFieldId;
      const refFieldId = reversed ? pair.startFieldId : pair.endFieldId;
      const fkField = lookupField(fkTable, fkFieldId);
      const refField = lookupField(refTable, refFieldId);
      if (!fkField || !refField) break;
      fkColumns.push(fkField.name);
      refColumns.push(refField.name);
    }

    if (fkColumns.length > 0 && fkColumns.length === pairs.length) {
      result.push({
        relationship: ref,
        fkTable,
        refTable,
        fkColumns,
        refColumns,
      });
    }
  }

  return result;
}

export function renderViewsSql(
  doc: DiagramDocument,
  dialect: DatabaseDialect,
  quoteFn: (name: string) => string,
  formatTableFn: (table: Pick<DiagramTable, "name" | "schema">) => string,
): string {
  if (!doc.views?.length) return "";
  const tableById = new Map(doc.tables.map((t) => [t.id, t]));

  const lookupCol = (tableId: string | null, fieldId: string | null) => {
    if (!tableId || !fieldId) return null;
    const t = tableById.get(tableId);
    const f = t?.fields.find((x) => String(x.id) === String(fieldId));
    return t && f ? { table: t, field: f } : null;
  };
  const qualify = (tableId: string | null, fieldId: string | null) => {
    const found = lookupCol(tableId, fieldId);
    return found
      ? `${formatTableFn(found.table)}.${quoteFn(found.field.name)}`
      : null;
  };

  const supportsMaterialized =
    dialect === "postgresql" || dialect === "oraclesql";
  const useOrAlter = dialect === "transactsql";
  const useIfNotExists = dialect === "sqlite";
  const useOrReplace = !useOrAlter && !useIfNotExists;

  const statements: string[] = [];
  for (const view of doc.views) {
    if (!view.name?.trim() || !view.baseTableId) continue;
    const baseTable = tableById.get(view.baseTableId);
    if (!baseTable) continue;

    const selectCols = (view.columns ?? [])
      .map((c) => {
        const expr = qualify(c.tableId, c.fieldId);
        if (!expr) return null;
        return c.alias?.trim() ? `${expr} AS ${quoteFn(c.alias.trim())}` : expr;
      })
      .filter((x): x is string => Boolean(x));

    const lines: string[] = [
      selectCols.length > 0
        ? `SELECT\n${selectCols.map((c) => `  ${c}`).join(",\n")}`
        : "SELECT *",
      `FROM ${formatTableFn(baseTable)}`,
    ];

    for (const join of view.joins ?? []) {
      const jt = join.tableId ? tableById.get(join.tableId) : null;
      if (!jt) continue;
      const left = join.on
        ? qualify(join.on.leftTableId, join.on.leftFieldId)
        : null;
      const right = join.on
        ? qualify(join.tableId, join.on.rightFieldId)
        : null;
      const onClause = left && right ? ` ON ${left} = ${right}` : "";
      lines.push(`${join.type || "INNER"} JOIN ${formatTableFn(jt)}${onClause}`);
    }

    const whereClauses = (view.conditions ?? [])
      .map((cond, idx) => {
        const expr = qualify(cond.tableId, cond.fieldId);
        if (!expr) return null;
        const valueless =
          cond.operator === "IS NULL" || cond.operator === "IS NOT NULL";
        const rawVal = String(cond.value ?? "").trim();
        const formattedVal =
          /^['"(]/.test(rawVal) ||
          /^-?\d+(\.\d+)?$/.test(rawVal) ||
          /^(true|false|null)$/i.test(rawVal)
            ? rawVal
            : `'${escapeSqlString(rawVal)}'`;
        const part = valueless
          ? `${expr} ${cond.operator}`
          : `${expr} ${cond.operator} ${formattedVal}`;
        return idx === 0 ? part : `${cond.connector ?? "AND"} ${part}`;
      })
      .filter((x): x is string => Boolean(x));

    if (whereClauses.length > 0) {
      lines.push(`WHERE ${whereClauses.join("\n  ")}`);
    }

    const isMat = Boolean(view.materialized) && supportsMaterialized;
    const keyword = isMat ? "MATERIALIZED VIEW" : "VIEW";
    const prefix = isMat
      ? "CREATE"
      : useOrAlter
        ? "CREATE OR ALTER"
        : useOrReplace
          ? "CREATE OR REPLACE"
          : "CREATE";
    const existsClause = !isMat && useIfNotExists ? " IF NOT EXISTS" : "";
    const viewName = quoteFn(view.name.trim());
    const parts: string[] = [];
    if (view.comment?.trim() && dialect !== "postgresql") {
      parts.push(`/* ${view.comment.trim()} */`);
    }
    parts.push(
      `${prefix} ${keyword}${existsClause} ${viewName} AS\n${lines.join("\n")};`,
    );
    if (view.comment?.trim() && dialect === "postgresql") {
      parts.push(
        `COMMENT ON ${keyword} ${viewName} IS '${escapeSqlString(view.comment.trim())}';`,
      );
    }
    statements.push(parts.join("\n"));
  }

  return statements.join("\n\n");
}

export abstract class BaseSqlDialectAdapter implements ISqlDialectAdapter {
  abstract readonly dialect: DatabaseDialect;
  abstract readonly capabilities: DialectCapabilities;

  quoteIdentifier(name: string): string {
    if (this.capabilities.quoteChar === "`") {
      return `\`${name.replace(/`/g, "``")}\``;
    }
    if (this.capabilities.quoteChar === "[") {
      return `[${name.replace(/\]/g, "]]")}]`;
    }
    return `"${name.replace(/"/g, '""')}"`;
  }

  formatTableName(table: Pick<DiagramTable, "name" | "schema">): string {
    if (this.capabilities.supportsSchemas && table.schema?.trim()) {
      return `${this.quoteIdentifier(table.schema.trim())}.${this.quoteIdentifier(table.name)}`;
    }
    return this.quoteIdentifier(table.name);
  }

  abstract preprocessImportSql(rawSql: string): SqlPreprocessResult;
  abstract exportSql(doc: DiagramDocument): string;

  protected ensureTableMeta(
    map: Map<string, TableMetadataPatch>,
    tableName: string,
  ): TableMetadataPatch {
    const key = tableName.toLowerCase();
    let existing = map.get(key);
    if (!existing) {
      existing = { columns: new Map<string, ColumnMetadataPatch>() };
      map.set(key, existing);
    }
    return existing;
  }

  protected ensureColumnMeta(
    tableMeta: TableMetadataPatch,
    colName: string,
  ): ColumnMetadataPatch {
    const key = colName.toLowerCase();
    let existing = tableMeta.columns.get(key);
    if (!existing) {
      existing = {};
      tableMeta.columns.set(key, existing);
    }
    return existing;
  }

  /**
   * Common Stage 3 hydrator: restores dialect-native metadata captured during
   * Stage 1 preprocessing onto the canonical DiagramDocument.
   */
  hydrateImportedDocument(
    doc: DiagramDocument,
    prep: SqlPreprocessResult,
  ): DiagramDocument {
    if (prep.extensions.length > 0) {
      doc.extensions = Array.from(
        new Set([...(doc.extensions ?? []), ...prep.extensions]),
      );
    }

    for (const table of doc.tables) {
      const meta = prep.tableMetadata.get(table.name.toLowerCase());
      if (!meta) continue;

      if (meta.schema) table.schema = meta.schema;
      if (meta.inherits?.length) table.inherits = [...meta.inherits];
      if (meta.options && Object.keys(meta.options).length > 0) {
        table.options = { ...(table.options ?? {}), ...meta.options };
      }

      for (const field of table.fields) {
        const colMeta = meta.columns.get(field.name.toLowerCase());
        if (!colMeta) continue;
        if (colMeta.type) field.type = colMeta.type;
        if (colMeta.size !== undefined) field.size = colMeta.size;
        else if (colMeta.type && colMeta.size === undefined && field.size) {
          // Clear placeholder length if replaced with an unsized native type (e.g. UUID/INET4/INET6/TIMESTAMPTZ)
          if (
            [
              "UUID",
              "INET4",
              "INET6",
              "TIMESTAMPTZ",
              "TIMETZ",
              "LTREE",
              "ULID",
              "DATETIMEOFFSET",
              "UNIQUEIDENTIFIER",
              "HIERARCHYID",
              "ROWVERSION",
            ].includes(colMeta.type.toUpperCase())
          ) {
            delete field.size;
          }
        }
        if (colMeta.isArray !== undefined) field.isArray = colMeta.isArray;
        if (colMeta.unsigned !== undefined) field.unsigned = colMeta.unsigned;
        if (colMeta.check !== undefined) field.check = colMeta.check;
        if (colMeta.generated) field.generated = { ...colMeta.generated };
        if (colMeta.defaultValue !== undefined) {
          field.default = colMeta.defaultValue;
        }
        if (colMeta.increment !== undefined) {
          field.increment = colMeta.increment;
        }
        if (colMeta.comment !== undefined && !field.comment) {
          field.comment = colMeta.comment;
        }
      }
    }

    for (const idxMeta of prep.indexMetadata) {
      const table = doc.tables.find(
        (t) => t.name.toLowerCase() === idxMeta.tableName.toLowerCase(),
      );
      if (!table) continue;
      const idx = table.indices.find(
        (i) => i.name.toLowerCase() === idxMeta.indexName.toLowerCase(),
      );
      if (!idx) continue;
      if (idxMeta.method) idx.method = idxMeta.method;
      if (idxMeta.where) idx.where = idxMeta.where;
    }

    return doc;
  }

  protected formatFieldType(
    field: TableField,
    unsizedTypes?: Set<string>,
  ): string {
    const upper = (field.type || "VARCHAR").trim().toUpperCase();
    if (
      (upper === "ENUM" || upper === "SET") &&
      Array.isArray(field.values) &&
      field.values.length > 0
    ) {
      return `${upper}(${field.values.map((v) => `'${escapeSqlString(String(v))}'`).join(", ")})`;
    }
    if (
      field.size != null &&
      String(field.size).trim() !== "" &&
      (!unsizedTypes || !unsizedTypes.has(upper))
    ) {
      return `${upper}(${field.size})`;
    }
    return upper;
  }

  protected shouldSkipNoiseStatement(cleanStmt: string): boolean {
    return /^(?:SET\s+|SELECT\s+|USE\s+|LOCK\s+TABLES\b|UNLOCK\s+TABLES\b|START\s+TRANSACTION\b|BEGIN\b|COMMIT\b|ROLLBACK\b|GRANT\s+|REVOKE\s+|CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|TRIGGER|POLICY|RULE|ROLE|USER|DATABASE|SCHEMA|SEQUENCE|AGGREGATE|OPERATOR|DOMAIN|TABLESPACE)\b|ALTER\s+(?:DATABASE|SCHEMA|ROLE|USER|FUNCTION|PROCEDURE|SEQUENCE|VIEW|MATERIALIZED\s+VIEW|TYPE|EXTENSION|DEFAULT\s+PRIVILEGES)\b|DROP\s+|PRAGMA\s+|COMMENT\s+ON\s+(?:EXTENSION|SCHEMA|FUNCTION|DATABASE|ROLE)\b|DELIMITER\b|\/\*!\d+)/i.test(
      cleanStmt,
    );
  }
}
