import type { DiagramRecord, DiagramSummary } from "../domain/entities/diagram.js";
import {
  hasScope,
  type AuthenticatedPrincipal,
} from "../domain/entities/security.js";
import type {
  DiagramAccessDecision,
  WorkspaceRole,
} from "../domain/entities/workspace.js";
import {
  AuthenticationRequiredError,
  DiagramNotFoundError,
  ForbiddenError,
} from "../domain/errors.js";
import type { IDiagramRepository } from "../domain/ports/repositories.js";
import type { IWorkspaceRepository } from "../domain/ports/workspacePorts.js";
import type { WorkspaceApplicationService } from "./WorkspaceApplicationService.js";

export type PublicShareResolver = (
  diagramId: string,
  shareToken?: string,
) => { accessLevel: "viewer" | "editor" } | null;

export class AuthorizationService {
  private shareResolver: PublicShareResolver | null = null;

  constructor(
    private readonly workspaceRepo: IWorkspaceRepository,
    private readonly diagramRepo: IDiagramRepository,
    private readonly workspaceService: WorkspaceApplicationService,
    private readonly authRequired: boolean,
  ) {}

  registerPublicShareResolver(resolver: PublicShareResolver): void {
    this.shareResolver = resolver;
  }

  resolveWorkspaceRole(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): WorkspaceRole | null {
    if (principal.kind === "anonymous") return null;
    return this.workspaceRepo.getMemberRole(workspaceId, principal.user.id);
  }

  resolveTargetWorkspaceForCreation(
    principal: AuthenticatedPrincipal,
    requestedWorkspaceId?: string,
  ): { workspaceId: string | null; ownerUserId: string | null } {
    if (principal.kind === "anonymous") {
      if (this.authRequired) {
        throw new AuthenticationRequiredError();
      }
      return { workspaceId: null, ownerUserId: null };
    }

    if (!hasScope(principal, "schema:write")) {
      throw new ForbiddenError(
        'Insufficient token scope: "schema:write" is required to create diagrams.',
      );
    }

    const personalWs = this.workspaceService.ensurePersonalWorkspaceForUser(
      principal.user,
    );
    const targetWorkspaceId = requestedWorkspaceId?.trim() || personalWs.id;

    const role = this.workspaceRepo.getMemberRole(
      targetWorkspaceId,
      principal.user.id,
    );
    if (!role) {
      throw new ForbiddenError("You are not a member of the target workspace.");
    }
    if (role === "viewer") {
      throw new ForbiddenError(
        "Viewers cannot create new diagrams in this workspace.",
      );
    }

    return {
      workspaceId: targetWorkspaceId,
      ownerUserId: principal.user.id,
    };
  }

  evaluateDiagramAccess(
    principal: AuthenticatedPrincipal,
    diagram: DiagramRecord,
    shareTokenOverride?: string,
  ): DiagramAccessDecision {
    const effectiveShareToken =
      shareTokenOverride ??
      (principal.kind === "anonymous" ? principal.shareToken : undefined);

    // 1. Authenticated workspace member evaluation (takes precedence if member)
    if (principal.kind !== "anonymous" && hasScope(principal, "schema:read")) {
      const canTokenWrite = hasScope(principal, "schema:write");

      if (diagram.workspaceId) {
        const role = this.workspaceRepo.getMemberRole(
          diagram.workspaceId,
          principal.user.id,
        );
        if (role) {
          const isRoleWriter =
            role === "owner" || role === "admin" || role === "editor";
          const isRoleDeleter =
            role === "owner" ||
            role === "admin" ||
            (role === "editor" && diagram.ownerUserId === principal.user.id);

          return {
            role,
            canRead: true,
            canWrite: isRoleWriter && canTokenWrite,
            canDelete: isRoleDeleter && canTokenWrite,
            canManageShare: isRoleWriter && canTokenWrite,
          };
        }
      } else if (!this.authRequired || diagram.ownerUserId === principal.user.id) {
        return {
          role: "owner",
          canRead: true,
          canWrite: canTokenWrite,
          canDelete: canTokenWrite,
          canManageShare: canTokenWrite,
        };
      }
    }

    // 2. Public Share Link fallback (Task 3 pluggable hook)
    if (this.shareResolver) {
      const shared = this.shareResolver(diagram.id, effectiveShareToken);
      if (shared) {
        const canPublicWrite =
          shared.accessLevel === "editor" &&
          (principal.kind === "anonymous" || hasScope(principal, "schema:write"));
        return {
          role:
            shared.accessLevel === "editor" ? "public_editor" : "public_viewer",
          canRead: true,
          canWrite: canPublicWrite,
          canDelete: false,
          canManageShare: false,
        };
      }
    }

    // 3. Open local intranet mode when AUTH_REQUIRED=false and diagram is unowned
    if (!this.authRequired && !diagram.workspaceId) {
      return {
        role: "anonymous_open",
        canRead: true,
        canWrite: true,
        canDelete: true,
        canManageShare: true,
      };
    }

    if (principal.kind === "anonymous") {
      throw new AuthenticationRequiredError();
    }

    throw new ForbiddenError("You do not have access to this diagram.");
  }

  requireDiagramPermission(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    permission: "read" | "write" | "delete" | "manage_share",
    shareTokenOverride?: string,
  ): { diagram: DiagramRecord; decision: DiagramAccessDecision } {
    const diagram = this.diagramRepo.findById(diagramId);
    if (!diagram) {
      if (principal.kind === "anonymous" && this.authRequired && !shareTokenOverride) {
        throw new AuthenticationRequiredError();
      }
      throw new DiagramNotFoundError(diagramId);
    }

    const decision = this.evaluateDiagramAccess(
      principal,
      diagram,
      shareTokenOverride,
    );

    if (permission === "write" && !decision.canWrite) {
      throw new ForbiddenError(
        "Read-only access: you do not have permission to modify this diagram.",
      );
    }
    if (permission === "delete" && !decision.canDelete) {
      throw new ForbiddenError(
        "Insufficient permissions: you are not allowed to delete this diagram.",
      );
    }
    if (permission === "manage_share" && !decision.canManageShare) {
      throw new ForbiddenError(
        "Insufficient permissions: you cannot manage sharing settings for this diagram.",
      );
    }

    return { diagram, decision };
  }

  filterAccessibleSummaries(
    principal: AuthenticatedPrincipal,
    allSummaries: DiagramSummary[],
    workspaceFilter?: string,
  ): DiagramSummary[] {
    if (principal.kind === "anonymous") {
      if (this.authRequired) {
        throw new AuthenticationRequiredError();
      }
      return allSummaries.filter((d) => !d.workspaceId);
    }

    if (!hasScope(principal, "schema:read")) {
      throw new ForbiddenError('Insufficient token scope: "schema:read" required.');
    }

    const memberWorkspaces = new Set(
      this.workspaceRepo
        .listWorkspacesForUser(principal.user.id)
        .map((w) => w.id),
    );

    if (workspaceFilter) {
      if (!memberWorkspaces.has(workspaceFilter)) {
        throw new ForbiddenError("You do not have access to that workspace.");
      }
      return allSummaries.filter((d) => d.workspaceId === workspaceFilter);
    }

    return allSummaries.filter((d) => {
      if (d.workspaceId) return memberWorkspaces.has(d.workspaceId);
      return !this.authRequired || d.ownerUserId === principal.user.id;
    });
  }
}
