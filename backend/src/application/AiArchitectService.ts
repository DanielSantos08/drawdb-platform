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
import type { GitHubExportFormat } from "../domain/entities/github.js";
import type { AuthenticatedPrincipal } from "../domain/entities/security.js";
import {
  DomainError,
  ForbiddenError,
  SchemaValidationError,
} from "../domain/errors.js";
import type { ISchemaCodec } from "../domain/ports/repositories.js";
import { formatDialectGuidanceForPrompt } from "../infrastructure/dialects/dialectPromptGuide.js";
import {
  LlmProviderAdapter,
  defaultBaseUrlForProvider,
  isLocalLlmUrl,
  type LlmChatMessage,
  type LlmConnectionTestResult,
  type LlmInvokeConfig,
  type LlmToolDefinition,
} from "../infrastructure/ai/LlmProviderAdapter.js";
import type { SecretVault } from "../infrastructure/security/SecretVault.js";
import type { AuthorizationService } from "./AuthorizationService.js";
import type { DiagramApplicationService } from "./DiagramApplicationService.js";
import type { GitHubSyncApplicationService } from "./GitHubSyncApplicationService.js";
import type {
  ColumnInput,
  CustomTypeFieldInput,
  SchemaMutationService,
  ViewConditionInput,
  ViewJoinInput,
  ViewOutputColumnInput,
} from "./SchemaMutationService.js";
import {
  ALL_EXPORT_FORMATS,
  ALL_IMPORT_FORMATS,
  EXPORT_FORMAT_SET,
  IMPORT_FORMAT_SET,
  type SupportedExportFormat,
  type SupportedImportFormat,
} from "./toolCatalog.js";

