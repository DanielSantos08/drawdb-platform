import type {
  DiagramDocument,
  DiagramTable,
} from "../entities/diagram.js";
import { resolveAllForeignKeys } from "../../infrastructure/dialects/BaseSqlDialectAdapter.js";

export type GraphNodeRole =
  | "hub"
  | "bridge"
  | "root"
  | "leaf"
  | "isolated"
  | "normal";

export interface GraphNodeMetrics {
  id: string;
  name: string;
  schema?: string;
  columnCount: number;
  pkColumns: string[];
  inDegree: number;
  outDegree: number;
  totalDegree: number;
  role: GraphNodeRole;
  color: string;
  x: number;
  y: number;
}

export interface GraphEdgeSummary {
  id: string;
  name: string;
  fromTableId: string;
  fromTable: string;
  toTableId: string;
  toTable: string;
  fkColumns: string[];
  refColumns: string[];
  cardinality: string;
  onDelete: string;
  onUpdate: string;
}

export interface SchemaGraphTopologyReport {
  database: string;
  nodeCount: number;
  edgeCount: number;
  density: number;
  connectedComponents: Array<{
    componentId: number;
    size: number;
    tables: string[];
  }>;
  hubs: Array<{ table: string; totalDegree: number; inDegree: number; outDegree: number }>;
  bridgeTables: string[];
  orphanTables: string[];
  dependencyCycles: string[][];
  nodes: GraphNodeMetrics[];
  edges: GraphEdgeSummary[];
}

export interface ShortestPathEdgeStep {
  relationshipId: string;
  relationshipName: string;
  fromTable: string;
  toTable: string;
  joinConditions: string[];
  cardinality: string;
}

export interface ShortestPathResult {
  found: boolean;
  fromTable: string;
  toTable: string;
  hops: number;
  tables: string[];
  tableIds: string[];
  edgeIds: string[];
  steps: ShortestPathEdgeStep[];
  suggestedJoinSql: string;
}

export interface BlastRadiusNode {
  tableId: string;
  table: string;
  depth: number;
  viaRelationship: string;
  viaParent: string;
  onDelete: string;
  isCascadePath: boolean;
}

export interface BlastRadiusReport {
  sourceTable: string;
  sourceTableId: string;
  maxDepth: number;
  directDependents: number;
  totalImpactedTables: number;
  cascadeImpactedTables: number;
  impactedViews: string[];
  impactedNodes: BlastRadiusNode[];
}

export interface DynamicSearchMatch {
  kind: "table" | "column" | "relationship" | "view" | "enum" | "area";
  id: string;
  name: string;
  tableId?: string;
  tableName?: string;
  score: number;
  detail: string;
}

export interface DynamicGraphSearchResult {
  query: string;
  matchCount: number;
  matches: DynamicSearchMatch[];
  matchedTableIds: string[];
  neighborTableIds: string[];
  matchingEdgeIds: string[];
}

function findTableByRef(
  doc: DiagramDocument,
  ref: string,
): DiagramTable | undefined {
  const needle = ref.trim().toLowerCase();
  return doc.tables.find(
    (t) =>
      t.id === ref ||
      t.name.toLowerCase() === needle ||
      (t.schema && `${t.schema}.${t.name}`.toLowerCase() === needle),
  );
}

/**
 * Analyzes an ERD as a formal directed/undirected property graph:
 * computes node degrees, hubs, bridge/join tables, orphans, weakly connected
 * components (bounded contexts), dependency cycles, and graph density.
 */
