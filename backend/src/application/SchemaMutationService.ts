import { nanoid } from "nanoid";
import { pruneDanglingRelationships } from "../domain/commands/deltaReducer.js";
import type {
  ActorIdentity,
  Cardinality,
  DatabaseDialect,
  DiagramArea,
  DiagramCustomType,
  DiagramDocument,
  DiagramNote,
  DiagramRecord,
  DiagramRelationship,
  DiagramTable,
  DiagramView,
  DiagramViewColumn,
  DiagramViewCondition,
  DiagramViewJoin,
  ReferentialAction,
  TableField,
  ViewConditionOperator,
  ViewJoinType,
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
import {
  generateSchemaMigrationDiff,
  type MigrationDiffResult,
} from "../domain/services/schemaMigrationDiff.js";
import {
  analyzeBlastRadius,
  analyzeSchemaGraph,
  dynamicGraphSearch,
  findMultiTableJoinPath,
  findShortestTablePath,
  type BlastRadiusReport,
  type DynamicGraphSearchResult,
  type SchemaGraphTopologyReport,
  type ShortestPathResult,
} from "../domain/services/schemaGraphEngine.js";
import {
  getDialectGuidance,
  type DialectGuidanceProfile,
} from "../infrastructure/dialects/dialectPromptGuide.js";
import { defaultGraphMlCodec } from "../infrastructure/graphs/GraphMlCodec.js";
import { defaultGraphQlSdlCodec } from "../infrastructure/graphs/GraphQlSdlCodec.js";
import { defaultSqlPgqCodec } from "../infrastructure/graphs/SqlPgqCodec.js";
import { defaultOrmCodecRegistry } from "../infrastructure/orms/OrmCodecRegistry.js";
import {
  auditSchemaQuality,
  type SchemaAuditReport,
} from "../domain/services/schemaQualityAuditor.js";
import type { DiagramApplicationService } from "./DiagramApplicationService.js";
import {
  parseDrawDbJsonDocument,
  serializeDiagramToDrawDbJson,
} from "./GitHubSyncApplicationService.js";
import type {
  SupportedExportFormat,
  SupportedImportFormat,
} from "./toolCatalog.js";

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

export interface ViewJoinInput {
  type?: ViewJoinType;
  table: string;
  leftTable?: string;
  leftColumn?: string;
  rightColumn?: string;
}

export interface ViewOutputColumnInput {
  table: string;
  column: string;
  alias?: string;
}

export interface ViewConditionInput {
  connector?: "AND" | "OR";
  table: string;
  column: string;
  operator: ViewConditionOperator;
  value?: string;
}

export interface CustomTypeFieldInput {
  name: string;
  type: string;
  size?: number | string;
}

function findViewByRef(doc: DiagramDocument, ref: string): DiagramView | undefined {
  const needle = ref.trim().toLowerCase();
  return (
    doc.views.find((v) => v.id === ref) ??
    doc.views.find((v) => v.name.toLowerCase() === needle)
  );
}

function findAreaByRef(doc: DiagramDocument, ref: string): DiagramArea | undefined {
  const needle = ref.trim().toLowerCase();
  return (
    doc.areas.find((a) => String(a.id) === ref) ??
    doc.areas.find((a) => a.name.toLowerCase() === needle)
  );
}

function findNoteByRef(doc: DiagramDocument, ref: string): DiagramNote | undefined {
  const needle = ref.trim().toLowerCase();
  return (
    doc.notes.find((n) => String(n.id) === ref) ??
    doc.notes.find((n) => n.title.toLowerCase() === needle)
  );
}

function resolveViewParts(
  doc: DiagramDocument,
  baseTableId: string,
  joinsInput?: ViewJoinInput[],
  columnsInput?: ViewOutputColumnInput[],
  conditionsInput?: ViewConditionInput[],
): {
  joins: DiagramViewJoin[];
  columns: DiagramViewColumn[];
  conditions: DiagramViewCondition[];
} {
  const scopeTableIds: string[] = [baseTableId];
  const joins: DiagramViewJoin[] = [];

  for (const ji of joinsInput ?? []) {
    const joinTable = findTableByRef(doc, ji.table);
    if (!joinTable) {
      throw new SchemaValidationError(`Join table "${ji.table}" not found.`);
    }

    let onClause: DiagramViewJoin["on"] = null;
    if (ji.leftColumn && ji.rightColumn) {
      const leftTable = ji.leftTable
        ? findTableByRef(doc, ji.leftTable)
        : scopeTableIds
            .map((id) => doc.tables.find((t) => t.id === id))
            .find((t) => t && findFieldByRef(t, ji.leftColumn!));
      if (!leftTable) {
        throw new SchemaValidationError(
          `Join left table "${ji.leftTable ?? ""}" for column "${ji.leftColumn}" not found.`,
        );
      }
      const leftField = findFieldByRef(leftTable, ji.leftColumn);
      if (!leftField) {
        throw new SchemaValidationError(
          `Join left column "${ji.leftColumn}" not found in "${leftTable.name}".`,
        );
      }
      const rightField = findFieldByRef(joinTable, ji.rightColumn);
      if (!rightField) {
        throw new SchemaValidationError(
          `Join right column "${ji.rightColumn}" not found in "${joinTable.name}".`,
        );
      }
      onClause = {
        leftTableId: leftTable.id,
        leftFieldId: leftField.id,
        rightFieldId: rightField.id,
      };
    } else {
      // Auto-suggest ON condition from existing foreign keys in scope
      const scopeSet = new Set(scopeTableIds);
      for (const rel of doc.references) {
        if (rel.startTableId === joinTable.id && scopeSet.has(rel.endTableId)) {
          onClause = {
            leftTableId: rel.endTableId,
            leftFieldId: rel.endFieldId,
            rightFieldId: rel.startFieldId,
          };
          break;
        }
        if (rel.endTableId === joinTable.id && scopeSet.has(rel.startTableId)) {
          onClause = {
            leftTableId: rel.startTableId,
            leftFieldId: rel.startFieldId,
            rightFieldId: rel.endFieldId,
          };
          break;
        }
      }
    }

    joins.push({
      id: nanoid(10),
      type: ji.type ?? "INNER",
      tableId: joinTable.id,
      on: onClause,
    });
    scopeTableIds.push(joinTable.id);
  }

  const columns: DiagramViewColumn[] = [];
  for (const ci of columnsInput ?? []) {
    const colTable = findTableByRef(doc, ci.table);
    if (!colTable) {
      throw new SchemaValidationError(
        `View output column table "${ci.table}" not found.`,
      );
    }
    const field = findFieldByRef(colTable, ci.column);
    if (!field) {
      throw new SchemaValidationError(
        `View output column "${ci.column}" not found in "${colTable.name}".`,
      );
    }
    columns.push({
      id: nanoid(10),
      tableId: colTable.id,
      fieldId: field.id,
      alias: ci.alias?.trim() ?? "",
    });
  }

  const conditions: DiagramViewCondition[] = [];
  for (const cond of conditionsInput ?? []) {
    const condTable = findTableByRef(doc, cond.table);
    if (!condTable) {
      throw new SchemaValidationError(
        `View WHERE table "${cond.table}" not found.`,
      );
    }
    const field = findFieldByRef(condTable, cond.column);
    if (!field) {
      throw new SchemaValidationError(
        `View WHERE column "${cond.column}" not found in "${condTable.name}".`,
      );
    }
    conditions.push({
      id: nanoid(10),
      connector: cond.connector ?? "AND",
      tableId: condTable.id,
      fieldId: field.id,
      operator: cond.operator ?? "=",
      value: cond.value ?? "",
    });
  }

  return { joins, columns, conditions };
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
        indices: (t.indices ?? []).map((idx) => ({
          name: idx.name,
          unique: idx.unique,
          fields: idx.fields,
        })),
        comment: t.comment || null,
      })),
      views: document.views.map((v) => {
        const baseTbl = document.tables.find((t) => t.id === v.baseTableId);
        return {
          id: v.id,
          name: v.name,
          baseTable: baseTbl?.name ?? null,
          materialized: Boolean(v.materialized),
          joins: (v.joins ?? []).map((j) => {
            const jt = document.tables.find((t) => t.id === j.tableId);
            return {
              type: j.type,
              table: jt?.name ?? j.tableId,
            };
          }),
          columns: (v.columns ?? []).map((c) => {
            const ct = document.tables.find((t) => t.id === c.tableId);
            const cf = ct?.fields.find((f) => String(f.id) === String(c.fieldId));
            return {
              source: ct && cf ? `${ct.name}.${cf.name}` : null,
              alias: c.alias || null,
            };
          }),
          conditionsCount: (v.conditions ?? []).length,
          comment: v.comment || null,
        };
      }),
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
      areas: document.areas.map((a) => ({
        id: a.id,
        name: a.name,
        color: a.color,
      })),
      notes: document.notes.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
      })),
      enums: document.enums.map((e) => ({
        name: e.name,
        values: e.values,
      })),
      types: document.types.map((tp) => ({
        name: tp.name,
        fields: tp.fields.map((f) => ({ name: f.name, type: f.type })),
        comment: tp.comment || null,
      })),
      sqlHeader: document.sqlHeader || "",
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
      kind: "table" | "column" | "relationship" | "enum" | "view" | "type" | "area" | "note";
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

    for (const v of record.document.views) {
      if (
        v.name.toLowerCase().includes(needle) ||
        v.comment?.toLowerCase().includes(needle)
      ) {
        matches.push({
          kind: "view",
          name: v.name,
          context: v.materialized ? "MATERIALIZED VIEW" : "VIEW",
        });
      }
    }

    for (const tp of record.document.types) {
      if (
        tp.name.toLowerCase().includes(needle) ||
        tp.comment?.toLowerCase().includes(needle)
      ) {
        matches.push({
          kind: "type",
          name: tp.name,
          context: tp.fields.map((f) => `${f.name} ${f.type}`).join(", "),
        });
      }
    }

    for (const area of record.document.areas) {
      if (area.name.toLowerCase().includes(needle)) {
        matches.push({ kind: "area", name: area.name, context: area.color });
      }
    }

    for (const note of record.document.notes) {
      if (
        note.title.toLowerCase().includes(needle) ||
        note.content.toLowerCase().includes(needle)
      ) {
        matches.push({ kind: "note", name: note.title, context: note.content.slice(0, 80) });
      }
    }

    return { diagramId, query, matchCount: matches.length, matches };
  }

  exportSchema(
    diagramId: string,
    format: SupportedExportFormat,
    dialectOverride?: DatabaseDialect,
  ): string {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    if (format === "dbml") return this.codec.exportDbml(record.document);
    if (format === "mermaid") return this.codec.exportMermaid(record.document);
    if (format === "graphml") {
      return defaultGraphMlCodec.exportGraphMl(record.document);
    }
    if (format === "graphql") {
      return defaultGraphQlSdlCodec.exportGraphQlSdl(record.document);
    }
    if (format === "pgq") {
      return defaultSqlPgqCodec.exportSqlPgq(record.document);
    }
    if (defaultOrmCodecRegistry.isOrmFormat(format)) {
      return defaultOrmCodecRegistry.get(format).exportOrm(record.document);
    }
    if (format === "json") {
      return serializeDiagramToDrawDbJson({
        diagramId: record.id,
        name: record.name,
        description: record.description,
        revision: record.revision,
        versionTag:
          record.latestVersion > 0
            ? `v${record.latestVersion}`
            : `rev-${record.revision}`,
        document: record.document,
      });
    }
    return this.codec.exportSql(record.document, dialectOverride);
  }

  analyzeGraph(diagramId: string): SchemaGraphTopologyReport {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return analyzeSchemaGraph(record.document);
  }

  findTablePath(
    diagramId: string,
    fromTable: string,
    toTable: string,
  ): ShortestPathResult {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return findShortestTablePath(record.document, fromTable, toTable);
  }

  findMultiTablePath(
    diagramId: string,
    tables: string[],
  ): ShortestPathResult {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return findMultiTableJoinPath(record.document, tables);
  }

  analyzeBlastRadius(
    diagramId: string,
    table: string,
    maxDepth = 5,
  ): BlastRadiusReport {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return analyzeBlastRadius(record.document, table, maxDepth);
  }

  dynamicGraphSearch(diagramId: string, query: string): DynamicGraphSearchResult {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return dynamicGraphSearch(record.document, query);
  }

  getDialectCapabilities(
    diagramId: string,
    dialectOverride?: DatabaseDialect,
  ): DialectGuidanceProfile {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return getDialectGuidance(dialectOverride ?? record.document.database);
  }

  diffRevisions(
    diagramId: string,
    fromRevision: number | string,
    toRevision?: number | string,
    dialectOverride?: DatabaseDialect,
  ): MigrationDiffResult {
    const current = this.diagramService.getDiagramOrThrow(diagramId);
    const resolveDoc = (ref: number | string): DiagramDocument => {
      if (typeof ref === "string" && !/^\d+$/.test(ref)) {
        return this.diagramService.getRevisionOrThrow(diagramId, ref).document;
      }
      const num = Number(ref);
      const metas = this.diagramService.listRevisions(diagramId, 200);
      const match = metas.find(
        (m) => m.revision === num || m.versionNumber === num,
      );
      if (!match) {
        throw new SchemaValidationError(
          `Revision or version "${ref}" not found for diagram "${diagramId}".`,
        );
      }
      return this.diagramService.getRevisionOrThrow(diagramId, match.revisionId).document;
    };

    const fromDoc = resolveDoc(fromRevision);
    const targetDoc =
      toRevision !== undefined ? resolveDoc(toRevision) : current.document;

    return generateSchemaMigrationDiff(fromDoc, targetDoc, dialectOverride);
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
    fromColumn?: string;
    fromColumns?: string[];
    toTable: string;
    toColumn?: string;
    toColumns?: string[];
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

        const endTable = findTableByRef(doc, params.toTable);
        if (!endTable) {
          throw new SchemaValidationError(
            `Target table "${params.toTable}" not found.`,
          );
        }

        const rawFromCols =
          Array.isArray(params.fromColumns) && params.fromColumns.length > 0
            ? params.fromColumns
            : params.fromColumn
              ? [params.fromColumn]
              : [];
        const rawToCols =
          Array.isArray(params.toColumns) && params.toColumns.length > 0
            ? params.toColumns
            : params.toColumn
              ? [params.toColumn]
              : [];

        if (rawFromCols.length === 0 || rawToCols.length === 0) {
          throw new SchemaValidationError(
            "Both source and target column(s) are required to create a relationship.",
          );
        }
        if (rawFromCols.length !== rawToCols.length) {
          throw new SchemaValidationError(
            `Composite foreign key column count mismatch: ${rawFromCols.length} source column(s) vs ${rawToCols.length} target column(s).`,
          );
        }

        const resolvedPairs = rawFromCols.map((fromColRef, idx) => {
          const sf = findFieldByRef(startTable, fromColRef);
          if (!sf) {
            throw new SchemaValidationError(
              `Source column "${fromColRef}" not found in "${startTable.name}".`,
            );
          }
          const toColRef = rawToCols[idx]!;
          const ef = findFieldByRef(endTable, toColRef);
          if (!ef) {
            throw new SchemaValidationError(
              `Target column "${toColRef}" not found in "${endTable.name}".`,
            );
          }
          return { startField: sf, endField: ef };
        });

        const firstPair = resolvedPairs[0]!;
        const startColNames = resolvedPairs.map((p) => p.startField.name);
        const endColNames = resolvedPairs.map((p) => p.endField.name);

        createdRel = {
          id: nanoid(10),
          name:
            params.name?.trim() ||
            `fk_${startTable.name}_${startColNames.join("_")}_${endTable.name}`,
          startTableId: startTable.id,
          startFieldId: firstPair.startField.id,
          endTableId: endTable.id,
          endFieldId: firstPair.endField.id,
          fields: resolvedPairs.map((p) => ({
            startFieldId: p.startField.id,
            endFieldId: p.endField.id,
          })),
          cardinality: params.cardinality ?? "many_to_one",
          updateConstraint: params.onUpdate ?? "No action",
          deleteConstraint: params.onDelete ?? "No action",
        };

        doc.references.push(createdRel);

        const fromLabel =
          startColNames.length > 1
            ? `(${startColNames.join(", ")})`
            : startColNames[0]!;
        const toLabel =
          endColNames.length > 1
            ? `(${endColNames.join(", ")})`
            : endColNames[0]!;

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Linked ${startTable.name}.${fromLabel} -> ${endTable.name}.${toLabel}`,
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
    format: SupportedImportFormat;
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
          params.format === "json"
            ? parseDrawDbJsonDocument(params.sourceCode, targetDialect)
            : params.format === "graphml"
              ? defaultGraphMlCodec.importGraphMl(params.sourceCode, targetDialect)
              : defaultOrmCodecRegistry.isOrmFormat(params.format)
                ? defaultOrmCodecRegistry.importOrm(
                    params.format,
                    params.sourceCode,
                    targetDialect,
                  )
                : params.format === "dbml"
                  ? this.codec.importDbml(params.sourceCode, targetDialect)
                  : this.codec.importSql(params.sourceCode, targetDialect);
      } catch (err) {
        if (err instanceof SchemaValidationError) throw err;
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
      } else if (params.format === "json") {
        finalDoc = importedDoc;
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

  analyzeSchemaQuality(diagramId: string): SchemaAuditReport {
    const record = this.diagramService.getDiagramOrThrow(diagramId);
    return auditSchemaQuality(record.document);
  }

  addIndex(params: {
    diagramId: string;
    table: string;
    columns: string[];
    name?: string;
    unique?: boolean;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; index: { id: string; name: string; unique: boolean; fields: string[] } } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let createdIndex!: { id: string; name: string; unique: boolean; fields: string[] };

    const record = this.notifyAiActivity(params.diagramId, "add_index", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const targetTable = findTableByRef(doc, params.table);
      if (!targetTable) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }

      const resolvedCols: string[] = [];
      for (const colRef of params.columns) {
        const col = findFieldByRef(targetTable, colRef);
        if (!col) {
          throw new SchemaValidationError(
            `Column "${colRef}" not found in "${targetTable.name}".`,
          );
        }
        resolvedCols.push(col.name);
      }
      if (resolvedCols.length === 0) {
        throw new SchemaValidationError("Index must specify at least one column.");
      }

      const indexName =
        params.name?.trim() ||
        `idx_${targetTable.name}_${resolvedCols.join("_")}`;
      const dup = (targetTable.indices ?? []).find(
        (i) => i.name.toLowerCase() === indexName.toLowerCase(),
      );
      if (dup) {
        throw new SchemaValidationError(
          `Index "${indexName}" already exists on "${targetTable.name}".`,
        );
      }

      createdIndex = {
        id: nanoid(10),
        name: indexName,
        unique: Boolean(params.unique),
        fields: resolvedCols,
      };
      targetTable.indices = [...(targetTable.indices ?? []), createdIndex];

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Added ${createdIndex.unique ? "unique " : ""}index "${createdIndex.name}" on "${targetTable.name}(${resolvedCols.join(", ")})"`,
      });
    });

    return { record, index: createdIndex };
  }

  deleteIndex(params: {
    diagramId: string;
    table: string;
    indexNameOrId: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_index", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const targetTable = findTableByRef(doc, params.table);
      if (!targetTable) {
        throw new SchemaValidationError(`Table "${params.table}" not found.`);
      }
      const needle = params.indexNameOrId.trim().toLowerCase();
      const found = (targetTable.indices ?? []).find(
        (i) =>
          String(i.id) === params.indexNameOrId ||
          i.name.toLowerCase() === needle,
      );
      if (!found) {
        throw new SchemaValidationError(
          `Index "${params.indexNameOrId}" not found on "${targetTable.name}".`,
        );
      }
      targetTable.indices = (targetTable.indices ?? []).filter(
        (i) => String(i.id) !== String(found.id),
      );
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Removed index "${found.name}" from "${targetTable.name}"`,
      });
    });
  }

  createSubjectArea(params: {
    diagramId: string;
    name: string;
    tables?: string[];
    color?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; area: { id: string; name: string; x: number; y: number; width: number; height: number; color: string } } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let createdArea!: {
      id: string;
      name: string;
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      locked: boolean;
    };

    const record = this.notifyAiActivity(
      params.diagramId,
      "create_subject_area",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const cleanName = params.name.trim();
        if (!cleanName) {
          throw new SchemaValidationError("Subject area name cannot be empty.");
        }

        let x = params.x ?? 60;
        let y = params.y ?? 60;
        let width = params.width ?? 420;
        let height = params.height ?? 320;

        if (params.tables && params.tables.length > 0 && params.x === undefined) {
          const matched = params.tables
            .map((ref) => findTableByRef(doc, ref))
            .filter((t): t is DiagramTable => Boolean(t));
          if (matched.length > 0) {
            const pad = 36;
            const minX = Math.min(...matched.map((t) => t.x));
            const minY = Math.min(...matched.map((t) => t.y));
            const maxX = Math.max(
              ...matched.map((t) => t.x + (t.width ?? 220)),
            );
            const maxY = Math.max(
              ...matched.map((t) => t.y + 48 + Math.max(1, t.fields.length) * 32),
            );
            x = Math.round(minX - pad);
            y = Math.round(minY - pad - 24);
            width = Math.max(280, Math.round(maxX - minX + pad * 2));
            height = Math.max(200, Math.round(maxY - minY + pad * 2 + 24));
          }
        }

        createdArea = {
          id: nanoid(10),
          name: cleanName,
          x,
          y,
          width,
          height,
          color: params.color ?? "#3b82f6",
          locked: false,
        };
        doc.areas.push(createdArea);

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Created subject area "${cleanName}"`,
        });
      },
    );

    return { record, area: createdArea };
  }

  updateDiagramMetadata(params: {
    diagramId: string;
    name?: string;
    description?: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "update_diagram_metadata",
      actor,
      () => {
        const updated = this.diagramService.updateDiagramMetadata(
          params.diagramId,
          {
            ...(params.name?.trim() ? { name: params.name.trim() } : {}),
            ...(params.description !== undefined
              ? { description: params.description }
              : {}),
          },
        );
        return updated;
      },
    );
  }

  // ---------------------------------------------------------------------------
  // FULL NATIVE DER PRIMITIVES: VIEWS, RELATIONSHIPS, AREAS, NOTES, TYPES, ENUMS, SQL HEADER
  // ---------------------------------------------------------------------------

  createView(params: {
    diagramId: string;
    name: string;
    baseTable: string;
    materialized?: boolean;
    joins?: ViewJoinInput[];
    columns?: ViewOutputColumnInput[];
    conditions?: ViewConditionInput[];
    comment?: string;
    color?: string;
    x?: number;
    y?: number;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; view: DiagramView } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let createdView!: DiagramView;

    const record = this.notifyAiActivity(params.diagramId, "create_view", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const cleanName = params.name.trim();
      if (!cleanName) {
        throw new SchemaValidationError("View name cannot be empty.");
      }
      if (findViewByRef(doc, cleanName)) {
        throw new SchemaValidationError(
          `View "${cleanName}" already exists in diagram "${current.name}".`,
        );
      }

      const baseTable = findTableByRef(doc, params.baseTable);
      if (!baseTable) {
        throw new SchemaValidationError(
          `Base table "${params.baseTable}" not found. Create the table first or pass an existing table name.`,
        );
      }

      const { joins, columns, conditions } = resolveViewParts(
        doc,
        baseTable.id,
        params.joins,
        params.columns,
        params.conditions,
      );

      const basePos = suggestNextTablePosition(doc.tables);
      const suggestedPos = {
        x: basePos.x + doc.views.length * 40,
        y: basePos.y + doc.views.length * 40,
      };

      createdView = {
        id: nanoid(10),
        name: cleanName,
        x: params.x ?? suggestedPos.x,
        y: params.y ?? suggestedPos.y,
        baseTableId: baseTable.id,
        joins,
        columns,
        conditions,
        comment: params.comment ?? "",
        materialized: Boolean(params.materialized),
        color: params.color ?? "#175e7a",
        locked: false,
      };
      doc.views.push(createdView);

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Created ${createdView.materialized ? "materialized " : ""}view "${cleanName}" on "${baseTable.name}"`,
      });
    });

    return { record, view: createdView };
  }

  updateView(params: {
    diagramId: string;
    view: string;
    newName?: string;
    baseTable?: string;
    materialized?: boolean;
    joins?: ViewJoinInput[];
    columns?: ViewOutputColumnInput[];
    conditions?: ViewConditionInput[];
    comment?: string;
    color?: string;
    x?: number;
    y?: number;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; view: DiagramView } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let updatedView!: DiagramView;

    const record = this.notifyAiActivity(params.diagramId, "update_view", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findViewByRef(doc, params.view);
      if (!target) {
        throw new SchemaValidationError(`View "${params.view}" not found.`);
      }

      if (params.newName?.trim()) {
        const dup = findViewByRef(doc, params.newName.trim());
        if (dup && dup.id !== target.id) {
          throw new SchemaValidationError(
            `Another view named "${params.newName.trim()}" already exists.`,
          );
        }
        target.name = params.newName.trim();
      }

      if (params.baseTable) {
        const base = findTableByRef(doc, params.baseTable);
        if (!base) {
          throw new SchemaValidationError(
            `Base table "${params.baseTable}" not found.`,
          );
        }
        target.baseTableId = base.id;
      }

      if (
        params.joins !== undefined ||
        params.columns !== undefined ||
        params.conditions !== undefined
      ) {
        if (!target.baseTableId) {
          throw new SchemaValidationError(
            "View must have a baseTable before setting joins, columns, or conditions.",
          );
        }
        const resolved = resolveViewParts(
          doc,
          target.baseTableId,
          params.joins,
          params.columns,
          params.conditions,
        );
        if (params.joins !== undefined) target.joins = resolved.joins;
        if (params.columns !== undefined) target.columns = resolved.columns;
        if (params.conditions !== undefined) target.conditions = resolved.conditions;
      }

      if (params.materialized !== undefined) {
        target.materialized = Boolean(params.materialized);
      }
      if (params.comment !== undefined) target.comment = params.comment;
      if (params.color !== undefined) target.color = params.color;
      if (typeof params.x === "number") target.x = params.x;
      if (typeof params.y === "number") target.y = params.y;
      updatedView = target;

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Updated view "${target.name}"`,
      });
    });

    return { record, view: updatedView };
  }

  deleteView(params: {
    diagramId: string;
    view: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_view", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findViewByRef(doc, params.view);
      if (!target) {
        throw new SchemaValidationError(`View "${params.view}" not found.`);
      }
      doc.views = doc.views.filter((v) => v.id !== target.id);
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Deleted view "${target.name}"`,
      });
    });
  }

  updateRelationship(params: {
    diagramId: string;
    relationship: string;
    name?: string;
    cardinality?: Cardinality;
    onDelete?: ReferentialAction;
    onUpdate?: ReferentialAction;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "update_relationship",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const needle = params.relationship.trim().toLowerCase();
        const target = doc.references.find(
          (r) =>
            String(r.id) === params.relationship ||
            r.name.toLowerCase() === needle,
        );
        if (!target) {
          throw new SchemaValidationError(
            `Relationship "${params.relationship}" not found.`,
          );
        }
        if (params.name?.trim()) target.name = params.name.trim();
        if (params.cardinality) target.cardinality = params.cardinality;
        if (params.onDelete) target.deleteConstraint = params.onDelete;
        if (params.onUpdate) target.updateConstraint = params.onUpdate;

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Updated relationship "${target.name}"`,
        });
      },
    );
  }

  updateSubjectArea(params: {
    diagramId: string;
    area: string;
    newName?: string;
    tables?: string[];
    color?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "update_subject_area",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const target = findAreaByRef(doc, params.area);
        if (!target) {
          throw new SchemaValidationError(
            `Subject area "${params.area}" not found.`,
          );
        }
        if (params.newName?.trim()) target.name = params.newName.trim();
        if (params.color !== undefined) target.color = params.color;
        if (params.tables && params.tables.length > 0 && params.x === undefined) {
          const matched = params.tables
            .map((ref) => findTableByRef(doc, ref))
            .filter((t): t is DiagramTable => Boolean(t));
          if (matched.length > 0) {
            const pad = 36;
            const minX = Math.min(...matched.map((t) => t.x));
            const minY = Math.min(...matched.map((t) => t.y));
            const maxX = Math.max(
              ...matched.map((t) => t.x + (t.width ?? 220)),
            );
            const maxY = Math.max(
              ...matched.map((t) => t.y + 48 + Math.max(1, t.fields.length) * 32),
            );
            target.x = Math.round(minX - pad);
            target.y = Math.round(minY - pad - 24);
            target.width = Math.max(280, Math.round(maxX - minX + pad * 2));
            target.height = Math.max(200, Math.round(maxY - minY + pad * 2 + 24));
          }
        }
        if (typeof params.x === "number") target.x = params.x;
        if (typeof params.y === "number") target.y = params.y;
        if (typeof params.width === "number") target.width = params.width;
        if (typeof params.height === "number") target.height = params.height;

        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Updated subject area "${target.name}"`,
        });
      },
    );
  }

  deleteSubjectArea(params: {
    diagramId: string;
    area: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "delete_subject_area",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const target = findAreaByRef(doc, params.area);
        if (!target) {
          throw new SchemaValidationError(
            `Subject area "${params.area}" not found.`,
          );
        }
        doc.areas = doc.areas.filter((a) => String(a.id) !== String(target.id));
        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Deleted subject area "${target.name}"`,
        });
      },
    );
  }

  updateNote(params: {
    diagramId: string;
    note: string;
    title?: string;
    content?: string;
    color?: string;
    x?: number;
    y?: number;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "update_note", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findNoteByRef(doc, params.note);
      if (!target) {
        throw new SchemaValidationError(`Note "${params.note}" not found.`);
      }
      if (params.title !== undefined) target.title = params.title;
      if (params.content !== undefined) target.content = params.content;
      if (params.color !== undefined) target.color = params.color;
      if (typeof params.x === "number") target.x = params.x;
      if (typeof params.y === "number") target.y = params.y;

      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Updated note "${target.title}"`,
      });
    });
  }

  deleteNote(params: {
    diagramId: string;
    note: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_note", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const target = findNoteByRef(doc, params.note);
      if (!target) {
        throw new SchemaValidationError(`Note "${params.note}" not found.`);
      }
      doc.notes = doc.notes
        .filter((n) => String(n.id) !== String(target.id))
        .map((n, i) => ({ ...n, id: i }));
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Deleted note "${target.title}"`,
      });
    });
  }

  upsertCustomType(params: {
    diagramId: string;
    name: string;
    fields: CustomTypeFieldInput[];
    comment?: string;
    actor?: ActorIdentity;
  }): { record: DiagramRecord; customType: DiagramCustomType } {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    let savedType!: DiagramCustomType;

    const record = this.notifyAiActivity(
      params.diagramId,
      "upsert_custom_type",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const cleanName = params.name.trim();
        if (!cleanName) {
          throw new SchemaValidationError("Custom type name cannot be empty.");
        }
        const normalizedFields = params.fields.map((f) => ({
          id: nanoid(10),
          name: f.name.trim(),
          type: f.type.trim().toUpperCase(),
          ...(f.size !== undefined ? { size: f.size } : {}),
        }));
        const idx = doc.types.findIndex(
          (t) => t.name.toLowerCase() === cleanName.toLowerCase(),
        );
        if (idx >= 0) {
          savedType = {
            ...doc.types[idx]!,
            name: cleanName,
            fields: normalizedFields,
            comment: params.comment ?? doc.types[idx]!.comment ?? "",
          };
          doc.types[idx] = savedType;
        } else {
          savedType = {
            id: nanoid(10),
            name: cleanName,
            fields: normalizedFields,
            comment: params.comment ?? "",
          };
          doc.types.push(savedType);
        }
        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Upserted custom type "${cleanName}" (${normalizedFields.length} fields)`,
        });
      },
    );

    return { record, customType: savedType };
  }

  deleteCustomType(params: {
    diagramId: string;
    name: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "delete_custom_type",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        const needle = params.name.trim().toLowerCase();
        const found = doc.types.find(
          (t) =>
            t.id === params.name || t.name.toLowerCase() === needle,
        );
        if (!found) {
          throw new SchemaValidationError(
            `Custom type "${params.name}" not found.`,
          );
        }
        doc.types = doc.types.filter((t) => t !== found);
        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: `Deleted custom type "${found.name}"`,
        });
      },
    );
  }

  deleteEnum(params: {
    diagramId: string;
    name: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(params.diagramId, "delete_enum", actor, () => {
      const current = this.diagramService.getDiagramOrThrow(params.diagramId);
      const doc = structuredClone(current.document);
      const needle = params.name.trim().toLowerCase();
      const found = doc.enums.find(
        (e) => e.id === params.name || e.name.toLowerCase() === needle,
      );
      if (!found) {
        throw new SchemaValidationError(`Enum "${params.name}" not found.`);
      }
      doc.enums = doc.enums.filter((e) => e !== found);
      return this.diagramService.saveSnapshot({
        id: current.id,
        name: current.name,
        document: doc,
        actor,
        source: actor.kind === "mcp-agent" ? "mcp" : "editor",
        summary: `Deleted enum "${found.name}"`,
      });
    });
  }

  setSqlHeader(params: {
    diagramId: string;
    sqlHeader: string;
    actor?: ActorIdentity;
  }): DiagramRecord {
    const actor = params.actor ?? MCP_DEFAULT_ACTOR;
    return this.notifyAiActivity(
      params.diagramId,
      "set_sql_header",
      actor,
      () => {
        const current = this.diagramService.getDiagramOrThrow(params.diagramId);
        const doc = structuredClone(current.document);
        doc.sqlHeader = params.sqlHeader;
        return this.diagramService.saveSnapshot({
          id: current.id,
          name: current.name,
          document: doc,
          actor,
          source: actor.kind === "mcp-agent" ? "mcp" : "editor",
          summary: params.sqlHeader.trim()
            ? "Updated SQL header"
            : "Cleared SQL header",
        });
      },
    );
  }
}
