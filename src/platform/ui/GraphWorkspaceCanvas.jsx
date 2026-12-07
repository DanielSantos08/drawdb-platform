import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Dropdown,
  Input,
  Select,
  Spin,
  TabPane,
  Tabs,
  Tag,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import {
  IconClose,
  IconCopy,
  IconRefresh,
  IconSearch,
  IconSidebar,
} from "@douyinfe/semi-icons";
import { useAreas, useDiagram } from "../../hooks";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  computePkFkCorrespondences,
  getForeignKeyFieldKeySet,
} from "../utils/pkFkTrace";

const ROLE_COLORS = {
  hub: "#7c3aed",
  bridge: "#0891b2",
  root: "#2563eb",
  leaf: "#059669",
  isolated: "#64748b",
  normal: "#475569",
};

const GROUP_PALETTE = [
  { bg: "rgba(59, 130, 246, 0.08)", border: "rgba(59, 130, 246, 0.35)" },
  { bg: "rgba(124, 58, 237, 0.08)", border: "rgba(124, 58, 237, 0.35)" },
  { bg: "rgba(16, 185, 129, 0.08)", border: "rgba(16, 185, 129, 0.35)" },
  { bg: "rgba(245, 158, 11, 0.08)", border: "rgba(245, 158, 11, 0.35)" },
  { bg: "rgba(6, 182, 212, 0.08)", border: "rgba(6, 182, 212, 0.35)" },
  { bg: "rgba(236, 72, 153, 0.08)", border: "rgba(236, 72, 153, 0.35)" },
];

const GRAPH_EXPORT_FORMATS = [
  {
    id: "graphml",
    label: "GraphML 1.0 (Gephi / Cytoscape)",
    ext: "graphml",
    icon: "fa-solid fa-diagram-project",
  },
  {
    id: "graphql",
    label: "GraphQL SDL",
    ext: "graphql",
    icon: "fa-solid fa-code",
  },
  {
    id: "pgq",
    label: "ISO SQL:2023 SQL/PGQ",
    ext: "pgq.sql",
    icon: "fa-solid fa-share-nodes",
  },
];

function computeLayout(nodes, edges, mode, isTableCards) {
  const map = new Map();
  const count = nodes.length;
  if (count === 0) return map;

  const spacingX = isTableCards ? 280 : 190;
  const spacingY = isTableCards ? 210 : 140;
  const cx = 560;
  const cy = 340;

  if (mode === "grid") {
    const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
    nodes.forEach((n, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      map.set(n.id, {
        x: 160 + col * spacingX,
        y: 140 + row * spacingY,
      });
    });
    return map;
  }

  if (mode === "circular") {
    const r = Math.max(190, count * (isTableCards ? 48 : 30));
    nodes.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      map.set(n.id, {
        x: cx + r * Math.cos(angle),
        y: cy + r * 0.78 * Math.sin(angle),
      });
    });
    return map;
  }

  if (mode === "hierarchy") {
    // Topological layering by in-degree / dependency depth
    const inDeg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    edges.forEach((e) => {
      if (adj.has(e.toTableId) && inDeg.has(e.fromTableId)) {
        adj.get(e.toTableId).push(e.fromTableId);
        inDeg.set(e.fromTableId, (inDeg.get(e.fromTableId) || 0) + 1);
      }
    });

    const layers = [];
    const visited = new Set();
    let frontier = nodes
      .filter((n) => (inDeg.get(n.id) || 0) === 0)
      .map((n) => n.id);
    if (frontier.length === 0) frontier = [nodes[0].id];

    while (visited.size < count) {
      const layer = frontier.filter((id) => !visited.has(id));
      if (layer.length === 0) {
        const remaining = nodes
          .filter((n) => !visited.has(n.id))
          .map((n) => n.id);
        layers.push(remaining);
        remaining.forEach((id) => visited.add(id));
        break;
      }
      layers.push(layer);
      layer.forEach((id) => visited.add(id));
      const next = [];
      layer.forEach((id) => {
        (adj.get(id) || []).forEach((child) => {
          if (!visited.has(child) && !next.includes(child)) next.push(child);
        });
      });
      frontier = next;
    }

    layers.forEach((layer, rowIdx) => {
      const rowWidth = (layer.length - 1) * spacingX;
      const startX = cx - rowWidth / 2;
      layer.forEach((id, colIdx) => {
        map.set(id, {
          x: startX + colIdx * spacingX,
          y: 120 + rowIdx * spacingY,
        });
      });
    });
    return map;
  }

  // Default: Radial (Hubs in inner ring, others on outer concentric ring)
  const sorted = [...nodes].sort((a, b) => b.totalDegree - a.totalDegree);
  if (count === 1) {
    map.set(sorted[0].id, { x: cx, y: cy });
    return map;
  }
  const innerCount = count >= 5 ? Math.min(3, Math.ceil(count / 4)) : 0;
  const inner = sorted.slice(0, innerCount);
  const outer = sorted.slice(innerCount);

  inner.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / inner.length - Math.PI / 2;
    const r = inner.length === 1 ? 0 : isTableCards ? 155 : 105;
    map.set(n.id, {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    });
  });

  const rx = Math.max(250, outer.length * (isTableCards ? 44 : 28));
  const ry = Math.max(195, outer.length * (isTableCards ? 34 : 22));
  outer.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / outer.length - Math.PI / 2;
    map.set(n.id, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });

  return map;
}

function getNeighborhood(centerId, edges, maxHops) {
  const included = new Set([centerId]);
  let frontier = [centerId];
  for (let hop = 0; hop < maxHops; hop += 1) {
    const next = [];
    frontier.forEach((id) => {
      edges.forEach((e) => {
        if (e.fromTableId === id && !included.has(e.toTableId)) {
          included.add(e.toTableId);
          next.push(e.toTableId);
        } else if (e.toTableId === id && !included.has(e.fromTableId)) {
          included.add(e.fromTableId);
          next.push(e.fromTableId);
        }
      });
    });
    frontier = next;
    if (frontier.length === 0) break;
  }
  return included;
}

