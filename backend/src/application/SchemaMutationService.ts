import { nanoid } from "nanoid";
import { pruneDanglingRelationships } from "../domain/commands/deltaReducer.js";
import type {
  ActorIdentity,
  Cardinality,
  DatabaseDialect,
  DiagramDocument,
  DiagramRecord,
  DiagramRelationship,
  DiagramTable,
  ReferentialAction,
  TableField,
} from "../domain/entities/diagram.js";
import { SchemaValidationError } from "../domain/errors.js";
import type {
  IDomainEventBus,
  ISchemaCodec,
} from "../domain/ports/repositories.js";
import {
  arrangeDiagramTables,
  suggestNextTablePosition,
} from "../domain/services/autoLayout.js";
import type { DiagramApplicationService } from "./DiagramApplicationService.js";

const MCP_DEFAULT_ACTOR: ActorIdentity = {
  id: "mcp-ai-agent",
  name: "AI Architect (MCP)",
  kind: "mcp-agent",
  color: "#8b5cf6",
};

function findTableByRef(
  doc: DiagramDocument,
  ref: string,
): DiagramTable | undefined {
  const needle = ref.trim().toLowerCase();
  return (
    doc.tables.find((t) => t.id === ref) ??
    doc.tables.find((t) => t.name.toLowerCase() === needle)
  );
}

function findFieldByRef(
  table: DiagramTable,
  ref: string,
): TableField | undefined {
  const needle = ref.trim().toLowerCase();
  return (
    table.fields.find((f) => String(f.id) === ref) ??
    table.fields.find((f) => f.name.toLowerCase() === needle)
  );
}

export interface ColumnInput {
  name: string;
  type: string;
  size?: number | string;
  primary?: boolean;
  unique?: boolean;
  notNull?: boolean;
  increment?: boolean;
  default?: string;
  check?: string;
  comment?: string;
}

function buildFieldFromInput(input: ColumnInput): TableField {
  const isPk = Boolean(input.primary);
  return {
    id: nanoid(10),
    name: input.name.trim(),
    type: input.type.trim().toUpperCase(),
    ...(input.size !== undefined ? { size: input.size } : {}),
    default: input.default ?? "",
    check: input.check ?? "",
    primary: isPk,
    unique: Boolean(input.unique),
    unsigned: false,
    notNull: isPk ? true : Boolean(input.notNull),
    increment: Boolean(input.increment),
    comment: input.comment ?? "",
  };
}

export class SchemaMutationService {
  constructor(
    private readonly diagramService: DiagramApplicationService,
    private readonly codec: ISchemaCodec,
    private readonly eventBus: IDomainEventBus,
  ) {}

  private notifyAiActivity(
    diagramId: string,
    toolName: string,
    actor: ActorIdentity,
    fn: () => DiagramRecord,
  ): DiagramRecord {
    if (actor.kind === "mcp-agent") {
      this.eventBus.publish({
        type: "diagram.ai_status",
        diagramId,
        active: true,
        toolName,
        actor,
        occurredAt: new Date().toISOString(),
      });
    }
    try {
      return fn();
    } finally {
      if (actor.kind === "mcp-agent") {
        this.eventBus.publish({
          type: "diagram.ai_status",
          diagramId,
          active: false,
          toolName,
          actor,
          occurredAt: new Date().toISOString(),
        });
      }
    }
  }

  getSchemaOverview(diagramId: string) {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    const { document } = record;
    return {
      diagramId: record.id,
      name: record.name,
      revision: record.revision,
      database: document.database,
      counts: {
        tables: document.tables.length,
        relationships: document.references.length,
        views: document.views.length,
        enums: document.enums.length,
        customTypes: document.types.length,
        areas: document.areas.length,
        notes: document.notes.length,
      },
      tables: document.tables.map((t) => ({
        id: t.id,
        name: t.name,
        columnCount: t.fields.length,
        columns: t.fields.map((f) => ({
          name: f.name,
          type: f.size != null && f.size !== "" ? `${f.type}(${f.size})` : f.type,
          primary: f.primary,
          notNull: f.notNull,
          unique: f.unique,
        })),
        comment: t.comment || null,
      })),
      relationships: document.references.map((r) => {
        const start = document.tables.find((t) => t.id === r.startTableId);
        const end = document.tables.find((t) => t.id === r.endTableId);
        const startCol = start?.fields.find(
          (f) => String(f.id) === String(r.startFieldId),
        );
        const endCol = end?.fields.find(
          (f) => String(f.id) === String(r.endFieldId),
        );
        return {
          id: r.id,
          name: r.name,
          cardinality: r.cardinality,
          from: start && startCol ? `${start.name}.${startCol.name}` : r.startTableId,
          to: end && endCol ? `${end.name}.${endCol.name}` : r.endTableId,
          onDelete: r.deleteConstraint,
          onUpdate: r.updateConstraint,
        };
      }),
      updatedAt: record.updatedAt,
    };
  }

