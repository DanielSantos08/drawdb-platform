import type { DiagramDocument, DiagramTable } from "../entities/diagram.js";

const TABLE_WIDTH = 240;
const HEADER_HEIGHT = 54;
const FIELD_HEIGHT = 36;
const H_GAP = 110;
const V_GAP = 80;

function estimateTableHeight(table: DiagramTable): number {
  return HEADER_HEIGHT + Math.max(1, table.fields.length) * FIELD_HEIGHT + 20;
}

/**
 * Computes a clean topological / layered ER layout so tables imported via SQL,
 * DBML, or created programmatically via MCP never overlap on the canvas.
 */
export function arrangeDiagramTables(doc: DiagramDocument): DiagramDocument {
  const next = structuredClone(doc);
  if (next.tables.length === 0) return next;

  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, Set<string>>();

  for (const table of next.tables) {
    inDegree.set(table.id, 0);
    adjacency.set(table.id, new Set());
  }

  for (const rel of next.references) {
    if (
      rel.startTableId !== rel.endTableId &&
      adjacency.has(rel.endTableId) &&
      inDegree.has(rel.startTableId)
    ) {
      const neighbors = adjacency.get(rel.endTableId)!;
      if (!neighbors.has(rel.startTableId)) {
        neighbors.add(rel.startTableId);
        inDegree.set(rel.startTableId, (inDegree.get(rel.startTableId) ?? 0) + 1);
      }
    }
  }

  // Kahn-inspired layered assignment (handles cycles gracefully)
  const remaining = new Set(next.tables.map((t) => t.id));
  const layers: string[][] = [];

  while (remaining.size > 0) {
    const currentLayer = [...remaining].filter(
      (id) => (inDegree.get(id) ?? 0) <= 0,
    );

    if (currentLayer.length === 0) {
      // Break cycle by picking the table with minimum remaining in-degree
      let pick = [...remaining][0]!;
      let minDeg = Infinity;
      for (const id of remaining) {
        const deg = inDegree.get(id) ?? 0;
        if (deg < minDeg) {
          minDeg = deg;
          pick = id;
        }
      }
      currentLayer.push(pick);
    }

    // Limit very wide layers into readable columns of max 4 tables per column
    const chunkSize = 4;
    for (let i = 0; i < currentLayer.length; i += chunkSize) {
      layers.push(currentLayer.slice(i, i + chunkSize));
    }

    for (const id of currentLayer) {
      remaining.delete(id);
      for (const dep of adjacency.get(id) ?? []) {
        inDegree.set(dep, (inDegree.get(dep) ?? 1) - 1);
      }
    }
  }

  const tableById = new Map(next.tables.map((t) => [t.id, t]));
  let currentX = 80;

  for (const column of layers) {
    let currentY = 80;
    for (const tableId of column) {
      const table = tableById.get(tableId);
      if (!table) continue;
      table.x = currentX;
      table.y = currentY;
      currentY += estimateTableHeight(table) + V_GAP;
    }
    currentX += TABLE_WIDTH + H_GAP;
  }

  return next;
}

/**
 * Finds a clean non-overlapping coordinate for a newly added table.
 */
export function suggestNextTablePosition(
  tables: DiagramTable[],
): { x: number; y: number } {
  if (tables.length === 0) {
    return { x: 80, y: 80 };
  }
  const cols = 4;
  const idx = tables.length;
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  return {
    x: 80 + col * (TABLE_WIDTH + H_GAP),
    y: 80 + row * 280,
  };
}
