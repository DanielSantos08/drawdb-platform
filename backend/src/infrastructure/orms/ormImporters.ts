import { nanoid } from "nanoid";
import type {
  DatabaseDialect,
  DiagramDocument,
  DiagramEnum,
  DiagramRelationship,
  DiagramTable,
  ReferentialAction,
  TableField,
} from "../../domain/entities/diagram.js";
import { SchemaValidationError } from "../../domain/errors.js";
import { arrangeDiagramTables } from "../../domain/services/autoLayout.js";
import type { OrmFormat } from "./types.js";

const TABLE_COLORS = [
  "#175e7a",
  "#0f766e",
  "#2563eb",
  "#7c3aed",
  "#b45309",
  "#be123c",
];

function stripBlockComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Collapses multi-line parenthesized Python statements (e.g. multi-line
 * mapped_column(...) or models.ForeignKey(...)) into single logical lines
 * while preserving class boundaries.
 */
function collapsePythonMultilineStatements(body: string): string[] {
  const rawLines = body.split(/\r?\n/);
  const result: string[] = [];
  let buffer = "";
  let depth = 0;

  for (const raw of rawLines) {
    const clean = raw.replace(/#.*$/, "").trim();
    if (!clean) continue;
    buffer = buffer ? `${buffer} ${clean}` : clean;
    for (const ch of clean) {
      if (ch === "(" || ch === "[" || ch === "{") depth += 1;
      else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    }
    if (depth === 0) {
      result.push(buffer);
      buffer = "";
    }
  }
  if (buffer) result.push(buffer);
  return result;
}

function snakeFromPascal(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .toLowerCase();
}

function normalizeReferentialAction(raw?: string): ReferentialAction {
  const s = (raw || "").trim().toLowerCase().replace(/_/g, " ");
  if (s === "cascade") return "Cascade";
  if (s === "restrict") return "Restrict";
  if (s === "set null" || s === "setnull") return "Set null";
  if (s === "set default" || s === "setdefault") return "Set default";
  return "No action";
}

function makeField(
  partial: Omit<TableField, "id" | "default" | "check" | "comment"> & {
    default?: string;
    check?: string;
    comment?: string;
  },
): TableField {
  return {
    id: nanoid(10),
    default: partial.default ?? "",
    check: partial.check ?? "",
    comment: partial.comment ?? "",
    name: partial.name,
    type: partial.type,
    primary: partial.primary,
    unique: partial.unique,
    notNull: partial.notNull,
    increment: partial.increment,
    ...(partial.isArray ? { isArray: partial.isArray } : {}),
  };
}

function makeTable(
  name: string,
  fields: TableField[],
  colorIdx: number,
  options?: { schema?: string; indices?: DiagramTable["indices"] },
): DiagramTable {
  return {
    id: nanoid(10),
    name,
    ...(options?.schema ? { schema: options.schema } : {}),
    x: 0,
    y: 0,
    color: TABLE_COLORS[colorIdx % TABLE_COLORS.length]!,
    comment: "",
    locked: false,
    fields,
    indices: options?.indices ?? [],
  };
}

function buildEmptyDoc(dialect: DatabaseDialect): DiagramDocument {
  return {
    database: dialect,
    tables: [],
    references: [],
    notes: [],
    areas: [],
    views: [],
    enums: [],
    types: [],
    sqlHeader: "",
    pan: { x: 0, y: 0 },
    zoom: 1,
  };
}

interface PendingFk {
  fromTableName: string;
  fromCols: string[];
  toTableName: string;
  toCols: string[];
  onDelete: ReferentialAction;
  onUpdate: ReferentialAction;
  cardinality: "one_to_one" | "many_to_one";
}

function resolvePendingFks(
  tables: DiagramTable[],
  pending: PendingFk[],
): DiagramRelationship[] {
  const byName = new Map<string, DiagramTable>();
  for (const t of tables) {
    byName.set(t.name.toLowerCase(), t);
    byName.set(snakeFromPascal(t.name), t);
  }

  const refs: DiagramRelationship[] = [];
  for (const fk of pending) {
    const fromTable =
      byName.get(fk.fromTableName.toLowerCase()) ??
      byName.get(snakeFromPascal(fk.fromTableName));
    const toTable =
      byName.get(fk.toTableName.toLowerCase()) ??
      byName.get(snakeFromPascal(fk.toTableName)) ??
      byName.get(`${snakeFromPascal(fk.toTableName)}s`);

    if (!fromTable || !toTable) continue;

    const fromFieldIds: string[] = [];
    const toFieldIds: string[] = [];

    for (let i = 0; i < fk.fromCols.length; i += 1) {
      const fColName = fk.fromCols[i]!;
      const tColName = fk.toCols[i] ?? "id";
      const fField = fromTable.fields.find(
        (f) => f.name.toLowerCase() === fColName.toLowerCase(),
      );
      const tField =
        toTable.fields.find(
          (f) => f.name.toLowerCase() === tColName.toLowerCase(),
        ) ?? toTable.fields.find((f) => f.primary);

      if (fField && tField) {
        fromFieldIds.push(String(fField.id));
        toFieldIds.push(String(tField.id));
      }
    }

    if (fromFieldIds.length === 0) continue;

    refs.push({
      id: nanoid(10),
      name: `fk_${fromTable.name}_${fk.fromCols.join("_")}`,
      startTableId: fromTable.id,
      startFieldId: fromFieldIds[0]!,
      endTableId: toTable.id,
      endFieldId: toFieldIds[0]!,
      ...(fromFieldIds.length > 1
        ? { startFieldIds: fromFieldIds, endFieldIds: toFieldIds }
        : {}),
      cardinality: fk.cardinality,
      updateConstraint: fk.onUpdate,
      deleteConstraint: fk.onDelete,
    });
  }
  return refs;
}

function mapPrismaTypeToSql(prismaType: string, dialect: DatabaseDialect): string {
  const clean = prismaType.replace(/[?[\]]/g, "");
  switch (clean) {
    case "Int":
      return "INT";
    case "BigInt":
      return "BIGINT";
    case "String":
      return "VARCHAR";
    case "Boolean":
      return "BOOLEAN";
    case "DateTime":
      return dialect === "postgresql" ? "TIMESTAMPTZ" : "TIMESTAMP";
    case "Float":
      return "DOUBLE";
    case "Decimal":
      return "DECIMAL";
    case "Json":
      return dialect === "postgresql" ? "JSONB" : "JSON";
    case "Bytes":
      return dialect === "postgresql" ? "BYTEA" : "BLOB";
    default: {
      const unsupported = clean.match(/^Unsupported\("([^"]+)"\)/i);
      if (unsupported) return unsupported[1]!.toUpperCase();
      return clean.toUpperCase();
    }
  }
}

export function importPrismaSchema(
  sourceCode: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  const cleanSource = stripBlockComments(sourceCode);
  const doc = buildEmptyDoc(dialect);
  const enumNames = new Set<string>();
  const modelNameToTable = new Map<string, string>();
  const pendingFks: PendingFk[] = [];

  // 1. Parse enums
  const enumRegex = /enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^}]*)\}/g;
  for (const match of cleanSource.matchAll(enumRegex)) {
    const name = match[1]!;
    const values = match[2]!
      .split(/\r?\n/)
      .map((l) => l.replace(/\/\/.*$/, "").trim())
      .filter((l) => l && !l.startsWith("@@"));
    if (values.length > 0) {
      enumNames.add(name);
      const en: DiagramEnum = { id: nanoid(10), name, values };
      doc.enums.push(en);
    }
  }

  // 2. Parse models
  const modelRegex = /model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^}]*)\}/g;
  let colorIdx = 0;
  for (const match of cleanSource.matchAll(modelRegex)) {
    const modelName = match[1]!;
    const body = match[2]!;
    const lines = body
      .split(/\r?\n/)
      .map((l) => l.replace(/\/\/.*$/, "").trim())
      .filter(Boolean);

    let tableName = snakeFromPascal(modelName);
    let schema: string | undefined;
    const compositePkCols: string[] = [];
    const indices: DiagramTable["indices"] = [];

    for (const line of lines) {
      const mapMatch = line.match(/^@@map\("([^"]+)"\)/);
      if (mapMatch) tableName = mapMatch[1]!;
      const schemaMatch = line.match(/^@@schema\("([^"]+)"\)/);
      if (schemaMatch) schema = schemaMatch[1]!;
      const idMatch = line.match(/^@@id\(\[([^\]]+)\]\)/);
      if (idMatch) {
        idMatch[1]!
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((c) => compositePkCols.push(c));
      }
      const idxMatch = line.match(/^@@(index|unique)\(\[([^\]]+)\]/);
      if (idxMatch) {
        const cols = idxMatch[2]!
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (cols.length > 0) {
          indices.push({
            id: nanoid(8),
            name: `${idxMatch[1] === "unique" ? "uq" : "idx"}_${tableName}_${cols.join("_")}`,
            unique: idxMatch[1] === "unique",
            fields: cols,
          });
        }
      }
    }

    modelNameToTable.set(modelName, tableName);

    const fields: TableField[] = [];
    const fieldNameToColName = new Map<string, string>();

    for (const line of lines) {
      if (line.startsWith("@@")) continue;
      const fieldMatch = line.match(
        /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*(?:\("[^"]+"\))?[?[\]]*)(.*)$/,
      );
      if (!fieldMatch) continue;
      const rawFieldName = fieldMatch[1]!;
      const rawType = fieldMatch[2]!;
      const attrs = fieldMatch[3] || "";

      // Relation field -> extract FK metadata, don't emit as scalar column
      if (attrs.includes("@relation(")) {
        const relMatch = attrs.match(/@relation\(([^)]+)\)/);
        if (relMatch) {
          const relBody = relMatch[1]!;
          const fieldsArr = relBody.match(/fields:\s*\[([^\]]+)\]/);
          const refsArr = relBody.match(/references:\s*\[([^\]]+)\]/);
          const onDeleteMatch = relBody.match(/onDelete:\s*([A-Za-z]+)/);
          const onUpdateMatch = relBody.match(/onUpdate:\s*([A-Za-z]+)/);
          if (fieldsArr && refsArr) {
            pendingFks.push({
              fromTableName: tableName,
              fromCols: fieldsArr[1]!
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              toTableName: rawType.replace(/[?[\]]/g, ""),
              toCols: refsArr[1]!
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              onDelete: normalizeReferentialAction(onDeleteMatch?.[1]),
              onUpdate: normalizeReferentialAction(onUpdateMatch?.[1]),
              cardinality: "many_to_one",
            });
          }
        }
        continue;
      }

      // Skip reverse relation array fields (e.g. orders Order[])
      const baseType = rawType.replace(/[?[\]]/g, "");
      const isScalarOrEnum =
        [
          "Int",
          "BigInt",
          "String",
          "Boolean",
          "DateTime",
          "Float",
          "Decimal",
          "Json",
          "Bytes",
        ].includes(baseType) ||
        baseType.startsWith("Unsupported(") ||
        enumNames.has(baseType);
      if (!isScalarOrEnum) continue;

      const mapCol = attrs.match(/@map\("([^"]+)"\)/);
      const colName = mapCol ? mapCol[1]! : rawFieldName;
      fieldNameToColName.set(rawFieldName, colName);

      const isNullable = rawType.endsWith("?");
      const isArray = rawType.includes("[]");
      const isPrimary =
        attrs.includes("@id") || compositePkCols.includes(rawFieldName);
      const isUnique = attrs.includes("@unique");
      const isIncrement = attrs.includes("autoincrement()");
      const defaultMatch = attrs.match(/@default\(([^)]+)\)/);

      let sqlType = enumNames.has(baseType)
        ? baseType
        : mapPrismaTypeToSql(rawType, dialect);
      if (attrs.includes("@db.Uuid")) sqlType = "UUID";
      else if (attrs.includes("@db.Text")) sqlType = "TEXT";
      else if (attrs.includes("@db.Timestamptz")) sqlType = "TIMESTAMPTZ";

      fields.push(
        makeField({
          name: colName,
          type: sqlType,
          primary: isPrimary,
          unique: isUnique,
          notNull: isPrimary || !isNullable,
          increment: isIncrement,
          isArray,
          ...(defaultMatch && !defaultMatch[1]!.includes("autoincrement")
            ? { default: defaultMatch[1]!.trim() }
            : {}),
        }),
      );
    }

    // Remap composite PKs / pending FKs using @map names if present
    for (const fk of pendingFks) {
      if (fk.fromTableName === tableName) {
        fk.fromCols = fk.fromCols.map((c) => fieldNameToColName.get(c) ?? c);
      }
    }

    doc.tables.push(
      makeTable(tableName, fields, colorIdx, {
        ...(schema ? { schema } : {}),
        indices,
      }),
    );
    colorIdx += 1;
  }

  // Resolve model names to table names in pendingFks
  for (const fk of pendingFks) {
    const mapped = modelNameToTable.get(fk.toTableName);
    if (mapped) fk.toTableName = mapped;
  }

  doc.references = resolvePendingFks(doc.tables, pendingFks);
  if (doc.tables.length === 0) {
    throw new SchemaValidationError(
      "No Prisma models found. Ensure the schema contains valid `model Name { ... }` blocks.",
    );
  }
  return arrangeDiagramTables(doc);
}

