import { Router } from "express";
import { z } from "zod";
import type { PublicShareApplicationService } from "../../application/PublicShareApplicationService.js";
import { ShareVisibilitySchema } from "../../domain/entities/share.js";
import { getPrincipal } from "./authMiddleware.js";

const UpdateShareBodySchema = z.object({
  visibility: ShareVisibilitySchema,
  rotateToken: z.boolean().optional(),
  expiresInHours: z.number().min(0.01).max(8760).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export function createShareRouter(deps: {
  shareService: PublicShareApplicationService;
}): Router {
  const router = Router();
  const { shareService } = deps;

  router.get("/diagrams/:id/share", (req, res) => {
    const principal = getPrincipal(res);
    const settings = shareService.getShareSettings(principal, req.params.id!);
    res.json(settings);
  });

  router.put("/diagrams/:id/share", (req, res) => {
    const principal = getPrincipal(res);
    const body = UpdateShareBodySchema.parse(req.body ?? {});
    const settings = shareService.updateShareSettings(
      principal,
      req.params.id!,
      body,
    );
    res.json(settings);
  });

  router.delete("/diagrams/:id/share", (req, res) => {
    const principal = getPrincipal(res);
    shareService.revokeShare(principal, req.params.id!);
    res.status(204).end();
  });

  return router;
}
