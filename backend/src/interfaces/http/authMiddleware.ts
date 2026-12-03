import type { IncomingMessage } from "node:http";
import type { NextFunction, Request, Response } from "express";
import type { IdentityApplicationService } from "../../application/IdentityApplicationService.js";
import {
  hasScope,
  type ApiKeyScope,
  type AuthenticatedPrincipal,
  type User,
} from "../../domain/entities/security.js";
import {
  AuthenticationRequiredError,
  ForbiddenError,
} from "../../domain/errors.js";

export const SESSION_COOKIE_NAME = "ddb_session";
const SESSION_MAX_AGE_SEC = 14 * 24 * 60 * 60;

export function parseCookieHeader(header?: string): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function extractRawCredentialsFromHeaders(headers: IncomingMessage["headers"]): {
  sessionToken: string | null;
  apiKey: string | null;
} {
  const authHeader =
    typeof headers.authorization === "string" ? headers.authorization : "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
  const xApiKey =
    typeof headers["x-api-key"] === "string"
      ? headers["x-api-key"].trim()
      : null;

  const cookies = parseCookieHeader(
    typeof headers.cookie === "string" ? headers.cookie : undefined,
  );
  const cookieSession = cookies[SESSION_COOKIE_NAME] ?? null;

  if (xApiKey?.startsWith("ddb_live_")) {
    return { sessionToken: cookieSession, apiKey: xApiKey };
  }
  if (bearer?.startsWith("ddb_live_")) {
    return { sessionToken: cookieSession, apiKey: bearer };
  }
  if (bearer?.startsWith("ddb_sess_")) {
    return { sessionToken: bearer, apiKey: null };
  }

  return {
    sessionToken: cookieSession,
    apiKey: xApiKey || bearer,
  };
}

export function resolvePrincipalFromIncomingMessage(
  req: IncomingMessage,
  identityService: IdentityApplicationService,
  shareToken?: string,
): AuthenticatedPrincipal {
  const { sessionToken, apiKey } = extractRawCredentialsFromHeaders(req.headers);

  if (apiKey && apiKey.startsWith("ddb_live_")) {
    const apiPrincipal = identityService.authenticateApiKey(apiKey);
    if (apiPrincipal) return apiPrincipal;
    throw new AuthenticationRequiredError("Invalid, expired, or revoked API key.");
  }

  if (sessionToken) {
    const sessPrincipal = identityService.authenticateSessionToken(sessionToken);
    if (sessPrincipal) return sessPrincipal;
  }

  return {
    kind: "anonymous",
    ...(shareToken ? { shareToken } : {}),
  };
}

export function createAttachPrincipalMiddleware(
  identityService: IdentityApplicationService,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const shareToken =
        typeof req.query.shareToken === "string"
          ? req.query.shareToken.trim()
          : req.get("x-share-token")?.trim();

      res.locals.shareToken = shareToken || undefined;
      res.locals.principal = resolvePrincipalFromIncomingMessage(
        req,
        identityService,
        shareToken || undefined,
      );
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function getShareToken(res: Response): string | undefined {
  return res.locals.shareToken as string | undefined;
}

export function getPrincipal(res: Response): AuthenticatedPrincipal {
  return (res.locals.principal as AuthenticatedPrincipal) ?? { kind: "anonymous" };
}

export function requireSessionPrincipal(res: Response): {
  user: User;
  sessionId: string;
} {
  const principal = getPrincipal(res);
  if (principal.kind === "anonymous") {
    throw new AuthenticationRequiredError();
  }
  if (principal.kind !== "session") {
    throw new ForbiddenError(
      "This action requires an interactive user session (API keys cannot manage account credentials).",
    );
  }
  return { user: principal.user, sessionId: principal.sessionId };
}

export function requireSessionUser(res: Response): User {
  return requireSessionPrincipal(res).user;
}

export function shouldUseSecureCookie(req: Request): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return Boolean(req.secure || forwardedProto === "https");
}

export function createCsrfOriginMiddleware(allowedOrigins: string[]) {
  const allowedSet = new Set(allowedOrigins.map((o) => o.trim()).filter(Boolean));

  return (req: Request, res: Response, next: NextFunction): void => {
    const method = req.method.toUpperCase();
    if (
      method === "GET" ||
      method === "HEAD" ||
      method === "OPTIONS" ||
      !req.path.startsWith("/api/")
    ) {
      next();
      return;
    }

    // Exempt non-cookie token clients (API keys / explicit Bearer tokens)
    const authHeader = req.get("authorization") ?? "";
    const hasExplicitToken =
      Boolean(req.get("x-api-key")) || /^Bearer\s+/i.test(authHeader);
    if (hasExplicitToken) {
      next();
      return;
    }

    const cookies = parseCookieHeader(req.get("cookie"));
    const hasSessionCookie = Boolean(cookies[SESSION_COOKIE_NAME]);
    const origin = req.get("origin");
    if (!hasSessionCookie || !origin) {
      next();
      return;
    }

    const requestHost = req.get("host");
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      res.status(403).json({
        error: "Malformed Origin header.",
        code: "CSRF_ORIGIN_MISMATCH",
      });
      return;
    }

    if ((requestHost && originHost === requestHost) || allowedSet.has(origin)) {
      next();
      return;
    }

    res.status(403).json({
      error: "Cross-origin state-changing request blocked by CSRF policy.",
      code: "CSRF_ORIGIN_MISMATCH",
    });
  };
}

export function enforceScopeOrAnonymousPolicy(
  res: Response,
  requiredScope: ApiKeyScope,
  authRequired: boolean,
): AuthenticatedPrincipal {
  const principal = getPrincipal(res);
  if (principal.kind === "anonymous") {
    if (authRequired) {
      throw new AuthenticationRequiredError();
    }
    return principal;
  }

  if (!hasScope(principal, requiredScope)) {
    throw new ForbiddenError(
      `Insufficient token scope: "${requiredScope}" is required.`,
    );
  }
  return principal;
}

export function formatSessionSetCookie(
  rawToken: string,
  secureCookie = process.env.NODE_ENV === "production" &&
    process.env.COOKIE_SECURE === "true",
): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (secureCookie) attrs.push("Secure");
  return attrs.join("; ");
}

export function formatClearSessionCookie(secureCookie = false): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secureCookie) attrs.push("Secure");
  return attrs.join("; ");
}
