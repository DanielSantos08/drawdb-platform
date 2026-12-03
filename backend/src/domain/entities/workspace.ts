import { z } from "zod";

export const WorkspaceRoleSchema = z.enum([
  "owner",
  "admin",
  "editor",
  "viewer",
]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const WorkspaceKindSchema = z.enum(["personal", "team"]);
export type WorkspaceKind = z.infer<typeof WorkspaceKindSchema>;

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  kind: WorkspaceKind;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSummary extends Workspace {
  myRole: WorkspaceRole;
  memberCount: number;
  diagramCount: number;
}

export interface WorkspaceMember {
  workspaceId: string;
  userId: string;
  email: string;
  username: string;
  displayName: string;
  avatarColor: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  email: string | null;
  role: WorkspaceRole;
  invitedByUserId: string;
  invitedByName?: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface DiagramAccessDecision {
  role:
    | WorkspaceRole
    | "public_editor"
    | "public_viewer"
    | "anonymous_open";
  canRead: true;
  canWrite: boolean;
  canDelete: boolean;
  canManageShare: boolean;
}
