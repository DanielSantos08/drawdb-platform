import type {
  ActorIdentity,
  DatabaseDialect,
  DiagramDocument,
  DiagramRecord,
  DiagramRevision,
  DiagramRevisionMeta,
  DiagramRevisionMetadata,
  DiagramSummary,
  RevisionKind,
  RevisionSource,
} from "../entities/diagram.js";
import type { DomainEvent, DomainEventHandler } from "../events/domainEvents.js";

export interface SaveDiagramParams {
  id: string;
  workspaceId?: string | null;
  ownerUserId?: string | null;
  name: string;
  description?: string;
  document: DiagramDocument;
  expectedRevision?: number;
  actor: ActorIdentity | null;
}

export type SaveDiagramResult =
  | { status: "created" | "updated" | "unchanged"; record: DiagramRecord }
  | { status: "conflict"; current: DiagramRecord };

export interface IDiagramRepository {
  listSummaries(): DiagramSummary[];
  findById(id: string): DiagramRecord | null;
  save(params: SaveDiagramParams): SaveDiagramResult;
  updateMetadata(
    id: string,
    patch: { name?: string; description?: string; workspaceId?: string },
  ): DiagramRecord | null;
  incrementLatestVersion(id: string): number;
  starDiagram(userId: string, diagramId: string): void;
  unstarDiagram(userId: string, diagramId: string): void;
  listStarredDiagramIds(userId: string): Set<string>;
  listGitHubLinkedDiagramIds(): Set<string>;
  deleteById(id: string): boolean;
}

export interface CreateRevisionParams {
  diagramId: string;
  revision: number;
  kind?: RevisionKind;
  versionNumber?: number | null;
  summary: string;
  source: RevisionSource;
  actor: ActorIdentity | null;
  metadata?: DiagramRevisionMetadata | null;
  document: DiagramDocument;
}

export interface IRevisionRepository {
  recordRevision(params: CreateRevisionParams): DiagramRevision;
  listRevisions(
    diagramId: string,
    limit?: number,
    kind?: RevisionKind,
  ): DiagramRevisionMeta[];
  findRevision(diagramId: string, revisionId: string): DiagramRevision | null;
  updateRevisionMetadata(
    diagramId: string,
    revisionId: string,
    metadata: DiagramRevisionMetadata,
  ): DiagramRevisionMeta | null;
}

export interface IDomainEventBus {
  publish(event: DomainEvent): void;
  subscribe(handler: DomainEventHandler): () => void;
}

export interface ISchemaCodec {
  exportSql(document: DiagramDocument, dialectOverride?: DatabaseDialect): string;
  exportDbml(document: DiagramDocument): string;
  exportMermaid(document: DiagramDocument): string;
  importDbml(dbmlSource: string, targetDialect?: DatabaseDialect): DiagramDocument;
  importSql(sqlSource: string, dialect: DatabaseDialect): DiagramDocument;
}
