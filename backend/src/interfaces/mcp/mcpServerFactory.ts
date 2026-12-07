import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DiagramApplicationService } from "../../application/DiagramApplicationService.js";
import type { GitHubSyncApplicationService } from "../../application/GitHubSyncApplicationService.js";
import type { SchemaMutationService } from "../../application/SchemaMutationService.js";
import {
  CardinalitySchema,
  DatabaseDialectSchema,
  ReferentialActionSchema,
  ViewConditionOperatorSchema,
  ViewJoinTypeSchema,
  type ActorIdentity,
} from "../../domain/entities/diagram.js";
import { GitHubExportFormatSchema } from "../../domain/entities/github.js";
import type {
  AuthenticatedPrincipal,
  User,
} from "../../domain/entities/security.js";
import { DomainError, ForbiddenError } from "../../domain/errors.js";

const ColumnInputSchema = z.object({
  name: z.string().min(1).describe("Column name, e.g. user_id"),
  type: z
    .string()
    .min(1)
    .describe("SQL data type, e.g. UUID, INTEGER, VARCHAR, TIMESTAMPTZ, NUMERIC"),
  size: z
    .union([z.number(), z.string()])
    .optional()
    .describe("Optional type precision/length, e.g. 255 or '10,2'"),
  primary: z.boolean().optional().describe("True if primary key"),
  unique: z.boolean().optional().describe("True if unique constraint"),
  notNull: z.boolean().optional().describe("True if NOT NULL"),
  increment: z.boolean().optional().describe("True if auto-increment / serial"),
  default: z.string().optional().describe("Default expression"),
  check: z.string().optional().describe("CHECK constraint expression"),
  comment: z.string().optional().describe("Column documentation comment"),
});

