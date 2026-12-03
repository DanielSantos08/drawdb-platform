import type { DatabaseSync } from "node:sqlite";
import type {
  Workspace,
  WorkspaceInvite,
  WorkspaceKind,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceSummary,
} from "../../domain/entities/workspace.js";
import type {
  CreateWorkspaceInviteParams,
  CreateWorkspaceParams,
  IWorkspaceRepository,
} from "../../domain/ports/workspacePorts.js";
import { runInTransaction } from "./sqliteDatabase.js";

interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  kind: WorkspaceKind;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

interface WorkspaceSummaryRow extends WorkspaceRow {
  my_role: WorkspaceRole;
  member_count: number;
  diagram_count: number;
}

interface MemberJoinRow {
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  joined_at: string;
  email: string;
  username: string;
  display_name: string;
  avatar_color: string;
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    kind: row.kind,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteWorkspaceRepository implements IWorkspaceRepository {
  constructor(private readonly db: DatabaseSync) {}

  createWorkspaceWithOwner(params: CreateWorkspaceParams): Workspace {
    return runInTransaction(this.db, () => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO workspaces (
            id, name, slug, kind, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.name.trim(),
          params.slug.trim().toLowerCase(),
          params.kind,
          params.createdByUserId,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
           VALUES (?, ?, 'owner', ?)`,
        )
        .run(params.id, params.createdByUserId, now);

      return this.findById(params.id)!;
    });
  }

  findById(id: string): Workspace | null {
    const row = this.db
      .prepare(`SELECT * FROM workspaces WHERE id = ?`)
      .get(id) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  findBySlug(slug: string): Workspace | null {
    const row = this.db
      .prepare(`SELECT * FROM workspaces WHERE slug = ? COLLATE NOCASE`)
      .get(slug.trim()) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  findPersonalWorkspaceForUser(userId: string): Workspace | null {
    const row = this.db
      .prepare(
        `SELECT * FROM workspaces
         WHERE created_by_user_id = ? AND kind = 'personal'
         LIMIT 1`,
      )
      .get(userId) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  listWorkspacesForUser(userId: string): WorkspaceSummary[] {
    const rows = this.db
      .prepare(
        `SELECT w.*,
                wm.role AS my_role,
                (SELECT COUNT(*) FROM workspace_members m2 WHERE m2.workspace_id = w.id) AS member_count,
                (SELECT COUNT(*) FROM diagrams d WHERE d.workspace_id = w.id) AS diagram_count
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
         WHERE wm.user_id = ?
         ORDER BY CASE WHEN w.kind = 'personal' THEN 0 ELSE 1 END, w.created_at ASC`,
      )
      .all(userId) as unknown as WorkspaceSummaryRow[];

    return rows.map((row) => ({
      ...mapWorkspace(row),
      myRole: row.my_role,
      memberCount: Number(row.member_count),
      diagramCount: Number(row.diagram_count),
    }));
  }

  updateWorkspaceName(id: string, name: string): Workspace | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?`)
      .run(name.trim(), now, id);
    if (Number(res.changes) === 0) return null;
    return this.findById(id);
  }

  deleteWorkspace(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  getMemberRole(workspaceId: string, userId: string): WorkspaceRole | null {
    const row = this.db
      .prepare(
        `SELECT role FROM workspace_members
         WHERE workspace_id = ? AND user_id = ?`,
      )
      .get(workspaceId, userId) as { role: WorkspaceRole } | undefined;
    return row?.role ?? null;
  }

  listMembers(workspaceId: string): WorkspaceMember[] {
    const rows = this.db
      .prepare(
        `SELECT wm.workspace_id, wm.user_id, wm.role, wm.joined_at,
                u.email, u.username, u.display_name, u.avatar_color
         FROM workspace_members wm
         JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = ?
         ORDER BY CASE wm.role
           WHEN 'owner' THEN 0
           WHEN 'admin' THEN 1
           WHEN 'editor' THEN 2
           ELSE 3
         END, wm.joined_at ASC`,
      )
      .all(workspaceId) as unknown as MemberJoinRow[];

    return rows.map((r) => ({
      workspaceId: r.workspace_id,
      userId: r.user_id,
      email: r.email,
      username: r.username,
      displayName: r.display_name,
      avatarColor: r.avatar_color,
      role: r.role,
      joinedAt: r.joined_at,
    }));
  }

  upsertMember(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): WorkspaceMember | null {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (workspace_id, user_id)
         DO UPDATE SET role = excluded.role`,
      )
      .run(workspaceId, userId, role, now);

    const members = this.listMembers(workspaceId);
    return members.find((m) => m.userId === userId) ?? null;
  }

  removeMember(workspaceId: string, userId: string): boolean {
    const res = this.db
      .prepare(
        `DELETE FROM workspace_members
         WHERE workspace_id = ? AND user_id = ?`,
      )
      .run(workspaceId, userId);
    return Number(res.changes) > 0;
  }

  countOwners(workspaceId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM workspace_members
         WHERE workspace_id = ? AND role = 'owner'`,
      )
      .get(workspaceId) as { cnt: number };
    return Number(row.cnt);
  }

  createInvite(params: CreateWorkspaceInviteParams): WorkspaceInvite {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workspace_invites (
          id, workspace_id, email, role, token_hash,
          invited_by_user_id, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.workspaceId,
        params.email ? params.email.trim().toLowerCase() : null,
        params.role,
        params.tokenHash,
        params.invitedByUserId,
        params.expiresAt,
        now,
      );
    return this.findInviteByTokenHash(params.tokenHash)!;
  }

  listInvitesByWorkspace(workspaceId: string): WorkspaceInvite[] {
    const rows = this.db
      .prepare(
        `SELECT wi.id, wi.workspace_id, wi.email, wi.role,
                wi.invited_by_user_id, wi.expires_at, wi.accepted_at, wi.created_at,
                w.name AS workspace_name,
                u.display_name AS invited_by_name
         FROM workspace_invites wi
         JOIN workspaces w ON w.id = wi.workspace_id
         LEFT JOIN users u ON u.id = wi.invited_by_user_id
         WHERE wi.workspace_id = ?
         ORDER BY wi.created_at DESC`,
      )
      .all(workspaceId) as unknown as Array<{
      id: string;
      workspace_id: string;
      email: string | null;
      role: WorkspaceRole;
      invited_by_user_id: string;
      expires_at: string;
      accepted_at: string | null;
      created_at: string;
      workspace_name: string;
      invited_by_name: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      workspaceName: r.workspace_name,
      email: r.email,
      role: r.role,
      invitedByUserId: r.invited_by_user_id,
      invitedByName: r.invited_by_name ?? undefined,
      expiresAt: r.expires_at,
      acceptedAt: r.accepted_at,
      createdAt: r.created_at,
    }));
  }