  describeTable(diagramId: string, tableNameOrId: string) {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    const table = findTableByRef(record.document, tableNameOrId);
    if (!table) {
      throw new SchemaValidationError(
        `Table "${tableNameOrId}" does not exist in diagram "${record.name}".`,
      );
    }

    const related = record.document.references.filter(
      (r) => r.startTableId === table.id || r.endTableId === table.id,
    );

    return {
      id: table.id,
      name: table.name,
      position: { x: table.x, y: table.y },
      color: table.color,
      comment: table.comment || null,
      columns: table.fields,
      indices: table.indices,
      relationships: related,
    };
  }

  searchSchema(diagramId: string, query: string) {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    const needle = query.trim().toLowerCase();
    const matches: Array<{
      kind: "table" | "column" | "relationship" | "enum";
      name: string;
      context?: string;
    }> = [];

    for (const table of record.document.tables) {
      if (
        table.name.toLowerCase().includes(needle) ||
        table.comment?.toLowerCase().includes(needle)
      ) {
        matches.push({ kind: "table", name: table.name, context: table.comment });
      }
      for (const col of table.fields) {
        if (
          col.name.toLowerCase().includes(needle) ||
          col.comment?.toLowerCase().includes(needle)
        ) {
          matches.push({
            kind: "column",
            name: `${table.name}.${col.name}`,
            context: col.type,
          });
        }
      }
    }

    for (const rel of record.document.references) {
      if (rel.name.toLowerCase().includes(needle)) {
        matches.push({
          kind: "relationship",
          name: rel.name,
          context: rel.cardinality,
        });
      }
    }

    for (const en of record.document.enums) {
      if (
        en.name.toLowerCase().includes(needle) ||
        en.values.some((v) => v.toLowerCase().includes(needle))
      ) {
        matches.push({
          kind: "enum",
          name: en.name,
          context: en.values.join(", "),
        });
      }
    }

    return { diagramId, query, matchCount: matches.length, matches };
  }

  exportSchema(
    diagramId: string,
    format: "sql" | "dbml" | "mermaid",
    dialectOverride?: DatabaseDialect,
  ): string {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    if (format === "dbml") return this.codec.exportDbml(record.document);
    if (format === "mermaid") return this.codec.exportMermaid(record.document);
    return this.codec.exportSql(record.document, dialectOverride);
  }

