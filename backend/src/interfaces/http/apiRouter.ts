import { Router, type NextFunction, type Request, type Response } from "express";
import { ZodError, z } from "zod";
import type { AuthorizationService } from "../../application/AuthorizationService.js";
import type { DiagramApplicationService } from "../../application/DiagramApplicationService.js";
import type { SchemaMutationService } from "../../application/SchemaMutationService.js";
import {
  ALL_EXPORT_FORMATS,
  ALL_IMPORT_FORMATS,
} from "../../application/toolCatalog.js";
import {
  DatabaseDialectSchema,
  type ActorIdentity,
} from "../../domain/entities/diagram.js";
import type { AuthenticatedPrincipal } from "../../domain/entities/security.js";
import type { DiagramAccessDecision } from "../../domain/entities/workspace.js";
import { DomainError, ForbiddenError } from "../../domain/errors.js";
import { getPrincipal, getShareToken, requireSessionUser } from "./authMiddleware.js";

function actorFromPrincipalOrHeaders(
  principal: AuthenticatedPrincipal,
  req: Request,
): ActorIdentity {
  if (principal.kind !== "anonymous") {
    return {
      id: principal.user.id,
      name: principal.user.displayName,
      kind: "human",
      color: principal.user.avatarColor,
    };
  }
  const clientId = req.get("x-client-id")?.trim() || "web-user";
  const clientName = req.get("x-client-name")?.trim() || "Collaborator";
  const clientColor = req.get("x-client-color")?.trim();
  return {
    id: clientId,
    name: clientName,
    kind: "human",
    ...(clientColor ? { color: clientColor } : {}),
  };
}

function toFrontendPayload(
  record: ReturnType<DiagramApplicationService["getDiagramOrThrow"]>,
  decision?: DiagramAccessDecision,
) {
  return {
    diagramId: record.id,
    workspaceId: record.workspaceId,
    ownerUserId: record.ownerUserId,
    name: record.name,
    description: record.description,
    revision: record.revision,
    latestVersion: record.latestVersion,
    sizeBytes: record.sizeBytes,
    canWrite: decision ? decision.canWrite : true,
    canDelete: decision ? decision.canDelete : true,
    canManageShare: decision ? decision.canManageShare : true,
    myRole: decision ? decision.role : "owner",
    owner: record.owner
      ? { id: record.owner.id, username: record.owner.name }
      : null,
    lastModified: record.updatedAt,
    createdAt: record.createdAt,
    ...record.document,
  };
}

const SaveDiagramBodySchema = z
  .object({
    diagramId: z.string().optional(),
    workspaceId: z.string().optional(),
    name: z.string().max(200).optional(),
    description: z.string().max(500).optional(),
    database: DatabaseDialectSchema.optional(),
    expectedRevision: z.number().int().positive().optional(),
    summary: z.string().max(240).optional(),
    tables: z.array(z.any()).optional(),
    references: z.array(z.any()).optional(),
    relationships: z.array(z.any()).optional(),
    notes: z.array(z.any()).optional(),
    areas: z.array(z.any()).optional(),
    subjectAreas: z.array(z.any()).optional(),
    views: z.array(z.any()).optional(),
    enums: z.array(z.any()).optional(),
    types: z.array(z.any()).optional(),
    sqlHeader: z.string().optional(),
    pan: z
      .object({
        x: z.number(),
        y: z.number(),
      })
      .optional(),
    zoom: z.number().optional(),
    gistId: z.string().optional(),
  })
  .passthrough();

