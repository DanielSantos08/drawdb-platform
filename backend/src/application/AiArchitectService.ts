import { nanoid } from "nanoid";
import type {
  AiProviderKind,
  DiagramAiMessage,
  ExecutedAiToolCall,
  IAiPersistenceRepository,
  WorkspaceAiConfigView,
} from "../domain/entities/ai.js";
import type {
  ActorIdentity,
  Cardinality,
  DatabaseDialect,
  ReferentialAction,
} from "../domain/entities/diagram.js";
import type { AuthenticatedPrincipal } from "../domain/entities/security.js";
import {
  DomainError,
  ForbiddenError,
  SchemaValidationError,
} from "../domain/errors.js";
import type { ISchemaCodec } from "../domain/ports/repositories.js";
import {
  LlmProviderAdapter,
  defaultBaseUrlForProvider,
  type LlmChatMessage,
  type LlmInvokeConfig,
  type LlmToolDefinition,
} from "../infrastructure/ai/LlmProviderAdapter.js";
import type { SecretVault } from "../infrastructure/security/SecretVault.js";
import type { AuthorizationService } from "./AuthorizationService.js";
import type { ColumnInput, SchemaMutationService } from "./SchemaMutationService.js";

const SCHEMA_WRITE_TOOLS: LlmToolDefinition[] = [
  {
    name: "create_table",
    description: "Create a new database table with columns inside the active diagram.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Table name (snake_case)" },
        comment: { type: "string" },
        color: { type: "string" },
        columns: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string" },
              size: { type: ["number", "string"] },
              primary: { type: "boolean" },
              unique: { type: "boolean" },
              notNull: { type: "boolean" },
              increment: { type: "boolean" },
              default: { type: "string" },
              comment: { type: "string" },
            },
            required: ["name", "type"],
          },
        },
      },
      required: ["name"],
    },
  },
  {
    name: "add_column",
    description: "Add a column to an existing table.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string" },
        column: {
          type: "object",
          properties: {
            name: { type: "string" },
            type: { type: "string" },
            size: { type: ["number", "string"] },
            primary: { type: "boolean" },
            unique: { type: "boolean" },
            notNull: { type: "boolean" },
            default: { type: "string" },
            comment: { type: "string" },
          },
          required: ["name", "type"],
        },
      },
      required: ["table", "column"],
    },
  },
  {
    name: "delete_table",
    description: "Delete a table and cascade-clean its relationships.",
    parameters: {
      type: "object",
      properties: { table: { type: "string" } },
      required: ["table"],
    },
  },
  {
    name: "create_relationship",
    description:
      "Create a foreign-key relationship linking fromTable.fromColumn to toTable.toColumn.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        fromTable: { type: "string" },
        fromColumn: { type: "string" },
        toTable: { type: "string" },
        toColumn: { type: "string" },
        cardinality: {
          type: "string",
          enum: ["one_to_one", "one_to_many", "many_to_one"],
        },
        onDelete: {
          type: "string",
          enum: ["No action", "Restrict", "Cascade", "Set null", "Set default"],
        },
      },
      required: ["fromTable", "fromColumn", "toTable", "toColumn"],
    },
  },
  {
    name: "upsert_enum",
    description: "Create or update an ENUM type.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        values: { type: "array", items: { type: "string" } },
      },
      required: ["name", "values"],
    },
  },
  {
    name: "import_schema",
    description: "Import a full SQL DDL or DBML block into the diagram.",
    parameters: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["sql", "dbml"] },
        sourceCode: { type: "string" },
        mode: { type: "string", enum: ["replace", "merge"] },
      },
      required: ["format", "sourceCode"],
    },
  },
  {
    name: "auto_layout",
    description: "Arrange all tables into a clean non-overlapping layout.",
    parameters: { type: "object", properties: {} },
  },
];

export class AiArchitectService {
  private readonly llm = new LlmProviderAdapter();

  constructor(
    private readonly aiRepo: IAiPersistenceRepository,
    private readonly authorizationService: AuthorizationService,
    private readonly schemaMutationService: SchemaMutationService,
    private readonly codec: ISchemaCodec,
    private readonly vault: SecretVault,
  ) {}

  private requireWorkspaceAdmin(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): string {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (role !== "owner" && role !== "admin") {
      throw new ForbiddenError(
        "Only workspace owners or admins can configure AI assistant credentials.",
      );
    }
    return principal.kind !== "anonymous" ? principal.user.id : "system";
  }

