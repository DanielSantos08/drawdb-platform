import { z } from "zod";

export const DatabaseDialectSchema = z.enum([
  "mysql",
  "postgresql",
  "transactsql",
  "sqlite",
  "mariadb",
  "oraclesql",
  "generic",
]);

export type DatabaseDialect = z.infer<typeof DatabaseDialectSchema>;

export const CardinalitySchema = z.enum([
  "one_to_one",
  "one_to_many",
  "many_to_one",
]);

export type Cardinality = z.infer<typeof CardinalitySchema>;

export const ReferentialActionSchema = z.enum([
  "No action",
  "Restrict",
  "Cascade",
  "Set null",
  "Set default",
]);

export type ReferentialAction = z.infer<typeof ReferentialActionSchema>;

export interface ActorIdentity {
  id: string;
  name: string;
  kind: "human" | "mcp-agent" | "system";
  color?: string;
}

export interface GeneratedColumnSpec {
  expression: string;
  stored: boolean;
}

export interface TableField {
  id: string;
  name: string;
  type: string;
  size?: number | string;
  default: string;
  check: string;
  primary: boolean;
  unique: boolean;
  unsigned?: boolean;
  notNull: boolean;
  increment: boolean;
  comment: string;
  values?: string[];
  isArray?: boolean;
  generated?: GeneratedColumnSpec;
}

export interface TableIndex {
  id: number | string;
  name: string;
  unique: boolean;
  fields: string[];
  method?: string;
  where?: string;
}

export interface TableDialectOptions {
  systemVersioning?: boolean;
  inherits?: string[];
  strict?: boolean;
  withoutRowId?: boolean;
  engine?: string;
  charset?: string;
  partitionBy?: string;
}

export interface DiagramTable {
  id: string;
  name: string;
  schema?: string;
  x: number;
  y: number;
  locked: boolean;
  fields: TableField[];
  comment: string;
  indices: TableIndex[];
  uniqueConstraints?: Array<{ id: string; name: string; fields: string[] }>;
  inherits?: string[];
  options?: TableDialectOptions;
  color: string;
  collapsed?: boolean;
  width?: number;
}

export interface RelationshipFieldPair {
  startFieldId: string;
  endFieldId: string;
}

export interface RelationshipWaypoint {
  x: number;
  y: number;
}

export interface DiagramRelationship {
  id: string;
  name: string;
  startTableId: string;
  startFieldId: string;
  endTableId: string;
  endFieldId: string;
  fields?: RelationshipFieldPair[];
  waypoints?: RelationshipWaypoint[];
  cardinality: Cardinality;
  updateConstraint: ReferentialAction | string;
  deleteConstraint: ReferentialAction | string;
}

export interface DiagramArea {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  locked: boolean;
}

export interface DiagramNote {
  id: number | string;
  x: number;
  y: number;
  title: string;
  content: string;
  locked: boolean;
  color: string;
  width: number;
  height: number;
}

export interface DiagramEnum {
  id?: string;
  name: string;
  values: string[];
}

export interface DiagramCustomType {
  id?: string;
  name: string;
  fields: Array<Partial<TableField> & { name: string; type: string }>;
  comment: string;
}

export const ViewJoinTypeSchema = z.enum(["INNER", "LEFT", "RIGHT", "FULL"]);
export type ViewJoinType = z.infer<typeof ViewJoinTypeSchema>;

export const ViewConditionOperatorSchema = z.enum([
  "=",
  "<>",
  ">",
  ">=",
  "<",
  "<=",
  "LIKE",
  "IN",
  "IS NULL",
  "IS NOT NULL",
]);
export type ViewConditionOperator = z.infer<typeof ViewConditionOperatorSchema>;

export interface DiagramViewJoin {
  id: string;
  type: ViewJoinType;
  tableId: string | null;
  on: {
    leftTableId: string;
    leftFieldId: string;
    rightFieldId: string;
  } | null;
}

export interface DiagramViewColumn {
  id: string;
  tableId: string | null;
  fieldId: string | null;
  alias: string;
}

export interface DiagramViewCondition {
  id: string;
  connector: "AND" | "OR";
  tableId: string | null;
  fieldId: string | null;
  operator: ViewConditionOperator;
  value: string;
}

export interface DiagramView {
  id: string;
  name: string;
  x: number;
  y: number;
  baseTableId: string | null;
  joins: DiagramViewJoin[];
  columns: DiagramViewColumn[];
  conditions: DiagramViewCondition[];
  comment: string;
  materialized: boolean;
  color: string;
  locked: boolean;
  width?: number;
}

export interface DiagramDocument {
  database: DatabaseDialect;
  tables: DiagramTable[];
  references: DiagramRelationship[];
  notes: DiagramNote[];
  areas: DiagramArea[];
  views: DiagramView[];
  enums: DiagramEnum[];
  types: DiagramCustomType[];
  extensions?: string[];
  sqlHeader: string;
  pan: { x: number; y: number };
  zoom: number;
  gistId?: string;
}

