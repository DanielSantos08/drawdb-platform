import { Router } from "express";
import { z } from "zod";
import type { IdentityApplicationService } from "../../application/IdentityApplicationService.js";
import type { WorkspaceApplicationService } from "../../application/WorkspaceApplicationService.js";
import {
  ApiKeyScopeSchema,
  UserPreferencesSchema,
} from "../../domain/entities/security.js";
import { ForbiddenError } from "../../domain/errors.js";
import { InMemoryRateLimiter } from "../../infrastructure/security/InMemoryRateLimiter.js";
import {
  extractRawCredentialsFromHeaders,
  formatClearSessionCookie,
  formatSessionSetCookie,
  getPrincipal,
  requireSessionPrincipal,
  requireSessionUser,
  shouldUseSecureCookie,
} from "./authMiddleware.js";

const RegisterSchema = z.object({
  email: z.string().email().max(160),
  username: z.string().min(3).max(32),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80).optional(),
  inviteToken: z.string().trim().min(1).max(160).optional(),
});

const LoginSchema = z.object({
  identifier: z.string().min(1).max(160),
  password: z.string().min(1).max(128),
});

const UpdateProfileSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(ApiKeyScopeSchema).min(1),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
});

export function createAuthAndKeysRouter(deps: {
  identityService: IdentityApplicationService;
  workspaceService: WorkspaceApplicationService;
  authRequired: boolean;
  allowPublicSignup: boolean;
}): Router {
  const router = Router();
  const { identityService, workspaceService, authRequired, allowPublicSignup } =
    deps;

  // Brute-force protection: max 15 auth attempts per IP per 60s
  const authRateLimiter = new InMemoryRateLimiter(15, 60_000);

  router.get("/auth/config", (_req, res) => {
    res.json({
      authRequired,
      allowPublicSignup,
      hasAnyUser: identityService.hasAnyUser(),
    });
  });

  router.get("/auth/me", (_req, res) => {
    const principal = getPrincipal(res);
    if (principal.kind === "anonymous") {
      res.json({
        authenticated: false,
        authRequired,
        allowPublicSignup,
        hasAnyUser: identityService.hasAnyUser(),
        user: null,
      });
      return;
    }

    res.json({
      authenticated: true,
      authRequired,
      allowPublicSignup,
      hasAnyUser: true,
      authMethod: principal.kind,
      scopes: principal.scopes,
      user: principal.user,
    });
  });

  router.post("/auth/register", (req, res) => {
    const ip = req.ip || "local";
    authRateLimiter.consumeOrThrow(`register:${ip}`);
    const body = RegisterSchema.parse(req.body ?? {});

    const hasAnyUser = identityService.hasAnyUser();
    if (body.inviteToken) {
      const invite = workspaceService.inspectInviteToken(body.inviteToken);
      if (
        invite.email &&
        invite.email.toLowerCase() !== body.email.trim().toLowerCase()
      ) {
        throw new ForbiddenError(
          `This invite was issued specifically for ${invite.email}.`,
        );
      }
    } else if (hasAnyUser && !allowPublicSignup) {
      throw new ForbiddenError(
        "Public signup is disabled on this instance. Ask an administrator for an invite link.",
      );
    }

    const { user, sessionToken, expiresAt } = identityService.register({
      email: body.email,
      username: body.username,
      password: body.password,
      displayName: body.displayName,
      ipAddress: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });

    let acceptedInvite: {
      workspaceId: string;
      role: string;
      workspaceName?: string;
    } | null = null;
    if (body.inviteToken) {
      acceptedInvite = workspaceService.acceptInviteToken(
        user,
        body.inviteToken,
      );
    }

    const isBrowserUi = req.get("x-requested-with") === "drawdb-ui";
    res.setHeader(
      "Set-Cookie",
      formatSessionSetCookie(sessionToken, shouldUseSecureCookie(req)),
    );
    res.status(201).json({
      user,
      ...(isBrowserUi ? {} : { sessionToken }),
      expiresAt,
      ...(acceptedInvite ? { acceptedInvite } : {}),
    });
  });

  router.post("/auth/login", (req, res) => {
    const ip = req.ip || "local";
    authRateLimiter.consumeOrThrow(`login:${ip}`);
    const body = LoginSchema.parse(req.body ?? {});

    const { user, sessionToken, expiresAt } = identityService.login({
      identifier: body.identifier,
      password: body.password,
      ipAddress: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });

    const isBrowserUi = req.get("x-requested-with") === "drawdb-ui";
    res.setHeader(
      "Set-Cookie",
      formatSessionSetCookie(sessionToken, shouldUseSecureCookie(req)),
    );
    res.json({
      user,
      ...(isBrowserUi ? {} : { sessionToken }),
      expiresAt,
    });
  });

  router.post("/auth/logout", (req, res) => {
    const { sessionToken } = extractRawCredentialsFromHeaders(req.headers);
    if (sessionToken) {
      identityService.logoutSession(sessionToken);
    }
    res.setHeader(
      "Set-Cookie",
      formatClearSessionCookie(shouldUseSecureCookie(req)),
    );
    res.status(204).end();
  });

  router.post("/auth/logout-all", (req, res) => {
    const user = requireSessionUser(res);
    const revokedCount = identityService.logoutAllSessions(user.id);
    res.setHeader(
      "Set-Cookie",
      formatClearSessionCookie(shouldUseSecureCookie(req)),
    );
    res.json({ revokedSessions: revokedCount });
  });

  router.patch("/auth/profile", (req, res) => {
    const { user, sessionId } = requireSessionPrincipal(res);
    const body = UpdateProfileSchema.parse(req.body ?? {});
    const updated = identityService.updateProfile(user.id, {
      ...body,
      currentSessionId: sessionId,
    });
    res.json({ user: updated });
  });

  // Active Sessions (Device management)
  router.get("/auth/sessions", (_req, res) => {
    const { user, sessionId } = requireSessionPrincipal(res);
    const items = identityService.listSessions(user.id).map((s) => ({
      ...s,
      isCurrent: s.id === sessionId,
    }));
    res.json({ items });
  });

  router.delete("/auth/sessions/:sessionId", (req, res) => {
    const { user, sessionId: currentSessionId } = requireSessionPrincipal(res);
    const targetId = req.params.sessionId!;
    identityService.revokeSessionById(user.id, targetId);
    if (targetId === currentSessionId) {
      res.setHeader(
        "Set-Cookie",
        formatClearSessionCookie(shouldUseSecureCookie(req)),
      );
    }
    res.status(204).end();
  });

  // Synced User Preferences
  router.get("/auth/preferences", (_req, res) => {
    const user = requireSessionUser(res);
    res.json({ preferences: user.preferences ?? {} });
  });

  router.patch("/auth/preferences", (req, res) => {
    const user = requireSessionUser(res);
    const body = UserPreferencesSchema.parse(req.body ?? {});
    const updated = identityService.updatePreferences(user.id, body);
    res.json({ preferences: updated.preferences, user: updated });
  });

  // Personal API Keys (ddb_live_...)
  router.get("/api-keys", (_req, res) => {
    const user = requireSessionUser(res);
    const items = identityService.listApiKeys(user.id);
    res.json({ items });
  });

  router.post("/api-keys", (req, res) => {
    const user = requireSessionUser(res);
    const body = CreateApiKeySchema.parse(req.body ?? {});
    const { rawKey, apiKey } = identityService.createApiKey(user.id, {
      name: body.name,
      scopes: body.scopes,
      expiresInDays: body.expiresInDays,
    });
    res.status(201).json({
      key: rawKey, // Shown ONLY ONCE upon creation!
      apiKey,
    });
  });

  router.delete("/api-keys/:id", (req, res) => {
    const user = requireSessionUser(res);
    identityService.revokeApiKey(user.id, req.params.id!);
    res.status(204).end();
  });

  return router;
}