export function importDrizzleSchema(
  sourceCode: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  const doc = buildEmptyDoc(dialect);
  const varToTableName = new Map<string, string>();
  const pendingFks: PendingFk[] = [];

  const tableRegex =
    /(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:pgTable|mysqlTable|sqliteTable|mssqlTable)\(\s*["'`]([^"'`]+)["'`]\s*,\s*\{([\s\S]*?)\}\s*(?:,|\))/g;

  let colorIdx = 0;
  for (const match of sourceCode.matchAll(tableRegex)) {
    const varName = match[1]!;
    const tableName = match[2]!;
    const body = match[3]!;
    varToTableName.set(varName, tableName);

    const fields: TableField[] = [];
    const lines = body
      .split(/\r?\n/)
      .map((l) => l.replace(/\/\/.*$/, "").trim())
      .filter(Boolean);

    for (const line of lines) {
      const colMatch = line.match(
        /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z_][A-Za-z0-9_]*)\(([^)]*)\)(.*)$/,
      );
      if (!colMatch) continue;
      const propName = colMatch[1]!;
      const fnName = colMatch[2]!.toLowerCase();
      const fnArgs = colMatch[3] || "";
      const chain = colMatch[4] || "";

      const explicitName = fnArgs.match(/["'`]([^"'`]+)["'`]/);
      const colName = explicitName ? explicitName[1]! : snakeFromPascal(propName);

      const typeMap: Record<string, string> = {
        serial: "SERIAL",
        bigserial: "BIGSERIAL",
        integer: "INT",
        int: "INT",
        bigint: "BIGINT",
        smallint: "SMALLINT",
        varchar: "VARCHAR",
        text: "TEXT",
        char: "CHAR",
        boolean: "BOOLEAN",
        timestamp: dialect === "postgresql" ? "TIMESTAMPTZ" : "TIMESTAMP",
        date: "DATE",
        uuid: "UUID",
        jsonb: "JSONB",
        json: "JSON",
        numeric: "DECIMAL",
        decimal: "DECIMAL",
        real: "FLOAT",
        doubleprecision: "DOUBLE",
      };
      const sqlType = typeMap[fnName] ?? fnName.toUpperCase();
      const isPrimary = chain.includes(".primaryKey(");
      const isNotNull = isPrimary || chain.includes(".notNull(");
      const isUnique = chain.includes(".unique(");
      const isIncrement = fnName.includes("serial") || chain.includes("autoIncrement");

      fields.push(
        makeField({
          name: colName,
          type: sqlType,
          primary: isPrimary,
          unique: isUnique,
          notNull: isNotNull,
          increment: isIncrement,
        }),
      );

      const refMatch = chain.match(
        /\.references\(\s*\(\)\s*=>\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)/,
      );
      if (refMatch) {
        const onDeleteMatch = chain.match(/onDelete:\s*["']([^"']+)["']/);
        pendingFks.push({
          fromTableName: tableName,
          fromCols: [colName],
          toTableName: refMatch[1]!,
          toCols: [snakeFromPascal(refMatch[2]!)],
          onDelete: normalizeReferentialAction(onDeleteMatch?.[1]),
          onUpdate: "No action",
          cardinality: isUnique ? "one_to_one" : "many_to_one",
        });
      }
    }

    doc.tables.push(makeTable(tableName, fields, colorIdx));
    colorIdx += 1;
  }

  for (const fk of pendingFks) {
    const mapped = varToTableName.get(fk.toTableName);
    if (mapped) fk.toTableName = mapped;
  }

  doc.references = resolvePendingFks(doc.tables, pendingFks);
  if (doc.tables.length === 0) {
    throw new SchemaValidationError(
      "No Drizzle table definitions found (`pgTable`, `mysqlTable`, or `sqliteTable`).",
    );
  }
  return arrangeDiagramTables(doc);
}

export function importSqlAlchemySchema(
  sourceCode: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  const doc = buildEmptyDoc(dialect);
  const pendingFks: PendingFk[] = [];

  const classRegex =
    /class\s+([A-Za-z_][A-Za-z0-9_]*)\([^)]*\):([\s\S]*?)(?=\n[ \t]*class\s+(?!Meta\b)|\s*$)/g;

  let colorIdx = 0;
  for (const match of sourceCode.matchAll(classRegex)) {
    const className = match[1]!;
    const body = match[2]!;
    const tblMatch = body.match(/__tablename__\s*=\s*["']([^"']+)["']/);
    const tableName = tblMatch ? tblMatch[1]! : snakeFromPascal(className);

    const fields: TableField[] = [];
    const lines = collapsePythonMultilineStatements(body);

    for (const line of lines) {
      if (
        !line ||
        line.startsWith("#") ||
        line.startsWith("__") ||
        line.includes("relationship(")
      ) {
        continue;
      }
      const colMatch = line.match(
        /^([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*Mapped\[([^\]]+)\])?\s*=\s*(?:mapped_column|Column)\((.*)\)/,
      );
      if (!colMatch) continue;
      const colName = colMatch[1]!;
      const mappedType = (colMatch[2] || "").trim();
      const args = colMatch[3] || "";

      let sqlType = "VARCHAR";
      if (/BigInteger/i.test(args)) sqlType = "BIGINT";
      else if (/Integer|int/i.test(args) || /^int\b/i.test(mappedType))
        sqlType = "INT";
      else if (/UUID/i.test(args)) sqlType = "UUID";
      else if (/Boolean|bool/i.test(args) || /^bool\b/i.test(mappedType))
        sqlType = "BOOLEAN";
      else if (/DateTime|datetime/i.test(args) || /datetime/i.test(mappedType))
        sqlType = dialect === "postgresql" ? "TIMESTAMPTZ" : "TIMESTAMP";
      else if (/Text/i.test(args)) sqlType = "TEXT";
      else if (/Numeric|Decimal/i.test(args)) sqlType = "DECIMAL";
      else if (/JSONB/i.test(args)) sqlType = "JSONB";
      else if (/JSON/i.test(args)) sqlType = "JSON";

      const isPrimary = /primary_key\s*=\s*True/i.test(args);
      const isUnique = /unique\s*=\s*True/i.test(args);
      const isNullable =
        /nullable\s*=\s*True/i.test(args) ||
        mappedType.startsWith("Optional[") ||
        mappedType.includes("| None");
      const isIncrement = /autoincrement\s*=\s*True/i.test(args);

      fields.push(
        makeField({
          name: colName,
          type: sqlType,
          primary: isPrimary,
          unique: isUnique,
          notNull: isPrimary || !isNullable,
          increment: isIncrement,
        }),
      );

      const fkMatch = args.match(
        /ForeignKey\(\s*["']([^."']+)\.([^"']+)["']([^)]*)\)/,
      );
      if (fkMatch) {
        const onDeleteMatch = fkMatch[3]?.match(/ondelete\s*=\s*["']([^"']+)["']/i);
        pendingFks.push({
          fromTableName: tableName,
          fromCols: [colName],
          toTableName: fkMatch[1]!,
          toCols: [fkMatch[2]!],
          onDelete: normalizeReferentialAction(onDeleteMatch?.[1]),
          onUpdate: "No action",
          cardinality: isUnique ? "one_to_one" : "many_to_one",
        });
      }
    }

    if (fields.length > 0) {
      doc.tables.push(makeTable(tableName, fields, colorIdx));
      colorIdx += 1;
    }
  }

  doc.references = resolvePendingFks(doc.tables, pendingFks);
  if (doc.tables.length === 0) {
    throw new SchemaValidationError(
      "No SQLAlchemy models found. Ensure classes use `mapped_column(...)` or `Column(...)`.",
    );
  }
  return arrangeDiagramTables(doc);
}

export function importDjangoSchema(
  sourceCode: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  const doc = buildEmptyDoc(dialect);
  const classToTable = new Map<string, string>();
  const pendingFks: PendingFk[] = [];

  const classRegex =
    /class\s+([A-Za-z_][A-Za-z0-9_]*)\([^)]*Model[^)]*\):([\s\S]*?)(?=\n[ \t]*class\s+(?!Meta\b)|\s*$)/g;

  let colorIdx = 0;
  for (const match of sourceCode.matchAll(classRegex)) {
    const className = match[1]!;
    const body = match[2]!;
    const dbTableMatch = body.match(/db_table\s*=\s*["']([^"']+)["']/);
    const tableName = dbTableMatch
      ? dbTableMatch[1]!
      : snakeFromPascal(className);
    classToTable.set(className, tableName);

    const fields: TableField[] = [];
    const lines = collapsePythonMultilineStatements(body);

    for (const line of lines) {
      if (!line || line.startsWith("#") || line.startsWith("class Meta")) {
        continue;
      }
      const fieldMatch = line.match(
        /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*models\.([A-Za-z_][A-Za-z0-9_]*)\((.*)\)/,
      );
      if (!fieldMatch) continue;
      const rawName = fieldMatch[1]!;
      const djangoField = fieldMatch[2]!;
      const args = fieldMatch[3] || "";

      const isPrimary =
        /primary_key\s*=\s*True/i.test(args) ||
        djangoField === "AutoField" ||
        djangoField === "BigAutoField";
      const isUnique =
        /unique\s*=\s*True/i.test(args) || djangoField === "OneToOneField";
      const isNullable = /null\s*=\s*True/i.test(args);

      if (djangoField === "ForeignKey" || djangoField === "OneToOneField") {
        const targetMatch = args.match(/^["']?([A-Za-z_][A-Za-z0-9_]*)["']?/);
        const onDeleteMatch = args.match(/on_delete\s*=\s*models\.([A-Z_]+)/);
        const fkColName = rawName.endsWith("_id") ? rawName : `${rawName}_id`;
        fields.push(
          makeField({
            name: fkColName,
            type: "BIGINT",
            primary: isPrimary,
            unique: isUnique,
            notNull: isPrimary || !isNullable,
            increment: false,
          }),
        );
        if (targetMatch) {
          pendingFks.push({
            fromTableName: tableName,
            fromCols: [fkColName],
            toTableName: targetMatch[1]!,
            toCols: ["id"],
            onDelete: normalizeReferentialAction(onDeleteMatch?.[1]),
            onUpdate: "No action",
            cardinality:
              djangoField === "OneToOneField" ? "one_to_one" : "many_to_one",
          });
        }
        continue;
      }

      const typeMap: Record<string, string> = {
        AutoField: "INT",
        BigAutoField: "BIGINT",
        IntegerField: "INT",
        BigIntegerField: "BIGINT",
        SmallIntegerField: "SMALLINT",
        CharField: "VARCHAR",
        EmailField: "VARCHAR",
        SlugField: "VARCHAR",
        TextField: "TEXT",
        BooleanField: "BOOLEAN",
        DateTimeField: dialect === "postgresql" ? "TIMESTAMPTZ" : "TIMESTAMP",
        DateField: "DATE",
        DecimalField: "DECIMAL",
        FloatField: "DOUBLE",
        UUIDField: "UUID",
        JSONField: dialect === "postgresql" ? "JSONB" : "JSON",
      };

      fields.push(
        makeField({
          name: rawName,
          type: typeMap[djangoField] ?? "VARCHAR",
          primary: isPrimary,
          unique: isUnique,
          notNull: isPrimary || !isNullable,
          increment: djangoField === "AutoField" || djangoField === "BigAutoField",
        }),
      );
    }

    if (fields.length > 0) {
      if (!fields.some((f) => f.primary)) {
        fields.unshift(
          makeField({
            name: "id",
            type: "BIGINT",
            primary: true,
            unique: true,
            notNull: true,
            increment: true,
          }),
        );
      }
      doc.tables.push(makeTable(tableName, fields, colorIdx));
      colorIdx += 1;
    }
  }

  for (const fk of pendingFks) {
    const mapped = classToTable.get(fk.toTableName);
    if (mapped) fk.toTableName = mapped;
  }

  doc.references = resolvePendingFks(doc.tables, pendingFks);
  if (doc.tables.length === 0) {
    throw new SchemaValidationError(
      "No Django models found. Ensure classes inherit from `models.Model`.",
    );
  }
  return arrangeDiagramTables(doc);
}

export function importOrmSchema(
  format: OrmFormat,
  sourceCode: string,
  dialect: DatabaseDialect,
): DiagramDocument {
  switch (format) {
    case "prisma":
      return importPrismaSchema(sourceCode, dialect);
    case "drizzle":
      return importDrizzleSchema(sourceCode, dialect);
    case "sqlalchemy":
      return importSqlAlchemySchema(sourceCode, dialect);
    case "django":
      return importDjangoSchema(sourceCode, dialect);
  }
}
