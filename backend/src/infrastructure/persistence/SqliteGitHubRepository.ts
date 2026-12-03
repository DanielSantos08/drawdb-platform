import type { DatabaseSync } from "node:sqlite";
import {
  deriveLegacyGitHubFormat,
  resolveGitHubExportFormats,
  type DiagramGitHubLink,
  type GitHubExportFormat,
  type GitHubSchemaFormat,
  type IGitHubPersistenceRepository,
  type WorkspaceGitHubConnectionRecord,
} from "../../domain/entities/github.js";

interface ConnectionRow {
  workspace_id: string;
  api_base_url: string;
  token_encrypted: string;
  token_hint: string;
  connected_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

interface LinkRow {
  diagram_id: string;
  repo_owner: string;
  repo_name: string;
  branch: string;
  file_path: string;
  format: GitHubSchemaFormat;
  formats_json: string | null;
  include_version_snapshots: number | null;
  last_commit_sha: string | null;
  last_synced_at: string | null;
  updated_at: string;
}

export class SqliteGitHubRepository implements IGitHubPersistenceRepository {
  constructor(private readonly db: DatabaseSync) {}

  getWorkspaceConnection(
    workspaceId: string,
  ): WorkspaceGitHubConnectionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM workspace_github_connections WHERE workspace_id = ?`,
      )
      .get(workspaceId) as unknown as ConnectionRow | undefined;
    if (!row) return null;
    return {
      workspaceId: row.workspace_id,
      apiBaseUrl: row.api_base_url,
      tokenEncrypted: row.token_encrypted,
      tokenHint: row.token_hint,
      connectedByUserId: row.connected_by_user_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  upsertWorkspaceConnection(params: {
    workspaceId: string;
    apiBaseUrl: string;
    tokenEncrypted: string;
    tokenHint: string;
    connectedByUserId: string;
  }): WorkspaceGitHubConnectionRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workspace_github_connections (
          workspace_id, api_base_url, token_encrypted, token_hint,
          connected_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (workspace_id)
        DO UPDATE SET
          api_base_url = excluded.api_base_url,
          token_encrypted = excluded.token_encrypted,
          token_hint = excluded.token_hint,
          connected_by_user_id = excluded.connected_by_user_id,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.workspaceId,
        params.apiBaseUrl,
        params.tokenEncrypted,
        params.tokenHint,
        params.connectedByUserId,
        now,
        now,
      );
    return this.getWorkspaceConnection(params.workspaceId)!;
  }

  deleteWorkspaceConnection(workspaceId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM workspace_github_connections WHERE workspace_id = ?`)
      .run(workspaceId);
    return Number(res.changes) > 0;
  }

  getDiagramLink(diagramId: string): DiagramGitHubLink | null {
    const row = this.db
      .prepare(`SELECT * FROM diagram_github_links WHERE diagram_id = ?`)
      .get(diagramId) as unknown as LinkRow | undefined;
    if (!row) return null;

    let parsedFormats: GitHubExportFormat[] | null = null;
    if (row.formats_json) {
      try {
        parsedFormats = JSON.parse(row.formats_json) as GitHubExportFormat[];
      } catch {
        parsedFormats = null;
      }
    }
    const formats = resolveGitHubExportFormats(parsedFormats, row.format);

    return {
      diagramId: row.diagram_id,
      repoOwner: row.repo_owner,
      repoName: row.repo_name,
      branch: row.branch,
      filePath: row.file_path,
      format: row.format,
      formats,
      includeVersionSnapshots: row.include_version_snapshots !== 0,
      lastCommitSha: row.last_commit_sha,
      lastSyncedAt: row.last_synced_at,
      updatedAt: row.updated_at,
    };
  }

  upsertDiagramLink(params: {
    diagramId: string;
    repoOwner: string;
    repoName: string;
    branch: string;
    filePath: string;
    format?: GitHubSchemaFormat;
    formats?: GitHubExportFormat[];
    includeVersionSnapshots?: boolean;
    lastCommitSha?: string | null;
    lastSyncedAt?: string | null;
  }): DiagramGitHubLink {
    const now = new Date().toISOString();
    const existing = this.getDiagramLink(params.diagramId);
    const sha =
      params.lastCommitSha !== undefined
        ? params.lastCommitSha
        : (existing?.lastCommitSha ?? null);
    const syncedAt =
      params.lastSyncedAt !== undefined
        ? params.lastSyncedAt
        : (existing?.lastSyncedAt ?? null);

    const resolvedFormats = resolveGitHubExportFormats(
      params.formats,
      params.format ?? existing?.format,
    );
    const legacyFormat =
      params.format ?? deriveLegacyGitHubFormat(resolvedFormats);
    const includeVersionSnapshots =
      params.includeVersionSnapshots !== undefined
        ? params.includeVersionSnapshots
        : (existing?.includeVersionSnapshots ?? true);

    this.db
      .prepare(
        `INSERT INTO diagram_github_links (
          diagram_id, repo_owner, repo_name, branch, file_path,
          format, formats_json, include_version_snapshots,
          last_commit_sha, last_synced_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (diagram_id)
        DO UPDATE SET
          repo_owner = excluded.repo_owner,
          repo_name = excluded.repo_name,
          branch = excluded.branch,
          file_path = excluded.file_path,
          format = excluded.format,
          formats_json = excluded.formats_json,
          include_version_snapshots = excluded.include_version_snapshots,
          last_commit_sha = excluded.last_commit_sha,
          last_synced_at = excluded.last_synced_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.diagramId,
        params.repoOwner.trim(),
        params.repoName.trim(),
        params.branch.trim(),
        params.filePath.trim().replace(/^\/+/, ""),
        legacyFormat,
        JSON.stringify(resolvedFormats),
        includeVersionSnapshots ? 1 : 0,
        sha,
        syncedAt,
        now,
      );

    return this.getDiagramLink(params.diagramId)!;
  }

  deleteDiagramLink(diagramId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM diagram_github_links WHERE diagram_id = ?`)
      .run(diagramId);
    return Number(res.changes) > 0;
  }
}
