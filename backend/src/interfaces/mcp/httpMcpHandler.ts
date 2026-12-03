import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import type { AuthorizationService } from "../../application/AuthorizationService.js";
import type { IdentityApplicationService } from "../../application/IdentityApplicationService.js";
import type { WorkspaceApplicationService } from "../../application/WorkspaceApplicationService.js";
import type { DiagramSummary } from "../../domain/entities/diagram.js";
import {
  hasScope,
  type AuthenticatedPrincipal,
} from "../../domain/entities/security.js";
import { DomainError, ForbiddenError } from "../../domain/errors.js";
import { resolvePrincipalFromIncomingMessage } from "../http/authMiddleware.js";
import {
  createDrawDbMcpServer,
  type CreateMcpServerDependencies,
} from "./mcpServerFactory.js";

function authenticateMcpRequest(
  req: Request,
  identityService: IdentityApplicationService,
  authRequired: boolean,
): AuthenticatedPrincipal {
  try {
    const resolved = resolvePrincipalFromIncomingMessage(req, identityService);
    if (resolved.kind !== "anonymous") {
      if (!hasScope(resolved, "schema:read")) {
        throw new ForbiddenError("API key lacks schema:read scope.");
      }
      return resolved;
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
  }

  const staticKey = process.env.MCP_API_KEY?.trim();
  if (staticKey) {
    const authHeader = req.get("authorization");
    const bearer = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const headerKey = req.get("x-api-key")?.trim();
    if ((bearer || headerKey) === staticKey) {
      return { kind: "anonymous" };
    }
    throw new DomainError(
      "Invalid or missing MCP API key.",
      "AUTH_REQUIRED",
      401,
    );
  }

  if (authRequired) {
    throw new DomainError(
      "MCP authentication required. Provide a personal API key (Bearer ddb_live_...).",
      "AUTH_REQUIRED",
      401,
    );
  }

  return { kind: "anonymous" };
}

export function createHttpMcpRouter(
  deps: Pick<
    CreateMcpServerDependencies,
    "diagramService" | "schemaMutationService" | "githubService"
  > & {
    identityService: IdentityApplicationService;
    workspaceService: WorkspaceApplicationService;
    authorizationService: AuthorizationService;
    authRequired: boolean;
  },
): Router {
  const router = Router();

  router.post("/", async (req: Request, res: Response) => {
    let principal: AuthenticatedPrincipal;
    try {
      principal = authenticateMcpRequest(
        req,
        deps.identityService,
        deps.authRequired,
      );
    } catch (err) {
      const status = err instanceof DomainError ? err.statusCode : 401;
      const msg = err instanceof Error ? err.message : "Unauthorized";
      res.status(status).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: msg },
        id: null,
      });
      return;
    }

    const proto = req.get("x-forwarded-proto") || req.protocol || "http";
    const host =
      req.get("x-forwarded-host") || req.get("host") || "localhost:3000";
    const publicBaseUrl = process.env.PUBLIC_URL || `${proto}://${host}`;
    const agentHeaderName = req.get("x-mcp-agent-name")?.trim();
    const effectiveAgentName =
      principal.kind !== "anonymous"
        ? `${principal.user.displayName} via MCP`
        : agentHeaderName;

    const canMutate =
      principal.kind === "anonymous" || hasScope(principal, "schema:write");

    const defaultWorkspaceId =
      principal.kind !== "anonymous"
        ? deps.workspaceService.ensurePersonalWorkspaceForUser(principal.user).id
        : undefined;

    const mcpServer = createDrawDbMcpServer({
      diagramService: deps.diagramService,
      schemaMutationService: deps.schemaMutationService,
      githubService: deps.githubService,
      principal,
      publicBaseUrl,
      canMutate,
      ...(defaultWorkspaceId ? { defaultWorkspaceId } : {}),
      ...(principal.kind !== "anonymous" ? { actorUser: principal.user } : {}),
      ...(effectiveAgentName ? { agentName: effectiveAgentName } : {}),
      filterVisibleDiagrams: (items) =>
        deps.authorizationService.filterAccessibleSummaries(
          principal,
          items as unknown as DiagramSummary[],
        ) as unknown as typeof items,
      authorizeDiagram: (diagramId, permission) => {
        deps.authorizationService.requireDiagramPermission(
          principal,
          diagramId,
          permission,
        );
      },
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("[MCP HTTP] Request error:", err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP server error" },
          id: null,
        });
      }
    }
  });

  router.get("/", (_req, res) => {
    res.json({
      name: "drawdb-selfhosted-mcp",
      version: "1.0.0",
      transport: "streamable-http",
      endpoint: "/mcp",
      authRequired: deps.authRequired,
      mode: "read-write-realtime",
      status: "ready",
    });
  });

  router.delete("/", (_req, res) => {
    res.status(405).set("Allow", "GET, POST").json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Stateless MCP endpoint: session deletion not required.",
      },
      id: null,
    });
  });

  return router;
}
