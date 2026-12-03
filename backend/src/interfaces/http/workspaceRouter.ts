import { Router } from "express";
import { z } from "zod";
import type { WorkspaceApplicationService } from "../../application/WorkspaceApplicationService.js";
import { WorkspaceRoleSchema } from "../../domain/entities/workspace.js";
import { requireSessionUser } from "./authMiddleware.js";

const CreateWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
});

const RenameWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
});

const UpsertMemberSchema = z.object({
  identifier: z.string().min(1).max(160),
  role: WorkspaceRoleSchema,
});

const UpdateMemberRoleSchema = z.object({
  role: WorkspaceRoleSchema,
});

const CreateInviteSchema = z.object({
  email: z.string().email().max(160).nullable().optional(),
  role: WorkspaceRoleSchema.default("editor"),
  expiresInDays: z.number().int().min(1).max(30).optional(),
});

export function createWorkspaceRouter(deps: {
  workspaceService: WorkspaceApplicationService;
}): Router {
  const router = Router();
  const { workspaceService } = deps;

  router.get("/workspaces", (_req, res) => {
    const user = requireSessionUser(res);
    const items = workspaceService.listWorkspacesForUser(user);
    res.json({ items });
  });

  router.post("/workspaces", (req, res) => {
    const user = requireSessionUser(res);
    const body = CreateWorkspaceSchema.parse(req.body ?? {});
    const workspace = workspaceService.createTeamWorkspace(user, body.name);
    res.status(201).json({ workspace });
  });

  router.patch("/workspaces/:id", (req, res) => {
    const user = requireSessionUser(res);
    const body = RenameWorkspaceSchema.parse(req.body ?? {});
    const workspace = workspaceService.renameWorkspace(
      user,
      req.params.id!,
      body.name,
    );
    res.json({ workspace });
  });

  router.delete("/workspaces/:id", (req, res) => {
    const user = requireSessionUser(res);
    workspaceService.deleteWorkspace(user, req.params.id!);
    res.status(204).end();
  });

  router.get("/workspaces/:id/members", (req, res) => {
    const user = requireSessionUser(res);
    const items = workspaceService.listMembers(user, req.params.id!);
    res.json({ items });
  });

  router.post("/workspaces/:id/members", (req, res) => {
    const user = requireSessionUser(res);
    const body = UpsertMemberSchema.parse(req.body ?? {});
    const member = workspaceService.addOrUpdateMember(user, req.params.id!, {
      identifier: body.identifier,
      role: body.role,
    });
    res.status(201).json({ member });
  });

  router.patch("/workspaces/:id/members/:userId", (req, res) => {
    const user = requireSessionUser(res);
    const body = UpdateMemberRoleSchema.parse(req.body ?? {});
    const member = workspaceService.addOrUpdateMember(user, req.params.id!, {
      identifier: req.params.userId!,
      role: body.role,
    });
    res.json({ member });
  });

  router.delete("/workspaces/:id/members/:userId", (req, res) => {
    const user = requireSessionUser(res);
    workspaceService.removeMember(user, req.params.id!, req.params.userId!);
    res.status(204).end();
  });

  // Workspace Invite Links (ddb_inv_...)
  router.get("/workspaces/:id/invites", (req, res) => {
    const user = requireSessionUser(res);
    const items = workspaceService.listInvites(user, req.params.id!);
    res.json({ items });
  });

  router.post("/workspaces/:id/invites", (req, res) => {
    const user = requireSessionUser(res);
    const body = CreateInviteSchema.parse(req.body ?? {});
    const { invite, rawToken } = workspaceService.createInvite(
      user,
      req.params.id!,
      {
        email: body.email ?? null,
        role: body.role,
        expiresInDays: body.expiresInDays,
      },
    );
    res.status(201).json({
      invite,
      token: rawToken, // Shown ONCE upon creation
    });
  });

  router.delete("/workspaces/:id/invites/:inviteId", (req, res) => {
    const user = requireSessionUser(res);
    workspaceService.revokeInvite(user, req.params.id!, req.params.inviteId!);
    res.status(204).end();
  });

  router.get("/invites/:token", (req, res) => {
    const invite = workspaceService.inspectInviteToken(req.params.token!);
    res.json({ invite });
  });

  router.post("/invites/:token/accept", (req, res) => {
    const user = requireSessionUser(res);
    const result = workspaceService.acceptInviteToken(user, req.params.token!);
    res.json(result);
  });

  return router;
}
