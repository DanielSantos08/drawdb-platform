import { nanoid } from "nanoid";
import type { DatabaseSync } from "node:sqlite";
import {
  normalizeDiagramDocument,
  type ActorIdentity,
  type DiagramRevision,
  type DiagramRevisionMeta,
  type RevisionKind,
  type RevisionSource,
} from "../../domain/entities/diagram.js";
import type {
  CreateRevisionParams,
  IRevisionRepository,
} from "../../domain/ports/repositories.js";
import { runInTransaction } from "./sqliteDatabase.js";

interface RevisionRow {
  revision_id: string;
  diagram_id: string;
  revision: number;
  kind: RevisionKind;
  version_number: number | null;
  summary: string;
  source: RevisionSource;
  actor_json: string | null;
  document_json: string;
  table_count: number;
  relationship_count: number;
  created_at: string;
}

export class SqliteRevisionRepository implements IRevisionRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly maxChangesPerDiagram = 100,
  ) {}

  recordRevision(params: CreateRevisionParams): DiagramRevision {
    return runInTransaction(this.db, () => {
      const revisionId = nanoid(12);
      const normalized = normalizeDiagramDocument(params.document);
      const serialized = JSON.stringify(normalized);
      const now = new Date().toISOString();
      const actorJson = params.actor ? JSON.stringify(params.actor) : null;
      const kind: RevisionKind = params.kind ?? "change";
      const versionNumber =
        kind === "version" ? (params.versionNumber ?? null) : null;

      this.db
        .prepare(
          `INSERT INTO diagram_revisions (
            revision_id, diagram_id, revision, kind, version_number, summary,
            source, actor_json, document_json, table_count, relationship_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          revisionId,
          params.diagramId,
          params.revision,
          kind,
          versionNumber,
          params.summary,
          params.source,
          actorJson,
          serialized,
          normalized.tables.length,
          normalized.references.length,
          now,
        );

      // Keep automatic change history bounded per diagram; NEVER auto-prune manual versions
      if (kind === "change") {
        this.db
          .prepare(
            `DELETE FROM diagram_revisions
             WHERE diagram_id = ?
               AND kind = 'change'
               AND revision_id NOT IN (
                 SELECT revision_id
                 FROM diagram_revisions
                 WHERE diagram_id = ?
                   AND kind = 'change'
                 ORDER BY created_at DESC, revision DESC
                 LIMIT ?
               )`,
          )
          .run(params.diagramId, params.diagramId, this.maxChangesPerDiagram);
      }

      return {
        revisionId,
        diagramId: params.diagramId,
        revision: params.revision,
        kind,
        versionNumber,
        summary: params.summary,
        source: params.source,
        actor: params.actor,
        document: normalized,
        createdAt: now,
      };
    });
  }

  listRevisions(
    diagramId: string,
    limit = 50,
    kind?: RevisionKind,
  ): DiagramRevisionMeta[] {
    let rows: Omit<RevisionRow, "document_json">[];
    if (kind === "version") {
      rows = this.db
        .prepare(
          `SELECT revision_id, diagram_id, revision, kind, version_number, summary, source,
                  actor_json, table_count, relationship_count, created_at
           FROM diagram_revisions
           WHERE diagram_id = ? AND kind = 'version'
           ORDER BY version_number DESC, created_at DESC
           LIMIT ?`,
        )
        .all(diagramId, limit) as unknown as Omit<RevisionRow, "document_json">[];
    } else if (kind === "change") {
      rows = this.db
        .prepare(
          `SELECT revision_id, diagram_id, revision, kind, version_number, summary, source,
                  actor_json, table_count, relationship_count, created_at
           FROM diagram_revisions
           WHERE diagram_id = ? AND kind = 'change'
           ORDER BY created_at DESC, revision DESC
           LIMIT ?`,
        )
        .all(diagramId, limit) as unknown as Omit<RevisionRow, "document_json">[];
    } else {
      rows = this.db
        .prepare(
          `SELECT revision_id, diagram_id, revision, kind, version_number, summary, source,
                  actor_json, table_count, relationship_count, created_at
           FROM diagram_revisions
           WHERE diagram_id = ?
           ORDER BY created_at DESC, revision DESC
           LIMIT ?`,
        )
        .all(diagramId, limit) as unknown as Omit<RevisionRow, "document_json">[];
    }

    return rows.map((row) => ({
      revisionId: row.revision_id,
      diagramId: row.diagram_id,
      revision: row.revision,
      kind: row.kind ?? "change",
      versionNumber: row.version_number ?? null,
      summary: row.summary,
      source: row.source,
      actor: row.actor_json ? (JSON.parse(row.actor_json) as ActorIdentity) : null,
      tableCount: row.table_count,
      relationshipCount: row.relationship_count,
      createdAt: row.created_at,
    }));
  }

  findRevision(diagramId: string, revisionId: string): DiagramRevision | null {
    const row = this.db
      .prepare(
        `SELECT * FROM diagram_revisions
         WHERE diagram_id = ? AND revision_id = ?`,
      )
      .get(diagramId, revisionId) as unknown as RevisionRow | undefined;

    if (!row) return null;

    return {
      revisionId: row.revision_id,
      diagramId: row.diagram_id,
      revision: row.revision,
      kind: row.kind ?? "change",
      versionNumber: row.version_number ?? null,
      summary: row.summary,
      source: row.source,
      actor: row.actor_json ? (JSON.parse(row.actor_json) as ActorIdentity) : null,
      document: normalizeDiagramDocument(JSON.parse(row.document_json)),
      createdAt: row.created_at,
    };
  }
}
