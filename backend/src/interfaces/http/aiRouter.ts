import { Router } from "express";
import { z } from "zod";
import type { AiArchitectService } from "../../application/AiArchitectService.js";
import { AiProviderKindSchema } from "../../domain/entities/ai.js";
import { DatabaseDialectSchema } from "../../domain/entities/diagram.js";
import { getPrincipal, getShareToken } from "./authMiddleware.js";

const UpdateAiConfigSchema = z.object({
  provider: AiProviderKindSchema.default("openai_compatible"),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1).max(160),
  apiKey: z.string().max(500).nullable().optional(),
});

const ChatBodySchema = z.object({
  message: z.string().min(1).max(8000),
});

const ImportSqlAiSchema = z.object({
  workspaceId: z.string().optional(),
  diagramId: z.string().optional(),
  input: z.string().min(1).max(60_000),
  dialect: DatabaseDialectSchema.default("postgresql"),
});

export function createAiRouter(deps: {
  aiService: AiArchitectService;
}): Router {
  const router = Router();
  const { aiService } = deps;

  router.get("/workspaces/:id/ai-config", (req, res) => {
    const view = aiService.getWorkspaceConfig(
      getPrincipal(res),
      req.params.id!,
    );
    res.json(view);
  });

  router.put("/workspaces/:id/ai-config", (req, res) => {
    const body = UpdateAiConfigSchema.parse(req.body ?? {});
    const view = aiService.updateWorkspaceConfig(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(view);
  });

  router.delete("/workspaces/:id/ai-config", (req, res) => {
    aiService.deleteWorkspaceConfig(getPrincipal(res), req.params.id!);
    res.status(204).end();
  });

  router.get("/diagrams/:id/ai/messages", (req, res) => {
    const items = aiService.listMessages(
      getPrincipal(res),
      req.params.id!,
      getShareToken(res),
    );
    res.json({ items });
  });

  router.delete("/diagrams/:id/ai/messages", (req, res) => {
    aiService.clearMessages(
      getPrincipal(res),
      req.params.id!,
      getShareToken(res),
    );
    res.status(204).end();
  });

  router.post("/diagrams/:id/ai/chat", async (req, res) => {
    const body = ChatBodySchema.parse(req.body ?? {});
    const result = await aiService.chat(
      getPrincipal(res),
      req.params.id!,
      body.message,
      getShareToken(res),
    );
    res.json(result);
  });

  router.post("/ai/import-sql", async (req, res) => {
    const body = ImportSqlAiSchema.parse(req.body ?? {});
    const imported = await aiService.importSqlWithAi(getPrincipal(res), body);
    res.json(imported);
  });

  return router;
}
