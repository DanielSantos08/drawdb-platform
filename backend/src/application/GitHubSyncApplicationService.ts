import {
  normalizeDiagramDocument,
  type ActorIdentity,
  type DatabaseDialect,
  type DiagramDocument,
} from "../domain/entities/diagram.js";
import {
  deriveLegacyGitHubFormat,
  resolveGitHubExportFormats,
  type DiagramGitHubLink,
  type GitHubExportFormat,
  type GitHubSchemaFormat,
  type IGitHubPersistenceRepository,
  type WorkspaceGitHubConnectionView,
} from "../domain/entities/github.js";
import { defaultOrmCodecRegistry } from "../infrastructure/orms/OrmCodecRegistry.js";
import { defaultGraphMlCodec } from "../infrastructure/graphs/GraphMlCodec.js";
import { defaultGraphQlSdlCodec } from "../infrastructure/graphs/GraphQlSdlCodec.js";
import { defaultSqlPgqCodec } from "../infrastructure/graphs/SqlPgqCodec.js";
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
  type GitHubRepoFileSummary,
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

interface ParsedGitPath {
  baseDir: string;
  fileStem: string;
  isDirectoryMode: boolean;
}

export function parseGitHubTargetPath(rawPath: string): ParsedGitPath {
  const cleaned = rawPath.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (!cleaned) {
    return { baseDir: "schemas", fileStem: "schema", isDirectoryMode: true };
  }

  const lower = cleaned.toLowerCase();
  const knownExtensions = [
    ".drawdb.json",
    ".sql",
    ".dbml",
    ".json",
    ".mmd",
  ];
  const matchedExt = knownExtensions.find((ext) => lower.endsWith(ext));

  if (!matchedExt) {
    return {
      baseDir: cleaned,
      fileStem: "schema",
      isDirectoryMode: true,
    };
  }

  const withoutExt = cleaned.slice(0, -matchedExt.length);
  const slashIdx = withoutExt.lastIndexOf("/");
  if (slashIdx === -1) {
    return {
      baseDir: "",
      fileStem: withoutExt || "schema",
      isDirectoryMode: false,
    };
  }

  return {
    baseDir: withoutExt.slice(0, slashIdx),
    fileStem: withoutExt.slice(slashIdx + 1) || "schema",
    isDirectoryMode: false,
  };
}

