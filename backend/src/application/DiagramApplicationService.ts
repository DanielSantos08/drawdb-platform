import { randomUUID } from "node:crypto";
import {
  applyDeltaToDocument,
  type DiagramDelta,
} from "../domain/commands/deltaReducer.js";
import {
  createEmptyDiagramDocument,
  normalizeDiagramDocument,
  type ActorIdentity,
  type DatabaseDialect,
  type DiagramDocument,
  type DiagramRecord,
  type DiagramRevision,
  type DiagramRevisionMeta,
  type DiagramRevisionMetadata,
  type DiagramSummary,
  type RevisionKind,
  type RevisionSource,
} from "../domain/entities/diagram.js";
import {
  DiagramNotFoundError,
  OptimisticConcurrencyError,
  RevisionNotFoundError,
} from "../domain/errors.js";
import type {
  IDiagramRepository,
  IDomainEventBus,
  IRevisionRepository,
} from "../domain/ports/repositories.js";

const DEFAULT_ACTOR: ActorIdentity = {
  id: "anonymous",
  name: "Collaborator",
  kind: "human",
};

const DELTA_CHANGE_DEBOUNCE_MS = 2_000;

interface PendingDeltaChange {
  timer: NodeJS.Timeout;
  revision: number;
  summary: string;
  actor: ActorIdentity;
  document: DiagramDocument;
}

export class DiagramApplicationService {
  private readonly pendingDeltaChanges = new Map<string, PendingDeltaChange>();

  constructor(
    private readonly diagramRepo: IDiagramRepository,
    private readonly revisionRepo: IRevisionRepository,
    private readonly eventBus: IDomainEventBus,
  ) {}

