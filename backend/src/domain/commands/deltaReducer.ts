import { z } from "zod";
import {
  DatabaseDialectSchema,
  type DiagramArea,
  type DiagramCustomType,
  type DiagramDocument,
  type DiagramEnum,
  type DiagramNote,
  type DiagramRelationship,
  type DiagramTable,
  type DiagramView,
  type TableField,
} from "../entities/diagram.js";

export const DiagramDeltaSchema = z.object({
  target: z.enum([
    "table",
    "relationship",
    "area",
    "note",
    "view",
    "enums",
    "types",
    "database",
    "sqlHeader",
    "title",
  ]),
  action: z.enum(["create", "update", "delete"]),
  entityId: z.union([z.string(), z.number()]),
  data: z.array(z.unknown()),
});

export type DiagramDelta = z.infer<typeof DiagramDeltaSchema>;

export interface DeltaReductionResult {
  document: DiagramDocument;
  renamedTitle?: string;
  summary: string;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Pure, immutable, deterministic reducer that applies fine-grained deltas
 * emitted by drawDB's CollabContext across all domain slices, enforcing
 * referential integrity (e.g. cascading deleted tables/fields on FKs).
 */
export function applyDeltaToDocument(
  current: DiagramDocument,
  delta: DiagramDelta,
): DeltaReductionResult {
  const next = structuredClone(current);
  const { target, action, entityId, data } = delta;

  switch (target) {
    case "database": {
      const parsed = DatabaseDialectSchema.safeParse(data[0]);
      if (parsed.success) {
        next.database = parsed.data;
      }
      return {
        document: next,
        summary: `Changed dialect to ${next.database}`,
      };
    }

    case "sqlHeader": {
      if (typeof data[0] === "string") {
        next.sqlHeader = data[0];
      }
      return {
        document: next,
        summary: "Updated SQL header",
      };
    }

    case "title": {
      const nextTitle =
        typeof data[0] === "string" && data[0].trim().length > 0
          ? data[0].trim()
          : undefined;
      return {
        document: next,
        renamedTitle: nextTitle,
        summary: nextTitle ? `Renamed diagram to "${nextTitle}"` : "Updated title",
      };
    }

    case "table": {
      const id = String(entityId);
      if (action === "create" && isRecord(data[0])) {
        const created = data[0] as unknown as DiagramTable;
        const existingIdx = next.tables.findIndex((t) => t.id === created.id);
        if (existingIdx >= 0) {
          next.tables[existingIdx] = created;
        } else {
          next.tables.push(created);
        }
        return {
          document: next,
          summary: `Created table "${created.name}"`,
        };
      }

      if (action === "delete") {
        const removed = next.tables.find((t) => t.id === id);
        next.tables = next.tables.filter((t) => t.id !== id);
        next.references = next.references.filter(
          (r) => r.startTableId !== id && r.endTableId !== id,
        );
        return {
          document: next,
          summary: `Deleted table "${removed?.name ?? id}"`,
        };
      }

      if (action === "update") {
        // Upstream DiagramContext emits TWO distinct shapes for table update:
        // 1) updateTable(tid, updatedValues)        -> data: [tid, updatedValues]
        // 2) updateField(tid, fid, updatedValues)   -> data: [tid, fid, updatedValues]
        if (
          data.length >= 3 &&
          (typeof data[1] === "string" || typeof data[1] === "number") &&
          isRecord(data[2])
        ) {
          const fieldId = String(data[1]);
          const fieldPatch = data[2] as Partial<TableField>;
          const targetTable = next.tables.find((t) => t.id === id);
          const targetField = targetTable?.fields.find(
            (f) => String(f.id) === fieldId,
          );
          const tableName = targetTable?.name ?? id;
          const colName = fieldPatch.name ?? targetField?.name ?? fieldId;
          next.tables = next.tables.map((table) => {
            if (table.id !== id) return table;
            return {
              ...table,
              fields: table.fields.map((f) =>
                String(f.id) === fieldId ? { ...f, ...fieldPatch } : f,
              ),
            };
          });
          return {
            document: pruneDanglingRelationships(next),
            summary: `Updated column "${colName}" in "${tableName}"`,
          };
        }

        if (isRecord(data[1])) {
          const tablePatch = data[1] as Partial<DiagramTable>;
          const existingTable = next.tables.find((t) => t.id === id);
          const tableName = tablePatch.name ?? existingTable?.name ?? id;
          const patchKeys = Object.keys(tablePatch);
          const isMoveOnly =
            patchKeys.length > 0 &&
            patchKeys.every((k) => k === "x" || k === "y");
          next.tables = next.tables.map((table) =>
            table.id === id ? { ...table, ...tablePatch } : table,
          );
          return {
            document: pruneDanglingRelationships(next),
            summary: isMoveOnly
              ? `Moved table "${tableName}"`
              : `Updated table "${tableName}"`,
          };
        }
      }
      return { document: next, summary: "No-op table delta" };
    }

    case "relationship": {
      const id = String(entityId);
      if (action === "create" && isRecord(data[0])) {
        const rel = data[0] as unknown as DiagramRelationship;
        const idx = next.references.findIndex((r) => r.id === rel.id);
        if (idx >= 0) {
          next.references[idx] = rel;
        } else {
          next.references.push(rel);
        }
        return {
          document: next,
          summary: `Added relationship "${rel.name}"`,
        };
      }
      if (action === "delete") {
        const removed = next.references.find((r) => String(r.id) === id);
        next.references = next.references.filter((r) => String(r.id) !== id);
        return {
          document: next,
          summary: `Deleted relationship "${removed?.name ?? id}"`,
        };
      }
      if (action === "update" && isRecord(data[1])) {
        const patch = data[1] as Partial<DiagramRelationship>;
        const existingRel = next.references.find((r) => String(r.id) === id);
        const relName = patch.name ?? existingRel?.name ?? id;
        const patchKeys = Object.keys(patch);
        const isRouteOnly =
          patchKeys.length === 1 && patchKeys[0] === "waypoints";
        next.references = next.references.map((r) =>
          String(r.id) === id ? { ...r, ...patch } : r,
        );
        return {
          document: next,
          summary: isRouteOnly
            ? `Adjusted line route "${relName}"`
            : `Updated relationship "${relName}"`,
        };
      }
      return { document: next, summary: "No-op relationship delta" };
    }

    case "area": {
      const id = String(entityId);
      if (action === "create" && isRecord(data[0])) {
        const area = data[0] as unknown as DiagramArea;
        const idx = next.areas.findIndex((a) => String(a.id) === String(area.id));
        if (idx >= 0) next.areas[idx] = area;
        else next.areas.push(area);
        return { document: next, summary: `Added subject area "${area.name}"` };
      }
      if (action === "delete") {
        next.areas = next.areas.filter((a) => String(a.id) !== id);
        return { document: next, summary: `Deleted subject area "${id}"` };
      }
      if (action === "update" && isRecord(data[1])) {
        const patch = data[1] as Partial<DiagramArea>;
        next.areas = next.areas.map((a) =>
          String(a.id) === id ? { ...a, ...patch } : a,
        );
        return { document: next, summary: `Updated subject area "${id}"` };
      }
      return { document: next, summary: "No-op area delta" };
    }

    case "note": {
      if (action === "create" && isRecord(data[0])) {
        const note = data[0] as unknown as DiagramNote;
        next.notes = [...next.notes, { ...note, id: next.notes.length }];
        return { document: next, summary: `Added note "${note.title}"` };
      }
      if (action === "delete") {
        next.notes = next.notes
          .filter((n) => String(n.id) !== String(entityId))
          .map((n, index) => ({ ...n, id: index }));
        return { document: next, summary: `Deleted note` };
      }
      if (action === "update" && isRecord(data[1])) {
        const patch = data[1] as Partial<DiagramNote>;
        next.notes = next.notes.map((n) =>
          String(n.id) === String(entityId) ? { ...n, ...patch } : n,
        );
        return { document: next, summary: `Updated note` };
      }
      return { document: next, summary: "No-op note delta" };
    }

    case "view": {
      const id = String(entityId);
      if (action === "create" && isRecord(data[0])) {
        const view = data[0] as unknown as DiagramView;
        const idx = next.views.findIndex((v) => v.id === view.id);
        if (idx >= 0) next.views[idx] = view;
        else next.views.push(view);
        return { document: next, summary: `Created view "${view.name}"` };
      }
      if (action === "delete") {
        next.views = next.views.filter((v) => v.id !== id);
        return { document: next, summary: `Deleted view "${id}"` };
      }
      if (action === "update" && isRecord(data[1])) {
        const patch = data[1] as Partial<DiagramView>;
        next.views = next.views.map((v) =>
          v.id === id ? { ...v, ...patch } : v,
        );
        return { document: next, summary: `Updated view "${patch.name ?? id}"` };
      }
      return { document: next, summary: "No-op view delta" };
    }

    case "enums": {
      if (Array.isArray(data[0])) {
        next.enums = data[0] as DiagramEnum[];
      }
      return { document: next, summary: "Updated enums" };
    }

    case "types": {
      if (Array.isArray(data[0])) {
        next.types = data[0] as DiagramCustomType[];
      }
      return { document: next, summary: "Updated custom composite types" };
    }
  }
}

/**
 * Ensures every foreign-key relationship still points to existing tables and fields.
 */
export function pruneDanglingRelationships(
  doc: DiagramDocument,
): DiagramDocument {
  const tableMap = new Map(doc.tables.map((t) => [t.id, t]));

  doc.references = doc.references.filter((rel) => {
    const startTable = tableMap.get(rel.startTableId);
    const endTable = tableMap.get(rel.endTableId);
    if (!startTable || !endTable) return false;

    const pairs =
      rel.fields && rel.fields.length > 0
        ? rel.fields
        : [{ startFieldId: rel.startFieldId, endFieldId: rel.endFieldId }];

    return pairs.every(
      (pair) =>
        startTable.fields.some((f) => String(f.id) === String(pair.startFieldId)) &&
        endTable.fields.some((f) => String(f.id) === String(pair.endFieldId)),
    );
  });

  return doc;
}
