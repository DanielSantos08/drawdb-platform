import { randomBytes } from "node:crypto";
import { nanoid } from "nanoid";
import type { AuthenticatedPrincipal } from "../domain/entities/security.js";
import type {
  DiagramShareSettingsView,
  IDiagramShareRepository,
  ShareVisibility,
} from "../domain/entities/share.js";
import type { SecretVault } from "../infrastructure/security/SecretVault.js";
import { sha256Hex } from "../infrastructure/security/TokenHasher.js";
import type { AuthorizationService } from "./AuthorizationService.js";

function generateShareToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `ddb_shr_${randomBytes(24).toString("base64url")}`;
  return { rawToken, tokenHash: sha256Hex(rawToken) };
}

export class PublicShareApplicationService {
  constructor(
    private readonly shareRepo: IDiagramShareRepository,
    private readonly authorizationService: AuthorizationService,
    private readonly vault: SecretVault,
  ) {}

  getShareSettings(
    principal: AuthenticatedPrincipal,
    diagramId: string,
  ): DiagramShareSettingsView {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "manage_share",
    );

    const existing = this.shareRepo.findByDiagramId(diagramId);
    if (!existing) {
      return {
        diagramId,
        enabled: false,
        visibility: "disabled",
        shareToken: null,
        expiresAt: null,
        updatedAt: null,
      };
    }

    // Automatically treat expired links as disabled when inspecting
    if (existing.expiresAt && existing.expiresAt <= new Date().toISOString()) {
      this.shareRepo.deleteByDiagramId(diagramId);
      return {
        diagramId,
        enabled: false,
        visibility: "disabled",
        shareToken: null,
        expiresAt: null,
        updatedAt: null,
      };
    }

    return {
      diagramId,
      enabled: true,
      visibility: existing.visibility,
      shareToken: this.vault.decrypt(existing.tokenEncrypted),
      expiresAt: existing.expiresAt,
      updatedAt: existing.updatedAt,
    };
  }

  updateShareSettings(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    params: {
      visibility: ShareVisibility;
      rotateToken?: boolean;
      expiresInHours?: number | null;
      expiresAt?: string | null;
    },
  ): DiagramShareSettingsView {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "manage_share",
    );

    if (params.visibility === "disabled") {
      this.shareRepo.deleteByDiagramId(diagramId);
      return {
        diagramId,
        enabled: false,
        visibility: "disabled",
        shareToken: null,
        expiresAt: null,
        updatedAt: new Date().toISOString(),
      };
    }

    const existing = this.shareRepo.findByDiagramId(diagramId);
    let rawToken: string;
    let tokenHash: string;
    let tokenEncrypted: string;

    if (existing && !params.rotateToken) {
      rawToken = this.vault.decrypt(existing.tokenEncrypted);
      tokenHash = existing.tokenHash;
      tokenEncrypted = existing.tokenEncrypted;
    } else {
      const minted = generateShareToken();
      rawToken = minted.rawToken;
      tokenHash = minted.tokenHash;
      tokenEncrypted = this.vault.encrypt(rawToken);
    }

    let expiresAt: string | null = existing?.expiresAt ?? null;
    if (params.expiresAt !== undefined) {
      expiresAt = params.expiresAt;
    } else if (params.expiresInHours !== undefined) {
      expiresAt =
        params.expiresInHours && params.expiresInHours > 0
          ? new Date(
              Date.now() + params.expiresInHours * 60 * 60 * 1000,
            ).toISOString()
          : null;
    }

    const saved = this.shareRepo.upsert({
      id: existing?.id ?? nanoid(12),
      diagramId,
      visibility: params.visibility,
      tokenHash,
      tokenEncrypted,
      expiresAt,
      createdByUserId: principal.kind !== "anonymous" ? principal.user.id : null,
    });

    return {
      diagramId,
      enabled: true,
      visibility: saved.visibility,
      shareToken: rawToken,
      expiresAt: saved.expiresAt,
      updatedAt: saved.updatedAt,
    };
  }

  revokeShare(principal: AuthenticatedPrincipal, diagramId: string): void {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "manage_share",
    );
    this.shareRepo.deleteByDiagramId(diagramId);
  }

  resolvePublicAccess(
    diagramId: string,
    rawShareToken?: string,
  ): { accessLevel: "viewer" | "editor" } | null {
    if (!rawShareToken || !rawShareToken.startsWith("ddb_shr_")) {
      return null;
    }
    const tokenHash = sha256Hex(rawShareToken);
    const record = this.shareRepo.findByDiagramAndTokenHash(
      diagramId,
      tokenHash,
    );
    if (!record) return null;

    if (record.expiresAt && record.expiresAt <= new Date().toISOString()) {
      return null;
    }

    return {
      accessLevel: record.visibility === "public_edit" ? "editor" : "viewer",
    };
  }
}