export function analyzeSchemaGraph(
  doc: DiagramDocument,
): SchemaGraphTopologyReport {
  const resolvedFks = resolveAllForeignKeys(doc);
  const tableById = new Map(doc.tables.map((t) => [t.id, t]));

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const fkColSetByTable = new Map<string, Set<string>>();
  const undirectedAdj = new Map<string, Set<string>>();
  const directedAdj = new Map<string, Set<string>>();

  for (const t of doc.tables) {
    inDeg.set(t.id, 0);
    outDeg.set(t.id, 0);
    fkColSetByTable.set(t.id, new Set());
    undirectedAdj.set(t.id, new Set());
    directedAdj.set(t.id, new Set());
  }

  const edges: GraphEdgeSummary[] = [];
  for (const fk of resolvedFks) {
    outDeg.set(fk.fkTable.id, (outDeg.get(fk.fkTable.id) ?? 0) + 1);
    inDeg.set(fk.refTable.id, (inDeg.get(fk.refTable.id) ?? 0) + 1);
    for (const c of fk.fkColumns) {
      fkColSetByTable.get(fk.fkTable.id)?.add(c.toLowerCase());
    }
    if (fk.fkTable.id !== fk.refTable.id) {
      undirectedAdj.get(fk.fkTable.id)?.add(fk.refTable.id);
      undirectedAdj.get(fk.refTable.id)?.add(fk.fkTable.id);
      directedAdj.get(fk.fkTable.id)?.add(fk.refTable.id);
    }

    edges.push({
      id: fk.relationship.id,
      name: fk.relationship.name,
      fromTableId: fk.fkTable.id,
      fromTable: fk.fkTable.name,
      toTableId: fk.refTable.id,
      toTable: fk.refTable.name,
      fkColumns: fk.fkColumns,
      refColumns: fk.refColumns,
      cardinality: fk.relationship.cardinality,
      onDelete: String(fk.relationship.deleteConstraint || "No action"),
      onUpdate: String(fk.relationship.updateConstraint || "No action"),
    });
  }

  const maxDegree = Math.max(
    0,
    ...doc.tables.map(
      (t) => (inDeg.get(t.id) ?? 0) + (outDeg.get(t.id) ?? 0),
    ),
  );

  const nodes: GraphNodeMetrics[] = doc.tables.map((t) => {
    const inD = inDeg.get(t.id) ?? 0;
    const outD = outDeg.get(t.id) ?? 0;
    const totalD = inD + outD;
    const fkColCount = fkColSetByTable.get(t.id)?.size ?? 0;
    const nonAuditCols = t.fields.filter(
      (f) => !["created_at", "updated_at"].includes(f.name.toLowerCase()),
    ).length;

    let role: GraphNodeRole = "normal";
    if (totalD === 0) {
      role = "isolated";
    } else if (
      outD >= 2 &&
      inD === 0 &&
      fkColCount >= 2 &&
      fkColCount >= Math.max(2, nonAuditCols - 2)
    ) {
      role = "bridge";
    } else if (totalD >= 3 && totalD >= Math.ceil(maxDegree * 0.75)) {
      role = "hub";
    } else if (inD > 0 && outD === 0) {
      role = "root";
    } else if (outD > 0 && inD === 0) {
      role = "leaf";
    }

    return {
      id: t.id,
      name: t.name,
      ...(t.schema ? { schema: t.schema } : {}),
      columnCount: t.fields.length,
      pkColumns: t.fields.filter((f) => f.primary).map((f) => f.name),
      inDegree: inD,
      outDegree: outD,
      totalDegree: totalD,
      role,
      color: t.color || "#175e7a",
      x: t.x,
      y: t.y,
    };
  });

  // Weakly connected components (bounded contexts)
  const visitedComp = new Set<string>();
  const connectedComponents: SchemaGraphTopologyReport["connectedComponents"] =
    [];
  let compSeq = 1;
  for (const t of doc.tables) {
    if (visitedComp.has(t.id)) continue;
    const queue = [t.id];
    const members: string[] = [];
    visitedComp.add(t.id);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const tbl = tableById.get(curr);
      if (tbl) members.push(tbl.name);
      for (const next of undirectedAdj.get(curr) ?? []) {
        if (!visitedComp.has(next)) {
          visitedComp.add(next);
          queue.push(next);
        }
      }
    }
    connectedComponents.push({
      componentId: compSeq++,
      size: members.length,
      tables: members.sort(),
    });
  }
  connectedComponents.sort((a, b) => b.size - a.size);

  // Directed dependency cycle detection (3-color DFS)
  const color = new Map<string, 0 | 1 | 2>();
  const seenCycles = new Set<string>();
  const dependencyCycles: string[][] = [];
  const dfs = (id: string, stack: string[]) => {
    color.set(id, 1);
    for (const nextId of directedAdj.get(id) ?? []) {
      const c = color.get(nextId) ?? 0;
      if (c === 1) {
        const idx = stack.indexOf(nextId);
        const rawCycle =
          idx >= 0 ? [...stack.slice(idx), nextId] : [id, nextId];
        const names = rawCycle.map((x) => tableById.get(x)?.name ?? x);
        const key = [...new Set(names)].sort().join("->");
        if (!seenCycles.has(key)) {
          seenCycles.add(key);
          dependencyCycles.push(names);
        }
      } else if (c === 0) {
        dfs(nextId, [...stack, nextId]);
      }
    }
    color.set(id, 2);
  };
  for (const t of doc.tables) {
    if ((color.get(t.id) ?? 0) === 0) dfs(t.id, [t.id]);
  }

  const v = doc.tables.length;
  const density =
    v > 1 ? Number((edges.length / (v * (v - 1))).toFixed(4)) : 0;

  const hubs = [...nodes]
    .filter((n) => n.totalDegree > 0)
    .sort((a, b) => b.totalDegree - a.totalDegree)
    .slice(0, 5)
    .map((n) => ({
      table: n.name,
      totalDegree: n.totalDegree,
      inDegree: n.inDegree,
      outDegree: n.outDegree,
    }));

  return {
    database: doc.database,
    nodeCount: v,
    edgeCount: edges.length,
    density,
    connectedComponents,
    hubs,
    bridgeTables: nodes.filter((n) => n.role === "bridge").map((n) => n.name),
    orphanTables: nodes.filter((n) => n.role === "isolated").map((n) => n.name),
    dependencyCycles,
    nodes,
    edges,
  };
}