function jsonResponse(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function textResponse(text: string) {
  return {
    content: [{ type: "text" as const, text }],
  };
}

function errorResponse(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${message}` }],
  };
}

export interface CreateMcpServerDependencies {
  diagramService: DiagramApplicationService;
  schemaMutationService: SchemaMutationService;
  githubService?: GitHubSyncApplicationService;
  principal?: AuthenticatedPrincipal;
  actorUser?: User;
  canMutate?: boolean;
  agentName?: string;
  publicBaseUrl?: string;
  filterVisibleDiagrams?: <T extends { diagramId: string }>(items: T[]) => T[];
  authorizeDiagram?: (
    diagramId: string,
    permission: "read" | "write" | "delete",
  ) => void;
  defaultWorkspaceId?: string;
  onAfterMutation?: (diagramId: string) => Promise<void> | void;
}

export function createDrawDbMcpServer(
  deps: CreateMcpServerDependencies,
): McpServer {
  const { diagramService, schemaMutationService } = deps;
  const canMutate = deps.canMutate ?? true;

  const actor: ActorIdentity = deps.actorUser
    ? {
        id: deps.actorUser.id,
        name: deps.agentName || `${deps.actorUser.displayName} (MCP)`,
        kind: "mcp-agent",
        color: "#8b5cf6",
      }
    : {
        id: "mcp-agent",
        name: deps.agentName || "AI Architect (MCP)",
        kind: "mcp-agent",
        color: "#8b5cf6",
      };

  const baseUrl = (deps.publicBaseUrl || "http://localhost:3000").replace(
    /\/+$/,
    "",
  );

  const assertRead = (diagramId: string) => {
    deps.authorizeDiagram?.(diagramId, "read");
  };

  const assertWrite = (diagramId?: string) => {
    if (!canMutate) {
      throw new ForbiddenError(
        'Insufficient API key scope: "schema:write" is required for mutating tools.',
      );
    }
    if (diagramId) {
      deps.authorizeDiagram?.(diagramId, "write");
    }
  };

  const assertDelete = (diagramId: string) => {
    if (!canMutate) {
      throw new ForbiddenError(
        'Insufficient API key scope: "schema:write" is required for deletion.',
      );
    }
    deps.authorizeDiagram?.(diagramId, "delete");
  };

  const notifyExternal = async (diagramId: string) => {
    if (deps.onAfterMutation) {
      await deps.onAfterMutation(diagramId);
    }
  };

  const server = new McpServer({
    name: "drawdb-selfhosted-mcp",
    version: "1.0.0",
  });

  // ---------------------------------------------------------------------------
  // READ TOOLS
  // ---------------------------------------------------------------------------

  server.registerTool(
    "list_diagrams",
    {
      description:
        "List all database ER diagrams accessible on the self-hosted drawDB server, including IDs, dialects, table counts, and revision numbers.",
      inputSchema: {},
    },
    async () => {
      try {
        const rawList = diagramService.listDiagrams();
        const filtered = deps.filterVisibleDiagrams
          ? deps.filterVisibleDiagrams(rawList)
          : rawList;
        const diagrams = filtered.map((d) => ({
          ...d,
          editorUrl: `${baseUrl}/editor/diagrams/${d.diagramId}`,
        }));
        return jsonResponse({ count: diagrams.length, diagrams });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "get_diagram_overview",
    {
      description:
        "Get a complete summary of a diagram: SQL dialect, revision, all tables with their columns, and all foreign-key relationships.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(schemaMutationService.getSchemaOverview(diagramId));
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "describe_table",
    {
      description:
        "Inspect full details of a single table (columns, data types, constraints, indices, canvas coordinates, and foreign keys). Lookup is case-insensitive by table name or ID.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name (case-insensitive) or table ID"),
      },
    },
    async ({ diagramId, table }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(schemaMutationService.describeTable(diagramId, table));
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "search_schema",
    {
      description:
        "Search across table names, column names, comments, relationships, and enums inside a diagram.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        query: z.string().min(1).describe("Substring search term"),
      },
    },
    async ({ diagramId, query }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(schemaMutationService.searchSchema(diagramId, query));
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "export_schema",
    {
      description:
        "Export a diagram into executable SQL DDL, DBML, Mermaid erDiagram, lossless drawDB JSON, or ORM models (Prisma, Drizzle, SQLAlchemy, Django).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        format: z
          .enum([
            "sql",
            "dbml",
            "mermaid",
            "json",
            "prisma",
            "drizzle",
            "sqlalchemy",
            "django",
            "graphml",
            "graphql",
            "pgq",
          ])
          .default("sql")
          .describe("Export target format"),
        dialect: DatabaseDialectSchema.optional().describe(
          "Optional SQL dialect override when format is 'sql'",
        ),
      },
    },
    async ({ diagramId, format, dialect }) => {
      try {
        assertRead(diagramId);
        const code = schemaMutationService.exportSchema(diagramId, format, dialect);
        return textResponse(code);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "diff_revisions",
    {
      description:
        "Generate an incremental SQL migration diff between two revisions (or from a past revision to the current diagram state).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        fromRevision: z
          .number()
          .int()
          .min(1)
          .describe("Baseline revision number"),
        toRevision: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Optional target revision number (defaults to current live diagram)"),
        dialect: DatabaseDialectSchema.optional().describe(
          "Optional SQL dialect override",
        ),
      },
    },
    async ({ diagramId, fromRevision, toRevision, dialect }) => {
      try {
        assertRead(diagramId);
        const diff = schemaMutationService.diffRevisions(
          diagramId,
          fromRevision,
          toRevision,
          dialect,
        );
        return jsonResponse({ diagramId, fromRevision, toRevision: toRevision ?? "current", ...diff });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "list_revisions",
    {
      description:
        "List version history checkpoints or automatic change entries for a diagram.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        limit: z.number().int().min(1).max(100).optional(),
        kind: z
          .enum(["version", "change"])
          .optional()
          .describe("Optional filter: 'version' (manual releases) or 'change' (auto log)"),
      },
    },
    async ({ diagramId, limit, kind }) => {
      try {
        assertRead(diagramId);
        const revisions = diagramService.listRevisions(
          diagramId,
          limit ?? 25,
          kind,
        );
        return jsonResponse({ diagramId, count: revisions.length, revisions });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // LIFECYCLE & BULK MUTATION TOOLS (REAL-TIME BROADCAST)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "create_diagram",
    {
      description:
        "Create a brand-new database ER diagram on the server and return its ID and live collaborative editor URL.",
      inputSchema: {
        name: z.string().min(1).max(200).describe("Diagram title"),
        database: DatabaseDialectSchema.default("postgresql").describe(
          "Target database engine dialect",
        ),
        workspaceId: z
          .string()
          .optional()
          .describe("Optional target workspace ID"),
      },
    },
    async ({ name, database, workspaceId }) => {
      try {
        assertWrite();
        const created = diagramService.createDiagram({
          name,
          database,
          actor,
          source: "mcp",
          ...(workspaceId || deps.defaultWorkspaceId
            ? { workspaceId: workspaceId ?? deps.defaultWorkspaceId }
            : {}),
        });
        await notifyExternal(created.id);
        return jsonResponse({
          diagramId: created.id,
          name: created.name,
          database: created.document.database,
          revision: created.revision,
          editorUrl: `${baseUrl}/editor/diagrams/${created.id}`,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_diagram",
    {
      description: "Permanently delete a diagram from the server.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID to delete"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertDelete(diagramId);
        const deleted = diagramService.deleteDiagram(diagramId, actor);
        return jsonResponse({ diagramId, deleted });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "import_schema",
    {
      description:
        "Import raw SQL DDL, DBML markup, lossless drawDB JSON, GraphML XML, or ORM schema code (Prisma, Drizzle, SQLAlchemy, Django) into a diagram (replacing or merging), automatically computing a clean layout and broadcasting live to connected browsers.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        format: z
          .enum([
            "sql",
            "dbml",
            "json",
            "graphml",
            "prisma",
            "drizzle",
            "sqlalchemy",
            "django",
          ])
          .describe("Input source language"),
        sourceCode: z
          .string()
          .min(1)
          .describe("Complete SQL DDL statements, DBML code, or drawDB JSON"),
        dialect: DatabaseDialectSchema.optional().describe(
          "SQL dialect when format is 'sql'",
        ),
        mode: z
          .enum(["replace", "merge"])
          .default("replace")
          .describe("Whether to replace existing tables or merge alongside them"),
      },
    },
    async ({ diagramId, format, sourceCode, dialect, mode }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.importSchema({
          diagramId,
          format,
          sourceCode,
          dialect,
          mode,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          tableCount: updated.document.tables.length,
          relationshipCount: updated.document.references.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "auto_layout_diagram",
    {
      description:
        "Automatically arrange all tables in the diagram into a clean topological layered layout without overlaps.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.autoLayout({ diagramId, actor });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          arrangedTables: updated.document.tables.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "restore_revision",
    {
      description:
        "Restore a diagram to a previous version checkpoint from list_revisions.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        revisionId: z.string().describe("Revision ID from list_revisions"),
      },
    },
    async ({ diagramId, revisionId }) => {
      try {
        assertWrite(diagramId);
        const restored = diagramService.restoreRevision({
          diagramId,
          revisionId,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: restored.id,
          revision: restored.revision,
          tableCount: restored.document.tables.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // FINE-GRAINED SCHEMA MODELING TOOLS (REAL-TIME BROADCAST)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "create_table",
    {
      description:
        "Create a new table with columns and constraints inside a diagram. Immediately updates all live browser sessions.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().min(1).describe("New table name, e.g. users"),
        columns: z
          .array(ColumnInputSchema)
          .optional()
          .describe("List of columns (defaults to a primary key id column if omitted)"),
        comment: z.string().optional().describe("Table description"),
        color: z
          .string()
          .optional()
          .describe("Hex header color, e.g. #175e7a, #0f766e, #7c3aed"),
        x: z.number().optional().describe("Optional canvas X position"),
        y: z.number().optional().describe("Optional canvas Y position"),
      },
    },
    async ({ diagramId, name, columns, comment, color, x, y }) => {
      try {
        assertWrite(diagramId);
        const { record, table } = schemaMutationService.createTable({
          diagramId,
          name,
          columns,
          comment,
          color,
          x,
          y,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          table,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_table",
    {
      description:
        "Rename a table or update its comment, header color, or canvas coordinates.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Existing table name or ID"),
        newName: z.string().optional().describe("New table name"),
        comment: z.string().optional().describe("Updated comment"),
        color: z.string().optional().describe("Updated hex color"),
        x: z.number().optional().describe("Updated X coordinate"),
        y: z.number().optional().describe("Updated Y coordinate"),
      },
    },
    async ({ diagramId, table, newName, comment, color, x, y }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateTable({
          diagramId,
          table,
          newName,
          comment,
          color,
          x,
          y,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_table",
    {
      description:
        "Delete a table from a diagram and automatically clean up any foreign keys referencing it.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name or ID to delete"),
      },
    },
    async ({ diagramId, table }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteTable({
          diagramId,
          table,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          remainingTables: updated.document.tables.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "add_column",
    {
      description: "Add a column to an existing table.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Target table name or ID"),
        column: ColumnInputSchema,
      },
    },
    async ({ diagramId, table, column }) => {
      try {
        assertWrite(diagramId);
        const { record, column: created } = schemaMutationService.addColumn({
          diagramId,
          table,
          column,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          column: created,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_column",
    {
      description:
        "Modify an existing column's name, data type, size, nullability, uniqueness, default value, or comment.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name or ID"),
        column: z.string().describe("Existing column name or ID"),
        patch: ColumnInputSchema.partial(),
      },
    },
    async ({ diagramId, table, column, patch }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateColumn({
          diagramId,
          table,
          column,
          patch,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_column",
    {
      description:
        "Remove a column from a table and prune any foreign keys referencing it.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name or ID"),
        column: z.string().describe("Column name or ID to remove"),
      },
    },
    async ({ diagramId, table, column }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteColumn({
          diagramId,
          table,
          column,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "create_relationship",
    {
      description:
        "Create a single-column or composite foreign-key relationship (e.g. orders.user_id -> users.id or composite orders.(tenant_id, user_id) -> users.(tenant_id, user_id)).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().optional().describe("Optional constraint name"),
        fromTable: z.string().describe("Referencing (child) table name or ID"),
        fromColumn: z
          .string()
          .optional()
          .describe("Single referencing column name or ID"),
        fromColumns: z
          .array(z.string())
          .optional()
          .describe(
            "Ordered referencing columns for a composite FK (e.g. ['tenant_id', 'user_id'])",
          ),
        toTable: z.string().describe("Referenced (parent) table name or ID"),
        toColumn: z
          .string()
          .optional()
          .describe("Single referenced column name or ID"),
        toColumns: z
          .array(z.string())
          .optional()
          .describe(
            "Ordered referenced columns for a composite FK matching fromColumns",
          ),
        cardinality: CardinalitySchema.default("many_to_one").describe(
          "Relationship cardinality",
        ),
        onDelete: ReferentialActionSchema.default("No action").describe(
          "ON DELETE referential action",
        ),
        onUpdate: ReferentialActionSchema.default("No action").describe(
          "ON UPDATE referential action",
        ),
      },
    },
    async ({
      diagramId,
      name,
      fromTable,
      fromColumn,
      fromColumns,
      toTable,
      toColumn,
      toColumns,
      cardinality,
      onDelete,
      onUpdate,
    }) => {
      try {
        assertWrite(diagramId);
        const { record, relationship } = schemaMutationService.createRelationship({
          diagramId,
          name,
          fromTable,
          fromColumn,
          fromColumns,
          toTable,
          toColumn,
          toColumns,
          cardinality,
          onDelete,
          onUpdate,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          relationship,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_relationship",
    {
      description: "Delete a foreign-key relationship by its name or ID.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        relationship: z.string().describe("Relationship name or ID"),
      },
    },
    async ({ diagramId, relationship }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteRelationship({
          diagramId,
          relationshipNameOrId: relationship,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "upsert_enum",
    {
      description:
        "Create or update a database ENUM definition (used in PostgreSQL / MySQL schemas).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().min(1).describe("Enum type name, e.g. order_status"),
        values: z
          .array(z.string().min(1))
          .min(1)
          .describe("Allowed enum values"),
      },
    },
    async ({ diagramId, name, values }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.upsertEnum({
          diagramId,
          name,
          values,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          enumsCount: updated.document.enums.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "add_diagram_note",
    {
      description:
        "Add a visual sticky note to the diagram canvas to document architectural decisions.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        title: z.string().min(1).describe("Short note title"),
        content: z.string().describe("Note body text"),
        x: z.number().optional(),
        y: z.number().optional(),
      },
    },
    async ({ diagramId, title, content, x, y }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.addNote({
          diagramId,
          title,
          content,
          x,
          y,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          notesCount: updated.document.notes.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // GOVERNANCE, INDEXING, SUBJECT AREAS, VERSIONING & GITHUB GITOPS TOOLS
  // ---------------------------------------------------------------------------

  server.registerTool(
    "analyze_schema_quality",
    {
      description:
        "Audit a diagram for database modeling best practices: missing primary keys, nullable PKs, unindexed foreign keys, FK type mismatches, naming consistency, orphan tables, and audit timestamps. Returns a 0-100 score, grade, and actionable findings.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(schemaMutationService.analyzeSchemaQuality(diagramId));
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "add_index",
    {
      description:
        "Add a single-column or composite database index to a table (e.g. for foreign keys or query performance).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name or ID"),
        columns: z
          .array(z.string().min(1))
          .min(1)
          .describe("Ordered list of column names in the index"),
        name: z.string().optional().describe("Optional custom index name"),
        unique: z.boolean().optional().describe("True for a UNIQUE index"),
      },
    },
    async ({ diagramId, table, columns, name, unique }) => {
      try {
        assertWrite(diagramId);
        const { record, index } = schemaMutationService.addIndex({
          diagramId,
          table,
          columns,
          name,
          unique,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          index,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_index",
    {
      description: "Delete an index from a table by its name or ID.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().describe("Table name or ID"),
        index: z.string().describe("Index name or ID"),
      },
    },
    async ({ diagramId, table, index }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteIndex({
          diagramId,
          table,
          indexNameOrId: index,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "create_subject_area",
    {
      description:
        "Create a colored visual subject area enclosing related tables on the canvas to organize domain boundaries.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().min(1).describe("Subject area / bounded context name"),
        tables: z
          .array(z.string())
          .optional()
          .describe("Optional table names to automatically compute the bounding box around"),
        color: z.string().optional().describe("Hex color, e.g. #3b82f6"),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      },
    },
    async ({ diagramId, name, tables, color, x, y, width, height }) => {
      try {
        assertWrite(diagramId);
        const { record, area } = schemaMutationService.createSubjectArea({
          diagramId,
          name,
          tables,
          color,
          x,
          y,
          width,
          height,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          area,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_diagram_metadata",
    {
      description: "Rename a diagram or update its description.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().min(1).max(200).optional(),
        description: z.string().max(500).optional(),
      },
    },
    async ({ diagramId, name, description }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateDiagramMetadata({
          diagramId,
          name,
          description,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          name: updated.name,
          description: updated.description,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "list_versions",
    {
      description:
        "List numbered manual Versions (v1, v2, ...) saved for a diagram, including release summaries and GitHub PR/commit sync metadata.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ diagramId, limit }) => {
      try {
        assertRead(diagramId);
        const versions = diagramService.listRevisions(
          diagramId,
          limit ?? 30,
          "version",
        );
        return jsonResponse({ diagramId, count: versions.length, versions });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "create_version",
    {
      description:
        "Create a numbered manual Version checkpoint (v1, v2, ...) from the current live diagram snapshot and broadcast it to connected editors.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        summary: z
          .string()
          .max(240)
          .optional()
          .describe("Short changelog / release description"),
      },
    },
    async ({ diagramId, summary }) => {
      try {
        assertWrite(diagramId);
        const { record, version } = diagramService.createVersion({
          diagramId,
          summary,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          latestVersion: record.latestVersion,
          version: {
            revisionId: version.revisionId,
            versionNumber: version.versionNumber,
            summary: version.summary,
            createdAt: version.createdAt,
          },
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  const requireGitHubService = () => {
    if (!deps.githubService) {
      throw new DomainError(
        "GitHub GitOps tools require the HTTP MCP server with GitHub integration enabled.",
        "GITHUB_UNAVAILABLE",
        400,
      );
    }
    return {
      githubService: deps.githubService,
      principal: deps.principal ?? ({ kind: "anonymous" } as AuthenticatedPrincipal),
    };
  };

  server.registerTool(
    "get_github_status",
    {
      description:
        "Inspect workspace GitHub connection status and the linked repository, branch, path, formats, and last sync commit for a diagram.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertRead(diagramId);
        const { githubService, principal } = requireGitHubService();
        const record = diagramService.getDiagramOrThrow(diagramId);
        const workspaceConnection = record.workspaceId
          ? githubService.getWorkspaceConnection(principal, record.workspaceId)
          : null;
        const link = githubService.getDiagramLink(principal, diagramId);
        return jsonResponse({ diagramId, workspaceConnection, link });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "link_github_repository",
    {
      description:
        "Link a diagram to a GitHub repository, branch, target directory/file path, and export formats (sql, dbml, json, mermaid).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        repoOwner: z.string().min(1),
        repoName: z.string().min(1),
        branch: z.string().default("main"),
        filePath: z
          .string()
          .default("schemas/schema")
          .describe("Directory path (e.g. schemas/core) or file path (e.g. schema/schema.sql)"),
        formats: z
          .array(GitHubExportFormatSchema)
          .min(1)
          .max(4)
          .optional()
          .describe("One or more export formats: sql, dbml, json, mermaid"),
        includeVersionSnapshots: z
          .boolean()
          .optional()
          .describe("When pushing manual versions, also archive under versions/vN/"),
      },
    },
    async ({
      diagramId,
      repoOwner,
      repoName,
      branch,
      filePath,
      formats,
      includeVersionSnapshots,
    }) => {
      try {
        assertWrite(diagramId);
        const { githubService, principal } = requireGitHubService();
        const link = githubService.linkDiagram(principal, diagramId, {
          repoOwner,
          repoName,
          branch,
          filePath,
          formats,
          includeVersionSnapshots,
        });
        return jsonResponse({ diagramId, link });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "push_to_github",
    {
      description:
        "Push a diagram (or a specific manual Version) to its linked GitHub repository via Pull Request or Direct Commit in one or more formats (sql, dbml, json, mermaid), optionally creating a new manual version and archiving versions/vN/ first.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        mode: z
          .enum(["commit", "pull_request"])
          .default("pull_request")
          .describe("Push mode"),
        commitMessage: z.string().optional(),
        branch: z.string().optional(),
        prBranch: z.string().optional(),
        prTitle: z.string().optional(),
        revisionId: z
          .string()
          .optional()
          .describe("Optional revisionId of an existing manual version to push"),
        createVersionSummary: z
          .string()
          .optional()
          .describe("If set, creates a new manual Version first and pushes + archives it"),
        formats: z.array(GitHubExportFormatSchema).min(1).max(4).optional(),
        includeVersionSnapshots: z.boolean().optional(),
      },
    },
    async ({
      diagramId,
      mode,
      commitMessage,
      branch,
      prBranch,
      prTitle,
      revisionId,
      createVersionSummary,
      formats,
      includeVersionSnapshots,
    }) => {
      try {
        assertWrite(diagramId);
        const { githubService, principal } = requireGitHubService();
        let targetRevisionId = revisionId;
        if (!targetRevisionId && createVersionSummary?.trim()) {
          const { version } = diagramService.createVersion({
            diagramId,
            summary: createVersionSummary.trim(),
            actor,
          });
          targetRevisionId = version.revisionId;
        }
        const pushed = await githubService.pushDiagram(principal, diagramId, {
          mode,
          commitMessage,
          branch,
          prBranch,
          prTitle,
          revisionId: targetRevisionId,
          formats,
          includeVersionSnapshots,
        });
        return jsonResponse({ diagramId, ...pushed });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "pull_from_github",
    {
      description:
        "Pull a SQL, DBML, or lossless drawDB JSON schema file from the linked GitHub repository into a diagram and broadcast the update live.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        branch: z.string().optional(),
        filePath: z.string().optional(),
        format: z.enum(["sql", "dbml", "json"]).optional(),
        mode: z.enum(["replace", "merge"]).default("replace"),
      },
    },
    async ({ diagramId, branch, filePath, format, mode }) => {
      try {
        assertWrite(diagramId);
        const { githubService, principal } = requireGitHubService();
        const pulled = await githubService.pullDiagram(principal, diagramId, {
          branch,
          filePath,
          format,
          mode,
        });
        await notifyExternal(diagramId);
        return jsonResponse(pulled);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // FULL NATIVE DER PARITY: VIEWS, RELATIONSHIPS, AREAS, NOTES, TYPES, ENUMS, SQL HEADER
  // ---------------------------------------------------------------------------

  const ViewJoinInputSchema = z.object({
    type: ViewJoinTypeSchema.default("INNER"),
    table: z.string().min(1).describe("Joined table name or ID"),
    leftTable: z.string().optional().describe("Left table in ON clause (optional)"),
    leftColumn: z.string().optional().describe("Left column in ON clause (optional)"),
    rightColumn: z.string().optional().describe("Right column in joined table (optional)"),
  });

  const ViewOutputColumnInputSchema = z.object({
    table: z.string().min(1).describe("Source table name or ID"),
    column: z.string().min(1).describe("Source column name or ID"),
    alias: z.string().optional().describe("Optional column alias (AS ...)"),
  });

  const ViewConditionInputSchema = z.object({
    connector: z.enum(["AND", "OR"]).default("AND"),
    table: z.string().min(1),
    column: z.string().min(1),
    operator: ViewConditionOperatorSchema,
    value: z.string().optional(),
  });

  server.registerTool(
    "create_view",
    {
      description:
        "Create a native SQL View (or Materialized View) in the drawDB Views tab — ALWAYS use this for Views instead of create_table. Automatically resolves table/column names and infers FK join ON clauses when omitted.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().min(1).describe("View name, e.g. vw_order_summary"),
        baseTable: z.string().min(1).describe("Base FROM table name or ID"),
        materialized: z.boolean().optional(),
        joins: z.array(ViewJoinInputSchema).optional(),
        columns: z.array(ViewOutputColumnInputSchema).optional(),
        conditions: z.array(ViewConditionInputSchema).optional(),
        comment: z.string().optional(),
        color: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
      },
    },
    async ({
      diagramId,
      name,
      baseTable,
      materialized,
      joins,
      columns,
      conditions,
      comment,
      color,
      x,
      y,
    }) => {
      try {
        assertWrite(diagramId);
        const { record, view } = schemaMutationService.createView({
          diagramId,
          name,
          baseTable,
          materialized,
          joins,
          columns,
          conditions,
          comment,
          color,
          x,
          y,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          view,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_view",
    {
      description:
        "Update a native SQL View's name, baseTable, materialized flag, joins, output columns, WHERE conditions, comment, or color.",
      inputSchema: {
        diagramId: z.string(),
        view: z.string().describe("Existing view name or ID"),
        newName: z.string().optional(),
        baseTable: z.string().optional(),
        materialized: z.boolean().optional(),
        joins: z.array(ViewJoinInputSchema).optional(),
        columns: z.array(ViewOutputColumnInputSchema).optional(),
        conditions: z.array(ViewConditionInputSchema).optional(),
        comment: z.string().optional(),
        color: z.string().optional(),
      },
    },
    async ({
      diagramId,
      view,
      newName,
      baseTable,
      materialized,
      joins,
      columns,
      conditions,
      comment,
      color,
    }) => {
      try {
        assertWrite(diagramId);
        const { record, view: updated } = schemaMutationService.updateView({
          diagramId,
          view,
          newName,
          baseTable,
          materialized,
          joins,
          columns,
          conditions,
          comment,
          color,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          view: updated,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_view",
    {
      description: "Delete a SQL View by name or ID.",
      inputSchema: {
        diagramId: z.string(),
        view: z.string().describe("View name or ID"),
      },
    },
    async ({ diagramId, view }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteView({
          diagramId,
          view,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          remainingViews: updated.document.views.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_relationship",
    {
      description:
        "Update a relationship's constraint name, cardinality, or ON DELETE / ON UPDATE actions.",
      inputSchema: {
        diagramId: z.string(),
        relationship: z.string().describe("Relationship name or ID"),
        name: z.string().optional(),
        cardinality: CardinalitySchema.optional(),
        onDelete: ReferentialActionSchema.optional(),
        onUpdate: ReferentialActionSchema.optional(),
      },
    },
    async ({ diagramId, relationship, name, cardinality, onDelete, onUpdate }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateRelationship({
          diagramId,
          relationship,
          name,
          cardinality,
          onDelete,
          onUpdate,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_subject_area",
    {
      description: "Rename, recolor, or resize an existing subject area.",
      inputSchema: {
        diagramId: z.string(),
        area: z.string().describe("Subject area name or ID"),
        newName: z.string().optional(),
        tables: z.array(z.string()).optional(),
        color: z.string().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      },
    },
    async ({ diagramId, area, newName, tables, color, x, y, width, height }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateSubjectArea({
          diagramId,
          area,
          newName,
          tables,
          color,
          x,
          y,
          width,
          height,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_subject_area",
    {
      description: "Delete a subject area by name or ID.",
      inputSchema: {
        diagramId: z.string(),
        area: z.string().describe("Subject area name or ID"),
      },
    },
    async ({ diagramId, area }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteSubjectArea({
          diagramId,
          area,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "update_diagram_note",
    {
      description: "Update an existing sticky note's title, content, or color.",
      inputSchema: {
        diagramId: z.string(),
        note: z.string().describe("Note title or ID"),
        title: z.string().optional(),
        content: z.string().optional(),
        color: z.string().optional(),
      },
    },
    async ({ diagramId, note, title, content, color }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.updateNote({
          diagramId,
          note,
          title,
          content,
          color,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_diagram_note",
    {
      description: "Delete a sticky note from the canvas by title or ID.",
      inputSchema: {
        diagramId: z.string(),
        note: z.string().describe("Note title or ID"),
      },
    },
    async ({ diagramId, note }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteNote({
          diagramId,
          note,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "upsert_custom_type",
    {
      description:
        "Create or update a composite Custom Type in the Types tab (e.g. PostgreSQL CREATE TYPE address AS (...)).",
      inputSchema: {
        diagramId: z.string(),
        name: z.string().min(1),
        fields: z
          .array(
            z.object({
              name: z.string().min(1),
              type: z.string().min(1),
              size: z.union([z.number(), z.string()]).optional(),
            }),
          )
          .min(1),
        comment: z.string().optional(),
      },
    },
    async ({ diagramId, name, fields, comment }) => {
      try {
        assertWrite(diagramId);
        const { record, customType } = schemaMutationService.upsertCustomType({
          diagramId,
          name,
          fields,
          comment,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: record.id,
          revision: record.revision,
          customType,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_custom_type",
    {
      description: "Delete a composite Custom Type by name or ID.",
      inputSchema: {
        diagramId: z.string(),
        name: z.string().min(1),
      },
    },
    async ({ diagramId, name }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteCustomType({
          diagramId,
          name,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "delete_enum",
    {
      description: "Delete a database ENUM definition by name or ID.",
      inputSchema: {
        diagramId: z.string(),
        name: z.string().min(1),
      },
    },
    async ({ diagramId, name }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.deleteEnum({
          diagramId,
          name,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "set_sql_header",
    {
      description:
        "Set or clear the diagram's SQL Header preamble (e.g. CREATE EXTENSION, CREATE SCHEMA, SET search_path).",
      inputSchema: {
        diagramId: z.string(),
        sqlHeader: z.string().describe("SQL header preamble text (empty string clears it)"),
      },
    },
    async ({ diagramId, sqlHeader }) => {
      try {
        assertWrite(diagramId);
        const updated = schemaMutationService.setSqlHeader({
          diagramId,
          sqlHeader,
          actor,
        });
        await notifyExternal(diagramId);
        return jsonResponse({
          diagramId: updated.id,
          revision: updated.revision,
          sqlHeaderLength: updated.document.sqlHeader.length,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // GRAPH TOPOLOGY, DYNAMIC SEARCH & DIALECT CAPABILITIES TOOLS (READ-ONLY)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "analyze_graph_topology",
    {
      description:
        "Analyze the diagram as a directed dependency graph: returns nodes with in/out degree, PageRank, architectural roles (hub, bridge, leaf, root, isolated), connected components, and FK cycles.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
      },
    },
    async ({ diagramId }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(schemaMutationService.analyzeGraph(diagramId));
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "find_table_path",
    {
      description:
        "Find the shortest foreign-key join path between two tables and generate a ready-to-run SQL JOIN clause.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        fromTable: z.string().min(1).describe("Starting table name or ID"),
        toTable: z.string().min(1).describe("Destination table name or ID"),
      },
    },
    async ({ diagramId, fromTable, toTable }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(
          schemaMutationService.findTablePath(diagramId, fromTable, toTable),
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "analyze_blast_radius",
    {
      description:
        "Compute the downstream impact (blast radius) of modifying or deleting a table, flagging ON DELETE CASCADE chains and multi-hop dependent tables.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        table: z.string().min(1).describe("Target table name or ID"),
        maxDepth: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe("Max FK traversal depth (default 5)"),
      },
    },
    async ({ diagramId, table, maxDepth }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(
          schemaMutationService.analyzeBlastRadius(diagramId, table, maxDepth),
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "dynamic_graph_search",
    {
      description:
        "Dynamic multi-criteria fuzzy search across tables, columns, data types, comments, and relationships, returning ranked matches plus 1-hop neighbor tables.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        query: z.string().describe("Search query (e.g. 'email', 'uuid', 'cascade', 'orders')"),
      },
    },
    async ({ diagramId, query }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(
          schemaMutationService.dynamicGraphSearch(diagramId, query),
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "get_dialect_capabilities",
    {
      description:
        "Return native database dialect capabilities, preferred types, auto-increment syntax, and dialect-specific modeling caveats for the diagram's engine (or an overridden dialect).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        dialect: DatabaseDialectSchema.optional().describe(
          "Optional dialect override (postgresql, mariadb, mysql, sqlite, mssql, oracle)",
        ),
      },
    },
    async ({ diagramId, dialect }) => {
      try {
        assertRead(diagramId);
        return jsonResponse(
          schemaMutationService.getDialectCapabilities(diagramId, dialect),
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  return server;
}