export function createApiRouter(deps: {
  diagramService: DiagramApplicationService;
  schemaMutationService: SchemaMutationService;
  authorizationService: AuthorizationService;
  getActiveRoomCount: () => number;
  authRequired: boolean;
}): Router {
  const router = Router();
  const {
    diagramService,
    schemaMutationService,
    authorizationService,
    authRequired,
  } = deps;

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "drawdb-selfhosted-platform",
      authRequired,
      activeRooms: deps.getActiveRoomCount(),
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/diagrams", (req, res) => {
    const principal = getPrincipal(res);
    const workspaceFilter =
      typeof req.query.workspaceId === "string"
        ? req.query.workspaceId.trim()
        : undefined;
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().toLowerCase()
        : "";
    const databaseFilter =
      typeof req.query.database === "string"
        ? req.query.database.trim().toLowerCase()
        : "";
    const starredOnly = req.query.starred === "true";

    const all = diagramService.listDiagrams();
    const accessible = authorizationService.filterAccessibleSummaries(
      principal,
      all,
      workspaceFilter || undefined,
    );

    const starredIds =
      principal.kind !== "anonymous"
        ? diagramService.listStarredDiagramIds(principal.user.id)
        : new Set<string>();
    const githubIds = diagramService.listGitHubLinkedDiagramIds();

    let items = accessible.map((d) => ({
      ...d,
      isStarred: starredIds.has(d.diagramId),
      githubLinked: githubIds.has(d.diagramId),
    }));

    if (search) {
      items = items.filter(
        (d) =>
          d.name.toLowerCase().includes(search) ||
          (d.description || "").toLowerCase().includes(search),
      );
    }
    if (databaseFilter) {
      items = items.filter((d) => d.database.toLowerCase() === databaseFilter);
    }
    if (starredOnly) {
      items = items.filter((d) => d.isStarred);
    }

    res.json({ items });
  });

  router.post("/diagrams", (req, res) => {
    const principal = getPrincipal(res);
    const parsed = SaveDiagramBodySchema.parse(req.body ?? {});
    const { workspaceId, ownerUserId } =
      authorizationService.resolveTargetWorkspaceForCreation(
        principal,
        parsed.workspaceId,
      );
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const created = diagramService.createDiagram({
      id: parsed.diagramId,
      workspaceId,
      ownerUserId,
      name: parsed.name,
      description: parsed.description,
      database: parsed.database,
      document: parsed,
      actor,
    });
    const decision = authorizationService.evaluateDiagramAccess(
      principal,
      created,
    );
    res.status(201).json(toFrontendPayload(created, decision));
  });

  router.post("/diagrams/:id/duplicate", (req, res) => {
    const principal = getPrincipal(res);
    const { diagram: source } = authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const body = z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        workspaceId: z.string().trim().min(1).optional(),
      })
      .parse(req.body ?? {});

    const { workspaceId, ownerUserId } =
      authorizationService.resolveTargetWorkspaceForCreation(
        principal,
        body.workspaceId ?? source.workspaceId ?? undefined,
      );
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const copy = diagramService.duplicateDiagram({
      sourceDiagramId: source.id,
      targetWorkspaceId: workspaceId,
      ownerUserId,
      name: body.name,
      actor,
    });
    const decision = authorizationService.evaluateDiagramAccess(principal, copy);
    res.status(201).json(toFrontendPayload(copy, decision));
  });

  router.patch("/diagrams/:id/meta", (req, res) => {
    const principal = getPrincipal(res);
    const shareToken = getShareToken(res);
    const { diagram: existing, decision } =
      authorizationService.requireDiagramPermission(
        principal,
        req.params.id!,
        "write",
        shareToken,
      );

    const body = z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(500).optional(),
        workspaceId: z.string().trim().min(1).optional(),
      })
      .parse(req.body ?? {});

    if (body.workspaceId && body.workspaceId !== existing.workspaceId) {
      if (!decision.canDelete) {
        throw new ForbiddenError(
          "You need delete/admin permission on the source diagram to move it to another workspace.",
        );
      }
      // Verify write membership in the target workspace
      authorizationService.resolveTargetWorkspaceForCreation(
        principal,
        body.workspaceId,
      );
    }

    const updated = diagramService.updateDiagramMetadata(existing.id, body);
    const updatedDecision = authorizationService.evaluateDiagramAccess(
      principal,
      updated,
      shareToken,
    );
    res.json(toFrontendPayload(updated, updatedDecision));
  });

  router.put("/diagrams/:id/star", (req, res) => {
    const user = requireSessionUser(res);
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    diagramService.starDiagram(user.id, req.params.id!);
    res.status(204).end();
  });

  router.delete("/diagrams/:id/star", (req, res) => {
    const user = requireSessionUser(res);
    diagramService.unstarDiagram(user.id, req.params.id!);
    res.status(204).end();
  });

  router.get("/diagrams/:id", (req, res) => {
    const principal = getPrincipal(res);
    const { diagram, decision } = authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    res.json(toFrontendPayload(diagram, decision));
  });

  router.put("/diagrams/:id", (req, res) => {
    const principal = getPrincipal(res);
    const shareToken = getShareToken(res);
    const parsed = SaveDiagramBodySchema.parse(req.body ?? {});
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const originClientId =
      principal.kind !== "anonymous"
        ? principal.user.id
        : req.get("x-client-id")?.trim();

    const existing = diagramService.findDiagram(req.params.id!);
    if (!existing) {
      const { workspaceId, ownerUserId } =
        authorizationService.resolveTargetWorkspaceForCreation(
          principal,
          parsed.workspaceId,
        );
      const created = diagramService.saveSnapshot({
        id: req.params.id!,
        workspaceId,
        ownerUserId,
        name: parsed.name ?? "Untitled Diagram",
        document: parsed,
        actor,
        summary: parsed.summary,
        originClientId,
      });
      const decision = authorizationService.evaluateDiagramAccess(
        principal,
        created,
        shareToken,
      );
      res.json(toFrontendPayload(created, decision));
      return;
    }

    const { decision } = authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "write",
      shareToken,
    );

    const record = diagramService.saveSnapshot({
      id: req.params.id!,
      name: parsed.name ?? existing.name,
      document: parsed,
      expectedRevision: parsed.expectedRevision,
      actor,
      summary: parsed.summary,
      originClientId,
    });
    res.json(toFrontendPayload(record, decision));
  });

  router.delete("/diagrams/:id", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "delete",
      getShareToken(res),
    );
    const actor = actorFromPrincipalOrHeaders(principal, req);
    diagramService.deleteDiagram(req.params.id!, actor);
    res.status(204).end();
  });

  router.get("/diagrams/:id/revisions", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const kindParam = req.query.kind;
    const kind =
      kindParam === "version" || kindParam === "change"
        ? kindParam
        : undefined;
    const revisions = diagramService.listRevisions(req.params.id!, limit, kind);
    res.json({ items: revisions });
  });

  router.post("/diagrams/:id/versions", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "write",
      getShareToken(res),
    );
    const body = z
      .object({
        summary: z.string().trim().max(240).optional(),
      })
      .parse(req.body ?? {});
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const { record, version } = diagramService.createVersion({
      diagramId: req.params.id!,
      summary: body.summary,
      actor,
    });
    res.status(201).json({
      latestVersion: record.latestVersion,
      revision: record.revision,
      version: {
        revisionId: version.revisionId,
        diagramId: version.diagramId,
        revision: version.revision,
        kind: version.kind,
        versionNumber: version.versionNumber,
        summary: version.summary,
        source: version.source,
        actor: version.actor,
        metadata: version.metadata ?? null,
        tableCount: version.document.tables.length,
        relationshipCount: version.document.references.length,
        createdAt: version.createdAt,
      },
    });
  });

  router.get("/diagrams/:id/revisions/:revisionId", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const revision = diagramService.getRevisionOrThrow(
      req.params.id!,
      req.params.revisionId!,
    );
    res.json(revision);
  });

  router.post("/diagrams/:id/revisions/:revisionId/restore", (req, res) => {
    const principal = getPrincipal(res);
    const { decision } = authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "write",
      getShareToken(res),
    );
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const restored = diagramService.restoreRevision({
      diagramId: req.params.id!,
      revisionId: req.params.revisionId!,
      actor,
    });
    res.json(toFrontendPayload(restored, decision));
  });

  router.get("/diagrams/:id/export", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const format = z
      .enum(ALL_EXPORT_FORMATS)
      .default("sql")
      .parse(req.query.format);
    const dialect = req.query.dialect
      ? DatabaseDialectSchema.parse(req.query.dialect)
      : undefined;
    const output = schemaMutationService.exportSchema(
      req.params.id!,
      format,
      dialect,
    );
    res.json({ diagramId: req.params.id, format, output });
  });

  router.get("/diagrams/:id/diff", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const fromRevision = z.coerce.number().int().min(1).parse(req.query.fromRevision);
    const toRevision = req.query.toRevision
      ? z.coerce.number().int().min(1).parse(req.query.toRevision)
      : undefined;
    const dialect = req.query.dialect
      ? DatabaseDialectSchema.parse(req.query.dialect)
      : undefined;
    const diff = schemaMutationService.diffRevisions(
      req.params.id!,
      fromRevision,
      toRevision,
      dialect,
    );
    res.json({
      diagramId: req.params.id,
      fromRevision,
      toRevision: toRevision ?? "current",
      ...diff,
    });
  });

  router.post("/diagrams/:id/import", (req, res) => {
    const principal = getPrincipal(res);
    const shareToken = getShareToken(res);
    const { decision } = authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "write",
      shareToken,
    );
    const body = z
      .object({
        format: z.enum(ALL_IMPORT_FORMATS),
        sourceCode: z.string().min(1),
        dialect: DatabaseDialectSchema.optional(),
        mode: z.enum(["replace", "merge"]).default("replace"),
      })
      .parse(req.body ?? {});
    const actor = actorFromPrincipalOrHeaders(principal, req);
    const updated = schemaMutationService.importSchema({
      diagramId: req.params.id!,
      format: body.format,
      sourceCode: body.sourceCode,
      dialect: body.dialect,
      mode: body.mode,
      actor,
    });
    res.json(toFrontendPayload(updated, decision));
  });

  router.get("/diagrams/:id/graph/analyze", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    res.json(schemaMutationService.analyzeGraph(req.params.id!));
  });

  router.get("/diagrams/:id/graph/path", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    if (typeof req.query.tables === "string" && req.query.tables.trim()) {
      const tableList = req.query.tables
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      if (tableList.length >= 2) {
        res.json(
          schemaMutationService.findMultiTablePath(req.params.id!, tableList),
        );
        return;
      }
    }
    const from = z.string().min(1).parse(req.query.from);
    const to = z.string().min(1).parse(req.query.to);
    res.json(schemaMutationService.findTablePath(req.params.id!, from, to));
  });

  router.get("/diagrams/:id/graph/blast-radius", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const table = z.string().min(1).parse(req.query.table);
    const maxDepth = req.query.maxDepth
      ? z.coerce.number().int().min(1).max(15).parse(req.query.maxDepth)
      : 5;
    res.json(
      schemaMutationService.analyzeBlastRadius(req.params.id!, table, maxDepth),
    );
  });

  router.get("/diagrams/:id/graph/search", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const q = z.string().default("").parse(req.query.q);
    res.json(schemaMutationService.dynamicGraphSearch(req.params.id!, q));
  });

  router.get("/diagrams/:id/dialect-capabilities", (req, res) => {
    const principal = getPrincipal(res);
    authorizationService.requireDiagramPermission(
      principal,
      req.params.id!,
      "read",
      getShareToken(res),
    );
    const dialect = req.query.dialect
      ? DatabaseDialectSchema.parse(req.query.dialect)
      : undefined;
    res.json(schemaMutationService.getDialectCapabilities(req.params.id!, dialect));
  });

  return router;
}

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof DomainError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Validation failed",
      code: "VALIDATION_ERROR",
      issues: err.issues,
    });
    return;
  }

  console.error("[HTTP Error]", err);
  res.status(500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
  });
}
