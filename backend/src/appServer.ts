import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import cors from "cors";
import express from "express";
import { AiArchitectService } from "./application/AiArchitectService.js";
import { AuthorizationService } from "./application/AuthorizationService.js";
import { CollaborationRoomService } from "./application/CollaborationRoomService.js";
import { DiagramApplicationService } from "./application/DiagramApplicationService.js";
import { GitHubSyncApplicationService } from "./application/GitHubSyncApplicationService.js";
import { IdentityApplicationService } from "./application/IdentityApplicationService.js";
import { PublicShareApplicationService } from "./application/PublicShareApplicationService.js";
import { SchemaMutationService } from "./application/SchemaMutationService.js";
import { WorkspaceApplicationService } from "./application/WorkspaceApplicationService.js";
import { SqlDbmlCodec } from "./infrastructure/codecs/SqlDbmlCodec.js";
import { SqliteAiRepository } from "./infrastructure/persistence/SqliteAiRepository.js";
import { SqliteDiagramRepository } from "./infrastructure/persistence/SqliteDiagramRepository.js";
import { SqliteGitHubRepository } from "./infrastructure/persistence/SqliteGitHubRepository.js";
import { SqliteIdentityRepository } from "./infrastructure/persistence/SqliteIdentityRepository.js";
import { SqliteRevisionRepository } from "./infrastructure/persistence/SqliteRevisionRepository.js";
import { SqliteShareRepository } from "./infrastructure/persistence/SqliteShareRepository.js";
import { SqliteWorkspaceRepository } from "./infrastructure/persistence/SqliteWorkspaceRepository.js";
import { openSqliteConnection } from "./infrastructure/persistence/sqliteDatabase.js";
import { InMemoryDomainEventBus } from "./infrastructure/pubsub/InMemoryDomainEventBus.js";
import { SecretVault } from "./infrastructure/security/SecretVault.js";
import { createAiRouter } from "./interfaces/http/aiRouter.js";
import { apiErrorHandler, createApiRouter } from "./interfaces/http/apiRouter.js";
import {
  createAttachPrincipalMiddleware,
  createCsrfOriginMiddleware,
} from "./interfaces/http/authMiddleware.js";
import { createAuthAndKeysRouter } from "./interfaces/http/authRouter.js";
import { createGitHubRouter } from "./interfaces/http/githubRouter.js";
import { createShareRouter } from "./interfaces/http/shareRouter.js";
import { createWorkspaceRouter } from "./interfaces/http/workspaceRouter.js";
import { createHttpMcpRouter } from "./interfaces/mcp/httpMcpHandler.js";
import { WebSocketGateway } from "./interfaces/ws/WebSocketGateway.js";

export interface PlatformServerOptions {
  port?: number;
  host?: string;
  databasePath?: string;
  staticDistPath?: string;
  authRequired?: boolean;
  allowPublicSignup?: boolean;
  corsAllowedOrigins?: string[];
  masterKey?: string;
}

export interface RunningPlatformServer {
  httpServer: http.Server;
  port: number;
  sqlite: DatabaseSync;
  secretVault: SecretVault;
  identityService: IdentityApplicationService;
  workspaceService: WorkspaceApplicationService;
  authorizationService: AuthorizationService;
  diagramService: DiagramApplicationService;
  schemaMutationService: SchemaMutationService;
  roomService: CollaborationRoomService;
  close: () => Promise<void>;
}