/**
 * Finds the shortest join path between two tables using BFS and generates
 * a ready-to-use SQL JOIN skeleton.
 */
export function findShortestTablePath(
  doc: DiagramDocument,
  fromTableRef: string,
  toTableRef: string,
): ShortestPathResult {
  const fromTable = findTableByRef(doc, fromTableRef);
  const toTable = findTableByRef(doc, toTableRef);

  if (!fromTable || !toTable) {
    return {
      found: false,
      fromTable: fromTable?.name ?? fromTableRef,
      toTable: toTable?.name ?? toTableRef,
      hops: -1,
      tables: [],
      tableIds: [],
      edgeIds: [],
      steps: [],
      suggestedJoinSql: "",
    };
  }

  if (fromTable.id === toTable.id) {
    return {
      found: true,
      fromTable: fromTable.name,
      toTable: toTable.name,
      hops: 0,
      tables: [fromTable.name],
      tableIds: [fromTable.id],
      edgeIds: [],
      steps: [],
      suggestedJoinSql: `SELECT *\nFROM "${fromTable.name}";`,
    };
  }

  const resolvedFks = resolveAllForeignKeys(doc);
  type AdjEdge = {
    nextTableId: string;
    nextTableName: string;
    step: ShortestPathEdgeStep;
  };
  const adj = new Map<string, AdjEdge[]>();
  for (const t of doc.tables) adj.set(t.id, []);

  for (const fk of resolvedFks) {
    const condsForward = fk.fkColumns.map(
      (col, idx) =>
        `"${fk.fkTable.name}"."${col}" = "${fk.refTable.name}"."${fk.refColumns[idx]}"`,
    );
    const condsReverse = fk.refColumns.map(
      (col, idx) =>
        `"${fk.refTable.name}"."${col}" = "${fk.fkTable.name}"."${fk.fkColumns[idx]}"`,
    );

    adj.get(fk.fkTable.id)?.push({
      nextTableId: fk.refTable.id,
      nextTableName: fk.refTable.name,
      step: {
        relationshipId: fk.relationship.id,
        relationshipName: fk.relationship.name,
        fromTable: fk.fkTable.name,
        toTable: fk.refTable.name,
        joinConditions: condsForward,
        cardinality: fk.relationship.cardinality,
      },
    });
    adj.get(fk.refTable.id)?.push({
      nextTableId: fk.fkTable.id,
      nextTableName: fk.fkTable.name,
      step: {
        relationshipId: fk.relationship.id,
        relationshipName: fk.relationship.name,
        fromTable: fk.refTable.name,
        toTable: fk.fkTable.name,
        joinConditions: condsReverse,
        cardinality: fk.relationship.cardinality,
      },
    });
  }

  const visited = new Set<string>([fromTable.id]);
  const parent = new Map<
    string,
    { prevId: string; step: ShortestPathEdgeStep }
  >();
  const queue: string[] = [fromTable.id];
  let reached = false;

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === toTable.id) {
      reached = true;
      break;
    }
    for (const edge of adj.get(curr) ?? []) {
      if (!visited.has(edge.nextTableId)) {
        visited.add(edge.nextTableId);
        parent.set(edge.nextTableId, { prevId: curr, step: edge.step });
        queue.push(edge.nextTableId);
      }
    }
  }

  if (!reached) {
    return {
      found: false,
      fromTable: fromTable.name,
      toTable: toTable.name,
      hops: -1,
      tables: [],
      tableIds: [],
      edgeIds: [],
      steps: [],
      suggestedJoinSql: "",
    };
  }

  const steps: ShortestPathEdgeStep[] = [];
  const tableIds: string[] = [toTable.id];
  let cursor = toTable.id;
  while (cursor !== fromTable.id) {
    const link = parent.get(cursor)!;
    steps.unshift(link.step);
    tableIds.unshift(link.prevId);
    cursor = link.prevId;
  }

  const tableById = new Map(doc.tables.map((t) => [t.id, t]));
  const tables = tableIds.map((id) => tableById.get(id)?.name ?? id);
  const edgeIds = steps.map((s) => s.relationshipId);

  const joinLines = [
    "SELECT *",
    `FROM "${fromTable.name}"`,
    ...steps.map(
      (s) => `JOIN "${s.toTable}" ON ${s.joinConditions.join(" AND ")}`,
    ),
  ];

  return {
    found: true,
    fromTable: fromTable.name,
    toTable: toTable.name,
    hops: steps.length,
    tables,
    tableIds,
    edgeIds,
    steps,
    suggestedJoinSql: `${joinLines.join("\n")};`,
  };
}

