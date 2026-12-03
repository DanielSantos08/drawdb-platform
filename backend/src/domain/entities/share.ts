import { z } from "zod";

export const ShareVisibilitySchema = z.enum([
  "disabled",
  "public_view",
  "public_edit",
]);
export type ShareVisibility = z.infer<typeof ShareVisibilitySchema>;

export interface DiagramShareRecord {
  id: string;
  diagramId: string;
  visibility: Exclude<ShareVisibility, "disabled">;
  tokenHash: string;
  tokenEncrypted: string;
  expiresAt: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DiagramShareSettingsView {
  diagramId: string;
  enabled: boolean;
  visibility: ShareVisibility;
  shareToken: string | null;
  expiresAt: string | null;
  updatedAt: string | null;
}

export interface IDiagramShareRepository {
  findByDiagramId(diagramId: string): DiagramShareRecord | null;
  findByDiagramAndTokenHash(
    diagramId: string,
    tokenHash: string,
  ): DiagramShareRecord | null;
  upsert(params: {
    id: string;
    diagramId: string;
    visibility: Exclude<ShareVisibility, "disabled">;
    tokenHash: string;
    tokenEncrypted: string;
    expiresAt: string | null;
    createdByUserId: string | null;
  }): DiagramShareRecord;
  deleteByDiagramId(diagramId: string): boolean;
}