  createTable(params: {
    diagramId: string;
    name: string;
    columns?: ColumnInput[];
    comment?: string;
    color?: string;
    x?: number;
    y?: number;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; table: DiagramTable } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let createdTable!: DiagramTable;

    const record = this.notifyAiActivity(
      params.diagramId,
      "create_table",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const cleanName = params.name.trim();
        if (!cleanName) {
          throw new SchemaValidationError("Table name cannot be empty.");
        }
        if (findTableByRef(doc, cleanName)) {
          throw new SchemaValidationError(
            `Table "${cleanName}" already exists in diagram "${current.name}".`,
          );
        }

        const suggestedPos = suggestNextTablePosition(doc.tables);
        const fields: TableField[] =
          params.columns && params.columns.length > 0
            ? params.columns.map(buildFieldFromInput)
            : [
                buildFieldFromInput({
                  name: "id",
                  type: doc.database === "postgresql" ? "SERIAL" : "INTEGER",
                  primary: true,
                  notNull: true,
                  increment: true,
                }),
              ];

        createdTable = {
          id: nanoid(10),
          name: cleanName,
          x: params.x ?? suggestedPos.x,
          y: params.y ?? suggestedPos.y,
          locked: false,
          fields,
          comment: params.comment ?? "",
          indices: [],
          uniqueConstraints: [],
          color: params.color ?? "#175e7a",
          collapsed: false,
        };

        doc.tables.push(createdTable);

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Created table "${cleanName}" (${fields.length} columns)`,
        });
      },
    );

    return { record, table: createdTable };
  }

  updateTable(params: {
    diagramId: string;
    table: string;
    newName?: string;
    comment?: string;
    color?: string;
    x?: number;
    y?: number;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "update_table", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findTableByRef(doc, params.table);
      if (!target) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }

      if (params.newName?.trim()) {
        const dup = findTableByRef(doc, params.newName.trim());
        if (dup && dup.id !== target.id) {
          throw new SchemaValidationError(
            `Another table named "${params.newName.trim()}" already exists.`,
          );
        }
        target.name = params.newName.trim();
      }
      if (params.comment !== undefined) target.comment = params.comment;
      if (params.color !== undefined) target.color = params.color;
      if (typeof params.x === "number") target.x = params.x;
      if (typeof params.y === "number") target.y = params.y;

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Updated table "${target.name}"`,
      });
    });
  }

  deleteTable(params: {
    diagramId: string;
    table: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_table", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findTableByRef(doc, params.table);
      if (!target) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }

      doc.tables = doc.tables.filter((t) => t.id !== target.id);
      pruneDanglingRelationships(doc);

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Deleted table "${target.name}"`,
      });
    });
  }

  addColumn(params: {
    diagramId: string;
    table: string;
    column: ColumnInput;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; column: TableField } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let addedColumn!: TableField;

    const record = this.notifyAiActivity(
      params.diagramId,
      "add_column",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const target = findTableByRef(doc, params.table);
        if (!target) {
          throw new SchemaValidationError(`Table "${params.table}" not found.`);
        }
        if (findFieldByRef(target, params.column.name)) {
          throw new SchemaValidationError(
            `Column "${params.column.name}" already exists in "${target.name}".`,
          );
        }

        addedColumn = buildFieldFromInput(params.column);
        target.fields.push(addedColumn);

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Added column "${target.name}.${addedColumn.name}"`,
        });
      },
    );

    return { record, column: addedColumn };
  }

  updateColumn(params: {
    diagramId: string;
    table: string;
    column: string;
    patch: Partial<ColumnInput>;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "update_column", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const targetTable = findTableByRef(doc, params.table);
      if (!targetTable) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }
      const targetCol = findFieldByRef(targetTable, params.column);
      if (!targetCol) {
        throw new SchemaValidationError(
          `Column "${params.column}" not found in "${targetTable.name}".`,
        );
      }

      if (params.patch.name?.trim()) targetCol.name = params.patch.name.trim();
      if (params.patch.type?.trim())
        targetCol.type = params.patch.type.trim().toUpperCase();
      if (params.patch.size !== undefined) targetCol.size = params.patch.size;
      if (params.patch.primary !== undefined)
        targetCol.primary = params.patch.primary;
      if (params.patch.unique !== undefined)
        targetCol.unique = params.patch.unique;
      if (params.patch.notNull !== undefined)
        targetCol.notNull = params.patch.notNull;
      if (params.patch.increment !== undefined)
        targetCol.increment = params.patch.increment;
      if (params.patch.default !== undefined)
        targetCol.default = params.patch.default;
      if (params.patch.check !== undefined) targetCol.check = params.patch.check;
      if (params.patch.comment !== undefined)
        targetCol.comment = params.patch.comment;

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Updated column "${targetTable.name}.${targetCol.name}"`,
      });
    });
  }

  deleteColumn(params: {
    diagramId: string;
    table: string;
    column: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_column", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const targetTable = findTableByRef(doc, params.table);
      if (!targetTable) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }
      const targetCol = findFieldByRef(targetTable, params.column);
      if (!targetCol) {
        throw new SchemaValidationError(
          `Column "${params.column}" not found in "${targetTable.name}".`,
        );
      }

      targetTable.fields = targetTable.fields.filter(
        (f) => String(f.id) !== String(targetCol.id),
      );
      pruneDanglingRelationships(doc);

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Removed column "${targetTable.name}.${targetCol.name}"`,
      });
    });
  }

  createRelationship(params: {
    diagramId: string;
    name?: string;
    fromTable: string;
    fromColumn: string;
    toTable: string;
    toColumn: string;
    cardinality?: Cardinality;
    onUpdate?: ReferentialAction;
    onDelete?: ReferentialAction;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; relationship: DiagramRelationship } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let createdRel!: DiagramRelationship;

    const record = this.notifyAiActivity(
      params.diagramId,
      "create_relationship",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);

        const startTable = findTableByRef(doc, params.fromTable);
        if (!startTable) {
          throw new SchemaValidationError(
            `Source table "${params.fromTable}" not found.`,
          );
        }
        const startField = findFieldByRef(startTable, params.fromColumn);
        if (!startField) {
          throw new SchemaValidationError(
            `Source column "${params.fromColumn}" not found in "${startTable.name}".`,
          );
        }

        const endTable = findTableByRef(doc, params.toTable);
        if (!endTable) {
          throw new SchemaValidationError(
            `Target table "${params.toTable}" not found.`,
          );
        }
        const endField = findFieldByRef(endTable, params.toColumn);
        if (!endField) {
          throw new SchemaValidationError(
            `Target column "${params.toColumn}" not found in "${endTable.name}".`,
          );
        }

        createdRel = {
          id: nanoid(10),
          name:
            params.name?.trim() ||
            `fk_${startTable.name}_${startField.name}_${endTable.name}`,
          startTableId: startTable.id,
          startFieldId: startField.id,
          endTableId: endTable.id,
          endFieldId: endField.id,
          cardinality: params.cardinality ?? "many_to_one",
          updateConstraint: params.onUpdate ?? "No action",
          deleteConstraint: params.onDelete ?? "No action",
        };

        doc.references.push(createdRel);

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Linked ${startTable.name}.${startField.name} -> ${endTable.name}.${endField.name}`,
        });
      },
    );

    return { record, relationship: createdRel };
  }

  deleteRelationship(params: {
    diagramId: string;
    relationshipNameOrId: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "delete_relationship",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const needle = params.relationshipNameOrId.trim().toLowerCase();
        const found = doc.references.find(
          (r) =>
            String(r.id) === params.relationshipNameOrId ||
            r.name.toLowerCase() === needle,
        );
        if (!found) {
          throw new SchemaValidationError(
            `Relationship "${params.relationshipNameOrId}" not found.`,
          );
        }

        doc.references = doc.references.filter((r) => r.id !== found.id);

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Removed relationship "${found.name}"`,
        });
      },
    );
  }

  upsertEnum(params: {
    diagramId: string;
    name: string;
    values: string[];
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "upsert_enum", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const cleanName = params.name.trim();
      const idx = doc.enums.findIndex(
        (e) => e.name.toLowerCase() === cleanName.toLowerCase(),
      );
      if (idx >= 0) {
        doc.enums[idx] = { ...doc.enums[idx]!, name: cleanName, values: params.values };
      } else {
        doc.enums.push({ id: nanoid(10), name: cleanName, values: params.values });
      }
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Updated enum "${cleanName}"`,
      });
    });
  }

  addNote(params: {
    diagramId: string;
    title: string;
    content: string;
    x?: number;
    y?: number;
    color?: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "add_note", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      doc.notes.push({
        id: doc.notes.length,
        title: params.title,
        content: params.content,
        x: params.x ?? 80,
        y: params.y ?? -140,
        width: 220,
        height: 110,
        color: params.color ?? "#fcf7ac",
        locked: false,
      });
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Added note "${params.title}"`,
      });
    });
  }

  importSchema(params: {
    diagramId: string;
    format: "sql" | "dbml";
    sourceCode: string;
    dialect?: DatabaseDialect;
    mode?: "replace" | "merge";
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "import_schema", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const targetDialect = params.dialect ?? current.document.database;

      let importedDoc: DiagramDocument;
      try {
        importedDoc =
          params.format === "dbml"
            ? this.codec.importDbml(params.sourceCode, targetDialect)
            : this.codec.importSql(params.sourceCode, targetDialect);
      } catch (err) {
        throw new SchemaValidationError(
          `Failed to parse ${params.format.toUpperCase()} schema: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      let finalDoc: DiagramDocument;
      if (params.mode === "merge") {
        finalDoc = structuredClone(current.document);
        finalDoc.tables.push(...importedDoc.tables);
        finalDoc.references.push(...importedDoc.references);
        finalDoc.enums.push(...importedDoc.enums);
        finalDoc = arrangeDiagramTables(finalDoc);
      } else {
        finalDoc = {
          ...importedDoc,
          notes: current.document.notes,
          areas: current.document.areas,
          views: current.document.views,
        };
      }

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: finalDoc,
        actor,
        source: "import",
        summary: `Imported ${importedDoc.tables.length} tables from ${params.format.toUpperCase()}`,
      });
    });
  }

  autoLayout(params: {
    diagramId: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "auto_layout", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const arranged = arrangeDiagramTables(current.document);
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: arranged,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Auto-arranged ${arranged.tables.length} tables`,
      });
    });
  }
}
