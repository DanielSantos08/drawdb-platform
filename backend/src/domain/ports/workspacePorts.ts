import type {
  Workspace,
  WorkspaceInvite,
  WorkspaceKind,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceSummary,
} from "../entities/workspace.js";

export interface CreateWorkspaceParams {
  id: string;
  name: string;
  slug: string;
  kind: WorkspaceKind;
  createdByUserId: string;
}

export interface CreateWorkspaceInviteParams {
  id: string;
  workspaceId: string;
  email: string | null;
  role: WorkspaceRole;
  tokenHash: string;
  invitedByUserId: string;
  expiresAt: string;
}

export interface IWorkspaceRepository {
  createWorkspaceWithOwner(params: CreateWorkspaceParams): Workspace;
  findById(id: string): Workspace | null;
  findBySlug(slug: string): Workspace | null;
  findPersonalWorkspaceForUser(userId: string): Workspace | null;
  listWorkspacesForUser(userId: string): WorkspaceSummary[];
  updateWorkspaceName(id: string, name: string): Workspace | null;
  deleteWorkspace(id: string): boolean;

  getMemberRole(workspaceId: string, userId: string): WorkspaceRole | null;
  listMembers(workspaceId: string): WorkspaceMember[];
  upsertMember(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): WorkspaceMember | null;
  removeMember(workspaceId: string, userId: string): boolean;
  countOwners(workspaceId: string): number;

  createInvite(params: CreateWorkspaceInviteParams): WorkspaceInvite;
  listInvitesByWorkspace(workspaceId: string): WorkspaceInvite[];
  findInviteByTokenHash(tokenHash: string): WorkspaceInvite | null;
  markInviteAccepted(inviteId: string, acceptedAt: string): void;
  deleteInvite(workspaceId: string, inviteId: string): boolean;
}
