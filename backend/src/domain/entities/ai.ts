import { z } from "zod";

export const AiProviderKindSchema = z.enum([
  "openai_compatible",
  "anthropic",
  "gemini",
]);
export type AiProviderKind = z.infer<typeof AiProviderKindSchema>;

export interface WorkspaceAiConfigRecord {
  workspaceId: string;
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKeyEncrypted: string | null;
  keyHint: string | null;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceAiConfigView {
  configured: boolean;
  workspaceId: string;
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  keyHint: string | null;
  updatedAt: string | null;
}

export interface ExecutedAiToolCall {
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

export interface DiagramAiMessage {
  id: string;
  diagramId: string;
  userId: string | null;
  role: "user" | "assistant";
  content: string;
  toolCalls: ExecutedAiToolCall[];
  createdAt: string;
}

export interface IAiPersistenceRepository {
  getWorkspaceConfig(workspaceId: string): WorkspaceAiConfigRecord | null;
  upsertWorkspaceConfig(params: {
    workspaceId: string;
    provider: AiProviderKind;
    baseUrl: string;
    model: string;
    apiKeyEncrypted: string | null;
    keyHint: string | null;
    updatedByUserId: string;
  }): WorkspaceAiConfigRecord;
  deleteWorkspaceConfig(workspaceId: string): boolean;

  listMessages(diagramId: string, limit?: number): DiagramAiMessage[];
  appendMessage(params: {
    id: string;
    diagramId: string;
    userId: string | null;
    role: "user" | "assistant";
    content: string;
    toolCalls?: ExecutedAiToolCall[];
  }): DiagramAiMessage;
  clearMessages(diagramId: string): number;
}
