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

  router.post("/workspaces/:id/ai-config/test", async (req, res) => {
    const body = UpdateAiConfigSchema.partial().parse(req.body ?? {});
    const result = await aiService.testWorkspaceConfig(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(result);
  });

  router.post("/workspaces/:id/ai-config/models", async (req, res) => {
    const body = UpdateAiConfigSchema.partial().parse(req.body ?? {});
    const result = await aiService.discoverWorkspaceModels(
      getPrincipal(res),
      req.params.id!,
      body,
    );
    res.json(result);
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

  router.post("/diagrams/:id/ai/chat/stream", async (req, res) => {
    const body = ChatBodySchema.parse(req.body ?? {});
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const ac = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });

    const writeEvent = (payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      await aiService.chatStream(
        getPrincipal(res),
        req.params.id!,
        body.message,
        (ev) => writeEvent(ev),
        getShareToken(res),
        ac.signal,
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "AI streaming request failed.";
      writeEvent({ type: "error", message });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  router.post("/ai/import-sql", async (req, res) => {
    const body = ImportSqlAiSchema.parse(req.body ?? {});
    const imported = await aiService.importSqlWithAi(getPrincipal(res), body);
    res.json(imported);
  });

  return router;
}