export default function GraphWorkspaceCanvas() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const { tables, relationships, database } = useDiagram();
  const { areas } = useAreas();

  const canvasViewMode = platform?.canvasViewMode || "erd";
  const apiClient = platform?.apiClient;
  const activeDiagramId = platform?.activeDiagramId;
  const openCodeExport = platform?.openCodeExport;
  const highlightedFieldRef = platform?.highlightedFieldRef;
  const setHighlightedFieldRef = platform?.setHighlightedFieldRef;
  const toggleHighlightedField = platform?.toggleHighlightedField;

  const svgRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [topology, setTopology] = useState(null);

  // Graph view controls
  const [nodeRenderMode, setNodeRenderMode] = useState("nodes"); // "nodes" | "tables"
  const [layoutMode, setLayoutMode] = useState("radial"); // "radial" | "hierarchy" | "circular" | "grid"
  const [groupBy, setGroupBy] = useState("none"); // "none" | "area" | "schema" | "role" | "component"
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState("explore");

  // Positions, pan, zoom & drag
  const [nodePositions, setNodePositions] = useState(() => new Map());
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef(null);

  // Selection & Isolation
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [isolation, setIsolation] = useState(null); // { centerId, centerName, mode: '1hop'|'2hop'|'component', nodeIds: Set }

  // Search, Path & Blast Radius
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState(null);
  const [fromTable, setFromTable] = useState("");
  const [toTable, setToTable] = useState("");
  const [pathResult, setPathResult] = useState(null);
  const [blastTable, setBlastTable] = useState("");
  const [blastResult, setBlastResult] = useState(null);

  const tableById = useMemo(() => {
    const map = new Map();
    (tables || []).forEach((t) => {
      map.set(t.id, t);
      map.set(t.name.toLowerCase(), t);
    });
    return map;
  }, [tables]);

  const loadTopology = useCallback(async () => {
    if (!apiClient || !activeDiagramId) return;
    setLoading(true);
    try {
      const data = await apiClient.analyzeDiagramGraph(activeDiagramId);
      setTopology(data);
      if (data?.nodes?.length >= 2) {
        setFromTable((prev) => prev || data.nodes[0].name);
        setToTable((prev) => prev || data.nodes[data.nodes.length - 1].name);
      }
      if (data?.nodes?.length >= 1) {
        setBlastTable((prev) => prev || data.nodes[0].name);
      }
    } catch (err) {
      Toast.error(err.message || pt("graph.loadError"));
    } finally {
      setLoading(false);
    }
  }, [apiClient, activeDiagramId, pt]);

  useEffect(() => {
    if (canvasViewMode === "graph") {
      loadTopology();
    }
  }, [canvasViewMode, loadTopology, tables?.length]);

  // Keyboard accessibility: Escape clears isolation, PK/FK trace, and selection
  useEffect(() => {
    if (canvasViewMode !== "graph") return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsolation(null);
        setSelectedNodeId(null);
        setHighlightedFieldRef?.(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canvasViewMode, setHighlightedFieldRef]);

  // Recompute positions when topology, layoutMode, or nodeRenderMode changes
  useEffect(() => {
    if (!topology?.nodes) return;
    const computed = computeLayout(
      topology.nodes,
      topology.edges || [],
      layoutMode,
      nodeRenderMode === "tables",
    );
    setNodePositions(computed);
  }, [topology, layoutMode, nodeRenderMode]);

  // Debounced dynamic search
  useEffect(() => {
    if (canvasViewMode !== "graph" || !apiClient || !activeDiagramId) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResult(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.searchDiagramGraph(
          activeDiagramId,
          trimmed,
        );
        setSearchResult(res);
      } catch {
        setSearchResult(null);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [canvasViewMode, apiClient, activeDiagramId, searchQuery]);

  const handleFindPath = useCallback(async () => {
    if (!apiClient || !activeDiagramId || !fromTable || !toTable) return;
    try {
      const res = await apiClient.findDiagramTablePath(
        activeDiagramId,
        fromTable,
        toTable,
      );
      setPathResult(res);
    } catch (err) {
      Toast.error(err.message || pt("graph.pathError"));
    }
  }, [apiClient, activeDiagramId, fromTable, toTable, pt]);

  const handleAnalyzeBlast = useCallback(
    async (tableName) => {
      const target = tableName || blastTable;
      if (!apiClient || !activeDiagramId || !target) return;
      setBlastTable(target);
      try {
        const res = await apiClient.analyzeDiagramBlastRadius(
          activeDiagramId,
          target,
          5,
        );
        setBlastResult(res);
      } catch (err) {
        Toast.error(err.message || pt("graph.blastError"));
      }
    },
    [apiClient, activeDiagramId, blastTable, pt],
  );

  const visibleNodes = useMemo(() => {
    const all = topology?.nodes || [];
    if (!isolation) return all;
    return all.filter((n) => isolation.nodeIds.has(n.id));
  }, [topology, isolation]);

  const visibleNodeIdSet = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes],
  );

  const visibleEdges = useMemo(() => {
    const all = topology?.edges || [];
    if (!isolation) return all;
    return all.filter(
      (e) =>
        visibleNodeIdSet.has(e.fromTableId) &&
        visibleNodeIdSet.has(e.toTableId),
    );
  }, [topology, isolation, visibleNodeIdSet]);

  // Compute cluster groups (visual hulls)
  const clusters = useMemo(() => {
    if (groupBy === "none" || visibleNodes.length === 0) return [];
    const groups = new Map();

    const getGroupKey = (node) => {
      if (groupBy === "role") return node.role.toUpperCase();
      if (groupBy === "schema") return node.schema || "public";
      if (groupBy === "component") {
        const comp = (topology?.connectedComponents || []).find((c) =>
          c.tables.includes(node.name),
        );
        return comp ? `Component #${comp.componentId}` : "Isolated";
      }
      if (groupBy === "area") {
        const rawTable =
          tableById.get(node.id) || tableById.get(node.name.toLowerCase());
        if (rawTable && areas?.length) {
          const hit = areas.find(
            (a) =>
              rawTable.x >= a.x &&
              rawTable.x <= a.x + a.width &&
              rawTable.y >= a.y &&
              rawTable.y <= a.y + a.height,
          );
          if (hit) return hit.name;
        }
        return pt("graph.ungrouped");
      }
      return "All";
    };

    visibleNodes.forEach((n) => {
      const p = nodePositions.get(n.id);
      if (!p) return;
      const key = getGroupKey(n);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ node: n, pos: p });
    });

    const isCards = nodeRenderMode === "tables";
    const halfW = isCards ? 118 : 54;
    const halfH = isCards ? 86 : 48;
    const pad = 28;

    return Array.from(groups.entries()).map(([label, items], idx) => {
      const minX = Math.min(...items.map((i) => i.pos.x - halfW)) - pad;
      const maxX = Math.max(...items.map((i) => i.pos.x + halfW)) + pad;
      const minY = Math.min(...items.map((i) => i.pos.y - halfH)) - pad - 18;
      const maxY = Math.max(...items.map((i) => i.pos.y + halfH)) + pad;
      const palette = GROUP_PALETTE[idx % GROUP_PALETTE.length];
      return {
        label,
        count: items.length,
        x: minX,
        y: minY,
        width: Math.max(120, maxX - minX),
        height: Math.max(100, maxY - minY),
        ...palette,
      };
    });
  }, [
    groupBy,
    visibleNodes,
    nodePositions,
    topology,
    tableById,
    areas,
    nodeRenderMode,
    pt,
  ]);

  const fkFieldKeys = useMemo(
    () => getForeignKeyFieldKeySet(relationships),
    [relationships],
  );

  const pkFkTrace = useMemo(
    () => computePkFkCorrespondences(relationships, highlightedFieldRef),
    [relationships, highlightedFieldRef],
  );

  const highlightedNodes = useMemo(() => {
    const primary = new Set();
    const secondary = new Set();
    const danger = new Set();

    if (selectedNodeId) primary.add(selectedNodeId);
    if (pkFkTrace.matchedTableIds.size > 0) {
      pkFkTrace.matchedTableIds.forEach((id) => primary.add(id));
    }
    if (searchResult?.matchedTableIds?.length) {
      searchResult.matchedTableIds.forEach((id) => primary.add(id));
      (searchResult.neighborTableIds || []).forEach((id) => secondary.add(id));
    }
    if (inspectorTab === "path" && pathResult?.found) {
      (pathResult.tableIds || []).forEach((id) => primary.add(id));
    }
    if (inspectorTab === "blast" && blastResult) {
      primary.add(blastResult.sourceTableId);
      (blastResult.impactedNodes || []).forEach((n) => {
        if (n.isCascadePath) danger.add(n.tableId);
        else secondary.add(n.tableId);
      });
    }
    return { primary, secondary, danger };
  }, [
    selectedNodeId,
    pkFkTrace,
    searchResult,
    inspectorTab,
    pathResult,
    blastResult,
  ]);

  const highlightedEdges = useMemo(() => {
    const active = new Set();
    if (pkFkTrace.matchedRelationshipIds.size > 0) {
      pkFkTrace.matchedRelationshipIds.forEach((id) => active.add(id));
    }
    if (inspectorTab === "path" && pathResult?.found) {
      (pathResult.edgeIds || []).forEach((id) => active.add(id));
    } else if (searchResult?.matchingEdgeIds?.length) {
      searchResult.matchingEdgeIds.forEach((id) => active.add(id));
    }
    return active;
  }, [pkFkTrace, inspectorTab, pathResult, searchResult]);

  const hasFilter =
    highlightedNodes.primary.size > 0 ||
    highlightedNodes.secondary.size > 0 ||
    highlightedNodes.danger.size > 0;

  const selectedNode = useMemo(
    () => (topology?.nodes || []).find((n) => n.id === selectedNodeId) || null,
    [topology, selectedNodeId],
  );

  // Fit to view helper
  const fitToView = useCallback(() => {
    if (!svgRef.current || visibleNodes.length === 0) {
      setViewport({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const rect = svgRef.current.getBoundingClientRect();
    const pts = visibleNodes
      .map((n) => nodePositions.get(n.id))
      .filter(Boolean);
    if (pts.length === 0) return;

    const pad = nodeRenderMode === "tables" ? 160 : 100;
    const minX = Math.min(...pts.map((p) => p.x)) - pad;
    const maxX = Math.max(...pts.map((p) => p.x)) + pad;
    const minY = Math.min(...pts.map((p) => p.y)) - pad;
    const maxY = Math.max(...pts.map((p) => p.y)) + pad;

    const graphW = Math.max(200, maxX - minX);
    const graphH = Math.max(200, maxY - minY);
    const availW = Math.max(320, rect.width - (inspectorOpen ? 360 : 40));
    const availH = Math.max(280, rect.height - 96);

    const zoom = Math.min(
      1.25,
      Math.max(0.35, Math.min(availW / graphW, availH / graphH)),
    );
    const x = availW / 2 - ((minX + maxX) / 2) * zoom;
    const y = availH / 2 + 32 - ((minY + maxY) / 2) * zoom;
    setViewport({ x, y, zoom });
  }, [visibleNodes, nodePositions, nodeRenderMode, inspectorOpen]);

  // Pointer handlers for smooth node dragging and canvas panning
  const handleCanvasPointerDown = (e) => {
    if (e.button !== 0) return;
    dragRef.current = {
      type: "pan",
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: viewport.x,
      origY: viewport.y,
      moved: false,
    };
  };

  const handleNodePointerDown = (e, node) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pos = nodePositions.get(node.id) || { x: 0, y: 0 };
    dragRef.current = {
      type: "node",
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    if (drag.type === "pan") {
      setViewport((prev) => ({
        ...prev,
        x: drag.origX + dx,
        y: drag.origY + dy,
      }));
    } else if (drag.type === "node") {
      setNodePositions((prev) => {
        const next = new Map(prev);
        next.set(drag.nodeId, {
          x: drag.origX + dx / viewport.zoom,
          y: drag.origY + dy / viewport.zoom,
        });
        return next;
      });
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (drag && drag.type === "pan" && !drag.moved) {
      setSelectedNodeId(null);
      setHighlightedFieldRef?.(null);
    }
    dragRef.current = null;
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    setViewport((prev) => {
      const nextZoom = Math.min(2.2, Math.max(0.25, prev.zoom * factor));
      return { ...prev, zoom: nextZoom };
    });
  };

  const handleIsolate = (mode) => {
    if (!selectedNode || !topology) return;
    let ids;
    if (mode === "1hop") {
      ids = getNeighborhood(selectedNode.id, topology.edges || [], 1);
    } else if (mode === "2hop") {
      ids = getNeighborhood(selectedNode.id, topology.edges || [], 2);
    } else {
      const comp = (topology.connectedComponents || []).find((c) =>
        c.tables.includes(selectedNode.name),
      );
      ids = new Set(
        (topology.nodes || [])
          .filter((n) =>
            comp ? comp.tables.includes(n.name) : n.id === selectedNode.id,
          )
          .map((n) => n.id),
      );
    }
    setIsolation({
      centerId: selectedNode.id,
      centerName: selectedNode.name,
      mode,
      nodeIds: ids,
    });
  };

  const handleExportGraphSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const xml = serializer.serializeToString(svgRef.current);
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "schema-graph.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  const tableOptions = useMemo(
    () =>
      (topology?.nodes || []).map((n) => ({
        value: n.name,
        label: `${n.name} (${n.role})`,
      })),
    [topology],
  );

  if (canvasViewMode !== "graph") return null;

  return (
    <div
      className="absolute inset-0 z-15 ddb-graph-canvas-bg select-none overflow-hidden"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* Top Floating Control Bar */}
      <div className="absolute top-3 left-4 right-4 z-25 flex items-center justify-between gap-2 pointer-events-none flex-wrap">
        <div className="ddb-floating-bar pointer-events-auto flex-wrap">
          {/* Node vs Table-Cards render mode */}
          <div
            className="ddb-segmented"
            role="group"
            aria-label={pt("graph.viewMode")}
          >
            <button
              type="button"
              className="ddb-segmented-btn"
              data-active={nodeRenderMode === "nodes"}
              onClick={() => setNodeRenderMode("nodes")}
            >
              <i className="fa-solid fa-circle-nodes text-xs" />
              <span>{pt("graph.modeNodes")}</span>
            </button>
            <button
              type="button"
              className="ddb-segmented-btn"
              data-active={nodeRenderMode === "tables"}
              onClick={() => setNodeRenderMode("tables")}
            >
              <i className="fa-solid fa-table text-xs" />
              <span>{pt("graph.modeTables")}</span>
            </button>
          </div>

          {/* Layout organizer */}
          <Select
            size="small"
            value={layoutMode}
            onChange={setLayoutMode}
            style={{ width: 146 }}
            optionList={[
              { value: "radial", label: pt("graph.layoutRadial") },
              { value: "hierarchy", label: pt("graph.layoutHierarchy") },
              { value: "circular", label: pt("graph.layoutCircular") },
              { value: "grid", label: pt("graph.layoutGrid") },
            ]}
          />

          {/* Cluster / Group By */}
          <Select
            size="small"
            value={groupBy}
            onChange={setGroupBy}
            style={{ width: 152 }}
            optionList={[
              { value: "none", label: pt("graph.groupNone") },
              { value: "area", label: pt("graph.groupArea") },
              { value: "schema", label: pt("graph.groupSchema") },
              { value: "role", label: pt("graph.groupRole") },
              { value: "component", label: pt("graph.groupComponent") },
            ]}
          />

          <Tooltip content={pt("graph.fitView")}>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={fitToView}
              aria-label={pt("graph.fitView")}
            >
              <i className="fa-solid fa-expand" />
            </button>
          </Tooltip>

          <Tooltip content={pt("graph.refresh")}>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={loadTopology}
              aria-label={pt("graph.refresh")}
            >
              <IconRefresh size="small" />
            </button>
          </Tooltip>
        </div>

        {/* Right Graph-Exclusive Actions (Graph Export + Inspector Toggle) */}
        <div className="ddb-floating-bar pointer-events-auto">
          {isolation && (
            <Tag
              color="violet"
              closable
              onClose={() => setIsolation(null)}
              className="mr-1"
            >
              {pt("graph.isolatedBadge", {
                name: isolation.centerName,
                count: isolation.nodeIds.size,
              })}
            </Tag>
          )}

          {highlightedFieldRef && pkFkTrace.matchedColumnKeys.size > 0 && (
            <Tag
              color="blue"
              closable
              onClose={() => setHighlightedFieldRef?.(null)}
              className="mr-1"
            >
              PK/FK: {highlightedFieldRef.tableName}.
              {highlightedFieldRef.fieldName} (
              {pkFkTrace.matchedColumnKeys.size})
            </Tag>
          )}

          {/* Graph-ONLY Export Dropdown */}
          <Dropdown
            trigger="click"
            position="bottomRight"
            render={
              <Dropdown.Menu style={{ minWidth: 230 }}>
                <Dropdown.Title>{pt("graph.exportMenuTitle")}</Dropdown.Title>
                {GRAPH_EXPORT_FORMATS.map((fmt) => (
                  <Dropdown.Item
                    key={fmt.id}
                    onClick={() =>
                      openCodeExport?.({
                        format: fmt.id,
                        title: fmt.label,
                        formatLabel: fmt.label,
                        dialect: database,
                        ext: fmt.ext,
                      })
                    }
                  >
                    <span className="flex items-center justify-between w-full gap-2">
                      <span className="flex items-center gap-2">
                        <i className={`${fmt.icon} text-xs opacity-75`} />
                        <span>{fmt.label}</span>
                      </span>
                      <span className="text-[11px] opacity-60 font-mono">
                        .{fmt.ext}
                      </span>
                    </span>
                  </Dropdown.Item>
                ))}
                <Dropdown.Divider />
                <Dropdown.Item onClick={handleExportGraphSvg}>
                  <span className="flex items-center gap-2">
                    <i className="fa-solid fa-image text-xs opacity-75" />
                    <span>{pt("graph.exportSvg")}</span>
                  </span>
                </Dropdown.Item>
              </Dropdown.Menu>
            }
          >
            <button type="button" className="ddb-icon-btn">
              <i className="fa-solid fa-file-export text-xs" />
              <span>{pt("graph.exportBtn")}</span>
            </button>
          </Dropdown>

          <Tooltip content={pt("graph.toggleInspector")}>
            <button
              type="button"
              className="ddb-icon-btn"
              data-active={inspectorOpen}
              onClick={() => setInspectorOpen((o) => !o)}
              aria-label={pt("graph.toggleInspector")}
            >
              <IconSidebar size="small" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Main Interactive SVG Canvas */}
      <Spin spinning={loading} wrapperClassName="w-full h-full">
        {!topology || topology.nodeCount === 0 ? (
          <div
            className="w-full h-full flex flex-col items-center justify-center gap-2 text-sm"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            <i className="fa-solid fa-diagram-project text-3xl opacity-40" />
            <span>{pt("graph.empty")}</span>
          </div>
        ) : (
          <svg
            ref={svgRef}
            className="w-full h-full cursor-grab active:cursor-grabbing"
            onPointerDown={handleCanvasPointerDown}
            onWheel={handleWheel}
          >
            <defs>
              <marker
                id="ddb-g-arrow"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
              </marker>
              <marker
                id="ddb-g-arrow-active"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed" />
              </marker>
              <marker
                id="ddb-g-arrow-danger"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
              </marker>
            </defs>

            <g
              transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.zoom})`}
            >
              {/* Cluster / Group Containers */}
              {clusters.map((cluster) => (
                <g key={cluster.label}>
                  <rect
                    x={cluster.x}
                    y={cluster.y}
                    width={cluster.width}
                    height={cluster.height}
                    rx={14}
                    fill={cluster.bg}
                    stroke={cluster.border}
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                  />
                  <text
                    x={cluster.x + 12}
                    y={cluster.y + 18}
                    fontSize="11"
                    fontWeight="700"
                    fill="var(--semi-color-text-1)"
                  >
                    {cluster.label} ({cluster.count})
                  </text>
                </g>
              ))}

              {/* Directed FK Edges */}
              {visibleEdges.map((edge) => {
                const p1 = nodePositions.get(edge.fromTableId);
                const p2 = nodePositions.get(edge.toTableId);
                if (!p1 || !p2) return null;

                const isActive = highlightedEdges.has(edge.id);
                const isCascade =
                  String(edge.onDelete || "").toLowerCase() === "cascade";
                const isDanger =
                  inspectorTab === "blast" &&
                  isCascade &&
                  highlightedNodes.danger.has(edge.fromTableId);

                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const dist = Math.hypot(dx, dy) || 1;
                const offsetEnd = nodeRenderMode === "tables" ? 72 : 30;
                const x2 = p2.x - (dx / dist) * offsetEnd;
                const y2 = p2.y - (dy / dist) * offsetEnd;

                // Subtle curve to prevent overlapping parallel edges
                const mx = (p1.x + x2) / 2 - dy * 0.08;
                const my = (p1.y + y2) / 2 + dx * 0.08;

                const strokeColor = isDanger
                  ? "#ef4444"
                  : isActive
                    ? "#7c3aed"
                    : "#94a3b8";

                const opacity =
                  hasFilter &&
                  !isActive &&
                  !isDanger &&
                  !highlightedNodes.primary.has(edge.fromTableId) &&
                  !highlightedNodes.primary.has(edge.toTableId)
                    ? 0.16
                    : isActive || isDanger
                      ? 0.95
                      : 0.65;

                return (
                  <path
                    key={edge.id}
                    d={`M ${p1.x} ${p1.y} Q ${mx} ${my} ${x2} ${y2}`}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isActive || isDanger ? 2.6 : 1.5}
                    strokeDasharray={isCascade ? "5 3" : undefined}
                    opacity={opacity}
                    markerEnd={
                      isDanger
                        ? "url(#ddb-g-arrow-danger)"
                        : isActive
                          ? "url(#ddb-g-arrow-active)"
                          : "url(#ddb-g-arrow)"
                    }
                  >
                    <title>{`${edge.fromTable} → ${edge.toTable} (${edge.cardinality}, ON DELETE ${edge.onDelete})`}</title>
                  </path>
                );
              })}

              {/* Nodes (Compact Circle Mode OR Table-Cards Mode) */}
              {visibleNodes.map((node) => {
                const pos = nodePositions.get(node.id);
                if (!pos) return null;

                const isSelected = selectedNodeId === node.id;
                const isPrimary = highlightedNodes.primary.has(node.id);
                const isSecondary = highlightedNodes.secondary.has(node.id);
                const isDanger = highlightedNodes.danger.has(node.id);
                const dimmed =
                  hasFilter && !isPrimary && !isSecondary && !isDanger;

                if (nodeRenderMode === "tables") {
                  const rawTable =
                    tableById.get(node.id) ||
                    tableById.get(node.name.toLowerCase());
                  const fields = (rawTable?.fields || []).slice(0, 6);
                  const hiddenCount = Math.max(
                    0,
                    (rawTable?.fields?.length || node.columnCount) -
                      fields.length,
                  );
                  const cardW = 210;
                  const cardH =
                    34 +
                    Math.max(1, fields.length) * 21 +
                    (hiddenCount ? 18 : 6);
                  const headerColor = isDanger
                    ? "#ef4444"
                    : isSelected
                      ? "#7c3aed"
                      : rawTable?.color || ROLE_COLORS[node.role] || "#175e7a";

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${pos.x - cardW / 2}, ${pos.y - cardH / 2})`}
                      opacity={dimmed ? 0.24 : 1}
                      className="cursor-move"
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedNodeId(node.id);
                      }}
                    >
                      <rect
                        width={cardW}
                        height={cardH}
                        rx={10}
                        fill="var(--semi-color-bg-1)"
                        stroke={
                          isDanger
                            ? "#ef4444"
                            : isSelected || isPrimary
                              ? "#7c3aed"
                              : isSecondary
                                ? "#3b82f6"
                                : "var(--semi-color-border)"
                        }
                        strokeWidth={
                          isSelected || isPrimary || isDanger ? 2.2 : 1.2
                        }
                      />
                      <path
                        d={`M 0 10 Q 0 0 10 0 L ${cardW - 10} 0 Q ${cardW} 0 ${cardW} 10 L ${cardW} 28 L 0 28 Z`}
                        fill={headerColor}
                      />
                      <text
                        x={10}
                        y={18}
                        fontSize="11.5"
                        fontWeight="700"
                        fill="#ffffff"
                      >
                        {node.name.length > 22
                          ? `${node.name.slice(0, 21)}…`
                          : node.name}
                      </text>
                      <text
                        x={cardW - 10}
                        y={18}
                        textAnchor="end"
                        fontSize="9.5"
                        fontWeight="600"
                        fill="rgba(255,255,255,0.85)"
                      >
                        {node.role}
                      </text>
                      {fields.map((f, idx) => {
                        const colKey = `${rawTable?.id ?? node.id}::${String(f.id)}`;
                        const isFkOrPk =
                          Boolean(f.primary) || fkFieldKeys.has(colKey);
                        const isColMatched =
                          pkFkTrace.matchedColumnKeys.has(colKey);
                        return (
                          <g
                            key={f.id || f.name}
                            transform={`translate(0, ${30 + idx * 21})`}
                            className={isFkOrPk ? "cursor-pointer" : undefined}
                            onPointerDown={(e) => {
                              if (isFkOrPk) e.stopPropagation();
                            }}
                            onClick={(e) => {
                              if (!isFkOrPk) return;
                              e.stopPropagation();
                              toggleHighlightedField?.({
                                tableId: rawTable?.id ?? node.id,
                                fieldId: f.id,
                                tableName: node.name,
                                fieldName: f.name,
                              });
                            }}
                          >
                            {isColMatched && (
                              <>
                                <rect
                                  x={1.5}
                                  y={0}
                                  width={cardW - 3}
                                  height={20}
                                  rx={4}
                                  fill="rgba(124, 58, 237, 0.22)"
                                />
                                <rect
                                  x={1.5}
                                  y={2}
                                  width={3}
                                  height={16}
                                  rx={1.5}
                                  fill="#7c3aed"
                                />
                              </>
                            )}
                            <text
                              x={10}
                              y={13.5}
                              fontSize="10.5"
                              fontWeight={
                                f.primary || isColMatched ? "700" : "400"
                              }
                              fill={
                                isColMatched
                                  ? "#7c3aed"
                                  : "var(--semi-color-text-0)"
                              }
                            >
                              {f.primary
                                ? "PK "
                                : fkFieldKeys.has(colKey)
                                  ? "FK "
                                  : ""}
                              {f.name.length > 15
                                ? `${f.name.slice(0, 14)}…`
                                : f.name}
                            </text>
                            <text
                              x={cardW - 10}
                              y={13.5}
                              textAnchor="end"
                              fontSize="9.5"
                              fontFamily="ui-monospace, monospace"
                              fill="var(--semi-color-text-2)"
                            >
                              {String(f.type || "").slice(0, 10)}
                            </text>
                          </g>
                        );
                      })}
                      {hiddenCount > 0 && (
                        <text
                          x={cardW / 2}
                          y={cardH - 7}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill="var(--semi-color-text-2)"
                        >
                          +{hiddenCount} {pt("graph.moreCols")}
                        </text>
                      )}
                    </g>
                  );
                }

                // Compact Node Mode
                const radius = Math.min(30, 18 + node.totalDegree * 2);
                const fillColor = isDanger
                  ? "#ef4444"
                  : isSelected || isPrimary
                    ? "#7c3aed"
                    : ROLE_COLORS[node.role] || "#475569";

                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    opacity={dimmed ? 0.22 : 1}
                    className="cursor-move"
                    onPointerDown={(e) => handleNodePointerDown(e, node)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                    }}
                  >
                    {(isSelected || isPrimary || isSecondary || isDanger) && (
                      <circle
                        r={radius + 6}
                        fill="none"
                        stroke={
                          isDanger
                            ? "#ef4444"
                            : isSelected || isPrimary
                              ? "#7c3aed"
                              : "#3b82f6"
                        }
                        strokeWidth={2.2}
                        strokeDasharray={
                          isSecondary && !isPrimary ? "4 3" : undefined
                        }
                      />
                    )}
                    <circle
                      r={radius}
                      fill={fillColor}
                      stroke="var(--semi-color-bg-0)"
                      strokeWidth={2.2}
                    />
                    <text
                      textAnchor="middle"
                      dy="0.35em"
                      fontSize="11"
                      fontWeight="700"
                      fill="#ffffff"
                    >
                      {node.columnCount}
                    </text>
                    <text
                      textAnchor="middle"
                      y={radius + 16}
                      fontSize="11.5"
                      fontWeight={isSelected || isPrimary ? "700" : "500"}
                      fill="var(--semi-color-text-0)"
                    >
                      {node.name}
                    </text>
                    <title>{`${node.name} | role: ${node.role} | in: ${node.inDegree}, out: ${node.outDegree}, cols: ${node.columnCount}`}</title>
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </Spin>

      {/* Bottom-Left Contextual Selection & Isolation Dock */}
      <div className="absolute bottom-4 left-4 z-25 flex items-center gap-2 flex-wrap">
        {/* Zoom controls */}
        <div className="ddb-floating-bar">
          <button
            type="button"
            className="ddb-icon-btn"
            onClick={() =>
              setViewport((v) => ({
                ...v,
                zoom: Math.max(0.25, v.zoom / 1.15),
              }))
            }
            aria-label="Zoom out"
          >
            <i className="fa-solid fa-minus text-xs" />
          </button>
          <span
            className="text-xs font-mono px-1.5"
            style={{ color: "var(--semi-color-text-1)" }}
          >
            {Math.round(viewport.zoom * 100)}%
          </span>
          <button
            type="button"
            className="ddb-icon-btn"
            onClick={() =>
              setViewport((v) => ({
                ...v,
                zoom: Math.min(2.2, v.zoom * 1.15),
              }))
            }
            aria-label="Zoom in"
          >
            <i className="fa-solid fa-plus text-xs" />
          </button>
        </div>

        {/* Selected Node Contextual Action Dock */}
        {selectedNode && (
          <div className="ddb-floating-bar">
            <Tag color="violet" size="small">
              {selectedNode.name}
            </Tag>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={() => handleIsolate("1hop")}
            >
              {pt("graph.isolate1Hop")}
            </button>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={() => handleIsolate("2hop")}
            >
              {pt("graph.isolate2Hop")}
            </button>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={() => handleIsolate("component")}
            >
              {pt("graph.isolateComponent")}
            </button>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={() => {
                setInspectorOpen(true);
                setInspectorTab("blast");
                handleAnalyzeBlast(selectedNode.name);
              }}
            >
              <i className="fa-solid fa-burst text-xs text-amber-500" />
              <span>Blast Radius</span>
            </button>
          </div>
        )}
      </div>

      {/* Right Collapsible Glass Inspector Panel */}
      {inspectorOpen && (
        <aside className="ddb-glass-surface ddb-graph-inspector">
          <div
            className="px-3.5 py-2.5 flex items-center justify-between gap-2"
            style={{ borderBottom: "1px solid var(--semi-color-border)" }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <i className="fa-solid fa-diagram-project text-xs text-[var(--semi-color-primary)]" />
              <span
                className="text-xs font-semibold truncate"
                style={{ color: "var(--semi-color-text-0)" }}
              >
                {pt("graph.inspectorTitle")}
              </span>
              {topology && (
                <Tag color="violet" size="small">
                  {topology.nodeCount}N · {topology.edgeCount}E
                </Tag>
              )}
            </div>
            <button
              type="button"
              className="ddb-icon-btn"
              onClick={() => setInspectorOpen(false)}
              aria-label={pt("common.close")}
            >
              <IconClose size="small" />
            </button>
          </div>

          <div className="p-3 flex flex-col gap-2.5 flex-1 overflow-hidden">
            <Input
              prefix={<IconSearch />}
              placeholder={pt("graph.searchPlaceholder")}
              value={searchQuery}
              onChange={setSearchQuery}
              showClear
              size="small"
            />

            <Tabs
              activeKey={inspectorTab}
              onChange={setInspectorTab}
              size="small"
              type="line"
              className="flex-1 overflow-y-auto"
            >
              <TabPane tab={pt("graph.tabTopology")} itemKey="explore">
                <div className="pt-2.5 flex flex-col gap-3 text-xs">
                  {topology && (
                    <div className="grid grid-cols-3 gap-2">
                      <div className="ddb-metric-card">
                        <div style={{ color: "var(--semi-color-text-2)" }}>
                          {pt("graph.components")}
                        </div>
                        <div
                          className="text-base font-bold"
                          style={{ color: "var(--semi-color-text-0)" }}
                        >
                          {topology.connectedComponents.length}
                        </div>
                      </div>
                      <div className="ddb-metric-card">
                        <div style={{ color: "var(--semi-color-text-2)" }}>
                          {pt("graph.cycles")}
                        </div>
                        <div
                          className="text-base font-bold"
                          style={{
                            color:
                              topology.dependencyCycles.length > 0
                                ? "#ef4444"
                                : "var(--semi-color-text-0)",
                          }}
                        >
                          {topology.dependencyCycles.length}
                        </div>
                      </div>
                      <div className="ddb-metric-card">
                        <div style={{ color: "var(--semi-color-text-2)" }}>
                          {pt("graph.density")}
                        </div>
                        <div
                          className="text-base font-bold"
                          style={{ color: "var(--semi-color-text-0)" }}
                        >
                          {topology.density}
                        </div>
                      </div>
                    </div>
                  )}

                  {topology?.hubs?.length > 0 && (
                    <div>
                      <div
                        className="font-semibold mb-1.5"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.topHubs")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {topology.hubs.slice(0, 8).map((h) => (
                          <Tag
                            key={h.table}
                            color="violet"
                            className="cursor-pointer"
                            onClick={() => {
                              const found = topology.nodes.find(
                                (n) => n.name === h.table,
                              );
                              if (found) setSelectedNodeId(found.id);
                            }}
                          >
                            {h.table} ({h.totalDegree})
                          </Tag>
                        ))}
                      </div>
                    </div>
                  )}

                  {topology?.bridgeTables?.length > 0 && (
                    <div>
                      <div
                        className="font-semibold mb-1.5"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.bridgeTables")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {topology.bridgeTables.map((t) => (
                          <Tag key={t} color="cyan">
                            {t}
                          </Tag>
                        ))}
                      </div>
                    </div>
                  )}

                  {topology?.orphanTables?.length > 0 && (
                    <div>
                      <div
                        className="font-semibold mb-1.5"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.orphanTables")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {topology.orphanTables.map((t) => (
                          <Tag key={t} color="grey">
                            {t}
                          </Tag>
                        ))}
                      </div>
                    </div>
                  )}

                  {searchResult?.matches?.length > 0 && (
                    <div>
                      <div
                        className="font-semibold mb-1.5"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.searchResults")} ({searchResult.matchCount})
                      </div>
                      <div className="flex flex-col gap-1">
                        {searchResult.matches.slice(0, 12).map((m) => (
                          <button
                            key={`${m.kind}-${m.id}`}
                            type="button"
                            className="w-full text-left flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer"
                            style={{
                              backgroundColor: "var(--semi-color-fill-0)",
                              border: "1px solid var(--semi-color-border)",
                            }}
                            onClick={() => {
                              if (m.tableId) setSelectedNodeId(m.tableId);
                            }}
                          >
                            <span
                              className="font-mono truncate"
                              style={{ color: "var(--semi-color-text-0)" }}
                            >
                              {m.name}
                            </span>
                            <Tag size="small" color="blue">
                              {m.kind}
                            </Tag>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </TabPane>

              <TabPane tab={pt("graph.tabPath")} itemKey="path">
                <div className="pt-2.5 flex flex-col gap-2.5 text-xs">
                  <Select
                    size="small"
                    optionList={tableOptions}
                    value={fromTable}
                    onChange={setFromTable}
                    placeholder={pt("graph.fromTable")}
                  />
                  <Select
                    size="small"
                    optionList={tableOptions}
                    value={toTable}
                    onChange={setToTable}
                    placeholder={pt("graph.toTable")}
                  />
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    onClick={handleFindPath}
                    disabled={!fromTable || !toTable}
                  >
                    {pt("graph.findPathBtn")}
                  </Button>

                  {pathResult &&
                    (pathResult.found ? (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <Tag color="green">
                            {pathResult.hops} {pt("graph.hops")}
                          </Tag>
                          <Button
                            size="small"
                            type="tertiary"
                            icon={<IconCopy />}
                            onClick={async () => {
                              const ok = await copyTextToClipboard(
                                pathResult.suggestedJoinSql,
                              );
                              if (ok) {
                                Toast.success(
                                  pt("common.copied", { label: "SQL JOIN" }),
                                );
                              }
                            }}
                          >
                            SQL
                          </Button>
                        </div>
                        <pre className="ddb-code-surface p-2.5 overflow-x-auto max-h-56 m-0">
                          {pathResult.suggestedJoinSql}
                        </pre>
                      </div>
                    ) : (
                      <Tag color="orange">{pt("graph.noPath")}</Tag>
                    ))}
                </div>
              </TabPane>

              <TabPane tab={pt("graph.tabBlast")} itemKey="blast">
                <div className="pt-2.5 flex flex-col gap-2.5 text-xs">
                  <div className="flex gap-2">
                    <Select
                      size="small"
                      className="flex-1"
                      optionList={tableOptions}
                      value={blastTable}
                      onChange={setBlastTable}
                      placeholder={pt("graph.selectTable")}
                    />
                    <Button
                      size="small"
                      theme="solid"
                      type="warning"
                      onClick={() => handleAnalyzeBlast(blastTable)}
                      disabled={!blastTable}
                    >
                      {pt("graph.analyzeBtn")}
                    </Button>
                  </div>

                  {blastResult && (
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        <Tag color="orange">
                          {blastResult.totalImpactedTables}{" "}
                          {pt("graph.impacted")}
                        </Tag>
                        <Tag color="red">
                          {blastResult.cascadeImpactedTables} CASCADE
                        </Tag>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {blastResult.impactedNodes.map((n) => (
                          <div
                            key={`${n.tableId}-${n.depth}`}
                            className="p-2 rounded-lg flex items-center justify-between"
                            style={{
                              backgroundColor: "var(--semi-color-fill-0)",
                              border: "1px solid var(--semi-color-border)",
                            }}
                          >
                            <div>
                              <div
                                className="font-semibold"
                                style={{ color: "var(--semi-color-text-0)" }}
                              >
                                {n.table}
                              </div>
                              <div
                                style={{ color: "var(--semi-color-text-2)" }}
                              >
                                hop {n.depth} · {n.viaParent} ({n.onDelete})
                              </div>
                            </div>
                            {n.isCascadePath && (
                              <Tag color="red" size="small">
                                CASCADE
                              </Tag>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </TabPane>
            </Tabs>
          </div>
        </aside>
      )}
    </div>
  );
}