const SCHEMA_READ_TOOLS: LlmToolDefinition[] = [
  {
    name: "analyze_schema_quality",
    description:
      "Run a deterministic database architecture audit on the active diagram: checks primary keys, unindexed foreign keys, FK type mismatches, naming consistency, orphan tables, and audit timestamps, returning a 0-100 quality score and actionable findings.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_versions",
    description:
      "List manual numbered Versions (v1, v2, ...) saved for this diagram, including summaries, authors, and GitHub commit/PR sync links.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max versions to return (default 20)" },
      },
    },
  },
  {
    name: "export_schema",
    description:
      "Export the active diagram as executable SQL DDL, DBML, Mermaid erDiagram, lossless drawDB JSON, ORM code (Prisma, Drizzle, SQLAlchemy, Django), GraphML XML, GraphQL SDL, or ISO SQL:2023 SQL/PGQ.",
    parameters: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: [...ALL_EXPORT_FORMATS],
          description: "Target export format",
        },
        dialect: {
          type: "string",
          enum: [
            "postgresql",
            "mariadb",
            "mysql",
            "sqlite",
            "mssql",
            "oracle",
            "generic",
          ],
          description: "Optional SQL dialect override",
        },
      },
      required: ["format"],
    },
  },
  {
    name: "get_dialect_capabilities",
    description:
      "Inspect native database dialect capabilities, preferred types, auto-increment conventions, and pitfalls for the active diagram's database engine.",
    parameters: {
      type: "object",
      properties: {
        dialect: {
          type: "string",
          enum: [
            "postgresql",
            "mariadb",
            "mysql",
            "sqlite",
            "mssql",
            "oracle",
            "generic",
          ],
        },
      },
    },
  },
  {
    name: "diff_revisions",
    description:
      "Generate an incremental SQL migration diff between a previous revision/version number and the current schema (or another target revision).",
    parameters: {
      type: "object",
      properties: {
        fromRevision: { type: "number", description: "Baseline revision or version number" },
        toRevision: { type: "number", description: "Optional target revision number" },
      },
      required: ["fromRevision"],
    },
  },
  {
    name: "analyze_graph_topology",
    description:
      "Analyze the schema as a dependency graph: hubs, bridge tables, leaf/root/isolated tables, PageRank centrality, connected components, and FK cycles.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "find_table_path",
    description:
      "Find the shortest foreign-key join path between two tables and generate the corresponding SQL JOIN snippet.",
    parameters: {
      type: "object",
      properties: {
        fromTable: { type: "string", description: "Origin table name" },
        toTable: { type: "string", description: "Destination table name" },
      },
      required: ["fromTable", "toTable"],
    },
  },
  {
    name: "analyze_blast_radius",
    description:
      "Compute the downstream impact (blast radius) of modifying or deleting a table, highlighting ON DELETE CASCADE chains.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string", description: "Target table name" },
        maxDepth: { type: "number", description: "Max FK depth (default 5)" },
      },
      required: ["table"],
    },
  },
  {
    name: "dynamic_graph_search",
    description:
      "Fuzzy search across tables, columns, data types, comments, and relationships, returning ranked matches and 1-hop neighbor tables.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search term" },
      },
      required: ["query"],
    },
  },
  {
    name: "describe_table",
    description:
      "Inspect full details of a specific table (all columns, types, constraints, defaults, indexes, and foreign keys) by name or ID.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string", description: "Table name or ID" },
      },
      required: ["table"],
    },
  },
  {
    name: "get_github_status",
    description:
      "Inspect workspace GitHub connection status and whether this diagram is linked to a GitHub repository, branch, path, and export formats.",
    parameters: { type: "object", properties: {} },
  },
];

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
    name: "update_table",
    description: "Rename a table or update its comment or header color.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string", description: "Existing table name or ID" },
        newName: { type: "string" },
        comment: { type: "string" },
        color: { type: "string" },
      },
      required: ["table"],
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
            increment: { type: "boolean" },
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
    name: "update_column",
    description: "Modify an existing column's name, data type, size, nullability, default, or comment.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string" },
        column: { type: "string" },
        patch: {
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
        },
      },
      required: ["table", "column", "patch"],
    },
  },
  {
    name: "delete_column",
    description: "Remove a column from a table and prune referencing foreign keys.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string" },
        column: { type: "string" },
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
      "Create a single-column or composite foreign-key relationship. Use fromColumn/toColumn for single FKs or fromColumns/toColumns arrays for composite FKs (e.g. ['tenant_id', 'user_id']).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        fromTable: { type: "string" },
        fromColumn: { type: "string" },
        fromColumns: { type: "array", items: { type: "string" } },
        toTable: { type: "string" },
        toColumn: { type: "string" },
        toColumns: { type: "array", items: { type: "string" } },
        cardinality: {
          type: "string",
          enum: ["one_to_one", "one_to_many", "many_to_one"],
        },
        onDelete: {
          type: "string",
          enum: ["No action", "Restrict", "Cascade", "Set null", "Set default"],
        },
        onUpdate: {
          type: "string",
          enum: ["No action", "Restrict", "Cascade", "Set null", "Set default"],
        },
      },
      required: ["fromTable", "toTable"],
    },
  },
  {
    name: "delete_relationship",
    description: "Delete a foreign-key relationship by name or ID.",
    parameters: {
      type: "object",
      properties: { relationship: { type: "string" } },
      required: ["relationship"],
    },
  },
  {
    name: "update_relationship",
    description:
      "Update an existing relationship's constraint name, cardinality, or ON DELETE / ON UPDATE actions.",
    parameters: {
      type: "object",
      properties: {
        relationship: { type: "string", description: "Relationship name or ID" },
        name: { type: "string" },
        cardinality: {
          type: "string",
          enum: ["one_to_one", "one_to_many", "many_to_one"],
        },
        onDelete: {
          type: "string",
          enum: ["No action", "Restrict", "Cascade", "Set null", "Set default"],
        },
        onUpdate: {
          type: "string",
          enum: ["No action", "Restrict", "Cascade", "Set null", "Set default"],
        },
      },
      required: ["relationship"],
    },
  },
  {
    name: "create_view",
    description:
      "Create a native SQL View (or Materialized View) in the Views tab — ALWAYS use this instead of create_table when the user asks for a SQL View! Automatically resolves table/column names and FK join ON conditions.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "View name, e.g. vw_active_orders" },
        baseTable: {
          type: "string",
          description: "Base FROM table name or ID (must already exist)",
        },
        materialized: {
          type: "boolean",
          description: "True for MATERIALIZED VIEW (PostgreSQL/Oracle)",
        },
        joins: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["INNER", "LEFT", "RIGHT", "FULL"] },
              table: { type: "string", description: "Joined table name" },
              leftTable: { type: "string", description: "Optional left table in ON clause" },
              leftColumn: { type: "string", description: "Optional left column in ON clause" },
              rightColumn: { type: "string", description: "Optional right column in joined table" },
            },
            required: ["table"],
          },
        },
        columns: {
          type: "array",
          description: "Projected SELECT columns (leave empty for SELECT *)",
          items: {
            type: "object",
            properties: {
              table: { type: "string" },
              column: { type: "string" },
              alias: { type: "string" },
            },
            required: ["table", "column"],
          },
        },
        conditions: {
          type: "array",
          description: "Optional WHERE filter clauses",
          items: {
            type: "object",
            properties: {
              connector: { type: "string", enum: ["AND", "OR"] },
              table: { type: "string" },
              column: { type: "string" },
              operator: {
                type: "string",
                enum: ["=", "<>", ">", ">=", "<", "<=", "LIKE", "IN", "IS NULL", "IS NOT NULL"],
              },
              value: { type: "string" },
            },
            required: ["table", "column", "operator"],
          },
        },
        comment: { type: "string" },
        color: { type: "string" },
      },
      required: ["name", "baseTable"],
    },
  },
  {
    name: "update_view",
    description:
      "Update an existing SQL View's name, baseTable, materialized flag, joins, output columns, WHERE conditions, comment, or color.",
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", description: "Existing view name or ID" },
        newName: { type: "string" },
        baseTable: { type: "string" },
        materialized: { type: "boolean" },
        joins: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["INNER", "LEFT", "RIGHT", "FULL"] },
              table: { type: "string" },
              leftTable: { type: "string" },
              leftColumn: { type: "string" },
              rightColumn: { type: "string" },
            },
            required: ["table"],
          },
        },
        columns: {
          type: "array",
          items: {
            type: "object",
            properties: {
              table: { type: "string" },
              column: { type: "string" },
              alias: { type: "string" },
            },
            required: ["table", "column"],
          },
        },
        conditions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              connector: { type: "string", enum: ["AND", "OR"] },
              table: { type: "string" },
              column: { type: "string" },
              operator: {
                type: "string",
                enum: ["=", "<>", ">", ">=", "<", "<=", "LIKE", "IN", "IS NULL", "IS NOT NULL"],
              },
              value: { type: "string" },
            },
            required: ["table", "column", "operator"],
          },
        },
        comment: { type: "string" },
        color: { type: "string" },
      },
      required: ["view"],
    },
  },
  {
    name: "delete_view",
    description: "Delete a SQL View by name or ID.",
    parameters: {
      type: "object",
      properties: { view: { type: "string" } },
      required: ["view"],
    },
  },
  {
    name: "add_index",
    description:
      "Add a single-column or composite database index to a table (e.g., to index foreign keys or frequent query predicates).",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string" },
        columns: { type: "array", items: { type: "string" } },
        name: { type: "string" },
        unique: { type: "boolean" },
      },
      required: ["table", "columns"],
    },
  },
  {
    name: "delete_index",
    description: "Remove an index from a table by name or ID.",
    parameters: {
      type: "object",
      properties: {
        table: { type: "string" },
        index: { type: "string" },
      },
      required: ["table", "index"],
    },
  },
  {
    name: "upsert_enum",
    description: "Create or update an ENUM type in the Enums tab.",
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
    name: "delete_enum",
    description: "Delete an ENUM definition from the Enums tab by name or ID.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
  {
    name: "upsert_custom_type",
    description:
      "Create or update a composite Custom Type (e.g. PostgreSQL CREATE TYPE address AS (...)) in the Types tab.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        comment: { type: "string" },
        fields: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string" },
              size: { type: ["number", "string"] },
            },
            required: ["name", "type"],
          },
        },
      },
      required: ["name", "fields"],
    },
  },
  {
    name: "delete_custom_type",
    description: "Delete a Custom Type from the Types tab by name or ID.",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
  {
    name: "add_note",
    description: "Add a sticky architectural documentation note to the Notes tab & canvas.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        color: { type: "string" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "update_note",
    description: "Update an existing sticky note's title, content, or color.",
    parameters: {
      type: "object",
      properties: {
        note: { type: "string", description: "Note title or ID" },
        title: { type: "string" },
        content: { type: "string" },
        color: { type: "string" },
      },
      required: ["note"],
    },
  },
  {
    name: "delete_note",
    description: "Delete a sticky note by title or ID.",
    parameters: {
      type: "object",
      properties: { note: { type: "string" } },
      required: ["note"],
    },
  },
  {
    name: "create_subject_area",
    description:
      "Create a colored visual subject area box grouping related domain tables in the Subject Areas tab & canvas.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Domain or bounded context name" },
        tables: {
          type: "array",
          items: { type: "string" },
          description: "Table names to enclose automatically",
        },
        color: { type: "string", description: "Hex color, e.g. #3b82f6" },
      },
      required: ["name"],
    },
  },
  {
    name: "update_subject_area",
    description: "Rename, recolor, or resize a subject area (optionally recomputing bounds around tables).",
    parameters: {
      type: "object",
      properties: {
        area: { type: "string", description: "Existing subject area name or ID" },
        newName: { type: "string" },
        tables: { type: "array", items: { type: "string" } },
        color: { type: "string" },
      },
      required: ["area"],
    },
  },
  {
    name: "delete_subject_area",
    description: "Delete a subject area by name or ID.",
    parameters: {
      type: "object",
      properties: { area: { type: "string" } },
      required: ["area"],
    },
  },
  {
    name: "set_sql_header",
    description:
      "Set or update the diagram's SQL Header preamble (e.g. CREATE EXTENSION IF NOT EXISTS, CREATE SCHEMA, SET search_path).",
    parameters: {
      type: "object",
      properties: {
        sqlHeader: { type: "string" },
      },
      required: ["sqlHeader"],
    },
  },
  {
    name: "import_schema",
    description:
      "Import a full SQL DDL, DBML, drawDB JSON, GraphML XML, or ORM schema (Prisma, Drizzle, SQLAlchemy, Django) into the diagram.",
    parameters: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: [...ALL_IMPORT_FORMATS],
        },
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
  {
    name: "update_diagram_metadata",
    description: "Rename the active diagram or update its description.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
      },
    },
  },
  {
    name: "create_version",
    description:
      "Save a numbered manual Version checkpoint (v1, v2, ...) of the current schema snapshot with a release summary.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Short changelog summary for this version (e.g., 'Initial checkout schema')",
        },
      },
    },
  },
  {
    name: "restore_revision",
    description: "Restore the diagram to a previously saved Version or Change revisionId.",
    parameters: {
      type: "object",
      properties: {
        revisionId: { type: "string" },
      },
      required: ["revisionId"],
    },
  },
  {
    name: "link_github_repository",
    description:
      "Link this diagram to a GitHub repository, branch, directory/file path, and export formats (sql, dbml, json, mermaid).",
    parameters: {
      type: "object",
      properties: {
        repoOwner: { type: "string" },
        repoName: { type: "string" },
        branch: { type: "string" },
        filePath: {
          type: "string",
          description: "Directory (e.g. schemas/core) or file path (e.g. schema/schema.sql)",
        },
        formats: {
          type: "array",
          items: { type: "string", enum: ["sql", "dbml", "json", "mermaid"] },
        },
        includeVersionSnapshots: { type: "boolean" },
      },
      required: ["repoOwner", "repoName"],
    },
  },
  {
    name: "push_to_github",
    description:
      "Push the active diagram (or a specific manual Version) to its linked GitHub repository as a direct commit or Pull Request in one or more formats (sql, dbml, json, mermaid). Optionally creates a manual version first when createVersionSummary is supplied.",
    parameters: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["commit", "pull_request"],
          description: "Direct commit or Pull Request (default: pull_request)",
        },
        commitMessage: { type: "string" },
        prTitle: { type: "string" },
        revisionId: {
          type: "string",
          description: "Optional specific version revisionId to push",
        },
        createVersionSummary: {
          type: "string",
          description: "If set, creates a new manual version with this summary first and pushes + archives it in versions/vN/",
        },
        formats: {
          type: "array",
          items: { type: "string", enum: ["sql", "dbml", "json", "mermaid"] },
        },
      },
    },
  },
  {
    name: "pull_from_github",
    description:
      "Pull a SQL, DBML, or drawDB JSON schema file from the linked GitHub repository into the active diagram.",
    parameters: {
      type: "object",
      properties: {
        branch: { type: "string" },
        filePath: { type: "string" },
        format: { type: "string", enum: ["sql", "dbml", "json"] },
        mode: { type: "string", enum: ["replace", "merge"] },
      },
    },
  },
];

