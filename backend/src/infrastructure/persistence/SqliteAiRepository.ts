import type { DatabaseSync } from "node:sqlite";
import type {
  AiProviderKind,
  DiagramAiMessage,
  ExecutedAiToolCall,
  IAiPersistenceRepository,
  WorkspaceAiConfigRecord,
} from "../../domain/entities/ai.js";

interface ConfigRow {
  workspace_id: string;
  provider: AiProviderKind;
  base_url: string;
  model: string;
  api_key_encrypted: string | null;
  key_hint: string | null;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  diagram_id: string;
  user_id: string | null;
  role: "user" | "assistant";
  content: string;
  tool_calls_json: string | null;
  created_at: string;
}

export class SqliteAiRepository implements IAiPersistenceRepository {
  constructor(private readonly db: DatabaseSync) {}

  getWorkspaceConfig(workspaceId: string): WorkspaceAiConfigRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM workspace_ai_configs WHERE workspace_id = ?`)
      .get(workspaceId) as unknown as ConfigRow | undefined;
    if (!row) return null;
    return {
      workspaceId: row.workspace_id,
      provider: row.provider,
      baseUrl: row.base_url,
      model: row.model,
      apiKeyEncrypted: row.api_key_encrypted,
      keyHint: row.key_hint,
      updatedByUserId: row.updated_by_user_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  upsertWorkspaceConfig(params: {
    workspaceId: string;
    provider: AiProviderKind;
    baseUrl: string;
    model: string;
    apiKeyEncrypted: string | null;
    keyHint: string | null;
    updatedByUserId: string;
  }): WorkspaceAiConfigRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workspace_ai_configs (
          workspace_id, provider, base_url, model, api_key_encrypted,
          key_hint, updated_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (workspace_id)
        DO UPDATE SET
          provider = excluded.provider,
          base_url = excluded.base_url,
          model = excluded.model,
          api_key_encrypted = excluded.api_key_encrypted,
          key_hint = excluded.key_hint,
          updated_by_user_id = excluded.updated_by_user_id,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.workspaceId,
        params.provider,
        params.baseUrl,
        params.model,
        params.apiKeyEncrypted,
        params.keyHint,
        params.updatedByUserId,
        now,
        now,
      );
    return this.getWorkspaceConfig(params.workspaceId)!;
  }

  deleteWorkspaceConfig(workspaceId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM workspace_ai_configs WHERE workspace_id = ?`)
      .run(workspaceId);
    return Number(res.changes) > 0;
  }

  listMessages(diagramId: string, limit = 60): DiagramAiMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rid, * FROM diagram_ai_messages
           WHERE diagram_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?
         )
         ORDER BY created_at ASC, _rid ASC`,
      )
      .all(diagramId, limit) as unknown as MessageRow[];

    return rows.map((r) => ({
      id: r.id,
      diagramId: r.diagram_id,
      userId: r.user_id,
      role: r.role,
      content: r.content,
      toolCalls: r.tool_calls_json
        ? (JSON.parse(r.tool_calls_json) as ExecutedAiToolCall[])
        : [],
      createdAt: r.created_at,
    }));
  }

  appendMessage(params: {
    id: string;
    diagramId: string;
    userId: string | null;
    role: "user" | "assistant";
    content: string;
    toolCalls?: ExecutedAiToolCall[];
  }): DiagramAiMessage {
    const now = new Date().toISOString();
    const calls = params.toolCalls ?? [];
    this.db
      .prepare(
        `INSERT INTO diagram_ai_messages (
          id, diagram_id, user_id, role, content, tool_calls_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.diagramId,
        params.userId,
        params.role,
        params.content,
        calls.length > 0 ? JSON.stringify(calls) : null,
        now,
      );

    // Keep AI chat history bounded per diagram (300 most recent messages)
    this.db
      .prepare(
        `DELETE FROM diagram_ai_messages
         WHERE diagram_id = ?
           AND id NOT IN (
             SELECT id FROM diagram_ai_messages
             WHERE diagram_id = ?
             ORDER BY created_at DESC, rowid DESC
             LIMIT 300
           )`,
      )
      .run(params.diagramId, params.diagramId);

    return {
      id: params.id,
      diagramId: params.diagramId,
      userId: params.userId,
      role: params.role,
      content: params.content,
      toolCalls: calls,
      createdAt: now,
    };
  }

  clearMessages(diagramId: string): number {
    const res = this.db
      .prepare(`DELETE FROM diagram_ai_messages WHERE diagram_id = ?`)
      .run(diagramId);
    return Number(res.changes);
  }
}