  findInviteByTokenHash(tokenHash: string): WorkspaceInvite | null {
    const row = this.db
      .prepare(
        `SELECT wi.id, wi.workspace_id, wi.email, wi.role,
                wi.invited_by_user_id, wi.expires_at, wi.accepted_at, wi.created_at,
                w.name AS workspace_name,
                u.display_name AS invited_by_name
         FROM workspace_invites wi
         JOIN workspaces w ON w.id = wi.workspace_id
         LEFT JOIN users u ON u.id = wi.invited_by_user_id
         WHERE wi.token_hash = ?`,
      )
      .get(tokenHash) as unknown as
      | {
          id: string;
          workspace_id: string;
          email: string | null;
          role: WorkspaceRole;
          invited_by_user_id: string;
          expires_at: string;
          accepted_at: string | null;
          created_at: string;
          workspace_name: string;
          invited_by_name: string | null;
        }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      workspaceName: row.workspace_name,
      email: row.email,
      role: row.role,
      invitedByUserId: row.invited_by_user_id,
      invitedByName: row.invited_by_name ?? undefined,
      expiresAt: row.expires_at,
      acceptedAt: row.accepted_at,
      createdAt: row.created_at,
    };
  }

  markInviteAccepted(inviteId: string, acceptedAt: string): void {
    this.db
      .prepare(`UPDATE workspace_invites SET accepted_at = ? WHERE id = ?`)
      .run(acceptedAt, inviteId);
  }

  deleteInvite(workspaceId: string, inviteId: string): boolean {
    const res = this.db
      .prepare(
        `DELETE FROM workspace_invites WHERE id = ? AND workspace_id = ?`,
      )
      .run(inviteId, workspaceId);
    return Number(res.changes) > 0;
  }
}
