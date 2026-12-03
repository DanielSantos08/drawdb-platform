import { z } from "zod";

export const GitHubSchemaFormatSchema = z.enum(["sql", "dbml", "both"]);
export type GitHubSchemaFormat = z.infer<typeof GitHubSchemaFormatSchema>;

export interface WorkspaceGitHubConnectionRecord {
  workspaceId: string;
  apiBaseUrl: string;
  tokenEncrypted: string;
  tokenHint: string;
  connectedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceGitHubConnectionView {
  connected: boolean;
  workspaceId: string;
  apiBaseUrl: string;
  tokenHint: string | null;
  updatedAt: string | null;
}

export interface DiagramGitHubLink {
  diagramId: string;
  repoOwner: string;
  repoName: string;
  branch: string;
  filePath: string;
  format: GitHubSchemaFormat;
  lastCommitSha: string | null;
  lastSyncedAt: string | null;
  updatedAt: string;
}

export interface IGitHubPersistenceRepository {
  getWorkspaceConnection(
    workspaceId: string,
  ): WorkspaceGitHubConnectionRecord | null;
  upsertWorkspaceConnection(params: {
    workspaceId: string;
    apiBaseUrl: string;
    tokenEncrypted: string;
    tokenHint: string;
    connectedByUserId: string;
  }): WorkspaceGitHubConnectionRecord;
  deleteWorkspaceConnection(workspaceId: string): boolean;

  getDiagramLink(diagramId: string): DiagramGitHubLink | null;
  upsertDiagramLink(params: {
    diagramId: string;
    repoOwner: string;
    repoName: string;
    branch: string;
    filePath: string;
    format: GitHubSchemaFormat;
    lastCommitSha?: string | null;
    lastSyncedAt?: string | null;
  }): DiagramGitHubLink;
  deleteDiagramLink(diagramId: string): boolean;
}
