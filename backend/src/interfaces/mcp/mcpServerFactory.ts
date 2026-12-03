import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DiagramApplicationService } from "../../application/DiagramApplicationService.js";
import type { SchemaMutationService } from "../../application/SchemaMutationService.js";
import {
  CardinalitySchema,
  DatabaseDialectSchema,
  ReferentialActionSchema,
  type ActorIdentity,
} from "../../domain/entities/diagram.js";
import type { User } from "../../domain/entities/security.js";
import { ForbiddenError } from "../../domain/errors.js";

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
        "Export a diagram into executable SQL DDL, DBML, or Mermaid erDiagram syntax.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        format: z
          .enum(["sql", "dbml", "mermaid"])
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
    "list_revisions",
    {
      description:
        "List version history checkpoints for a diagram (showing revision numbers, authors, and summaries).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async ({ diagramId, limit }) => {
      try {
        assertRead(diagramId);
        const revisions = diagramService.listRevisions(diagramId, limit ?? 25);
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
        "Import raw SQL DDL or DBML markup into a diagram (either replacing existing tables or merging into them), automatically computing a clean non-overlapping layout and broadcasting live to connected browsers.",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        format: z.enum(["sql", "dbml"]).describe("Input source language"),
        sourceCode: z
          .string()
          .min(1)
          .describe("Complete SQL DDL statements or DBML code"),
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
        "Create a foreign-key relationship between two columns by table and column names (e.g. orders.user_id -> users.id).",
      inputSchema: {
        diagramId: z.string().describe("Target diagram ID"),
        name: z.string().optional().describe("Optional constraint name"),
        fromTable: z.string().describe("Referencing (child) table name or ID"),
        fromColumn: z.string().describe("Referencing column name or ID"),
        toTable: z.string().describe("Referenced (parent) table name or ID"),
        toColumn: z.string().describe("Referenced column name or ID"),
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
      toTable,
      toColumn,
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
          toTable,
          toColumn,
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

  return server;
}