/**
 * Finds a unified multi-table JOIN path across 2 or more ordered tables
 * (e.g. [A, B, C, D]) by chaining shortest FK paths between consecutive pairs
 * and generating one deduplicated SQL SELECT ... FROM ... JOIN ... query.
 */
export function findMultiTableJoinPath(
  doc: DiagramDocument,
  tableRefs: string[],
): ShortestPathResult {
  const cleaned = tableRefs.map((r) => r.trim()).filter(Boolean);
  if (cleaned.length < 2) {
    return findShortestTablePath(doc, cleaned[0] ?? "", cleaned[0] ?? "");
  }
  if (cleaned.length === 2) {
    return findShortestTablePath(doc, cleaned[0], cleaned[1]);
  }

  const allSteps: ShortestPathEdgeStep[] = [];
  const allTableIds: string[] = [];
  const allTables: string[] = [];
  const allEdgeIds: string[] = [];
  const joinedTables = new Set<string>();
  const joinClauses: string[] = [];

  for (let i = 0; i < cleaned.length - 1; i += 1) {
    const seg = findShortestTablePath(doc, cleaned[i], cleaned[i + 1]);
    if (!seg.found) {
      return {
        found: false,
        fromTable: cleaned[0],
        toTable: cleaned[cleaned.length - 1],
        hops: -1,
        tables: [],
        tableIds: [],
        edgeIds: [],
        steps: [],
        suggestedJoinSql: "",
      };
    }

    if (i === 0) {
      allTableIds.push(...seg.tableIds);
      allTables.push(...seg.tables);
      if (seg.tables[0]) joinedTables.add(seg.tables[0].toLowerCase());
    } else {
      allTableIds.push(...seg.tableIds.slice(1));
      allTables.push(...seg.tables.slice(1));
    }

    for (const step of seg.steps) {
      allSteps.push(step);
      allEdgeIds.push(step.relationshipId);
      const targetKey = step.toTable.toLowerCase();
      if (!joinedTables.has(targetKey)) {
        joinedTables.add(targetKey);
        joinClauses.push(
          `JOIN "${step.toTable}" ON ${step.joinConditions.join(" AND ")}`,
        );
      }
    }
  }

  const startName = allTables[0] ?? cleaned[0];
  const endName = allTables[allTables.length - 1] ?? cleaned[cleaned.length - 1];
  const suggestedJoinSql = [
    "SELECT *",
    `FROM "${startName}"`,
    ...joinClauses,
  ].join("\n") + ";";

  return {
    found: true,
    fromTable: startName,
    toTable: endName,
    hops: allSteps.length,
    tables: allTables,
    tableIds: Array.from(new Set(allTableIds)),
    edgeIds: Array.from(new Set(allEdgeIds)),
    steps: allSteps,
    suggestedJoinSql,
  };
}

