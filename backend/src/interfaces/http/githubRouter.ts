import { Router } from "express";
import { z } from "zod";
import type { GitHubSyncApplicationService } from "../../application/GitHubSyncApplicationService.js";
import {
  GitHubExportFormatSchema,
  GitHubSchemaFormatSchema,
} from "../../domain/entities/github.js";
import { getPrincipal } from "./authMiddleware.js";

const ConnectGitHubSchema = z.object({
  token: z.string().min(8).max(500),
  apiBaseUrl: z.string().url().optional(),
});

const LinkDiagramSchema = z.object({
  repoOwner: z.string().min(1).max(120),
  repoName: z.string().min(1).max(120),
  branch: z.string().min(1).max(160).default("main"),
  filePath: z.string().min(1).max(300).default("schemas/schema"),
  format: GitHubSchemaFormatSchema.optional(),
  formats: z.array(GitHubExportFormatSchema).min(1).max(4).optional(),
  includeVersionSnapshots: z.boolean().optional(),
});

const PushBodySchema = z.object({
  mode: z.enum(["commit", "pull_request"]).default("commit"),
  commitMessage: z.string().max(300).optional(),
  branch: z.string().max(160).optional(),
  prBranch: z.string().max(160).optional(),
  prTitle: z.string().max(240).optional(),
  prBody: z.string().max(4000).optional(),
  revisionId: z.string().max(64).optional(),
  formats: z.array(GitHubExportFormatSchema).min(1).max(4).optional(),
  includeVersionSnapshots: z.boolean().optional(),
});

const PullBodySchema = z.object({
  branch: z.string().max(160).optional(),
  filePath: z.string().max(300).optional(),
  format: z.enum(["sql", "dbml", "json"]).optional(),
  mode: z.enum(["replace", "merge"]).default("replace"),
});

export function createGitHubRouter(deps: {
  githubService: GitHubSyncApplicationService;
}): Router {
  const router = Router();
  const { githubService } = deps;

  router.get("/workspaces/:id/github", (req, res) => {
    const view = githubService.getWorkspaceConnection(
      getPrincipal(res),
      req.params.id!,
    );
    res.json(view);
  });

  router.put("/workspaces/:id/github", (req, res) => {
    const body = ConnectGitHubSchema.parse(req.body ?? {});
    const view = githubService.connectWorkspace(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(view);
  });

  router.delete("/workspaces/:id/github", (req, res) => {
    githubService.disconnectWorkspace(getPrincipal(res), req.params.id!);
    res.status(204).end();
  });

  router.get("/workspaces/:id/github/repos", async (req, res) => {
    const repos = await githubService.listRepositories(
      getPrincipal(res),
      req.params.id!,
    );
    res.json({ items: repos });
  });

  router.get(
    "/workspaces/:id/github/repos/:owner/:repo/branches",
    async (req, res) => {
      const branches = await githubService.listBranches(
        getPrincipal(res),
        req.params.id!,
        req.params.owner!,
        req.params.repo!,
      );
      res.json({ items: branches });
    },
  );

  router.get(
    "/workspaces/:id/github/repos/:owner/:repo/files",
    async (req, res) => {
      const branch =
        typeof req.query.branch === "string" && req.query.branch.trim()
          ? req.query.branch.trim()
          : "main";
      const files = await githubService.listRepositoryFiles(
        getPrincipal(res),
        req.params.id!,
        req.params.owner!,
        req.params.repo!,
        branch,
      );
      res.json({ items: files });
    },
  );

  router.get("/diagrams/:id/github", (req, res) => {
    const link = githubService.getDiagramLink(
      getPrincipal(res),
      req.params.id!,
    );
    res.json({ link });
  });

  router.put("/diagrams/:id/github", (req, res) => {
    const body = LinkDiagramSchema.parse(req.body ?? {});
    const link = githubService.linkDiagram(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json({ link });
  });

  router.post("/diagrams/:id/github/push", async (req, res) => {
    const body = PushBodySchema.parse(req.body ?? {});
    const result = await githubService.pushDiagram(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(result);
  });

  router.post("/diagrams/:id/github/pull", async (req, res) => {
    const body = PullBodySchema.parse(req.body ?? {});
    const result = await githubService.pullDiagram(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(result);
  });

  return router;
}
