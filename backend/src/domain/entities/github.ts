import { z } from "zod";

export const GitHubSchemaFormatSchema = z.enum(["sql", "dbml", "both"]);
export type GitHubSchemaFormat = z.infer<typeof GitHubSchemaFormatSchema>;

export const GitHubExportFormatSchema = z.enum([
  "sql",
  "dbml",
  "json",
  "mermaid",
  "prisma",
  "drizzle",
  "sqlalchemy",
  "django",
  "graphml",
  "graphql",
  "pgq",
]);
export type GitHubExportFormat = z.infer<typeof GitHubExportFormatSchema>;

export function resolveGitHubExportFormats(
  formats: GitHubExportFormat[] | null | undefined,
  legacyFormat?: GitHubSchemaFormat | null,
): GitHubExportFormat[] {
  if (Array.isArray(formats) && formats.length > 0) {
    const unique = Array.from(
      new Set(
        formats.filter((f): f is GitHubExportFormat =>
          GitHubExportFormatSchema.safeParse(f).success,
        ),
      ),
    );
    if (unique.length > 0) return unique;
  }
  if (legacyFormat === "both") return ["sql", "dbml"];
  if (legacyFormat === "dbml") return ["dbml"];
  return ["sql"];
}

export function deriveLegacyGitHubFormat(
  formats: GitHubExportFormat[],
): GitHubSchemaFormat {
  const hasSql = formats.includes("sql");
  const hasDbml = formats.includes("dbml");
  if (hasSql && hasDbml) return "both";
  if (hasDbml && !hasSql) return "dbml";
  return "sql";
}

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
  formats: GitHubExportFormat[];
  includeVersionSnapshots: boolean;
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
    format?: GitHubSchemaFormat;
    formats?: GitHubExportFormat[];
    includeVersionSnapshots?: boolean;
    lastCommitSha?: string | null;
    lastSyncedAt?: string | null;
  }): DiagramGitHubLink;
  deleteDiagramLink(diagramId: string): boolean;
}