  dispose(): void {
    for (const pending of this.pendingDeltaChanges.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingDeltaChanges.clear();
  }

  private clearPendingDeltaChange(diagramId: string): void {
    const existing = this.pendingDeltaChanges.get(diagramId);
    if (existing) {
      clearTimeout(existing.timer);
      this.pendingDeltaChanges.delete(diagramId);
    }
  }

  listDiagrams(): DiagramSummary[] {
    return this.diagramRepo.listSummaries();
  }

  getDiagramOrThrow(id: string): DiagramRecord {
    const found = this.diagramRepo.findById(id);
    if (!found) {
      throw new DiagramNotFoundError(id);
    }
    return found;
  }

  findDiagram(id: string): DiagramRecord | null {
    return this.diagramRepo.findById(id);
  }

  createDiagram(params: {
    id?: string;
    workspaceId?: string | null;
    ownerUserId?: string | null;
    name?: string;
    description?: string;
    database?: DatabaseDialect;
    document?: Partial<DiagramDocument>;
    actor?: ActorIdentity;
    source?: RevisionSource;
  }): DiagramRecord {
    const id = params.id?.trim() || randomUUID();
    const name = params.name?.trim() || "Untitled Diagram";
    const description = params.description?.trim() ?? "";
    const actor = params.actor ?? DEFAULT_ACTOR;
    const baseDoc = params.document
      ? normalizeDiagramDocument({
          ...createEmptyDiagramDocument(params.database ?? "postgresql"),
          ...params.document,
        })
      : createEmptyDiagramDocument(params.database ?? "postgresql");

    const result = this.diagramRepo.save({
      id,
      workspaceId: params.workspaceId ?? null,
      ownerUserId: params.ownerUserId ?? null,
      name,
      description,
      document: baseDoc,
      actor,
    });

    if (result.status === "conflict") {
      throw new OptimisticConcurrencyError(
        id,
        0,
        result.current.revision,
        result.current,
      );
    }

    // New diagrams start WITHOUT any manual version (latestVersion === 0).
    // Record initial automatic activity entry in Changes log.
    this.revisionRepo.recordRevision({
      diagramId: id,
      revision: result.record.revision,
      kind: "change",
      summary: `Created diagram "${name}"`,
      source: params.source ?? "editor",
      actor,
      document: result.record.document,
    });

    this.eventBus.publish({
      type: "diagram.snapshot_replaced",
      diagramId: id,
      revision: result.record.revision,
      name: result.record.name,
      document: result.record.document,
      source: params.source ?? "editor",
      summary: `Created diagram "${name}"`,
      actor,
      occurredAt: new Date().toISOString(),
    });

    return result.record;
  }

  saveSnapshot(params: {
    id: string;
    workspaceId?: string | null;
    ownerUserId?: string | null;
    name: string;
    description?: string;
    document: Partial<DiagramDocument>;
    expectedRevision?: number;
    actor?: ActorIdentity;
    source?: RevisionSource;
    summary?: string;
    originClientId?: string;
    broadcast?: boolean;
  }): DiagramRecord {
    const actor = params.actor ?? DEFAULT_ACTOR;
    const normalized = normalizeDiagramDocument(params.document);
    const saveResult = this.diagramRepo.save({
      id: params.id,
      ...(params.workspaceId !== undefined
        ? { workspaceId: params.workspaceId }
        : {}),
      ...(params.ownerUserId !== undefined
        ? { ownerUserId: params.ownerUserId }
        : {}),
      name: params.name.trim() || "Untitled Diagram",
      ...(params.description !== undefined
        ? { description: params.description }
        : {}),
      document: normalized,
      expectedRevision: params.expectedRevision,
      actor,
    });

    if (saveResult.status === "conflict") {
      throw new OptimisticConcurrencyError(
        params.id,
        params.expectedRevision!,
        saveResult.current.revision,
        saveResult.current,
      );
    }

    if (saveResult.status !== "unchanged") {
      this.clearPendingDeltaChange(params.id);
      const source = params.source ?? "editor";
      const summary =
        params.summary ??
        (saveResult.status === "created"
          ? `Created diagram "${saveResult.record.name}"`
          : "Auto-saved diagram");

      this.revisionRepo.recordRevision({
        diagramId: params.id,
        revision: saveResult.record.revision,
        kind: "change",
        summary,
        source,
        actor,
        document: saveResult.record.document,
      });

      if (params.broadcast !== false) {
        this.eventBus.publish({
          type: "diagram.snapshot_replaced",
          diagramId: params.id,
          revision: saveResult.record.revision,
          name: saveResult.record.name,
          document: saveResult.record.document,
          source,
          summary,
          actor,
          originClientId: params.originClientId,
          occurredAt: new Date().toISOString(),
        });
      }
    }

    return saveResult.record;
  }

  applyDelta(params: {
    diagramId: string;
    delta: DiagramDelta;
    actor?: ActorIdentity;
    originClientId?: string;
  }): DiagramRecord {
    const actor = params.actor ?? DEFAULT_ACTOR;
    const existing = this.getDiagramOrThrow(params.diagramId);

    const reduced = applyDeltaToDocument(existing.document, params.delta);
    const nextName = reduced.renamedTitle ?? existing.name;

    const saved = this.diagramRepo.save({
      id: existing.id,
      name: nextName,
      document: reduced.document,
      actor,
    });

    const record = saved.status === "conflict" ? saved.current : saved.record;

    // Record structural edits immediately in Changes; debounce continuous drag/typing
    // by 2s so dragging a table logs 1 clean final Change entry instead of 60 frames.
    const isStructuralChange =
      params.delta.action === "create" ||
      params.delta.action === "delete" ||
      params.delta.target === "database";

    if (isStructuralChange) {
      this.clearPendingDeltaChange(existing.id);
      this.revisionRepo.recordRevision({
        diagramId: existing.id,
        revision: record.revision,
        kind: "change",
        summary: reduced.summary,
        source: "collab-delta",
        actor,
        document: record.document,
      });
    } else {
      this.clearPendingDeltaChange(existing.id);
      const timer = setTimeout(() => {
        const pending = this.pendingDeltaChanges.get(existing.id);
        this.pendingDeltaChanges.delete(existing.id);
        if (!pending) return;
        try {
          if (!this.diagramRepo.findById(existing.id)) return;
          this.revisionRepo.recordRevision({
            diagramId: existing.id,
            revision: pending.revision,
            kind: "change",
            summary: pending.summary,
            source: "collab-delta",
            actor: pending.actor,
            document: pending.document,
          });
        } catch {
          // Ignore if DB closed during shutdown
        }
      }, DELTA_CHANGE_DEBOUNCE_MS);
      timer.unref();

      this.pendingDeltaChanges.set(existing.id, {
        timer,
        revision: record.revision,
        summary: reduced.summary,
        actor,
        document: record.document,
      });
    }

    this.eventBus.publish({
      type: "diagram.delta_applied",
      diagramId: existing.id,
      revision: record.revision,
      name: record.name,
      delta: params.delta,
      actor,
      originClientId: params.originClientId,
      occurredAt: new Date().toISOString(),
    });

    return record;
  }

  /**
   * Manually creates a numbered Version (v1, v2, v3...) from the current live
   * diagram snapshot. Manual versions are never auto-created and never auto-pruned.
   */
  createVersion(params: {
    diagramId: string;
    summary?: string;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; version: DiagramRevision } {
    const actor = params.actor ?? DEFAULT_ACTOR;
    const current = this.getDiagramOrThrow(params.diagramId);
    const nextVersion = this.diagramRepo.incrementLatestVersion(current.id);
    const label = params.summary?.trim() || `Version v${nextVersion}`;

    const version = this.revisionRepo.recordRevision({
      diagramId: current.id,
      revision: current.revision,
      kind: "version",
      versionNumber: nextVersion,
      summary: label,
      source: "manual-version",
      actor,
      document: current.document,
    });

    const updatedRecord = this.getDiagramOrThrow(current.id);

    this.eventBus.publish({
      type: "diagram.version_created",
      diagramId: current.id,
      versionNumber: nextVersion,
      revision: updatedRecord.revision,
      revisionId: version.revisionId,
      summary: label,
      actor,
      occurredAt: version.createdAt,
    });

    return { record: updatedRecord, version };
  }

  duplicateDiagram(params: {
    sourceDiagramId: string;
    targetWorkspaceId: string | null;
    ownerUserId: string | null;
    name?: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const source = this.getDiagramOrThrow(params.sourceDiagramId);
    const copyName = params.name?.trim() || `${source.name} (Copy)`;
    return this.createDiagram({
      workspaceId: params.targetWorkspaceId,
      ownerUserId: params.ownerUserId,
      name: copyName,
      description: source.description,
      database: source.document.database,
      document: structuredClone(source.document),
      actor: params.actor,
      source: "editor",
    });
  }

  updateDiagramMetadata(
    id: string,
    patch: { name?: string; description?: string; workspaceId?: string },
  ): DiagramRecord {
    const updated = this.diagramRepo.updateMetadata(id, patch);
    if (!updated) {
      throw new DiagramNotFoundError(id);
    }
    return updated;
  }

  starDiagram(userId: string, diagramId: string): void {
    this.getDiagramOrThrow(diagramId);
    this.diagramRepo.starDiagram(userId, diagramId);
  }

  unstarDiagram(userId: string, diagramId: string): void {
    this.diagramRepo.unstarDiagram(userId, diagramId);
  }

  listStarredDiagramIds(userId: string): Set<string> {
    return this.diagramRepo.listStarredDiagramIds(userId);
  }

  listGitHubLinkedDiagramIds(): Set<string> {
    return this.diagramRepo.listGitHubLinkedDiagramIds();
  }

  deleteDiagram(id: string, actor: ActorIdentity = DEFAULT_ACTOR): boolean {
    this.clearPendingDeltaChange(id);
    const deleted = this.diagramRepo.deleteById(id);
    if (deleted) {
      this.eventBus.publish({
        type: "diagram.deleted",
        diagramId: id,
        actor,
        occurredAt: new Date().toISOString(),
      });
    }
    return deleted;
  }

  listRevisions(
    diagramId: string,
    limit = 50,
    kind?: RevisionKind,
  ): DiagramRevisionMeta[] {
    this.getDiagramOrThrow(diagramId);
    return this.revisionRepo.listRevisions(diagramId, limit, kind);
  }

  getRevisionOrThrow(diagramId: string, revisionId: string): DiagramRevision {
    this.getDiagramOrThrow(diagramId);
    const rev = this.revisionRepo.findRevision(diagramId, revisionId);
    if (!rev) {
      throw new RevisionNotFoundError(diagramId, revisionId);
    }
    return rev;
  }

  attachRevisionMetadata(
    diagramId: string,
    revisionId: string,
    metadata: DiagramRevisionMetadata,
  ): DiagramRevisionMeta | null {
    return this.revisionRepo.updateRevisionMetadata(
      diagramId,
      revisionId,
      metadata,
    );
  }

  restoreRevision(params: {
    diagramId: string;
    revisionId: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const targetRev = this.getRevisionOrThrow(
      params.diagramId,
      params.revisionId,
    );
    const current = this.getDiagramOrThrow(params.diagramId);
    const label =
      targetRev.kind === "version" && targetRev.versionNumber != null
        ? `Restored version v${targetRev.versionNumber}`
        : `Restored change "${targetRev.summary}"`;

    return this.saveSnapshot({
      id: params.diagramId,
      name: current.name,
      document: targetRev.document,
      actor: params.actor ?? DEFAULT_ACTOR,
      source: "restore",
      summary: label,
      broadcast: true,
    });
  }
}