  getWorkspaceConfig(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): WorkspaceAiConfigView {
    const role = this.authorizationService.resolveWorkspaceRole(
      principal,
      workspaceId,
    );
    if (!role) {
      throw new ForbiddenError("You are not a member of this workspace.");
    }
    const existing = this.aiRepo.getWorkspaceConfig(workspaceId);
    if (!existing) {
      return {
        configured: false,
        workspaceId,
        provider: "openai_compatible",
        baseUrl: defaultBaseUrlForProvider("openai_compatible"),
        model: "gpt-4o-mini",
        hasApiKey: false,
        keyHint: null,
        updatedAt: null,
      };
    }

    return {
      configured: true,
      workspaceId: existing.workspaceId,
      provider: existing.provider,
      baseUrl: existing.baseUrl,
      model: existing.model,
      hasApiKey: Boolean(existing.apiKeyEncrypted),
      keyHint: existing.keyHint,
      updatedAt: existing.updatedAt,
    };
  }

  updateWorkspaceConfig(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    params: {
      provider: AiProviderKind;
      baseUrl?: string;
      model: string;
      apiKey?: string | null;
    },
  ): WorkspaceAiConfigView {
    const actorUserId = this.requireWorkspaceAdmin(principal, workspaceId);
    const existing = this.aiRepo.getWorkspaceConfig(workspaceId);

    const baseUrl = (
      params.baseUrl?.trim() || defaultBaseUrlForProvider(params.provider)
    ).replace(/\/+$/, "");

    let apiKeyEncrypted = existing?.apiKeyEncrypted ?? null;
    let keyHint = existing?.keyHint ?? null;

    if (params.apiKey !== undefined) {
      if (params.apiKey === null || params.apiKey.trim() === "") {
        apiKeyEncrypted = null;
        keyHint = null;
      } else {
        const clean = params.apiKey.trim();
        apiKeyEncrypted = this.vault.encrypt(clean);
        keyHint = `...${clean.slice(-4)}`;
      }
    }

    const saved = this.aiRepo.upsertWorkspaceConfig({
      workspaceId,
      provider: params.provider,
      baseUrl,
      model: params.model.trim(),
      apiKeyEncrypted,
      keyHint,
      updatedByUserId: actorUserId,
    });

    return {
      configured: true,
      workspaceId: saved.workspaceId,
      provider: saved.provider,
      baseUrl: saved.baseUrl,
      model: saved.model,
      hasApiKey: Boolean(saved.apiKeyEncrypted),
      keyHint: saved.keyHint,
      updatedAt: saved.updatedAt,
    };
  }

  deleteWorkspaceConfig(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
  ): void {
    this.requireWorkspaceAdmin(principal, workspaceId);
    this.aiRepo.deleteWorkspaceConfig(workspaceId);
  }

  private resolveInvokeConfig(workspaceId: string | null): LlmInvokeConfig {
    if (workspaceId) {
      const wsCfg = this.aiRepo.getWorkspaceConfig(workspaceId);
      if (wsCfg) {
        return {
          provider: wsCfg.provider,
          baseUrl: wsCfg.baseUrl,
          model: wsCfg.model,
          apiKey: wsCfg.apiKeyEncrypted
            ? this.vault.decrypt(wsCfg.apiKeyEncrypted)
            : null,
        };
      }
    }

    // Optional server-level environment fallback (e.g. local Ollama or shared org key)
    if (process.env.AI_MODEL) {
      const provider = (process.env.AI_PROVIDER ||
        "openai_compatible") as AiProviderKind;
      return {
        provider,
        baseUrl:
          process.env.AI_BASE_URL || defaultBaseUrlForProvider(provider),
        model: process.env.AI_MODEL,
        apiKey: process.env.AI_API_KEY || null,
      };
    }

    throw new DomainError(
      "AI Assistant is not configured for this workspace yet. Configure a provider (OpenAI, Claude, Gemini, or local Ollama) in Workspace AI Settings.",
      "AI_NOT_CONFIGURED",
      400,
    );
  }