const READ_TOOL_NAMES = new Set(SCHEMA_READ_TOOLS.map((t) => t.name));

export class AiArchitectService {
  private readonly llm = new LlmProviderAdapter();

  constructor(
    private readonly aiRepo: IAiPersistenceRepository,
    private readonly authorizationService: AuthorizationService,
    private readonly schemaMutationService: SchemaMutationService,
    private readonly codec: ISchemaCodec,
    private readonly vault: SecretVault,
    private readonly diagramService?: DiagramApplicationService,
    private readonly githubService?: GitHubSyncApplicationService,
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

  async testWorkspaceConfig(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    override?: {
      provider?: AiProviderKind;
      baseUrl?: string;
      model?: string;
      apiKey?: string | null;
    },
  ): Promise<LlmConnectionTestResult> {
    this.requireWorkspaceAdmin(principal, workspaceId);
    const existing = this.aiRepo.getWorkspaceConfig(workspaceId);
    const provider: AiProviderKind =
      override?.provider ?? existing?.provider ?? "openai_compatible";
    const baseUrl = (
      override?.baseUrl?.trim() ||
      existing?.baseUrl ||
      defaultBaseUrlForProvider(provider)
    ).replace(/\/+$/, "");
    const model = override?.model?.trim() || existing?.model || "";
    if (!model) {
      throw new SchemaValidationError("Model name is required to test connection.");
    }

    let apiKey: string | null = existing?.apiKeyEncrypted
      ? this.vault.decrypt(existing.apiKeyEncrypted)
      : null;
    if (override?.apiKey !== undefined) {
      apiKey = override.apiKey && override.apiKey.trim() ? override.apiKey.trim() : null;
    }

    return this.llm.testConnection({ provider, baseUrl, model, apiKey });
  }

  async discoverWorkspaceModels(
    principal: AuthenticatedPrincipal,
    workspaceId: string,
    params: {
      provider?: AiProviderKind;
      baseUrl?: string;
      apiKey?: string | null;
    },
  ): Promise<{ models: string[] }> {
    this.requireWorkspaceAdmin(principal, workspaceId);
    const existing = this.aiRepo.getWorkspaceConfig(workspaceId);
    const provider: AiProviderKind =
      params.provider ?? existing?.provider ?? "openai_compatible";
    const baseUrl = (
      params.baseUrl?.trim() ||
      existing?.baseUrl ||
      defaultBaseUrlForProvider(provider)
    ).replace(/\/+$/, "");
    let apiKey: string | null = existing?.apiKeyEncrypted
      ? this.vault.decrypt(existing.apiKeyEncrypted)
      : null;
    if (params.apiKey !== undefined) {
      apiKey = params.apiKey && params.apiKey.trim() ? params.apiKey.trim() : null;
    }
    const models = await this.llm.discoverModels(provider, baseUrl, apiKey);
    return { models };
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
    const dialectGuidance = formatDialectGuidanceForPrompt(overview.database);
    const isLocalModel = isLocalLlmUrl(invokeConfig.baseUrl);
    const schemaContext = this.buildSchemaContextForPrompt(
      diagramId,
      overview,
      cleanPrompt,
      isLocalModel,
    );
    const availableTools = this.selectToolsForPrompt(
      cleanPrompt,
      canWrite,
      isLocalModel,
    );

    const systemPrompt = [
      `You are an expert Database Schema Architect embedded inside drawDB Platform.`,
      `Active Diagram: "${overview.name}" (dialect: ${overview.database}, latestVersion: ${diagram.latestVersion > 0 ? `v${diagram.latestVersion}` : "none"}, internal revision: ${overview.revision}).`,
      dialectGuidance,
      schemaContext,
      canWrite
        ? [
            `Use the available native DER tools directly to inspect or mutate the schema (ALWAYS use create_view for SQL Views — never create a fake table named *_view; use describe_table if you need full details of a table not expanded above).`,
            `Follow the dialect conventions above, then reply concisely in the user's language with clean Markdown.`,
          ].join("\n")
        : `The current user has READ-ONLY (viewer) permission on this diagram. You may use read-only inspection tools to answer questions, review normalization, or suggest indexes, and MUST NOT attempt to modify the schema.`,
    ].join("\n\n");

    const compactedHistory = this.compactConversationHistory(priorHistory);
    const llmMessages: LlmChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...compactedHistory,
      { role: "user", content: cleanPrompt },
    ];

    const executedToolCalls: ExecutedAiToolCall[] = [];
    let finalAssistantText = "";

    const MAX_ROUNDS = isLocalModel ? 5 : 8;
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
        const isReadOnlyTool = READ_TOOL_NAMES.has(call.name);
        // Defense-in-depth RBAC guard: block any mutation if user is read-only even if LLM ignores prompt!
        if (!canWrite && !isReadOnlyTool) {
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

        const { toolResult, payloadForLlm } = await this.executeSchemaTool(
          principal,
          diagram.workspaceId,
          diagramId,
          call.name,
          call.arguments,
          aiActor,
        );
        executedToolCalls.push(toolResult);
        const rawToolJson = JSON.stringify(payloadForLlm ?? toolResult);
        const maxToolChars = isLocalModel ? 3000 : 6500;
        const safeToolJson =
          rawToolJson.length > maxToolChars
            ? `${rawToolJson.slice(0, maxToolChars)}...(truncated)`
            : rawToolJson;
        llmMessages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: safeToolJson,
        });
      }

      if (round === MAX_ROUNDS - 1) {
        finalAssistantText =
          response.content ||
          `Completed ${executedToolCalls.filter((t) => t.ok).length} schema operations.`;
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

  /**
   * Real-time streaming chat variant (SSE) emitting live text deltas and
   * per-tool execution lifecycle events while persisting the final turn.
   */
  async chatStream(
    principal: AuthenticatedPrincipal,
    diagramId: string,
    prompt: string,
    onEvent: (event:
      | { type: "status"; model: string }
      | { type: "delta"; text: string }
      | { type: "tool_start"; name: string }
      | { type: "tool_done"; toolCall: ExecutedAiToolCall }
      | {
          type: "done";
          userMessage: DiagramAiMessage;
          assistantMessage: DiagramAiMessage;
          readOnlyMode: boolean;
        }) => void,
    shareToken?: string,
    signal?: AbortSignal,
  ): Promise<void> {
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
    const dialectGuidance = formatDialectGuidanceForPrompt(overview.database);
    const isLocalModel = isLocalLlmUrl(invokeConfig.baseUrl);
    const schemaContext = this.buildSchemaContextForPrompt(
      diagramId,
      overview,
      cleanPrompt,
      isLocalModel,
    );
    const availableTools = this.selectToolsForPrompt(
      cleanPrompt,
      canWrite,
      isLocalModel,
    );

    const systemPrompt = [
      `You are an expert Database Schema Architect embedded inside drawDB Platform.`,
      `Active Diagram: "${overview.name}" (dialect: ${overview.database}, latestVersion: ${diagram.latestVersion > 0 ? `v${diagram.latestVersion}` : "none"}, internal revision: ${overview.revision}).`,
      dialectGuidance,
      schemaContext,
      canWrite
        ? [
            `Use the available native DER tools directly to inspect or mutate the schema (ALWAYS use create_view for SQL Views — never create a fake table named *_view; use describe_table if you need full details of a table not expanded above).`,
            `Follow the dialect conventions above, then reply concisely in the user's language with clean Markdown.`,
          ].join("\n")
        : `The current user has READ-ONLY (viewer) permission on this diagram. You may use read-only inspection tools to answer questions, review normalization, or suggest indexes, and MUST NOT attempt to modify the schema.`,
    ].join("\n\n");

    const compactedHistory = this.compactConversationHistory(priorHistory);
    const llmMessages: LlmChatMessage[] = [
      { role: "system", content: systemPrompt },
      ...compactedHistory,
      { role: "user", content: cleanPrompt },
    ];

    const executedToolCalls: ExecutedAiToolCall[] = [];
    let finalAssistantText = "";

    onEvent({ type: "status", model: invokeConfig.model });

    const MAX_ROUNDS = isLocalModel ? 5 : 8;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      if (signal?.aborted) break;
      const response = await this.llm.completeStream(
        invokeConfig,
        llmMessages,
        availableTools,
        {
          onDelta: (text) => onEvent({ type: "delta", text }),
          signal,
        },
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
        if (signal?.aborted) break;
        onEvent({ type: "tool_start", name: call.name });
        const isReadOnlyTool = READ_TOOL_NAMES.has(call.name);
        if (!canWrite && !isReadOnlyTool) {
          const deniedSummary =
            "Blocked: current user has read-only (viewer) permissions.";
          const deniedCall: ExecutedAiToolCall = {
            name: call.name,
            arguments: call.arguments,
            ok: false,
            summary: deniedSummary,
          };
          executedToolCalls.push(deniedCall);
          onEvent({ type: "tool_done", toolCall: deniedCall });
          llmMessages.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({ error: deniedSummary }),
          });
          continue;
        }

        const { toolResult, payloadForLlm } = await this.executeSchemaTool(
          principal,
          diagram.workspaceId,
          diagramId,
          call.name,
          call.arguments,
          aiActor,
        );
        executedToolCalls.push(toolResult);
        onEvent({ type: "tool_done", toolCall: toolResult });
        const rawToolJson = JSON.stringify(payloadForLlm ?? toolResult);
        const maxToolChars = isLocalModel ? 3000 : 6500;
        const safeToolJson =
          rawToolJson.length > maxToolChars
            ? `${rawToolJson.slice(0, maxToolChars)}...(truncated)`
            : rawToolJson;
        llmMessages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: safeToolJson,
        });
      }

      if (round === MAX_ROUNDS - 1) {
        finalAssistantText =
          response.content ||
          `Completed ${executedToolCalls.filter((t) => t.ok).length} schema operations.`;
      }
    }

    const assistantMessage = this.aiRepo.appendMessage({
      id: nanoid(12),
      diagramId,
      userId: actorUserId,
      role: "assistant",
      content: finalAssistantText || "Done.",
      toolCalls: executedToolCalls,
    });

    onEvent({
      type: "done",
      userMessage,
      assistantMessage,
      readOnlyMode: !canWrite,
    });
  }

  private async executeSchemaTool(
    principal: AuthenticatedPrincipal,
    workspaceId: string | null,
    diagramId: string,
    name: string,
    args: Record<string, unknown>,
    actor: ActorIdentity,
  ): Promise<{ toolResult: ExecutedAiToolCall; payloadForLlm?: unknown }> {
    const ok = (
      summary: string,
      payloadForLlm?: unknown,
    ): { toolResult: ExecutedAiToolCall; payloadForLlm?: unknown } => ({
      toolResult: { name, arguments: args, ok: true, summary },
      payloadForLlm: payloadForLlm ?? { ok: true, summary },
    });

    try {
      switch (name) {
        case "describe_table": {
          const tableRef = String(args.table ?? "");
          const tableDetails = this.schemaMutationService.describeTable(
            diagramId,
            tableRef,
          );
          return ok(`Described table "${tableDetails.name}"`, tableDetails);
        }
        case "analyze_schema_quality": {
          const report = this.schemaMutationService.analyzeSchemaQuality(diagramId);
          return ok(
            `Schema score ${report.score}/100 (${report.grade}) — ${report.stats.errors} errors, ${report.stats.warnings} warnings`,
            report,
          );
        }
        case "list_versions": {
          if (!this.diagramService) {
            throw new DomainError("Versioning service unavailable.", "UNAVAILABLE", 500);
          }
          const limit =
            typeof args.limit === "number" ? Math.min(50, Math.max(1, args.limit)) : 20;
          const versions = this.diagramService.listRevisions(
            diagramId,
            limit,
            "version",
          );
          return ok(`Found ${versions.length} version(s)`, {
            count: versions.length,
            versions,
          });
        }
        case "export_schema": {
          const fmt = (
            typeof args.format === "string" && EXPORT_FORMAT_SET.has(args.format)
              ? args.format
              : "sql"
          ) as SupportedExportFormat;
          const dialect =
            typeof args.dialect === "string"
              ? (args.dialect as DatabaseDialect)
              : undefined;
          const output = this.schemaMutationService.exportSchema(
            diagramId,
            fmt,
            dialect,
          );
          return ok(`Exported ${fmt.toUpperCase()} (${output.length} chars)`, {
            format: fmt,
            output,
          });
        }
        case "get_dialect_capabilities": {
          const dialect =
            typeof args.dialect === "string"
              ? (args.dialect as DatabaseDialect)
              : undefined;
          const caps = this.schemaMutationService.getDialectCapabilities(
            diagramId,
            dialect,
          );
          return ok(`Dialect capabilities for ${caps.dialect}`, caps);
        }
        case "diff_revisions": {
          const fromRev = Number(args.fromRevision ?? 1);
          const toRev =
            args.toRevision !== undefined ? Number(args.toRevision) : undefined;
          const diff = this.schemaMutationService.diffRevisions(
            diagramId,
            fromRev,
            toRev,
          );
          return ok(
            `Generated migration diff (${diff.changesCount} change(s))`,
            diff,
          );
        }
        case "analyze_graph_topology": {
          const graph = this.schemaMutationService.analyzeGraph(diagramId);
          return ok(
            `Analyzed graph: ${graph.nodeCount} nodes, ${graph.edgeCount} edges, ${graph.connectedComponents.length} components, ${graph.dependencyCycles.length} cycles`,
            graph,
          );
        }
        case "find_table_path": {
          const res = this.schemaMutationService.findTablePath(
            diagramId,
            String(args.fromTable ?? ""),
            String(args.toTable ?? ""),
          );
          return ok(
            res.found
              ? `Found ${res.hops}-hop path: ${res.tables.join(" -> ")}`
              : `No FK path between ${res.fromTable} and ${res.toTable}`,
            res,
          );
        }
        case "analyze_blast_radius": {
          const maxDepth =
            typeof args.maxDepth === "number" ? args.maxDepth : 5;
          const res = this.schemaMutationService.analyzeBlastRadius(
            diagramId,
            String(args.table ?? ""),
            maxDepth,
          );
          return ok(
            `Blast radius for "${res.sourceTable}": ${res.totalImpactedTables} dependent table(s), ${res.cascadeImpactedTables} via CASCADE`,
            res,
          );
        }
        case "dynamic_graph_search": {
          const res = this.schemaMutationService.dynamicGraphSearch(
            diagramId,
            String(args.query ?? ""),
          );
          return ok(
            `Search "${res.query}" matched ${res.matchCount} item(s) across ${res.matchedTableIds.length} table(s)`,
            res,
          );
        }
        case "get_github_status": {
          if (!this.githubService) {
            throw new DomainError("GitHub service unavailable.", "UNAVAILABLE", 500);
          }
          const conn = workspaceId
            ? this.githubService.getWorkspaceConnection(principal, workspaceId)
            : null;
          const link = this.githubService.getDiagramLink(principal, diagramId);
          return ok(
            link
              ? `Linked to ${link.repoOwner}/${link.repoName}@${link.branch}`
              : conn?.connected
                ? "GitHub connected to workspace (diagram not linked yet)"
                : "GitHub not connected to workspace",
            { workspaceConnection: conn, diagramLink: link },
          );
        }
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
          return ok(
            `Created table "${res.table.name}" (rev ${res.record.revision})`,
          );
        }
        case "update_table": {
          const res = this.schemaMutationService.updateTable({
            diagramId,
            table: String(args.table ?? ""),
            newName: typeof args.newName === "string" ? args.newName : undefined,
            comment: typeof args.comment === "string" ? args.comment : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Updated table "${String(args.table)}" (rev ${res.revision})`);
        }
        case "add_column": {
          const res = this.schemaMutationService.addColumn({
            diagramId,
            table: String(args.table ?? ""),
            column: args.column as ColumnInput,
            actor,
          });
          return ok(`Added column "${res.column.name}" to "${String(args.table)}"`);
        }
        case "update_column": {
          this.schemaMutationService.updateColumn({
            diagramId,
            table: String(args.table ?? ""),
            column: String(args.column ?? ""),
            patch: (args.patch ?? {}) as Partial<ColumnInput>,
            actor,
          });
          return ok(
            `Updated column "${String(args.table)}.${String(args.column)}"`,
          );
        }
        case "delete_column": {
          this.schemaMutationService.deleteColumn({
            diagramId,
            table: String(args.table ?? ""),
            column: String(args.column ?? ""),
            actor,
          });
          return ok(
            `Deleted column "${String(args.table)}.${String(args.column)}"`,
          );
        }
        case "delete_table": {
          const res = this.schemaMutationService.deleteTable({
            diagramId,
            table: String(args.table ?? ""),
            actor,
          });
          return ok(
            `Deleted table "${String(args.table)}" (rev ${res.revision})`,
          );
        }
        case "create_relationship": {
          const fromCols = Array.isArray(args.fromColumns)
            ? args.fromColumns.map((c) => String(c))
            : undefined;
          const toCols = Array.isArray(args.toColumns)
            ? args.toColumns.map((c) => String(c))
            : undefined;
          const res = this.schemaMutationService.createRelationship({
            diagramId,
            name: typeof args.name === "string" ? args.name : undefined,
            fromTable: String(args.fromTable ?? ""),
            fromColumn:
              typeof args.fromColumn === "string" ? args.fromColumn : undefined,
            fromColumns: fromCols,
            toTable: String(args.toTable ?? ""),
            toColumn:
              typeof args.toColumn === "string" ? args.toColumn : undefined,
            toColumns: toCols,
            cardinality: (args.cardinality as Cardinality) || "many_to_one",
            onDelete: (args.onDelete as ReferentialAction) || "No action",
            onUpdate: (args.onUpdate as ReferentialAction) || "No action",
            actor,
          });
          return ok(`Created FK "${res.relationship.name}"`);
        }
        case "delete_relationship": {
          this.schemaMutationService.deleteRelationship({
            diagramId,
            relationshipNameOrId: String(args.relationship ?? ""),
            actor,
          });
          return ok(`Deleted relationship "${String(args.relationship)}"`);
        }
        case "update_relationship": {
          this.schemaMutationService.updateRelationship({
            diagramId,
            relationship: String(args.relationship ?? ""),
            name: typeof args.name === "string" ? args.name : undefined,
            cardinality: args.cardinality as Cardinality | undefined,
            onDelete: args.onDelete as ReferentialAction | undefined,
            onUpdate: args.onUpdate as ReferentialAction | undefined,
            actor,
          });
          return ok(`Updated relationship "${String(args.relationship)}"`);
        }
        case "create_view": {
          const res = this.schemaMutationService.createView({
            diagramId,
            name: String(args.name ?? ""),
            baseTable: String(args.baseTable ?? ""),
            materialized: Boolean(args.materialized),
            joins: Array.isArray(args.joins)
              ? (args.joins as ViewJoinInput[])
              : undefined,
            columns: Array.isArray(args.columns)
              ? (args.columns as ViewOutputColumnInput[])
              : undefined,
            conditions: Array.isArray(args.conditions)
              ? (args.conditions as ViewConditionInput[])
              : undefined,
            comment: typeof args.comment === "string" ? args.comment : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(
            `Created ${res.view.materialized ? "materialized " : ""}view "${res.view.name}" (${res.view.columns.length} columns, ${res.view.joins.length} joins)`,
            res.view,
          );
        }
        case "update_view": {
          const res = this.schemaMutationService.updateView({
            diagramId,
            view: String(args.view ?? ""),
            newName: typeof args.newName === "string" ? args.newName : undefined,
            baseTable:
              typeof args.baseTable === "string" ? args.baseTable : undefined,
            materialized:
              typeof args.materialized === "boolean"
                ? args.materialized
                : undefined,
            joins: Array.isArray(args.joins)
              ? (args.joins as ViewJoinInput[])
              : undefined,
            columns: Array.isArray(args.columns)
              ? (args.columns as ViewOutputColumnInput[])
              : undefined,
            conditions: Array.isArray(args.conditions)
              ? (args.conditions as ViewConditionInput[])
              : undefined,
            comment: typeof args.comment === "string" ? args.comment : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Updated view "${res.view.name}"`, res.view);
        }
        case "delete_view": {
          this.schemaMutationService.deleteView({
            diagramId,
            view: String(args.view ?? ""),
            actor,
          });
          return ok(`Deleted view "${String(args.view)}"`);
        }
        case "add_index": {
          const res = this.schemaMutationService.addIndex({
            diagramId,
            table: String(args.table ?? ""),
            columns: Array.isArray(args.columns)
              ? args.columns.map((c) => String(c))
              : [],
            name: typeof args.name === "string" ? args.name : undefined,
            unique: Boolean(args.unique),
            actor,
          });
          return ok(
            `Added index "${res.index.name}" on "${String(args.table)}(${res.index.fields.join(", ")})"`,
          );
        }
        case "delete_index": {
          this.schemaMutationService.deleteIndex({
            diagramId,
            table: String(args.table ?? ""),
            indexNameOrId: String(args.index ?? ""),
            actor,
          });
          return ok(`Deleted index "${String(args.index)}"`);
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
          return ok(`Upserted enum "${String(args.name)}"`);
        }
        case "delete_enum": {
          this.schemaMutationService.deleteEnum({
            diagramId,
            name: String(args.name ?? ""),
            actor,
          });
          return ok(`Deleted enum "${String(args.name)}"`);
        }
        case "upsert_custom_type": {
          const res = this.schemaMutationService.upsertCustomType({
            diagramId,
            name: String(args.name ?? ""),
            fields: Array.isArray(args.fields)
              ? (args.fields as CustomTypeFieldInput[])
              : [],
            comment: typeof args.comment === "string" ? args.comment : undefined,
            actor,
          });
          return ok(`Upserted custom type "${res.customType.name}"`, res.customType);
        }
        case "delete_custom_type": {
          this.schemaMutationService.deleteCustomType({
            diagramId,
            name: String(args.name ?? ""),
            actor,
          });
          return ok(`Deleted custom type "${String(args.name)}"`);
        }
        case "add_note": {
          this.schemaMutationService.addNote({
            diagramId,
            title: String(args.title ?? "Note"),
            content: String(args.content ?? ""),
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Added note "${String(args.title ?? "Note")}"`);
        }
        case "update_note": {
          this.schemaMutationService.updateNote({
            diagramId,
            note: String(args.note ?? ""),
            title: typeof args.title === "string" ? args.title : undefined,
            content: typeof args.content === "string" ? args.content : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Updated note "${String(args.note)}"`);
        }
        case "delete_note": {
          this.schemaMutationService.deleteNote({
            diagramId,
            note: String(args.note ?? ""),
            actor,
          });
          return ok(`Deleted note "${String(args.note)}"`);
        }
        case "create_subject_area": {
          const res = this.schemaMutationService.createSubjectArea({
            diagramId,
            name: String(args.name ?? ""),
            tables: Array.isArray(args.tables)
              ? args.tables.map((t) => String(t))
              : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Created subject area "${res.area.name}"`);
        }
        case "update_subject_area": {
          this.schemaMutationService.updateSubjectArea({
            diagramId,
            area: String(args.area ?? ""),
            newName: typeof args.newName === "string" ? args.newName : undefined,
            tables: Array.isArray(args.tables)
              ? args.tables.map((t) => String(t))
              : undefined,
            color: typeof args.color === "string" ? args.color : undefined,
            actor,
          });
          return ok(`Updated subject area "${String(args.area)}"`);
        }
        case "delete_subject_area": {
          this.schemaMutationService.deleteSubjectArea({
            diagramId,
            area: String(args.area ?? ""),
            actor,
          });
          return ok(`Deleted subject area "${String(args.area)}"`);
        }
        case "set_sql_header": {
          this.schemaMutationService.setSqlHeader({
            diagramId,
            sqlHeader: String(args.sqlHeader ?? ""),
            actor,
          });
          return ok("Updated SQL header");
        }
        case "import_schema": {
          const fmt = (
            typeof args.format === "string" && IMPORT_FORMAT_SET.has(args.format)
              ? args.format
              : "sql"
          ) as SupportedImportFormat;
          const res = this.schemaMutationService.importSchema({
            diagramId,
            format: fmt,
            sourceCode: String(args.sourceCode ?? ""),
            mode: args.mode === "merge" ? "merge" : "replace",
            actor,
          });
          return ok(
            `Imported ${fmt.toUpperCase()} (${res.document.tables.length} tables)`,
          );
        }
        case "auto_layout": {
          const res = this.schemaMutationService.autoLayout({
            diagramId,
            actor,
          });
          return ok(`Auto-arranged ${res.document.tables.length} tables`);
        }
        case "update_diagram_metadata": {
          const res = this.schemaMutationService.updateDiagramMetadata({
            diagramId,
            name: typeof args.name === "string" ? args.name : undefined,
            description:
              typeof args.description === "string"
                ? args.description
                : undefined,
            actor,
          });
          return ok(`Updated metadata for "${res.name}"`);
        }
        case "create_version": {
          if (!this.diagramService) {
            throw new DomainError("Versioning service unavailable.", "UNAVAILABLE", 500);
          }
          const { version } = this.diagramService.createVersion({
            diagramId,
            summary:
              typeof args.summary === "string" ? args.summary : undefined,
            actor,
          });
          return ok(
            `Saved Version v${version.versionNumber}: ${version.summary}`,
            {
              revisionId: version.revisionId,
              versionNumber: version.versionNumber,
              summary: version.summary,
              createdAt: version.createdAt,
            },
          );
        }
        case "restore_revision": {
          if (!this.diagramService) {
            throw new DomainError("Versioning service unavailable.", "UNAVAILABLE", 500);
          }
          const restored = this.diagramService.restoreRevision({
            diagramId,
            revisionId: String(args.revisionId ?? ""),
            actor,
          });
          return ok(
            `Restored revision (now ${restored.document.tables.length} tables)`,
          );
        }
        case "link_github_repository": {
          if (!this.githubService) {
            throw new DomainError("GitHub service unavailable.", "UNAVAILABLE", 500);
          }
          const link = this.githubService.linkDiagram(principal, diagramId, {
            repoOwner: String(args.repoOwner ?? ""),
            repoName: String(args.repoName ?? ""),
            branch:
              typeof args.branch === "string" && args.branch.trim()
                ? args.branch.trim()
                : "main",
            filePath:
              typeof args.filePath === "string" && args.filePath.trim()
                ? args.filePath.trim()
                : "schemas/schema",
            formats: Array.isArray(args.formats)
              ? (args.formats as GitHubExportFormat[])
              : undefined,
            includeVersionSnapshots:
              typeof args.includeVersionSnapshots === "boolean"
                ? args.includeVersionSnapshots
                : undefined,
          });
          return ok(
            `Linked to ${link.repoOwner}/${link.repoName}@${link.branch} (${link.formats.join(", ")})`,
            link,
          );
        }
        case "push_to_github": {
          if (!this.githubService) {
            throw new DomainError("GitHub service unavailable.", "UNAVAILABLE", 500);
          }
          let targetRevisionId =
            typeof args.revisionId === "string" && args.revisionId.trim()
              ? args.revisionId.trim()
              : undefined;
          if (
            !targetRevisionId &&
            typeof args.createVersionSummary === "string" &&
            args.createVersionSummary.trim() &&
            this.diagramService
          ) {
            const { version } = this.diagramService.createVersion({
              diagramId,
              summary: args.createVersionSummary.trim(),
              actor,
            });
            targetRevisionId = version.revisionId;
          }
          const pushed = await this.githubService.pushDiagram(
            principal,
            diagramId,
            {
              mode: args.mode === "commit" ? "commit" : "pull_request",
              commitMessage:
                typeof args.commitMessage === "string"
                  ? args.commitMessage
                  : undefined,
              prTitle:
                typeof args.prTitle === "string" ? args.prTitle : undefined,
              revisionId: targetRevisionId,
              formats: Array.isArray(args.formats)
                ? (args.formats as GitHubExportFormat[])
                : undefined,
            },
          );
          const refLabel = pushed.pullRequest
            ? `PR #${pushed.pullRequest.number} (${pushed.pullRequest.htmlUrl})`
            : `commit ${pushed.commitSha.slice(0, 7)} on ${pushed.branch}`;
          return ok(
            `Pushed ${pushed.filesWritten.length} file(s) via ${refLabel}`,
            pushed,
          );
        }
        case "pull_from_github": {
          if (!this.githubService) {
            throw new DomainError("GitHub service unavailable.", "UNAVAILABLE", 500);
          }
          const pulled = await this.githubService.pullDiagram(
            principal,
            diagramId,
            {
              branch:
                typeof args.branch === "string" ? args.branch : undefined,
              filePath:
                typeof args.filePath === "string" ? args.filePath : undefined,
              format:
                args.format === "sql" ||
                args.format === "dbml" ||
                args.format === "json"
                  ? args.format
                  : undefined,
              mode: args.mode === "merge" ? "merge" : "replace",
            },
          );
          return ok(
            `Pulled ${pulled.format.toUpperCase()} (${pulled.tableCount} tables) from ${pulled.filePath}`,
            pulled,
          );
        }
        default:
          return {
            toolResult: {
              name,
              arguments: args,
              ok: false,
              summary: `Unknown tool "${name}"`,
            },
          };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        toolResult: {
          name,
          arguments: args,
          ok: false,
          summary: msg,
        },
        payloadForLlm: { error: msg },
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

  /**
   * Graph-RAG Schema Context Builder:
   * - Compact JSON for small schemas (<= 14 tables, or <= 8 for local models).
   * - For larger schemas, emits an ultra-compact global table index plus only the
   *   relevant 1-hop subgraph matched by the user's prompt (with `describe_table`
   *   available on demand for any other table).
   */
  private buildSchemaContextForPrompt(
    diagramId: string,
    overview: ReturnType<SchemaMutationService["getSchemaOverview"]>,
    userPrompt: string,
    isLocalModel: boolean,
  ): string {
    const threshold = isLocalModel ? 8 : 14;
    if (overview.tables.length <= threshold) {
      return `Current schema JSON:\n${JSON.stringify(overview)}`;
    }

    const globalIndex = overview.tables
      .map((t) => `${t.name}(${t.columns.length}c)`)
      .join(", ");

    // Extract candidate search terms from the user prompt
    const tokens = Array.from(
      new Set(
        userPrompt
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 3),
      ),
    ).slice(0, 8);

    const matchedIds = new Set<string>();
    const neighborIds = new Set<string>();
    for (const token of tokens) {
      const search = this.schemaMutationService.dynamicGraphSearch(
        diagramId,
        token,
      );
      for (const id of search.matchedTableIds) matchedIds.add(id);
      for (const id of search.neighborTableIds) neighborIds.add(id);
    }

    const maxExpanded = isLocalModel ? 8 : 16;
    const selectedIds = new Set<string>([
      ...Array.from(matchedIds).slice(0, maxExpanded),
      ...Array.from(neighborIds).slice(
        0,
        Math.max(0, maxExpanded - matchedIds.size),
      ),
    ]);

    // If no specific tables matched the prompt, expand the first few tables as anchor context
    const expandedTables =
      selectedIds.size > 0
        ? overview.tables.filter((t) => selectedIds.has(t.id))
        : overview.tables.slice(0, Math.min(6, overview.tables.length));

    const expandedNames = new Set(expandedTables.map((t) => t.name));
    const expandedRels = overview.relationships.filter(
      (r) => expandedNames.has(r.from) || expandedNames.has(r.to),
    );

    return [
      `Schema Global Index (${overview.tables.length} tables, ${overview.relationships.length} relationships): ${globalIndex}`,
      `Retrieved Subgraph Detail (${expandedTables.length} relevant tables — call describe_table for any other table):`,
      JSON.stringify({
        tables: expandedTables,
        relationships: expandedRels,
        views: overview.views.slice(0, 8),
        enums: overview.enums.slice(0, 10),
      }),
    ].join("\n");
  }

  /**
   * Dynamic Tool Routing:
   * Sends a focused, high-signal tool subset tailored to the user's intent and
   * model profile (keeping local Ollama models fast and within context limits).
   */
  private selectToolsForPrompt(
    userPrompt: string,
    canWrite: boolean,
    isLocalModel: boolean,
  ): LlmToolDefinition[] {
    if (!canWrite) {
      return isLocalModel
        ? SCHEMA_READ_TOOLS.filter((t) =>
            [
              "describe_table",
              "analyze_schema_quality",
              "analyze_graph_topology",
              "find_table_path",
              "analyze_blast_radius",
              "dynamic_graph_search",
            ].includes(t.name),
          )
        : SCHEMA_READ_TOOLS;
    }

    const p = userPrompt.toLowerCase();
    const wantsGit = /\b(git|github|pr|pull request|push|pull|repo|branch)\b/.test(p);
    const wantsVersion = /\b(version|vers[aã]o|revis[aã]o|diff|migra|restore|restaur)\b/.test(p);
    const wantsGraph = /\b(graph|grafo|join|path|caminho|blast|impact|hub|cycle|ciclo|topolog)\b/.test(p);
    const wantsExport = /\b(export|prisma|drizzle|sqlalchemy|django|dbml|mermaid|graphml|graphql|pgq|ddl|sql)\b/.test(p);
    const wantsExtras = /\b(view|enum|type|tipo|area|área|note|nota|header|layout|organiz)\b/.test(p);

    if (!isLocalModel) {
      // Cloud models: keep all core modeling + read tools, add specialized families when relevant
      const all = [...SCHEMA_READ_TOOLS, ...SCHEMA_WRITE_TOOLS];
      const gitTools = new Set(["get_github_status", "link_github_repository", "push_to_github", "pull_from_github"]);
      const versionTools = new Set(["create_version", "list_versions", "restore_revision", "diff_revisions"]);
      return all.filter((t) => {
        if (!wantsGit && gitTools.has(t.name)) return false;
        if (!wantsVersion && versionTools.has(t.name)) return false;
        return true;
      });
    }

    // Local / Ollama models: compact, high-accuracy subset (8-14 tools max)
    const allowed = new Set<string>([
      "describe_table",
      "analyze_schema_quality",
      "create_table",
      "update_table",
      "delete_table",
      "add_column",
      "update_column",
      "delete_column",
      "create_relationship",
      "add_index",
    ]);
    if (wantsExtras) {
      allowed.add("create_view");
      allowed.add("upsert_enum");
      allowed.add("auto_layout");
    }
    if (wantsGraph) {
      allowed.add("analyze_graph_topology");
      allowed.add("find_table_path");
      allowed.add("analyze_blast_radius");
    }
    if (wantsExport) {
      allowed.add("export_schema");
    }
    if (wantsVersion) {
      allowed.add("create_version");
      allowed.add("diff_revisions");
    }
    if (wantsGit) {
      allowed.add("get_github_status");
      allowed.add("push_to_github");
    }

    return [...SCHEMA_READ_TOOLS, ...SCHEMA_WRITE_TOOLS].filter((t) =>
      allowed.has(t.name),
    );
  }

  /**
   * Rolling Context Compaction:
   * Keeps the last 6 messages verbatim and compacts older turns into a single
   * structured summary message so long chats never overflow the context window.
   */
  private compactConversationHistory(
    priorHistory: DiagramAiMessage[],
  ): LlmChatMessage[] {
    const KEEP_RECENT = 6;
    if (priorHistory.length <= KEEP_RECENT) {
      return priorHistory.map((m) => ({
        role: m.role,
        content: m.content.slice(0, 1800),
      }));
    }

    const older = priorHistory.slice(0, priorHistory.length - KEEP_RECENT);
    const recent = priorHistory.slice(-KEEP_RECENT);

    const summaryLines = older.map((m) => {
      const toolNote =
        m.toolCalls?.length > 0
          ? ` [tools: ${m.toolCalls.map((tc) => tc.name).join(", ")}]`
          : "";
      const snippet = m.content.replace(/\s+/g, " ").trim().slice(0, 140);
      return `- ${m.role}: ${snippet}${toolNote}`;
    });

    const summaryMessage: LlmChatMessage = {
      role: "system",
      content: `Earlier conversation summary (${older.length} compacted messages):\n${summaryLines.slice(-12).join("\n")}`,
    };

    return [
      summaryMessage,
      ...recent.map((m) => ({
        role: m.role,
        content: m.content.slice(0, 1800),
      })),
    ];
  }
}