/**
 * Computes downstream impact (blast radius) of modifying or deleting rows in
 * a target table, distinguishing direct FK dependents, multi-hop dependents,
 * ON DELETE CASCADE propagation chains, and dependent SQL views.
 */
export function analyzeBlastRadius(
  doc: DiagramDocument,
  tableRef: string,
  maxDepth = 5,
): BlastRadiusReport {
  const source = findTableByRef(doc, tableRef);
  if (!source) {
    return {
      sourceTable: tableRef,
      sourceTableId: "",
      maxDepth,
      directDependents: 0,
      totalImpactedTables: 0,
      cascadeImpactedTables: 0,
      impactedViews: [],
      impactedNodes: [],
    };
  }

  const resolvedFks = resolveAllForeignKeys(doc);
  const dependentsByParent = new Map<
    string,
    Array<{
      childId: string;
      childName: string;
      relName: string;
      onDelete: string;
    }>
  >();

  for (const fk of resolvedFks) {
    const list = dependentsByParent.get(fk.refTable.id) ?? [];
    list.push({
      childId: fk.fkTable.id,
      childName: fk.fkTable.name,
      relName: fk.relationship.name,
      onDelete: String(fk.relationship.deleteConstraint || "No action"),
    });
    dependentsByParent.set(fk.refTable.id, list);
  }

  const impactedNodes: BlastRadiusNode[] = [];
  const visited = new Set<string>([source.id]);
  const queue: Array<{
    tableId: string;
    tableName: string;
    depth: number;
    cascadeSoFar: boolean;
  }> = [
    {
      tableId: source.id,
      tableName: source.name,
      depth: 0,
      cascadeSoFar: true,
    },
  ];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.depth >= maxDepth) continue;

    for (const dep of dependentsByParent.get(curr.tableId) ?? []) {
      if (visited.has(dep.childId)) continue;
      visited.add(dep.childId);
      const isCascade =
        curr.cascadeSoFar && dep.onDelete.toLowerCase() === "cascade";
      impactedNodes.push({
        tableId: dep.childId,
        table: dep.childName,
        depth: curr.depth + 1,
        viaRelationship: dep.relName,
        viaParent: curr.tableName,
        onDelete: dep.onDelete,
        isCascadePath: isCascade,
      });
      queue.push({
        tableId: dep.childId,
        tableName: dep.childName,
        depth: curr.depth + 1,
        cascadeSoFar: isCascade,
      });
    }
  }

  const impactedTableIdSet = new Set([
    source.id,
    ...impactedNodes.map((n) => n.tableId),
  ]);
  const impactedViews = (doc.views ?? [])
    .filter(
      (v) =>
        (v.baseTableId && impactedTableIdSet.has(v.baseTableId)) ||
        (v.joins ?? []).some(
          (j) => j.tableId && impactedTableIdSet.has(j.tableId),
        ),
    )
    .map((v) => v.name);

  return {
    sourceTable: source.name,
    sourceTableId: source.id,
    maxDepth,
    directDependents: impactedNodes.filter((n) => n.depth === 1).length,
    totalImpactedTables: impactedNodes.length,
    cascadeImpactedTables: impactedNodes.filter((n) => n.isCascadePath).length,
    impactedViews,
    impactedNodes,
  };
}

/**
 * Dynamic multi-facet search across the ERD graph with 1-hop neighborhood
 * expansion for live graph visualization and filtering.
 */
