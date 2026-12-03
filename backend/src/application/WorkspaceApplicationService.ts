import crypto from "node:crypto";
import { nanoid } from "nanoid";
import type { User } from "../domain/entities/security.js";
import type {
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceSummary,
} from "../domain/entities/workspace.js";
import {
  ConflictResourceError,
  ForbiddenError,
  NotFoundError,
  SchemaValidationError,
} from "../domain/errors.js";
import type { IIdentityRepository } from "../domain/ports/securityPorts.js";
import type { IWorkspaceRepository } from "../domain/ports/workspacePorts.js";
import { sha256Hex } from "../infrastructure/security/TokenHasher.js";

function slugify(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || "workspace";
}

export class WorkspaceApplicationService {
  constructor(
    private readonly workspaceRepo: IWorkspaceRepository,
    private readonly identityRepo: IIdentityRepository,
  ) {}

  ensurePersonalWorkspaceForUser(user: User): Workspace {
    const existing = this.workspaceRepo.findPersonalWorkspaceForUser(user.id);
    if (existing) return existing;

    const baseSlug = `personal-${slugify(user.username)}`;
    const uniqueSlug = this.workspaceRepo.findBySlug(baseSlug)
      ? `${baseSlug}-${nanoid(5).toLowerCase()}`
      : baseSlug;

    return this.workspaceRepo.createWorkspaceWithOwner({
      id: `ws_${nanoid(12)}`,
      name: `${user.displayName}'s Workspace`,
      slug: uniqueSlug,
      kind: "personal",
      createdByUserId: user.id,
    });
  }

  listWorkspacesForUser(user: User): WorkspaceSummary[] {
    this.ensurePersonalWorkspaceForUser(user);
    return this.workspaceRepo.listWorkspacesForUser(user.id);
  }

  createTeamWorkspace(actor: User, name: string): WorkspaceSummary {
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new SchemaValidationError(
        "Workspace name must be between 2 and 80 characters.",
      );
    }

    const baseSlug = slugify(cleanName);
    const slug = this.workspaceRepo.findBySlug(baseSlug)
      ? `${baseSlug}-${nanoid(5).toLowerCase()}`
      : baseSlug;

    const created = this.workspaceRepo.createWorkspaceWithOwner({
      id: `ws_${nanoid(12)}`,
      name: cleanName,
      slug,
      kind: "team",
      createdByUserId: actor.id,
    });