export interface DiagramRecord {
  id: string;
  workspaceId: string | null;
  ownerUserId: string | null;
  name: string;
  description: string;
  document: DiagramDocument;
  revision: number;
  latestVersion: number;
  sizeBytes: number;
  owner: ActorIdentity | null;
  updatedBy: ActorIdentity | null;
  createdAt: string;
  updatedAt: string;
}

export interface DiagramSummary {
  diagramId: string;
  workspaceId: string | null;
  ownerUserId: string | null;
  name: string;
  description: string;
  database: DatabaseDialect;
  revision: number;
  latestVersion: number;
  sizeBytes: number;
  tableCount: number;
  relationshipCount: number;
  isStarred?: boolean;
  githubLinked?: boolean;
  owner: { id: string; username: string } | null;
  lastModified: string;
  createdAt: string;
}

export type RevisionKind = "version" | "change";

export type RevisionSource =
  | "editor"
  | "collab-delta"
  | "mcp"
  | "ai-assistant"
  | "github-pull"
  | "restore"
  | "import"
  | "manual-version";

export interface RevisionGitHubMetadata {
  repoOwner: string;
  repoName: string;
  branch: string;
  commitSha: string;
  commitUrl?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  filesWritten: string[];
  syncedAt: string;
}

export interface DiagramRevisionMetadata {
  github?: RevisionGitHubMetadata;
}

export interface DiagramRevision {
  revisionId: string;
  diagramId: string;
  revision: number;
  kind: RevisionKind;
  versionNumber: number | null;
  summary: string;
  source: RevisionSource;
  actor: ActorIdentity | null;
  metadata?: DiagramRevisionMetadata | null;
  document: DiagramDocument;
  createdAt: string;
}

export interface DiagramRevisionMeta {
  revisionId: string;
  diagramId: string;
  revision: number;
  kind: RevisionKind;
  versionNumber: number | null;
  summary: string;
  source: RevisionSource;
  actor: ActorIdentity | null;
  metadata?: DiagramRevisionMetadata | null;
  tableCount: number;
  relationshipCount: number;
  createdAt: string;
}

export function createEmptyDiagramDocument(
  database: DatabaseDialect = "postgresql",
): DiagramDocument {
  return {
    database,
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
    gistId: "",
  };
}

export function getRelationshipFieldPairs(
  ref: Pick<DiagramRelationship, "startFieldId" | "endFieldId" | "fields">,
): RelationshipFieldPair[] {
  if (Array.isArray(ref.fields) && ref.fields.length > 0) {
    return ref.fields.filter(
      (pair): pair is RelationshipFieldPair =>
        Boolean(pair?.startFieldId && pair?.endFieldId),
    );
  }
  if (ref.startFieldId && ref.endFieldId) {
    return [{ startFieldId: ref.startFieldId, endFieldId: ref.endFieldId }];
  }
  return [];
}

export function normalizeDiagramDocument(
  raw: Partial<DiagramDocument> & { relationships?: DiagramRelationship[]; subjectAreas?: DiagramArea[] },
): DiagramDocument {
  const parsedDb = DatabaseDialectSchema.safeParse(raw.database);
  const database: DatabaseDialect = parsedDb.success
    ? parsedDb.data
    : "generic";

  return {
    database,
    tables: Array.isArray(raw.tables) ? structuredClone(raw.tables) : [],
    references: Array.isArray(raw.references)
      ? structuredClone(raw.references)
      : Array.isArray(raw.relationships)
        ? structuredClone(raw.relationships)
        : [],
    notes: Array.isArray(raw.notes) ? structuredClone(raw.notes) : [],
    areas: Array.isArray(raw.areas)
      ? structuredClone(raw.areas)
      : Array.isArray(raw.subjectAreas)
        ? structuredClone(raw.subjectAreas)
        : [],
    views: Array.isArray(raw.views) ? structuredClone(raw.views) : [],
    enums: Array.isArray(raw.enums) ? structuredClone(raw.enums) : [],
    types: Array.isArray(raw.types) ? structuredClone(raw.types) : [],
    ...(Array.isArray(raw.extensions)
      ? { extensions: structuredClone(raw.extensions) }
      : {}),
    sqlHeader: typeof raw.sqlHeader === "string" ? raw.sqlHeader : "",
    pan:
      raw.pan &&
      typeof raw.pan.x === "number" &&
      typeof raw.pan.y === "number"
        ? { x: raw.pan.x, y: raw.pan.y }
        : { x: 0, y: 0 },
    zoom: typeof raw.zoom === "number" && Number.isFinite(raw.zoom) ? raw.zoom : 1,
    gistId: typeof raw.gistId === "string" ? raw.gistId : "",
  };
}
