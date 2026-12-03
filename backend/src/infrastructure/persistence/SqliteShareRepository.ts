import type { DatabaseSync } from "node:sqlite";
import type {
  DiagramShareRecord,
  IDiagramShareRepository,
  ShareVisibility,
} from "../../domain/entities/share.js";

interface ShareLinkRow {
  id: string;
  diagram_id: string;
  visibility: Exclude<ShareVisibility, "disabled">;
  token_hash: string;
  token_encrypted: string;
  expires_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: ShareLinkRow): DiagramShareRecord {
  return {
    id: row.id,
    diagramId: row.diagram_id,
    visibility: row.visibility,
    tokenHash: row.token_hash,
    tokenEncrypted: row.token_encrypted,
    expiresAt: row.expires_at,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteShareRepository implements IDiagramShareRepository {
  constructor(private readonly db: DatabaseSync) {}

  findByDiagramId(diagramId: string): DiagramShareRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM diagram_share_links WHERE diagram_id = ?`)
      .get(diagramId) as unknown as ShareLinkRow | undefined;
    return row ? mapRow(row) : null;
  }

  findByDiagramAndTokenHash(
    diagramId: string,
    tokenHash: string,
  ): DiagramShareRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM diagram_share_links
         WHERE diagram_id = ? AND token_hash = ?`,
      )
      .get(diagramId, tokenHash) as unknown as ShareLinkRow | undefined;
    return row ? mapRow(row) : null;
  }

  upsert(params: {
    id: string;
    diagramId: string;
    visibility: Exclude<ShareVisibility, "disabled">;
    tokenHash: string;
    tokenEncrypted: string;
    expiresAt: string | null;
    createdByUserId: string | null;
  }): DiagramShareRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO diagram_share_links (
          id, diagram_id, visibility, token_hash, token_encrypted,
          expires_at, created_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (diagram_id)
        DO UPDATE SET
          visibility = excluded.visibility,
          token_hash = excluded.token_hash,
          token_encrypted = excluded.token_encrypted,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.id,
        params.diagramId,
        params.visibility,
        params.tokenHash,
        params.tokenEncrypted,
        params.expiresAt,
        params.createdByUserId,
        now,
        now,
      );

    return this.findByDiagramId(params.diagramId)!;
  }

  deleteByDiagramId(diagramId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM diagram_share_links WHERE diagram_id = ?`)
      .run(diagramId);
    return Number(res.changes) > 0;
  }
}