export function dynamicGraphSearch(
  doc: DiagramDocument,
  rawQuery: string,
): DynamicGraphSearchResult {
  const query = rawQuery.trim();
  if (!query) {
    return {
      query: "",
      matchCount: 0,
      matches: [],
      matchedTableIds: [],
      neighborTableIds: [],
      matchingEdgeIds: [],
    };
  }

  const needle = query.toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);
  const scoreText = (text: string): number => {
    const lower = text.toLowerCase();
    if (lower === needle) return 100;
    if (lower.startsWith(needle)) return 80;
    if (lower.includes(needle)) return 60;
    if (tokens.length > 1 && tokens.every((tok) => lower.includes(tok))) {
      return 50;
    }
    return 0;
  };

  const matches: DynamicSearchMatch[] = [];
  const matchedTableIds = new Set<string>();
  const matchingEdgeIds = new Set<string>();

  for (const table of doc.tables) {
    const nameScore = Math.max(
      scoreText(table.name),
      table.schema ? scoreText(`${table.schema}.${table.name}`) : 0,
      table.comment ? Math.floor(scoreText(table.comment) * 0.7) : 0,
    );
    if (nameScore > 0) {
      matchedTableIds.add(table.id);
      matches.push({
        kind: "table",
        id: table.id,
        name: table.schema ? `${table.schema}.${table.name}` : table.name,
        tableId: table.id,
        tableName: table.name,
        score: nameScore,
        detail: `${table.fields.length} columns`,
      });
    }

    for (const col of table.fields) {
      const colScore = Math.max(
        scoreText(col.name),
        Math.floor(scoreText(col.type) * 0.75),
        col.comment ? Math.floor(scoreText(col.comment) * 0.65) : 0,
      );
      if (colScore > 0) {
        matchedTableIds.add(table.id);
        matches.push({
          kind: "column",
          id: col.id,
          name: `${table.name}.${col.name}`,
          tableId: table.id,
          tableName: table.name,
          score: colScore,
          detail: `${col.type}${col.size ? `(${col.size})` : ""}${col.primary ? " PK" : ""}`,
        });
      }
    }
  }

  for (const fk of resolveAllForeignKeys(doc)) {
    const relScore = Math.max(
      scoreText(fk.relationship.name),
      scoreText(`${fk.fkTable.name} ${fk.refTable.name}`),
    );
    if (relScore > 0) {
      matchingEdgeIds.add(fk.relationship.id);
      matchedTableIds.add(fk.fkTable.id);
      matchedTableIds.add(fk.refTable.id);
      matches.push({
        kind: "relationship",
        id: fk.relationship.id,
        name: fk.relationship.name,
        tableId: fk.fkTable.id,
        tableName: fk.fkTable.name,
        score: relScore,
        detail: `${fk.fkTable.name}(${fk.fkColumns.join(", ")}) -> ${fk.refTable.name}(${fk.refColumns.join(", ")})`,
      });
    }
  }

  for (const v of doc.views ?? []) {
    const s = scoreText(v.name);
    if (s > 0) {
      if (v.baseTableId) matchedTableIds.add(v.baseTableId);
      matches.push({
        kind: "view",
        id: v.id,
        name: v.name,
        score: s,
        detail: v.materialized ? "MATERIALIZED VIEW" : "SQL VIEW",
      });
    }
  }

  for (const e of doc.enums ?? []) {
    const s = Math.max(
      scoreText(e.name),
      ...e.values.map((val) => Math.floor(scoreText(val) * 0.8)),
    );
    if (s > 0) {
      matches.push({
        kind: "enum",
        id: e.id || e.name,
        name: e.name,
        score: s,
        detail: `ENUM (${e.values.join(", ")})`,
      });
    }
  }

  for (const a of doc.areas ?? []) {
    const s = scoreText(a.name);
    if (s > 0) {
      matches.push({
        kind: "area",
        id: a.id,
        name: a.name,
        score: s,
        detail: "Subject Area",
      });
    }
  }

  // Compute 1-hop neighbors for matched tables
  const neighborTableIds = new Set<string>();
  for (const fk of resolveAllForeignKeys(doc)) {
    const startHit = matchedTableIds.has(fk.fkTable.id);
    const endHit = matchedTableIds.has(fk.refTable.id);
    if (startHit && !endHit) {
      neighborTableIds.add(fk.refTable.id);
      matchingEdgeIds.add(fk.relationship.id);
    } else if (endHit && !startHit) {
      neighborTableIds.add(fk.fkTable.id);
      matchingEdgeIds.add(fk.relationship.id);
    } else if (startHit && endHit) {
      matchingEdgeIds.add(fk.relationship.id);
    }
  }

  matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return {
    query,
    matchCount: matches.length,
    matches: matches.slice(0, 50),
    matchedTableIds: Array.from(matchedTableIds),
    neighborTableIds: Array.from(neighborTableIds),
    matchingEdgeIds: Array.from(matchingEdgeIds),
  };
}
