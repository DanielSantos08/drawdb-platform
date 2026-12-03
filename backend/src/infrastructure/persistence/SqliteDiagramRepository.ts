import type { DatabaseSync } from "node:sqlite";
import {
  normalizeDiagramDocument,
  type ActorIdentity,
  type DatabaseDialect,
  type DiagramRecord,
  type DiagramSummary,
} from "../../domain/entities/diagram.js";
import type {
  IDiagramRepository,
  SaveDiagramParams,
  SaveDiagramResult,
} from "../../domain/ports/repositories.js";
import { runInTransaction } from "./sqliteDatabase.js";

interface DiagramRow {
  id: string;
  workspace_id: string | null;
  owner_user_id: string | null;
  name: string;
  description: string | null;
  database_dialect: string;
  document_json: string;
  size_bytes: number;
  table_count: number;
  relationship_count: number;
  revision: number;
  latest_version: number;
  owner_json: string | null;
  updated_by_json: string | null;
  created_at: string;
  updated_at: string;
}

function parseActor(raw: string | null): ActorIdentity | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ActorIdentity;
  } catch {
    return null;
  }
}

function hydrateDiagramRow(row: DiagramRow): DiagramRecord {
  const parsedDoc = normalizeDiagramDocument(JSON.parse(row.document_json));
  return {
    id: row.id,
    workspaceId: row.workspace_id ?? null,
    ownerUserId: row.owner_user_id ?? null,
    name: row.name,
    description: row.description ?? "",
    document: parsedDoc,
    revision: row.revision,
    latestVersion: row.latest_version ?? 0,
    sizeBytes: row.size_bytes,
    owner: parseActor(row.owner_json),
    updatedBy: parseActor(row.updated_by_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteDiagramRepository implements IDiagramRepository {
  constructor(private readonly db: DatabaseSync) {}

  listSummaries(): DiagramSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, workspace_id, owner_user_id, name, description, database_dialect,
                size_bytes, table_count, relationship_count, revision,
                latest_version, owner_json, created_at, updated_at
         FROM diagrams
         ORDER BY updated_at DESC`,
      )
      .all() as unknown as Omit<DiagramRow, "document_json" | "updated_by_json">[];

    return rows.map((row) => {
      const owner = parseActor(row.owner_json);
      return {
        diagramId: row.id,
        workspaceId: row.workspace_id ?? null,
        ownerUserId: row.owner_user_id ?? null,
        name: row.name,
        description: row.description ?? "",
        database: (row.database_dialect || "generic") as DatabaseDialect,
        revision: row.revision,
        latestVersion: row.latest_version ?? 0,
        sizeBytes: row.size_bytes,
        tableCount: row.table_count,
        relationshipCount: row.relationship_count,
        owner: owner ? { id: owner.id, username: owner.name } : null,
        lastModified: row.updated_at,
        createdAt: row.created_at,
      };
    });
  }

  findById(id: string): DiagramRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM diagrams WHERE id = ?`)
      .get(id) as unknown as DiagramRow | undefined;

    return row ? hydrateDiagramRow(row) : null;
  }

  save(params: SaveDiagramParams): SaveDiagramResult {
    return runInTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT * FROM diagrams WHERE id = ?`)
        .get(params.id) as unknown as DiagramRow | undefined;

      const normalized = normalizeDiagramDocument(params.document);
      const serialized = JSON.stringify(normalized);
      const sizeBytes = Buffer.byteLength(serialized, "utf8");
      const tableCount = normalized.tables.length;
      const relationshipCount = normalized.references.length;
      const now = new Date().toISOString();
      const actorJson = params.actor ? JSON.stringify(params.actor) : null;

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO diagrams (
              id, workspace_id, owner_user_id, name, description, database_dialect,
              document_json, size_bytes, table_count, relationship_count,
              revision, owner_json, updated_by_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
          )
          .run(
            params.id,
            params.workspaceId ?? null,
            params.ownerUserId ?? null,
            params.name,
            params.description?.trim() ?? "",
            normalized.database,
            serialized,
            sizeBytes,
            tableCount,
            relationshipCount,
            actorJson,
            actorJson,
            now,
            now,
          );

        const created = this.findById(params.id)!;
        return { status: "created", record: created };
      }

      if (
        typeof params.expectedRevision === "number" &&
        params.expectedRevision !== existing.revision
      ) {
        return { status: "conflict", current: hydrateDiagramRow(existing) };
      }

      const nextDescription =
        params.description !== undefined
          ? params.description.trim()
          : (existing.description ?? "");

      if (
        existing.name === params.name &&
        (existing.description ?? "") === nextDescription &&
        existing.document_json === serialized &&
        (params.workspaceId === undefined ||
          params.workspaceId === existing.workspace_id)
      ) {
        return { status: "unchanged", record: hydrateDiagramRow(existing) };
      }

      const nextRevision = existing.revision + 1;
      const nextWorkspaceId =
        params.workspaceId !== undefined
          ? params.workspaceId
          : existing.workspace_id;

      this.db
        .prepare(
          `UPDATE diagrams
           SET workspace_id = ?,
               name = ?,
               description = ?,
               database_dialect = ?,
               document_json = ?,
               size_bytes = ?,
               table_count = ?,
               relationship_count = ?,
               revision = ?,
               updated_by_json = COALESCE(?, updated_by_json),
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextWorkspaceId,
          params.name,
          nextDescription,
          normalized.database,
          serialized,
          sizeBytes,
          tableCount,
          relationshipCount,
          nextRevision,
          actorJson,
          now,
          params.id,
        );

      const updated = this.findById(params.id)!;
      return { status: "updated", record: updated };
    });
  }

  updateMetadata(
    id: string,
    patch: { name?: string; description?: string; workspaceId?: string },
  ): DiagramRecord | null {
    return runInTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT * FROM diagrams WHERE id = ?`)
        .get(id) as unknown as DiagramRow | undefined;
      if (!existing) return null;

      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE diagrams
           SET name = ?,
               description = ?,
               workspace_id = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
          patch.description !== undefined
            ? patch.description.trim()
            : (existing.description ?? ""),
          patch.workspaceId !== undefined ? patch.workspaceId : existing.workspace_id,
          now,
          id,
        );

      return this.findById(id);
    });
  }

  starDiagram(userId: string, diagramId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_diagram_stars (user_id, diagram_id, created_at)
         VALUES (?, ?, ?)`,
      )
      .run(userId, diagramId, now);
  }

  unstarDiagram(userId: string, diagramId: string): void {
    this.db
      .prepare(
        `DELETE FROM user_diagram_stars
         WHERE user_id = ? AND diagram_id = ?`,
      )
      .run(userId, diagramId);
  }

  listStarredDiagramIds(userId: string): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT diagram_id FROM user_diagram_stars WHERE user_id = ?`,
      )
      .all(userId) as unknown as Array<{ diagram_id: string }>;
    return new Set(rows.map((r) => r.diagram_id));
  }

  listGitHubLinkedDiagramIds(): Set<string> {
    const rows = this.db
      .prepare(`SELECT diagram_id FROM diagram_github_links`)
      .all() as unknown as Array<{ diagram_id: string }>;
    return new Set(rows.map((r) => r.diagram_id));
  }

  incrementLatestVersion(id: string): number {
    return runInTransaction(this.db, () => {
      const row = this.db
        .prepare(`SELECT latest_version FROM diagrams WHERE id = ?`)
        .get(id) as unknown as { latest_version?: number } | undefined;
      const nextVersion = (row?.latest_version ?? 0) + 1;
      this.db
        .prepare(`UPDATE diagrams SET latest_version = ? WHERE id = ?`)
        .run(nextVersion, id);
      return nextVersion;
    });
  }

  deleteById(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM diagrams WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }
}
