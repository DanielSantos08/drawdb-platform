import type { ActorIdentity } from "../domain/entities/diagram.js";
import type {
  DiagramGitHubLink,
  GitHubSchemaFormat,
  IGitHubPersistenceRepository,
  WorkspaceGitHubConnectionView,
} from "../domain/entities/github.js";
import type { AuthenticatedPrincipal } from "../domain/entities/security.js";
import {
  DomainError,
  ForbiddenError,
  SchemaValidationError,
} from "../domain/errors.js";
import type { ISchemaCodec } from "../domain/ports/repositories.js";
import {
  GitHubRestClient,
  type GitHubBranchSummary,
  type GitHubRepoSummary,
} from "../infrastructure/github/GitHubRestClient.js";
import type { SecretVault } from "../infrastructure/security/SecretVault.js";
import type { AuthorizationService } from "./AuthorizationService.js";
import type { DiagramApplicationService } from "./DiagramApplicationService.js";

function actorFromPrincipal(principal: AuthenticatedPrincipal): ActorIdentity {
  if (principal.kind !== "anonymous") {
    return {
      id: principal.user.id,
      name: principal.user.displayName,
      kind: "human",
      color: principal.user.avatarColor,
    };
  }
  return { id: "system", name: "GitHub Sync", kind: "system" };
}

function buildDbmlCompanionPath(filePath: string): string {
  if (filePath.toLowerCase().endsWith(".sql")) {
    return `${filePath.slice(0, -4)}.dbml`;
  }
  if (filePath.toLowerCase().endsWith(".dbml")) {
    return filePath;
  }
  return `${filePath}.dbml`;
}

function buildSqlPath(filePath: string): string {
  if (filePath.toLowerCase().endsWith(".dbml")) {
    return `${filePath.slice(0, -5)}.sql`;
  }
  return filePath;
}

export class GitHubSyncApplicationService {
  constructor(
    private readonly githubRepo: IGitHubPersistenceRepository,
    private readonly authorizationService: AuthorizationService,
    private readonly diagramService: DiagramApplicationService,
    private readonly codec: ISchemaCodec,
    private readonly vault: SecretVault,
  ) {}