    return {
      ...created,
      myRole: "owner",
      memberCount: 1,
      diagramCount: 0,
    };
  }

  renameWorkspace(actor: User, workspaceId: string, name: string): Workspace {
    const ws = this.getWorkspaceOrThrow(workspaceId);
    const role = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (role !== "owner" && role !== "admin") {
      throw new ForbiddenError("Only workspace owners or admins can rename it.");
    }
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new SchemaValidationError("Invalid workspace name.");
    }
    return this.workspaceRepo.updateWorkspaceName(ws.id, cleanName)!;
  }

  deleteWorkspace(actor: User, workspaceId: string): void {
    const ws = this.getWorkspaceOrThrow(workspaceId);
    if (ws.kind === "personal") {
      throw new ForbiddenError("Personal workspaces cannot be deleted.");
    }
    const role = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (role !== "owner") {
      throw new ForbiddenError("Only a workspace owner can delete the workspace.");
    }
    this.workspaceRepo.deleteWorkspace(workspaceId);
  }

  listMembers(actor: User, workspaceId: string): WorkspaceMember[] {
    this.getWorkspaceOrThrow(workspaceId);
    const myRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (!myRole) {
      throw new ForbiddenError("You are not a member of this workspace.");
    }
    return this.workspaceRepo.listMembers(workspaceId);
  }

  addOrUpdateMember(
    actor: User,
    workspaceId: string,
    params: { identifier: string; role: WorkspaceRole },
  ): WorkspaceMember {
    const ws = this.getWorkspaceOrThrow(workspaceId);
    if (ws.kind === "personal") {
      throw new ForbiddenError(
        "Create a team workspace to invite additional members.",
      );
    }

    const actorRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (actorRole !== "owner" && actorRole !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can manage members.",
      );
    }

    // Admins cannot grant owner/admin or modify existing owners/admins
    if (
      actorRole === "admin" &&
      (params.role === "owner" || params.role === "admin")
    ) {
      throw new ForbiddenError(
        "Workspace admins can only assign editor or viewer roles.",
      );
    }

    const targetUser =
      this.identityRepo.findUserById(params.identifier) ??
      this.identityRepo.findUserByEmailOrUsername(
        params.identifier,
        params.identifier,
      );

    if (!targetUser) {
      throw new SchemaValidationError(
        `No registered user found matching "${params.identifier}".`,
      );
    }

    const existingTargetRole = this.workspaceRepo.getMemberRole(
      workspaceId,
      targetUser.id,
    );
    if (
      actorRole === "admin" &&
      (existingTargetRole === "owner" || existingTargetRole === "admin")
    ) {
      throw new ForbiddenError(
        "Workspace admins cannot modify owners or other admins.",
      );
    }

    if (
      existingTargetRole === "owner" &&
      params.role !== "owner" &&
      this.workspaceRepo.countOwners(workspaceId) <= 1
    ) {
      throw new ConflictResourceError(
        "Cannot demote the last owner of a workspace.",
      );
    }

    return this.workspaceRepo.upsertMember(
      workspaceId,
      targetUser.id,
      params.role,
    )!;
  }

  removeMember(actor: User, workspaceId: string, targetUserId: string): void {
    this.getWorkspaceOrThrow(workspaceId);
    const actorRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (!actorRole) {
      throw new ForbiddenError("You are not a member of this workspace.");
    }

    const targetRole = this.workspaceRepo.getMemberRole(
      workspaceId,
      targetUserId,
    );
    if (!targetRole) {
      throw new NotFoundError("Workspace member not found.");
    }

    const isSelfLeave = actor.id === targetUserId;
    if (!isSelfLeave) {
      if (actorRole !== "owner" && actorRole !== "admin") {
        throw new ForbiddenError(
          "Only workspace owners or admins can remove members.",
        );
      }
      if (
        actorRole === "admin" &&
        (targetRole === "owner" || targetRole === "admin")
      ) {
        throw new ForbiddenError(
          "Workspace admins cannot remove owners or other admins.",
        );
      }
    }

    if (
      targetRole === "owner" &&
      this.workspaceRepo.countOwners(workspaceId) <= 1
    ) {
      throw new ConflictResourceError(
        "Cannot remove the last owner of a workspace.",
      );
    }

    this.workspaceRepo.removeMember(workspaceId, targetUserId);
  }

  getWorkspaceOrThrow(workspaceId: string): Workspace {
    const ws = this.workspaceRepo.findById(workspaceId);
    if (!ws) {
      throw new NotFoundError("Workspace not found.");
    }
    return ws;
  }

  createInvite(
    actor: User,
    workspaceId: string,
    params: {
      email?: string | null;
      role: WorkspaceRole;
      expiresInDays?: number;
    },
  ): { invite: WorkspaceInvite; rawToken: string } {
    const ws = this.getWorkspaceOrThrow(workspaceId);
    if (ws.kind !== "team") {
      throw new ForbiddenError(
        "Invites can only be created for Team workspaces.",
      );
    }
    const actorRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (actorRole !== "owner" && actorRole !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can create invites.",
      );
    }
    if (
      actorRole === "admin" &&
      (params.role === "owner" || params.role === "admin")
    ) {
      throw new ForbiddenError(
        "Workspace admins can only invite editors or viewers.",
      );
    }

    const email = params.email?.trim() ? params.email.trim().toLowerCase() : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new SchemaValidationError("Invalid invite email address.");
    }

    const rawToken = `ddb_inv_${crypto.randomBytes(24).toString("base64url")}`;
    const tokenHash = sha256Hex(rawToken);
    const days = Math.min(30, Math.max(1, params.expiresInDays ?? 7));
    const expiresAt = new Date(
      Date.now() + days * 24 * 60 * 60 * 1000,
    ).toISOString();

    const invite = this.workspaceRepo.createInvite({
      id: `inv_${nanoid(12)}`,
      workspaceId: ws.id,
      email,
      role: params.role,
      tokenHash,
      invitedByUserId: actor.id,
      expiresAt,
    });

    return { invite, rawToken };
  }

  listInvites(actor: User, workspaceId: string): WorkspaceInvite[] {
    this.getWorkspaceOrThrow(workspaceId);
    const actorRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (actorRole !== "owner" && actorRole !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can view invites.",
      );
    }
    return this.workspaceRepo.listInvitesByWorkspace(workspaceId);
  }

  revokeInvite(actor: User, workspaceId: string, inviteId: string): void {
    this.getWorkspaceOrThrow(workspaceId);
    const actorRole = this.workspaceRepo.getMemberRole(workspaceId, actor.id);
    if (actorRole !== "owner" && actorRole !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can revoke invites.",
      );
    }
    const deleted = this.workspaceRepo.deleteInvite(workspaceId, inviteId);
    if (!deleted) {
      throw new NotFoundError("Invite not found.");
    }
  }

  inspectInviteToken(rawToken: string): WorkspaceInvite {
    if (!rawToken || !rawToken.startsWith("ddb_inv_")) {
      throw new NotFoundError(
        "This invite link is invalid, expired, or has been revoked.",
      );
    }
    const invite = this.workspaceRepo.findInviteByTokenHash(sha256Hex(rawToken));
    if (!invite) {
      throw new NotFoundError(
        "This invite link is invalid, expired, or has been revoked.",
      );
    }
    if (invite.acceptedAt) {
      throw new ConflictResourceError("This invite link has already been used.");
    }
    if (new Date(invite.expiresAt).getTime() <= Date.now()) {
      throw new ForbiddenError("This invite link has expired.");
    }
    return invite;
  }

  acceptInviteToken(
    user: User,
    rawToken: string,
  ): { workspaceId: string; role: WorkspaceRole; workspaceName?: string } {
    const invite = this.inspectInviteToken(rawToken);
    if (
      invite.email &&
      invite.email.toLowerCase() !== user.email.toLowerCase()
    ) {
      throw new ForbiddenError(
        `This invite was issued specifically for ${invite.email}.`,
      );
    }

    const existingRole = this.workspaceRepo.getMemberRole(
      invite.workspaceId,
      user.id,
    );
    const rank: Record<WorkspaceRole, number> = {
      viewer: 1,
      editor: 2,
      admin: 3,
      owner: 4,
    };
    const finalRole =
      existingRole && rank[existingRole] > rank[invite.role]
        ? existingRole
        : invite.role;

    this.workspaceRepo.upsertMember(invite.workspaceId, user.id, finalRole);
    this.workspaceRepo.markInviteAccepted(invite.id, new Date().toISOString());

    return {
      workspaceId: invite.workspaceId,
      role: finalRole,
      workspaceName: invite.workspaceName,
    };
  }
}
