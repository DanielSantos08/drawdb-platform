import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dropdown, Select, Spin, Tag, Toast, Tooltip } from "@douyinfe/semi-ui";
import { IconRefresh, IconSidebar } from "@douyinfe/semi-icons";
import { useAreas, useDiagram, useLayout, useSelect } from "../../hooks";
import { ObjectType } from "../../data/constants";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import {
  computePkFkCorrespondences,
  getForeignKeyFieldKeySet,
} from "../utils/pkFkTrace";
import GraphInspectorPanel from "./graph/GraphInspectorPanel";
import {
  GRAPH_EXPORT_FORMATS,
  GROUP_PALETTE,
  ROLE_COLORS,
  buildStandaloneGraphSvg,
  computeGraphLayout,
  getNeighborhood,
} from "./graph/graphLayouts";

export default function GraphWorkspaceCanvas() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const { tables, relationships, database } = useDiagram();
  const { areas } = useAreas();
  const { layout, setLayout } = useLayout();
  const { selectedElement } = useSelect();

  const canvasViewMode = platform?.canvasViewMode || "erd";
  const apiClient = platform?.apiClient;
  const activeDiagramId = platform?.activeDiagramId;
  const openCodeExport = platform?.openCodeExport;
  const highlightedFieldRef = platform?.highlightedFieldRef;
  const setHighlightedFieldRef = platform?.setHighlightedFieldRef;
  const toggleHighlightedField = platform?.toggleHighlightedField;

  const svgRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [exportingGraph, setExportingGraph] = useState(false);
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
  const [joinTables, setJoinTables] = useState(["", ""]);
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
        setJoinTables((prev) => {
          const valid = prev.filter(Boolean);
          if (valid.length >= 2) return prev;
          return [data.nodes[0].name, data.nodes[data.nodes.length - 1].name];
        });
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

  // Compute cluster group key per node when grouping is active
  const groupKeyByNodeId = useMemo(() => {
    if (groupBy === "none" || !topology?.nodes?.length) return null;
    const map = new Map();
    topology.nodes.forEach((node) => {
      if (groupBy === "role") {
        map.set(node.id, node.role.toUpperCase());
      } else if (groupBy === "schema") {
        map.set(node.id, node.schema || "public");
      } else if (groupBy === "component") {
        const comp = (topology?.connectedComponents || []).find((c) =>
          c.tables.includes(node.name),
        );
        map.set(node.id, comp ? `Component #${comp.componentId}` : "Isolated");
      } else if (groupBy === "area") {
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
          if (hit) {
            map.set(node.id, hit.name);
            return;
          }
        }
        map.set(node.id, pt("graph.ungrouped"));
      } else {
        map.set(node.id, "All");
      }
    });
    return map;
  }, [groupBy, topology, tableById, areas, pt]);

  // Recompute positions when topology, layoutMode, nodeRenderMode, or groupBy changes
  useEffect(() => {
    if (!topology?.nodes) return;
    const computed = computeGraphLayout(
      topology.nodes,
      topology.edges || [],
      layoutMode,
      nodeRenderMode === "tables",
      groupKeyByNodeId,
    );
    setNodePositions(computed);
  }, [topology, layoutMode, nodeRenderMode, groupKeyByNodeId]);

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
    const selected = joinTables.filter(Boolean);
    if (!apiClient || !activeDiagramId || selected.length < 2) return;
    try {
      const res = await apiClient.findDiagramTablePath(
        activeDiagramId,
        selected.length === 2 ? selected[0] : selected,
        selected.length === 2 ? selected[1] : undefined,
      );
      setPathResult(res);
    } catch (err) {
      Toast.error(err.message || pt("graph.pathError"));
    }
  }, [apiClient, activeDiagramId, joinTables, pt]);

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

  const hiddenTableIds = useMemo(() => {
    const hiddenAreas = new Set(
      (areas || []).filter((a) => a.hidden).map((a) => a.id),
    );
    const set = new Set();
    (tables || []).forEach((t) => {
      if (t.hidden || (t.areaId && hiddenAreas.has(t.areaId))) {
        set.add(String(t.id));
      }
    });
    return set;
  }, [tables, areas]);

  // Sync table selection from left SidePanel into Graph mode
  useEffect(() => {
    if (canvasViewMode !== "graph") return;
    if (
      selectedElement?.element === ObjectType.TABLE &&
      selectedElement?.id != null
    ) {
      const targetId = String(selectedElement.id);
      if (!hiddenTableIds.has(targetId)) {
        const match = (topology?.nodes || []).find(
          (n) => String(n.id) === targetId,
        );
        if (match) setSelectedNodeId(match.id);
      }
    }
  }, [canvasViewMode, selectedElement, hiddenTableIds, topology]);

  const visibleNodes = useMemo(() => {
    const all = (topology?.nodes || []).filter(
      (n) => !hiddenTableIds.has(String(n.id)),
    );
    if (!isolation) return all;
    return all.filter((n) => isolation.nodeIds.has(n.id));
  }, [topology, isolation, hiddenTableIds]);

  const visibleNodeIdSet = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes],
  );

  const visibleEdges = useMemo(() => {
    const all = topology?.edges || [];
    return all.filter(
      (e) =>
        visibleNodeIdSet.has(e.fromTableId) &&
        visibleNodeIdSet.has(e.toTableId),
    );
  }, [topology, visibleNodeIdSet]);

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
      Math.max(0.15, Math.min(availW / graphW, availH / graphH)),
    );
    const x = availW / 2 - ((minX + maxX) / 2) * zoom;
    const y = availH / 2 + 28 - ((minY + maxY) / 2) * zoom;
    setViewport({ x, y, zoom });
  }, [visibleNodes, nodePositions, nodeRenderMode, inspectorOpen]);

  // Auto-fit graph whenever layout, render mode, groupBy, isolation, hidden tables, or topology changes
  const autoFitKey = `${topology?.nodeCount ?? 0}:${visibleNodes.length}:${layoutMode}:${nodeRenderMode}:${groupBy}:${isolation?.centerId ?? ""}:${isolation?.mode ?? ""}`;
  useEffect(() => {
    if (canvasViewMode !== "graph" || nodePositions.size === 0)
      return undefined;
    const raf = requestAnimationFrame(() => {
      fitToView();
    });
    return () => cancelAnimationFrame(raf);
  }, [canvasViewMode, autoFitKey, nodePositions.size, fitToView]);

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
    setExportingGraph(true);
    try {
      const built = buildStandaloneGraphSvg(svgRef.current, {
        visibleNodes,
        nodePositions,
        clusters,
        isTableCards: nodeRenderMode === "tables",
      });
      if (!built) return;
      const blob = new Blob([built.xml], {
        type: "image/svg+xml;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "schema-graph.svg";
      a.click();
      URL.revokeObjectURL(url);
      Toast.success(pt("export.success", { format: "SVG" }));
    } catch (err) {
      Toast.error(err.message || pt("export.error", { format: "SVG" }));
    } finally {
      setExportingGraph(false);
    }
  };

  const handleExportGraphPng = () => {
    if (!svgRef.current) return;
    setExportingGraph(true);
    const toastId = Toast.info({
      content: pt("export.generating", { format: "PNG" }),
      duration: 0,
    });
    try {
      const built = buildStandaloneGraphSvg(svgRef.current, {
        visibleNodes,
        nodePositions,
        clusters,
        isTableCards: nodeRenderMode === "tables",
      });
      if (!built) {
        Toast.close(toastId);
        setExportingGraph(false);
        return;
      }
      const scale = Math.min(
        2,
        Math.max(1, 3200 / Math.max(built.width, built.height)),
      );
      const svgBlob = new Blob([built.xml], {
        type: "image/svg+xml;charset=utf-8",
      });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(built.width * scale);
          canvas.height = Math.round(built.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, built.width, built.height);
          URL.revokeObjectURL(url);
          canvas.toBlob((pngBlob) => {
            Toast.close(toastId);
            setExportingGraph(false);
            if (!pngBlob) {
              Toast.error(pt("export.error", { format: "PNG" }));
              return;
            }
            const pngUrl = URL.createObjectURL(pngBlob);
            const a = document.createElement("a");
            a.href = pngUrl;
            a.download = "schema-graph.png";
            a.click();
            URL.revokeObjectURL(pngUrl);
            Toast.success(pt("export.success", { format: "PNG" }));
          }, "image/png");
        } catch (err) {
          URL.revokeObjectURL(url);
          Toast.close(toastId);
          setExportingGraph(false);
          Toast.error(err.message || pt("export.error", { format: "PNG" }));
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        Toast.close(toastId);
        setExportingGraph(false);
        Toast.error(pt("export.error", { format: "PNG" }));
      };
      img.src = url;
    } catch (err) {
      Toast.close(toastId);
      setExportingGraph(false);
      Toast.error(err.message || pt("export.error", { format: "PNG" }));
    }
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
      className="absolute inset-0 z-30 ddb-graph-canvas-bg select-none overflow-hidden"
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
                    <i className="fa-solid fa-vector-square text-xs opacity-75" />
                    <span>{pt("graph.exportSvg")}</span>
                  </span>
                </Dropdown.Item>
                <Dropdown.Item onClick={handleExportGraphPng}>
                  <span className="flex items-center gap-2">
                    <i className="fa-solid fa-image text-xs opacity-75" />
                    <span>{pt("graph.exportPng")}</span>
                  </span>
                </Dropdown.Item>
              </Dropdown.Menu>
            }
          >
            <button
              type="button"
              className="ddb-icon-btn"
              disabled={exportingGraph}
              aria-busy={exportingGraph}
            >
              {exportingGraph ? (
                <Spin size="small" />
              ) : (
                <i className="fa-solid fa-file-export text-xs" />
              )}
              <span>{pt("graph.exportBtn")}</span>
            </button>
          </Dropdown>

          <Tooltip
            content={
              !layout.sidebar && !layout.header && !inspectorOpen
                ? pt("header.exitFocusMode")
                : pt("header.focusMode")
            }
          >
            <button
              type="button"
              className="ddb-icon-btn"
              data-active={!layout.sidebar && !layout.header && !inspectorOpen}
              onClick={() => {
                const isFull =
                  !layout.sidebar && !layout.header && !inspectorOpen;
                setLayout((prev) => ({
                  ...prev,
                  sidebar: isFull,
                  header: isFull,
                }));
                setInspectorOpen(isFull);
                if (!isFull && platform?.setAiPanelOpen) {
                  platform.setAiPanelOpen(false);
                }
              }}
              aria-label={
                !layout.sidebar && !layout.header && !inspectorOpen
                  ? pt("header.exitFocusMode")
                  : pt("header.focusMode")
              }
            >
              <i
                className={`fa-solid ${
                  !layout.sidebar && !layout.header && !inspectorOpen
                    ? "fa-compress"
                    : "fa-maximize"
                } text-xs`}
              />
            </button>
          </Tooltip>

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

      {/* Main Interactive SVG Canvas (direct full-bleed container, never wrapped in Spin) */}
      <div className="absolute inset-0">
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
            width="100%"
            height="100%"
            className="block w-full h-full cursor-grab active:cursor-grabbing"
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
                            <rect
                              x={1.5}
                              y={0}
                              width={cardW - 3}
                              height={20}
                              rx={4}
                              fill={
                                isColMatched
                                  ? "rgba(124, 58, 237, 0.22)"
                                  : "transparent"
                              }
                            />
                            {isColMatched && (
                              <rect
                                x={1.5}
                                y={2}
                                width={3}
                                height={16}
                                rx={1.5}
                                fill="#7c3aed"
                              />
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
        {loading && (
          <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
            <Spin size="large" />
          </div>
        )}
      </div>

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
        <GraphInspectorPanel
          topology={topology}
          inspectorTab={inspectorTab}
          setInspectorTab={setInspectorTab}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          searchResult={searchResult}
          tableOptions={tableOptions}
          joinTables={joinTables}
          setJoinTables={setJoinTables}
          pathResult={pathResult}
          onFindPath={handleFindPath}
          blastTable={blastTable}
          setBlastTable={setBlastTable}
          blastResult={blastResult}
          onAnalyzeBlast={handleAnalyzeBlast}
          onSelectNode={setSelectedNodeId}
          onClose={() => setInspectorOpen(false)}
        />
      )}
    </div>
  );
}