  listMessages(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    shareToken?: string,
  ): DiagramAiMessage[] {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "read",
      shareToken,
    );
    return this.aiRepo.listMessages(diagramId);
  }

  clearMessages(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    shareToken?: string,
  ): void {
    this.authorizationService.requireDiagramPermission(
      principal,
      diagramId,
      "write",
      shareToken,
    );
    this.aiRepo.clearMessages(diagramId);
  }

  async chat(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    prompt: string,
    shareToken?: string,
  ): Promise<{
    userMessage: DiagramAiMessage;
    assistantMessage: DiagramAiMessage;
    readOnlyMode: boolean;
  }> {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      throw new SchemaValidationError("Chat message cannot be empty.");
    }

    const { diagram, decision } =
      this.authorizationService.requireDiagramPermission(
        principal,
        diagramId,
        "read",
        shareToken,
      );

    const invokeConfig = this.resolveInvokeConfig(diagram.workspaceId);
    const canWrite = decision.canWrite;
    const actorUserId = principal.kind !== "anonymous" ? principal.user.id : null;

    const aiActor: ActorIdentity =
      principal.kind !== "anonymous"
        ? {
            id: principal.user.id,
            name: `${principal.user.displayName} (AI Assistant)`,
            kind: "mcp-agent",
            color: "#8b5cf6",
          }
        : {
            id: "ai-assistant",
            name: "AI Architect",
            kind: "mcp-agent",
            color: "#8b5cf6",
          };

    const priorHistory = this.aiRepo.listMessages(diagramId, 20);
    const userMessage = this.aiRepo.appendMessage({
      id: nanoid(12),
      diagramId,
      userId: actorUserId,
      role: "user",
      content: cleanPrompt,
    });

    const overview = this.schemaMutationService.getSchemaOverview(diagramId);
    const systemPrompt = [
      `You are an expert Database Schema Architect embedded inside drawDB.`,
      `Active Diagram: "${overview.name}" (dialect: ${overview.database}, revision: v${overview.revision}).`,
      `Current schema summary JSON:\n${JSON.stringify(overview, null, 2)}`,
      canWrite
        ? `You have write tools available to create/modify tables, columns, relationships, enums, import SQL/DBML, and auto-layout the canvas. Use them directly when the user asks to design or modify the schema, then summarize what you changed clearly.`
        : `The current user has READ-ONLY (viewer) permission on this diagram. Answer questions, review normalization, suggest indexes or SQL queries, and DO NOT attempt to modify the schema.`,
    ].join("\n\n");

    const llmMessages: LlmChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...priorHistory.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: cleanPrompt },
    ];

    const availableTools = canWrite ? SCHEMA_WRITE_TOOLS : [];
    const executedToolCalls: ExecutedAiToolCall[] = [];
    let finalAssistantText = "";

    const MAX_ROUNDS = 5;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const response = await this.llm.complete(
        invokeConfig,
        llmMessages,
        availableTools,
      );

      if (response.toolCalls.length === 0) {
        finalAssistantText =
          response.content ||
          (executedToolCalls.length > 0
            ? `Applied ${executedToolCalls.length} schema operation(s).`
            : "Done.");
        break;
      }

      llmMessages.push({
        role: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
      });

      for (const call of response.toolCalls) {
        // Defense-in-depth RBAC guard: block any mutation if user is read-only even if LLM ignores prompt!
        if (!canWrite) {
          const deniedSummary =
            "Blocked: current user has read-only (viewer) permissions.";
          executedToolCalls.push({
            name: call.name,
            arguments: call.arguments,
            ok: false,
            summary: deniedSummary,
          });
          llmMessages.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({ error: deniedSummary }),
          });
          continue;
        }

        const execResult = this.executeSchemaTool(
          diagramId,
          call.name,
          call.arguments,
          aiActor,
        );
        executedToolCalls.push(execResult);
        llmMessages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify(execResult),
        });
      }

      if (round === MAX_ROUNDS - 1) {
        finalAssistantText =
          response.content ||
          `Completed ${executedToolCalls.filter((t) => t.ok).length} schema changes.`;
      }
    }

    const assistantMessage = this.aiRepo.appendMessage({
      id: nanoid(12),
      diagramId,
      userId: actorUserId,
      role: "assistant",
      content: finalAssistantText,
      toolCalls: executedToolCalls,
    });

    return {
      userMessage,
      assistantMessage,
      readOnlyMode: !canWrite,
    };
  }

  private executeSchemaTool(
    diagramId: string,
    name: string,
    args: Record<string, unknown>,
    actor: ActorIdentity,
  ): ExecutedAiToolCall {
    try {
      switch (name) {
        case "create_table": {
          const res = this.schemaMutationService.createTable({
            diagramId,
            name: String(args.name ?? ""),
            columns: Array.isArray(args.columns)
              ? (args.columns as ColumnInput[])
              : undefined,
            comment: typeof args.comment === "string" ? args.comment : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Created table "${res.table.name}" (rev v${res.record.revision})`,
          };
        }
        case "add_column": {
          const res = this.schemaMutationService.addColumn({
            diagramId,
            table: String(args.table ?? ""),
            column: args.column as ColumnInput,
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Added column "${res.column.name}" to "${String(args.table)}"`,
          };
        }
        case "delete_table": {
          const res = this.schemaMutationService.deleteTable({
            diagramId,
            table: String(args.table ?? ""),
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Deleted table "${String(args.table)}" (rev v${res.revision})`,
          };
        }
        case "create_relationship": {
          const res = this.schemaMutationService.createRelationship({
            diagramId,
            name: typeof args.name === "string" ? args.name : undefined,
            fromTable: String(args.fromTable ?? ""),
            fromColumn: String(args.fromColumn ?? ""),
            toTable: String(args.toTable ?? ""),
            toColumn: String(args.toColumn ?? ""),
            cardinality: (args.cardinality as Cardinality) || "many_to_one",
            onDelete: (args.onDelete as ReferentialAction) || "No action",
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Created FK "${res.relationship.name}"`,
          };
        }
        case "upsert_enum": {
          this.schemaMutationService.upsertEnum({
            diagramId,
            name: String(args.name ?? ""),
            values: Array.isArray(args.values)
              ? args.values.map((v) => String(v))
              : [],
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Upserted enum "${String(args.name)}"`,
          };
        }
        case "import_schema": {
          const res = this.schemaMutationService.importSchema({
            diagramId,
            format: args.format === "dbml" ? "dbml" : "sql",
            sourceCode: String(args.sourceCode ?? ""),
            mode: args.mode === "merge" ? "merge" : "replace",
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Imported schema (${res.document.tables.length} tables)`,
          };
        }
        case "auto_layout": {
          const res = this.schemaMutationService.autoLayout({
            diagramId,
            actor,
          });
          return {
            name,
            arguments: args,
            ok: true,
            summary: `Auto-arranged ${res.document.tables.length} tables`,
          };
        }
        default:
          return {
            name,
            arguments: args,
            ok: false,
            summary: `Unknown tool "${name}"`,
          };
      }
    } catch (err) {
      return {
        name,
        arguments: args,
        ok: false,
        summary: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Powers drawDB's native `extensions.importSqlWithAi` hook:
   * converts messy SQL or natural language into a clean drawDB diagram payload.
   */
  async importSqlWithAi(
    principal: AuthenticatedPrincipal,
    params: {
      workspaceId?: string;
      diagramId?: string;
      input: string;
      dialect: DatabaseDialect;
    },
  ) {
    let resolvedWorkspaceId: string | null = params.workspaceId ?? null;
    if (params.diagramId) {
      const { diagram } = this.authorizationService.requireDiagramPermission(
        principal,
        params.diagramId,
        "write",
      );
      resolvedWorkspaceId = diagram.workspaceId;
    } else if (principal.kind !== "anonymous") {
      const target =
        this.authorizationService.resolveTargetWorkspaceForCreation(
          principal,
          params.workspaceId,
        );
      resolvedWorkspaceId = target.workspaceId;
    }

    const invokeConfig = this.resolveInvokeConfig(resolvedWorkspaceId);
    const completion = await this.llm.complete(
      invokeConfig,
      [
        {
          role: "system",
          content:
            "Convert the user input into valid, clean DBML syntax only. Return ONLY raw DBML with no markdown code fences or prose explanations.",
        },
        {
          role: "user",
          content: `Target dialect: ${params.dialect}\n\nInput:\n${params.input}`,
        },
      ],
      [],
    );

    const stripped = completion.content
      .replace(/^```(?:dbml|sql)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    const doc = this.codec.importDbml(stripped, params.dialect);
    return {
      database: doc.database,
      tables: doc.tables,
      relationships: doc.references,
      subjectAreas: doc.areas,
      notes: doc.notes,
      views: doc.views,
      enums: doc.enums,
      types: doc.types,
      sqlHeader: doc.sqlHeader,
    };
  }
}