function joinGitPath(...segments: string[]): string {
  return segments
    .map((s) => s.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
}

function formatExtension(format: GitHubExportFormat): string {
  switch (format) {
    case "sql":
      return ".sql";
    case "dbml":
      return ".dbml";
    case "json":
      return ".drawdb.json";
    case "mermaid":
      return ".mmd";
    case "prisma":
      return ".prisma";
    case "drizzle":
      return ".drizzle.ts";
    case "sqlalchemy":
      return ".sqlalchemy.py";
    case "django":
      return ".django.py";
    case "graphml":
      return ".graphml";
    case "graphql":
      return ".graphql";
    case "pgq":
      return ".pgq.sql";
  }
}

export function serializeDiagramToDrawDbJson(params: {
  diagramId: string;
  name: string;
  description?: string;
  revision: number;
  versionTag: string;
  document: DiagramDocument;
}): string {
  const { document } = params;
  return JSON.stringify(
    {
      name: params.name,
      database: document.database,
      tables: document.tables,
      relationships: document.references,
      notes: document.notes,
      subjectAreas: document.areas,
      views: document.views,
      enums: document.enums,
      types: document.types,
      sqlHeader: document.sqlHeader,
      pan: document.pan,
      zoom: document.zoom,
      platformMeta: {
        schemaVersion: 1,
        diagramId: params.diagramId,
        description: params.description ?? "",
        version: params.versionTag,
        revision: params.revision,
        exportedAt: new Date().toISOString(),
      },
    },
    null,
    2,
  );
}

export function parseDrawDbJsonDocument(
  rawJson: string,
  fallbackDialect: DatabaseDialect,
): DiagramDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new SchemaValidationError(
      `Invalid JSON diagram file: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SchemaValidationError(
      "JSON file does not contain a valid drawDB diagram object.",
    );
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.tables)) {
    throw new SchemaValidationError(
      'JSON file is missing a "tables" array (not a drawDB diagram snapshot).',
    );
  }
  return normalizeDiagramDocument({
    ...(obj as Partial<DiagramDocument>),
    database:
      typeof obj.database === "string"
        ? (obj.database as DatabaseDialect)
        : fallbackDialect,
  });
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

  async listRepositoryFiles(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    owner: string,
    repo: string,
    branch: string,
  ): Promise<GitHubRepoFileSummary[]> {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (!role || role === "viewer") {
      throw new ForbiddenError(
        "Editor permissions or higher are required to browse repository files.",
      );
    }
    const client = this.createClientForWorkspace(workspaceId);
    return client.listRepositoryFiles(owner, repo, branch);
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
      format?: GitHubSchemaFormat;
      formats?: GitHubExportFormat[];
      includeVersionSnapshots?: boolean;
    },
  ): DiagramGitHubLink {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "write",
    );

    const resolvedFormats = resolveGitHubExportFormats(
      params.formats,
      params.format,
    );
    const legacyFormat =
      params.format ?? deriveLegacyGitHubFormat(resolvedFormats);

    return this.githubRepo.upsertDiagramLink({
      diagramId,
      repoOwner: params.repoOwner,
      repoName: params.repoName,
      branch: params.branch,
      filePath: params.filePath,
      format: legacyFormat,
      formats: resolvedFormats,
      includeVersionSnapshots: params.includeVersionSnapshots,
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
      revisionId?: string;
      formats?: GitHubExportFormat[];
      includeVersionSnapshots?: boolean;
    },
  ): Promise<{
    branch: string;
    commitSha: string;
    commitUrl: string | null;
    filesWritten: string[];
    formatsExported: GitHubExportFormat[];
    versionArchivePath?: string;
    pullRequest?: { number: number; htmlUrl: string };
    revisionId?: string;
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

    const targetRevision = params.revisionId
      ? this.diagramService.getRevisionOrThrow(diagramId, params.revisionId)
      : null;
    const sourceDocument = targetRevision
      ? targetRevision.document
      : diagram.document;
    const versionTag =
      targetRevision?.versionNumber != null
        ? `v${targetRevision.versionNumber}`
        : diagram.latestVersion > 0
          ? `v${diagram.latestVersion}`
          : `rev-${diagram.revision}`;

    const selectedFormats = resolveGitHubExportFormats(
      params.formats ?? link.formats,
      link.format,
    );
    const shouldWriteVersionArchive =
      Boolean(targetRevision?.kind === "version" && targetRevision.versionNumber != null) &&
      (params.includeVersionSnapshots ?? link.includeVersionSnapshots ?? true);

    const client = this.createClientForWorkspace(diagram.workspaceId);
    const baseBranch = params.branch?.trim() || link.branch;
    let targetBranch = baseBranch;

    if (params.mode === "pull_request") {
      targetBranch =
        params.prBranch?.trim() ||
        `drawdb/schema-${versionTag}-${Date.now().toString(36)}`;
      let headSha: string;
      try {
        headSha = await client.getBranchHeadSha(
          link.repoOwner,
          link.repoName,
          baseBranch,
        );
      } catch (err) {
        if (err instanceof DomainError && /empty/i.test(err.message)) {
          throw new DomainError(
            "This GitHub repository has no commits yet. Use 'Direct Commit' for the first push to initialize the branch, then Pull Requests will work automatically.",
            "GITHUB_REPO_EMPTY",
            400,
          );
        }
        throw err;
      }
      await client.createBranch(
        link.repoOwner,
        link.repoName,
        targetBranch,
        headSha,
      );
    }

    const parsedPath = parseGitHubTargetPath(link.filePath);
    const renderedByFormat = new Map<GitHubExportFormat, string>();
    for (const fmt of selectedFormats) {
      if (fmt === "sql") {
        renderedByFormat.set("sql", this.codec.exportSql(sourceDocument));
      } else if (fmt === "dbml") {
        renderedByFormat.set("dbml", this.codec.exportDbml(sourceDocument));
      } else if (fmt === "json") {
        renderedByFormat.set(
          "json",
          serializeDiagramToDrawDbJson({
            diagramId: diagram.id,
            name: diagram.name,
            description: diagram.description,
            revision: targetRevision?.revision ?? diagram.revision,
            versionTag,
            document: sourceDocument,
          }),
        );
      } else if (fmt === "mermaid") {
        renderedByFormat.set(
          "mermaid",
          this.codec.exportMermaid(sourceDocument),
        );
      } else if (defaultOrmCodecRegistry.isOrmFormat(fmt)) {
        renderedByFormat.set(
          fmt,
          defaultOrmCodecRegistry.get(fmt).exportOrm(sourceDocument),
        );
      } else if (fmt === "graphml") {
        renderedByFormat.set(
          "graphml",
          defaultGraphMlCodec.exportGraphMl(sourceDocument),
        );
      } else if (fmt === "graphql") {
        renderedByFormat.set(
          "graphql",
          defaultGraphQlSdlCodec.exportGraphQlSdl(sourceDocument),
        );
      } else if (fmt === "pgq") {
        renderedByFormat.set(
          "pgq",
          defaultSqlPgqCodec.exportSqlPgq(sourceDocument),
        );
      }
    }

    const filesToWrite: Array<{ path: string; content: string }> = [];
    const latestFiles: Record<string, string> = {};

    for (const fmt of selectedFormats) {
      const targetPath = joinGitPath(
        parsedPath.baseDir,
        `${parsedPath.fileStem}${formatExtension(fmt)}`,
      );
      latestFiles[fmt] = targetPath;
      filesToWrite.push({
        path: targetPath,
        content: renderedByFormat.get(fmt) ?? "",
      });
    }

    let versionArchivePath: string | undefined;
    if (shouldWriteVersionArchive && targetRevision?.versionNumber != null) {
      versionArchivePath = joinGitPath(
        parsedPath.baseDir,
        "versions",
        `v${targetRevision.versionNumber}`,
      );
      for (const fmt of selectedFormats) {
        filesToWrite.push({
          path: joinGitPath(
            versionArchivePath,
            `${parsedPath.fileStem}${formatExtension(fmt)}`,
          ),
          content: renderedByFormat.get(fmt) ?? "",
        });
      }
      filesToWrite.push({
        path: joinGitPath(versionArchivePath, "metadata.json"),
        content: JSON.stringify(
          {
            diagramId: diagram.id,
            diagramName: diagram.name,
            version: `v${targetRevision.versionNumber}`,
            versionNumber: targetRevision.versionNumber,
            revisionId: targetRevision.revisionId,
            revision: targetRevision.revision,
            summary: targetRevision.summary,
            database: sourceDocument.database,
            tableCount: sourceDocument.tables.length,
            relationshipCount: sourceDocument.references.length,
            formats: selectedFormats,
            actor: targetRevision.actor?.name ?? null,
            createdAt: targetRevision.createdAt,
            syncedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      });
    }

    const shouldWriteManifest =
      parsedPath.isDirectoryMode ||
      shouldWriteVersionArchive ||
      selectedFormats.some((f) => f !== "sql" && f !== "dbml");

    if (shouldWriteManifest) {
      filesToWrite.push({
        path: joinGitPath(parsedPath.baseDir, "manifest.json"),
        content: JSON.stringify(
          {
            schemaVersion: 1,
            diagramId: diagram.id,
            name: diagram.name,
            description: diagram.description,
            database: sourceDocument.database,
            latestVersion: diagram.latestVersion,
            pushedVersion: versionTag,
            revision: targetRevision?.revision ?? diagram.revision,
            tableCount: sourceDocument.tables.length,
            relationshipCount: sourceDocument.references.length,
            formats: selectedFormats,
            files: latestFiles,
            ...(versionArchivePath ? { latestArchive: versionArchivePath } : {}),
            updatedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      });
    }

    const commitMessage =
      params.commitMessage?.trim() ||
      (targetRevision
        ? `chore(schema): ${diagram.name} ${versionTag} — ${targetRevision.summary}`
        : `chore(schema): update "${diagram.name}" (${versionTag})`);

    let lastCommitSha = "";
    let lastCommitUrl: string | null = null;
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
      if (committed.htmlUrl) {
        lastCommitUrl = committed.htmlUrl;
      }
    }

    let pullRequest: { number: number; htmlUrl: string } | undefined;
    if (params.mode === "pull_request") {
      pullRequest = await client.createPullRequest({
        owner: link.repoOwner,
        repo: link.repoName,
        title:
          params.prTitle?.trim() ||
          `Update database schema: ${diagram.name} (${versionTag})`,
        body:
          params.prBody?.trim() ||
          [
            "Schema export from drawDB Platform.",
            "",
            `- **Diagram:** ${diagram.name}`,
            `- **Version:** ${versionTag}${targetRevision?.summary ? ` — ${targetRevision.summary}` : ""}`,
            `- **Dialect:** ${sourceDocument.database}`,
            `- **Tables:** ${sourceDocument.tables.length}`,
            `- **Relationships:** ${sourceDocument.references.length}`,
            `- **Formats:** ${selectedFormats.map((f) => f.toUpperCase()).join(", ")}`,
            ...(versionArchivePath
              ? [`- **Version Archive:** \`${versionArchivePath}/\``]
              : []),
          ].join("\n"),
        head: targetBranch,
        base: baseBranch,
      });
    }

    const syncedAt = new Date().toISOString();
    this.githubRepo.upsertDiagramLink({
      ...link,
      formats: selectedFormats,
      format: deriveLegacyGitHubFormat(selectedFormats),
      includeVersionSnapshots:
        params.includeVersionSnapshots ?? link.includeVersionSnapshots,
      lastCommitSha,
      lastSyncedAt: syncedAt,
    });

    if (targetRevision) {
      this.diagramService.attachRevisionMetadata(
        diagramId,
        targetRevision.revisionId,
        {
          github: {
            repoOwner: link.repoOwner,
            repoName: link.repoName,
            branch: targetBranch,
            commitSha: lastCommitSha,
            commitUrl: lastCommitUrl,
            prNumber: pullRequest?.number ?? null,
            prUrl: pullRequest?.htmlUrl ?? null,
            filesWritten: filesToWrite.map((f) => f.path),
            syncedAt,
          },
        },
      );
    }

    return {
      branch: targetBranch,
      commitSha: lastCommitSha,
      commitUrl: lastCommitUrl,
      filesWritten: filesToWrite.map((f) => f.path),
      formatsExported: selectedFormats,
      ...(versionArchivePath ? { versionArchivePath } : {}),
      ...(pullRequest ? { pullRequest } : {}),
      ...(targetRevision ? { revisionId: targetRevision.revisionId } : {}),
    };
  }

  async pullDiagram(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    params: {
      branch?: string;
      filePath?: string;
      format?: "sql" | "dbml" | "json";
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
    let filePath = params.filePath?.trim() || link.filePath;

    // If link.filePath is a directory path, resolve the best matching file based on requested/configured format
    const parsedLinkPath = parseGitHubTargetPath(filePath);
    if (parsedLinkPath.isDirectoryMode) {
      const preferredFormat: "sql" | "dbml" | "json" =
        params.format ??
        (link.formats.includes("json")
          ? "json"
          : link.formats.includes("sql")
            ? "sql"
            : "dbml");
      filePath = joinGitPath(
        parsedLinkPath.baseDir,
        `${parsedLinkPath.fileStem}${formatExtension(preferredFormat)}`,
      );
    }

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

    const lowerPath = filePath.toLowerCase();
    const inferredFormat: "sql" | "dbml" | "json" =
      params.format ??
      (lowerPath.endsWith(".json")
        ? "json"
        : lowerPath.endsWith(".dbml") || link.format === "dbml"
          ? "dbml"
          : "sql");

    const parsedDoc =
      inferredFormat === "json"
        ? parseDrawDbJsonDocument(remoteFile.content, diagram.document.database)
        : inferredFormat === "dbml"
          ? this.codec.importDbml(remoteFile.content, diagram.document.database)
          : this.codec.importSql(remoteFile.content, diagram.document.database);

    const nextDoc =
      params.mode === "merge"
        ? {
            ...diagram.document,
            tables: [...diagram.document.tables, ...parsedDoc.tables],
            references: [
              ...diagram.document.references,
              ...parsedDoc.references,
            ],
            enums: [...diagram.document.enums, ...parsedDoc.enums],
          }
        : inferredFormat === "json"
          ? parsedDoc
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
      format: inferredFormat,
      filePath,
      tableCount: updated.document.tables.length,
      relationshipCount: updated.document.references.length,
      sourceSha: remoteFile.sha,
    };
  }
}