export async function createPlatformServer(
  options: PlatformServerOptions = {},
): Promise<RunningPlatformServer> {
  const authRequired =
    options.authRequired ?? process.env.AUTH_REQUIRED !== "false";
  const allowPublicSignup =
    options.allowPublicSignup ?? process.env.ALLOW_PUBLIC_SIGNUP !== "false";
  const corsAllowedOrigins =
    options.corsAllowedOrigins ??
    (process.env.CORS_ALLOWED_ORIGINS
      ? process.env.CORS_ALLOWED_ORIGINS.split(",")
          .map((o) => o.trim())
          .filter(Boolean)
      : []);

  const rawDatabasePath = options.databasePath ?? process.env.DATABASE_PATH;
  const sqlite = openSqliteConnection({ databasePath: rawDatabasePath });
  const isMemoryDb = rawDatabasePath === ":memory:";
  const vaultKeyDir =
    rawDatabasePath && !isMemoryDb
      ? path.dirname(path.resolve(rawDatabasePath))
      : path.resolve(process.cwd(), "data");
  const secretVault = new SecretVault({
    masterKey: options.masterKey,
    ...(isMemoryDb
      ? {}
      : {
          keyFilePath: path.join(vaultKeyDir, ".platform-master.key"),
        }),
  });

  const eventBus = new InMemoryDomainEventBus();
  const identityRepo = new SqliteIdentityRepository(sqlite);
  const workspaceRepo = new SqliteWorkspaceRepository(sqlite);
  const diagramRepo = new SqliteDiagramRepository(sqlite);
  const revisionRepo = new SqliteRevisionRepository(sqlite);
  const shareRepo = new SqliteShareRepository(sqlite);
  const githubRepo = new SqliteGitHubRepository(sqlite);
  const aiRepo = new SqliteAiRepository(sqlite);
  const codec = new SqlDbmlCodec();

  const identityService = new IdentityApplicationService(identityRepo);
  const workspaceService = new WorkspaceApplicationService(
    workspaceRepo,
    identityRepo,
  );

  // Automatically provision a Personal Workspace whenever a new user registers
  identityService.onUserRegistered((user) => {
    workspaceService.ensurePersonalWorkspaceForUser(user);
  });

  const authorizationService = new AuthorizationService(
    workspaceRepo,
    diagramRepo,
    workspaceService,
    authRequired,
  );

  const shareService = new PublicShareApplicationService(
    shareRepo,
    authorizationService,
    secretVault,
  );
  authorizationService.registerPublicShareResolver((diagramId, token) =>
    shareService.resolvePublicAccess(diagramId, token),
  );

  const diagramService = new DiagramApplicationService(
    diagramRepo,
    revisionRepo,
    eventBus,
  );
  const schemaMutationService = new SchemaMutationService(
    diagramService,
    codec,
    eventBus,
  );
  const githubService = new GitHubSyncApplicationService(
    githubRepo,
    authorizationService,
    diagramService,
    codec,
    secretVault,
  );
  const aiService = new AiArchitectService(
    aiRepo,
    authorizationService,
    schemaMutationService,
    codec,
    secretVault,
    diagramService,
    githubService,
  );
  const roomService = new CollaborationRoomService();

  const app = express();
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY === "true") {
    app.set("trust proxy", 1);
  }

  // HTTP Security Hardening Headers (including Referrer-Policy to prevent ?shareToken leakage)
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    if (req.path.startsWith("/api/") || req.path.startsWith("/mcp")) {
      res.setHeader("Cache-Control", "no-store, max-age=0");
    }
    next();
  });

  const allowedOriginSet = new Set(corsAllowedOrigins);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOriginSet.size > 0) {
          callback(null, allowedOriginSet.has(origin));
          return;
        }
        // Default safe policy: allow loopback development origins (same-origin requests bypass CORS)
        try {
          const parsed = new URL(origin);
          const isLoopback =
            parsed.hostname === "localhost" ||
            parsed.hostname === "127.0.0.1" ||
            parsed.hostname === "::1";
          callback(null, isLoopback);
        } catch {
          callback(null, false);
        }
      },
      credentials: true,
      allowedHeaders: [
        "Authorization",
        "Content-Type",
        "X-Requested-With",
        "X-API-Key",
        "X-Share-Token",
        "X-Client-Id",
        "X-Client-Name",
        "X-Client-Color",
        "X-MCP-Agent-Name",
        "Mcp-Protocol-Version",
        "Mcp-Session-Id",
        "Last-Event-ID",
      ],
      exposedHeaders: ["Mcp-Session-Id"],
    }),
  );

  app.use(express.json({ limit: "10mb" }));
  app.use(createAttachPrincipalMiddleware(identityService));
  app.use(createCsrfOriginMiddleware(corsAllowedOrigins));

  // Internal loopback webhook so standalone stdio MCP processes can notify live WS rooms
  app.post("/api/v1/internal/broadcast/:id", (req, res) => {
    const ip = req.ip || "";
    const isLocal =
      ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
    if (!isLocal) {
      res.status(403).end();
      return;
    }
    const record = diagramService.findDiagram(req.params.id!);
    if (record) {
      eventBus.publish({
        type: "diagram.snapshot_replaced",
        diagramId: record.id,
        revision: record.revision,
        name: record.name,
        document: record.document,
        source: "mcp",
        summary: "Updated via local MCP stdio agent",
        actor: {
          id: "mcp-stdio",
          name: "AI Architect (MCP Stdio)",
          kind: "mcp-agent",
          color: "#8b5cf6",
        },
        occurredAt: new Date().toISOString(),
      });
    }
    res.status(204).end();
  });

  app.use(
    "/api/v1",
    createAuthAndKeysRouter({
      identityService,
      workspaceService,
      authRequired,
      allowPublicSignup,
    }),
  );

  app.use(
    "/api/v1",
    createWorkspaceRouter({
      workspaceService,
    }),
  );

  app.use(
    "/api/v1",
    createShareRouter({
      shareService,
    }),
  );

  app.use(
    "/api/v1",
    createGitHubRouter({
      githubService,
    }),
  );

  app.use(
    "/api/v1",
    createAiRouter({
      aiService,
    }),
  );

  app.use(
    "/api/v1",
    createApiRouter({
      diagramService,
      schemaMutationService,
      authorizationService,
      getActiveRoomCount: () => roomService.getActiveRoomCount(),
      authRequired,
    }),
  );

  app.use(
    "/mcp",
    createHttpMcpRouter({
      diagramService,
      schemaMutationService,
      githubService,
      identityService,
      workspaceService,
      authorizationService,
      authRequired,
    }),
  );

  const distDir =
    options.staticDistPath ??
    process.env.STATIC_DIST_PATH ??
    path.resolve(process.cwd(), "../dist");

  if (fs.existsSync(distDir) && fs.existsSync(path.join(distDir, "index.html"))) {
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: "1h",
      }),
    );

    // Silence upstream @vercel/analytics script probe in self-hosted deployments
    app.get("/_vercel/insights/script.js", (_req, res) => {
      res
        .status(200)
        .type("application/javascript; charset=utf-8")
        .setHeader("Cache-Control", "public, max-age=86400")
        .send("/* self-hosted: analytics disabled */\n");
    });

    app.get("/{*splat}", (req, res, next) => {
      if (
        req.path.startsWith("/api/") ||
        req.path.startsWith("/mcp") ||
        req.path.startsWith("/_vercel/")
      ) {
        next();
        return;
      }
      // Do not serve HTML for missing static assets (prevents MIME-type console errors)
      if (/\.[a-z0-9]{1,8}$/i.test(req.path)) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.use(apiErrorHandler);

  const httpServer = http.createServer(app);
  const wsGateway = new WebSocketGateway(
    httpServer,
    diagramService,
    roomService,
    identityService,
    authorizationService,
    eventBus,
    { corsAllowedOrigins, authRequired },
  );

  const sessionPurgeTimer = setInterval(() => {
    try {
      identityRepo.purgeExpiredSessions(new Date().toISOString());
    } catch {
      // Ignore if DB closed
    }
  }, 10 * 60 * 1000);
  sessionPurgeTimer.unref();

  const listenPort = options.port ?? (Number(process.env.PORT) || 3000);
  const listenHost = options.host ?? process.env.HOST ?? "0.0.0.0";

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(listenPort, listenHost, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address();
  const boundPort =
    typeof address === "object" && address ? address.port : listenPort;

  return {
    httpServer,
    port: boundPort,
    sqlite,
    secretVault,
    identityService,
    workspaceService,
    authorizationService,
    diagramService,
    schemaMutationService,
    roomService,
    close: async () => {
      clearInterval(sessionPurgeTimer);
      diagramService.dispose();
      await wsGateway.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      sqlite.close();
    },
  };
}