  private requireWorkspaceAdmin(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): string {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (role !== "owner" && role !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can configure GitHub integrations.",
      );
    }
    return principal.kind !== "anonymous" ? principal.user.id : "system";
  }

  private createClientForWorkspace(workspaceId: string): GitHubRestClient {
    const conn = this.githubRepo.getWorkspaceConnection(workspaceId);
    if (!conn) {
      throw new DomainError(
        "GitHub integration is not connected for this workspace.",
        "GITHUB_NOT_CONNECTED",
        400,
      );
    }
    const token = this.vault.decrypt(conn.tokenEncrypted);
    return new GitHubRestClient(token, conn.apiBaseUrl);
  }

  connectWorkspace(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    params: { token: string; apiBaseUrl?: string },
  ): WorkspaceGitHubConnectionView {
    const actorUserId = this.requireWorkspaceAdmin(principal, workspaceId);
    const cleanToken = params.token.trim();
    if (cleanToken.length < 8) {
      throw new SchemaValidationError("GitHub access token is invalid.");
    }

    const apiBaseUrl = (
      params.apiBaseUrl?.trim() || "https://api.github.com"
    ).replace(/\/+$/, "");

    const tokenHint = `...${cleanToken.slice(-4)}`;
    const tokenEncrypted = this.vault.encrypt(cleanToken);

    const saved = this.githubRepo.upsertWorkspaceConnection({
      workspaceId,
      apiBaseUrl,
      tokenEncrypted,
      tokenHint,
      connectedByUserId: actorUserId,
    });

    return {
      connected: true,
      workspaceId: saved.workspaceId,
      apiBaseUrl: saved.apiBaseUrl,
      tokenHint: saved.tokenHint,
      updatedAt: saved.updatedAt,
    };
  }

  getWorkspaceConnection(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): WorkspaceGitHubConnectionView {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (!role) {
      throw new ForbiddenError("You are not a member of this workspace.");
    }

    const conn = this.githubRepo.getWorkspaceConnection(workspaceId);
    if (!conn) {
      return {
        connected: false,
        workspaceId,
        apiBaseUrl: "https://api.github.com",
        tokenHint: null,
        updatedAt: null,
      };
    }

    return {
      connected: true,
      workspaceId: conn.workspaceId,
      apiBaseUrl: conn.apiBaseUrl,
      tokenHint: conn.tokenHint,
      updatedAt: conn.updatedAt,
    };
  }

  disconnectWorkspace(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): void {
    this.requireWorkspaceAdmin(principal, workspaceId);
    this.githubRepo.deleteWorkspaceConnection(workspaceId);
  }

  async listRepositories(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): Promise<GitHubRepoSummary[]> {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (!role || role === "viewer") {
      throw new ForbiddenError(
        "Editor permissions or higher are required to browse workspace GitHub repositories.",
      );
    }
    const client = this.createClientForWorkspace(workspaceId);
    return client.listRepositories();
  }

  async listBranches(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    owner: string,
    repo: string,
  ): Promise<GitHubBranchSummary[]> {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (!role || role === "viewer") {
      throw new ForbiddenError(
        "Editor permissions or higher are required to list repository branches.",
      );
    }
    const client = this.createClientForWorkspace(workspaceId);
    return client.listBranches(owner, repo);
  }

  getDiagramLink(
    principal: AuthenticatedPrincipal,
    diagramId: string,
  ): DiagramGitHubLink | null {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "read",
    );
    return this.githubRepo.getDiagramLink(diagramId);
  }

  linkDiagram(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    params: {
      repoOwner: string;
      repoName: string;
      branch: string;
      filePath: string;
      format: GitHubSchemaFormat;
    },
  ): DiagramGitHubLink {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "write",
    );

    return this.githubRepo.upsertDiagramLink({
      diagramId,
      repoOwner: params.repoOwner,
      repoName: params.repoName,
      branch: params.branch,
      filePath: params.filePath,
      format: params.format,
    });
  }

  async pushDiagram(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    params: {
      mode: "commit" | "pull_request";
      commitMessage?: string;
      branch?: string;
      prBranch?: string;
      prTitle?: string;
      prBody?: string;
    },
  ): Promise<{
    branch: string;
    commitSha: string;
    filesWritten: string[];
    pullRequest?: { number: number; htmlUrl: string };
  }> {
    const { diagram } = this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "write",
    );
    if (!diagram.workspaceId) {
      throw new DomainError(
        "Diagram must belong to a workspace to sync with GitHub.",
        "WORKSPACE_REQUIRED",
        400,
      );
    }

    const link = this.githubRepo.getDiagramLink(diagramId);
    if (!link) {
      throw new DomainError(
        "Configure a GitHub repository link for this diagram before pushing.",
        "GITHUB_LINK_MISSING",
        400,
      );
    }

    const client = this.createClientForWorkspace(diagram.workspaceId);
    const baseBranch = params.branch?.trim() || link.branch;
    let targetBranch = baseBranch;

    if (params.mode === "pull_request") {
      targetBranch =
        params.prBranch?.trim() ||
        `drawdb/schema-v${diagram.revision}-${Date.now().toString(36)}`;
      const headSha = await client.getBranchHeadSha(
        link.repoOwner,
        link.repoName,
        baseBranch,
      );
      await client.createBranch(
        link.repoOwner,
        link.repoName,
        targetBranch,
        headSha,
      );
    }

    const filesToWrite: Array<{ path: string; content: string }> = [];
    if (link.format === "sql" || link.format === "both") {
      filesToWrite.push({
        path: buildSqlPath(link.filePath),
        content: this.codec.exportSql(diagram.document),
      });
    }
    if (link.format === "dbml" || link.format === "both") {
      filesToWrite.push({
        path: buildDbmlCompanionPath(link.filePath),
        content: this.codec.exportDbml(diagram.document),
      });
    }

    const commitMessage =
      params.commitMessage?.trim() ||
      `chore(schema): update "${diagram.name}" (rev v${diagram.revision})`;

    let lastCommitSha = "";
    for (const file of filesToWrite) {
      const existingFile = await client.getFile(
        link.repoOwner,
        link.repoName,
        file.path,
        targetBranch,
      );
      const committed = await client.upsertFile({
        owner: link.repoOwner,
        repo: link.repoName,
        filePath: file.path,
        branch: targetBranch,
        content: file.content,
        message: commitMessage,
        existingSha: existingFile?.sha,
      });
      lastCommitSha = committed.commitSha;
    }

    let pullRequest: { number: number; htmlUrl: string } | undefined;
    if (params.mode === "pull_request") {
      pullRequest = await client.createPullRequest({
        owner: link.repoOwner,
        repo: link.repoName,
        title:
          params.prTitle?.trim() ||
          `Update database schema: ${diagram.name} (v${diagram.revision})`,
        body:
          params.prBody?.trim() ||
          `Automated schema export from drawDB Self-Hosted Platform.\n\n- **Diagram:** ${diagram.name}\n- **Dialect:** ${diagram.document.database}\n- **Tables:** ${diagram.document.tables.length}\n- **Relationships:** ${diagram.document.references.length}`,
        head: targetBranch,
        base: baseBranch,
      });
    }

    this.githubRepo.upsertDiagramLink({
      ...link,
      lastCommitSha,
      lastSyncedAt: new Date().toISOString(),
    });

    return {
      branch: targetBranch,
      commitSha: lastCommitSha,
      filesWritten: filesToWrite.map((f) => f.path),
      ...(pullRequest ? { pullRequest } : {}),
    };
  }

  async pullDiagram(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    params: {
      branch?: string;
      filePath?: string;
      format?: "sql" | "dbml";
      mode?: "replace" | "merge";
    } = {},
  ) {
    const { diagram } = this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "write",
    );
    if (!diagram.workspaceId) {
      throw new DomainError(
        "Diagram must belong to a workspace to pull from GitHub.",
        "WORKSPACE_REQUIRED",
        400,
      );
    }

    const link = this.githubRepo.getDiagramLink(diagramId);
    if (!link) {
      throw new DomainError(
        "Configure a GitHub repository link for this diagram before pulling.",
        "GITHUB_LINK_MISSING",
        400,
      );
    }

    const client = this.createClientForWorkspace(diagram.workspaceId);
    const branch = params.branch?.trim() || link.branch;
    const filePath = params.filePath?.trim() || link.filePath;

    const remoteFile = await client.getFile(
      link.repoOwner,
      link.repoName,
      filePath,
      branch,
    );
    if (!remoteFile) {
      throw new DomainError(
        `File "${filePath}" was not found on branch "${branch}" of ${link.repoOwner}/${link.repoName}.`,
        "GITHUB_FILE_NOT_FOUND",
        404,
      );
    }

    const inferredFormat: "sql" | "dbml" =
      params.format ??
      (filePath.toLowerCase().endsWith(".dbml") || link.format === "dbml"
        ? "dbml"
        : "sql");

    const parsedDoc =
      inferredFormat === "dbml"
        ? this.codec.importDbml(remoteFile.content, diagram.document.database)
        : this.codec.importSql(remoteFile.content, diagram.document.database);

    const nextDoc =
      params.mode === "merge"
        ? {
            ...diagram.document,
            tables: [...diagram.document.tables, ...parsedDoc.tables],
            references: [...diagram.document.references, ...parsedDoc.references],
            enums: [...diagram.document.enums, ...parsedDoc.enums],
          }
        : {
            ...parsedDoc,
            notes: diagram.document.notes,
            areas: diagram.document.areas,
            views: diagram.document.views,
          };

    const updated = this.diagramService.saveSnapshot({
      id: diagram.id,
      name: diagram.name,
      document: nextDoc,
      actor: actorFromPrincipal(principal),
      source: "github-pull",
      summary: `Pulled ${inferredFormat.toUpperCase()} from ${link.repoOwner}/${link.repoName}@${branch}:${filePath}`,
      broadcast: true,
    });

    this.githubRepo.upsertDiagramLink({
      ...link,
      lastCommitSha: remoteFile.sha,
      lastSyncedAt: new Date().toISOString(),
    });

    return {
      diagramId: updated.id,
      revision: updated.revision,
      tableCount: updated.document.tables.length,
      relationshipCount: updated.document.references.length,
      sourceSha: remoteFile.sha,
    };
  }
}
