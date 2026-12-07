import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Input,
  Modal,
  Select,
  Spin,
  TabPane,
  Tabs,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import {
  IconCopy,
  IconDownload,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { copyTextToClipboard } from "../utils/clipboard";

const ROLE_COLORS = {
  hub: "#7c3aed",
  bridge: "#0891b2",
  root: "#2563eb",
  leaf: "#059669",
  isolated: "#94a3b8",
  normal: "#475569",
};

const EXPORT_FORMATS = [
  { id: "graphml", label: "GraphML 1.0 (Gephi/Cytoscape)", ext: "graphml" },
  { id: "graphql", label: "GraphQL SDL", ext: "graphql" },
  { id: "pgq", label: "ISO SQL:2023 SQL/PGQ", ext: "pgq.sql" },
  { id: "prisma", label: "Prisma ORM", ext: "prisma" },
  { id: "drizzle", label: "Drizzle TypeScript", ext: "drizzle.ts" },
  { id: "sqlalchemy", label: "SQLAlchemy 2.0", ext: "sqlalchemy.py" },
  { id: "django", label: "Django Models", ext: "django.py" },
  { id: "mermaid", label: "Mermaid ERD", ext: "mmd" },
];

function computeCircularLayout(nodes) {
  const count = nodes.length;
  if (count === 0) return new Map();

  // Place hubs near center, others on outer concentric ring
  const sorted = [...nodes].sort((a, b) => b.totalDegree - a.totalDegree);
  const cx = 420;
  const cy = 260;
  const pos = new Map();

  if (count === 1) {
    pos.set(sorted[0].id, { x: cx, y: cy });
    return pos;
  }

  const innerCount = count >= 6 ? Math.min(3, Math.ceil(count / 4)) : 0;
  const inner = sorted.slice(0, innerCount);
  const outer = sorted.slice(innerCount);

  inner.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / inner.length - Math.PI / 2;
    const r = inner.length === 1 ? 0 : 92;
    pos.set(n.id, {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    });
  });

  const outerRx = Math.min(340, 170 + outer.length * 14);
  const outerRy = Math.min(205, 130 + outer.length * 8);
  outer.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / outer.length - Math.PI / 2;
    pos.set(n.id, {
      x: cx + outerRx * Math.cos(angle),
      y: cy + outerRy * Math.sin(angle),
    });
  });

  return pos;
}

export default function GraphExplorerModal({ visible, onClose }) {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const apiClient = platform?.apiClient;
  const activeDiagramId = platform?.activeDiagramId;

  const [loading, setLoading] = useState(false);
  const [topology, setTopology] = useState(null);
  const [activeTab, setActiveTab] = useState("explore");

  // Dynamic search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState(null);

  // Shortest path state
  const [fromTable, setFromTable] = useState("");
  const [toTable, setToTable] = useState("");
  const [pathResult, setPathResult] = useState(null);

  // Blast radius state
  const [blastTable, setBlastTable] = useState("");
  const [blastResult, setBlastResult] = useState(null);

  // Quick export state
  const [exportFormat, setExportFormat] = useState("graphml");
  const [exportCode, setExportCode] = useState("");
  const [exportLoading, setExportLoading] = useState(false);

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
    if (visible) {
      loadTopology();
    }
  }, [visible, loadTopology]);

  // Debounced dynamic search
  useEffect(() => {
    if (!visible || !apiClient || !activeDiagramId) return;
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
  }, [visible, apiClient, activeDiagramId, searchQuery]);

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

  const loadExportPreview = useCallback(
    async (fmt) => {
      if (!apiClient || !activeDiagramId) return;
      setExportLoading(true);
      try {
        const res = await apiClient.exportDiagramFormat(activeDiagramId, fmt);
        setExportCode(res?.output || "");
      } catch (err) {
        Toast.error(err.message || pt("graph.exportError"));
        setExportCode("");
      } finally {
        setExportLoading(false);
      }
    },
    [apiClient, activeDiagramId, pt],
  );

  useEffect(() => {
    if (visible && activeTab === "export") {
      loadExportPreview(exportFormat);
    }
  }, [visible, activeTab, exportFormat, loadExportPreview]);

  const positions = useMemo(
    () => computeCircularLayout(topology?.nodes || []),
    [topology],
  );

  const tableOptions = useMemo(
    () =>
      (topology?.nodes || []).map((n) => ({
        value: n.name,
        label: `${n.name} (${n.role})`,
      })),
    [topology],
  );

  const highlightedNodes = useMemo(() => {
    const primary = new Set();
    const secondary = new Set();
    const danger = new Set();

    if (searchResult?.matchedTableIds?.length) {
      searchResult.matchedTableIds.forEach((id) => primary.add(id));
      (searchResult.neighborTableIds || []).forEach((id) => secondary.add(id));
    }
    if (activeTab === "path" && pathResult?.found) {
      (pathResult.tableIds || []).forEach((id) => primary.add(id));
    }
    if (activeTab === "blast" && blastResult) {
      primary.add(blastResult.sourceTableId);
      (blastResult.impactedNodes || []).forEach((n) => {
        if (n.isCascadePath) danger.add(n.tableId);
        else secondary.add(n.tableId);
      });
    }
    return { primary, secondary, danger };
  }, [searchResult, activeTab, pathResult, blastResult]);

  const highlightedEdges = useMemo(() => {
    const active = new Set();
    if (activeTab === "path" && pathResult?.found) {
      (pathResult.edgeIds || []).forEach((id) => active.add(id));
    } else if (searchResult?.matchingEdgeIds?.length) {
      searchResult.matchingEdgeIds.forEach((id) => active.add(id));
    }
    return active;
  }, [activeTab, pathResult, searchResult]);

  const hasFilter =
    highlightedNodes.primary.size > 0 ||
    highlightedNodes.secondary.size > 0 ||
    highlightedNodes.danger.size > 0;

  const handleCopy = async (text, label) => {
    const ok = await copyTextToClipboard(text);
    if (ok) Toast.success(pt("common.copied", { label }));
    else Toast.error(pt("common.copyFailed"));
  };

  const handleDownloadExport = () => {
    const meta = EXPORT_FORMATS.find((f) => f.id === exportFormat);
    const ext = meta?.ext || exportFormat;
    const blob = new Blob([exportCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `schema.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      footer={null}
      width={1060}
      title={
        <div className="flex items-center justify-between pr-8">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-diagram-project text-sm" />
            <span>{pt("graph.title")}</span>
            {topology && (
              <Tag color="violet" size="small">
                {topology.nodeCount} {pt("graph.nodes")} · {topology.edgeCount}{" "}
                {pt("graph.edges")}
              </Tag>
            )}
          </div>
          <Button
            size="small"
            type="tertiary"
            icon={<IconRefresh />}
            loading={loading}
            onClick={loadTopology}
          >
            {pt("graph.refresh")}
          </Button>
        </div>
      }
      bodyStyle={{ padding: "12px 20px 20px" }}
    >
      <Spin spinning={loading}>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Interactive SVG Graph Canvas */}
          <div
            className="lg:col-span-7 rounded-lg p-3 flex flex-col gap-2"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
            }}
          >
            <div className="flex items-center gap-2">
              <Input
                prefix={<IconSearch />}
                placeholder={pt("graph.searchPlaceholder")}
                value={searchQuery}
                onChange={setSearchQuery}
                showClear
                size="small"
              />
              {searchResult && (
                <Tag color="blue" size="small" className="shrink-0">
                  {searchResult.matchCount} {pt("graph.matches")}
                </Tag>
              )}
            </div>

            <div
              className="rounded-md overflow-hidden"
              style={{
                backgroundColor: "var(--semi-color-bg-0)",
                border: "1px solid var(--semi-color-border)",
                height: 440,
              }}
            >
              {!topology || topology.nodeCount === 0 ? (
                <div
                  className="h-full flex items-center justify-center text-sm"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("graph.empty")}
                </div>
              ) : (
                <svg
                  viewBox="0 0 840 520"
                  className="w-full h-full select-none"
                >
                  <defs>
                    <marker
                      id="ddb-graph-arrow"
                      viewBox="0 0 10 10"
                      refX="22"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                    <marker
                      id="ddb-graph-arrow-active"
                      viewBox="0 0 10 10"
                      refX="22"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed" />
                    </marker>
                  </defs>

                  {/* Edges */}
                  {(topology.edges || []).map((edge) => {
                    const p1 = positions.get(edge.fromTableId);
                    const p2 = positions.get(edge.toTableId);
                    if (!p1 || !p2) return null;
                    const isActive = highlightedEdges.has(edge.id);
                    const isCascade =
                      String(edge.onDelete || "").toLowerCase() === "cascade";
                    const strokeColor = isActive
                      ? "#7c3aed"
                      : activeTab === "blast" &&
                          isCascade &&
                          highlightedNodes.danger.has(edge.fromTableId)
                        ? "#ef4444"
                        : "#94a3b8";
                    const opacity =
                      hasFilter &&
                      !isActive &&
                      !highlightedNodes.primary.has(edge.fromTableId) &&
                      !highlightedNodes.primary.has(edge.toTableId) &&
                      !highlightedNodes.danger.has(edge.fromTableId)
                        ? 0.2
                        : isActive
                          ? 0.95
                          : 0.65;

                    return (
                      <line
                        key={edge.id}
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={strokeColor}
                        strokeWidth={isActive ? 2.8 : 1.5}
                        strokeDasharray={isCascade ? "5 3" : undefined}
                        opacity={opacity}
                        markerEnd={
                          isActive
                            ? "url(#ddb-graph-arrow-active)"
                            : "url(#ddb-graph-arrow)"
                        }
                      >
                        <title>{`${edge.fromTable} -> ${edge.toTable} (${edge.cardinality}, ON DELETE ${edge.onDelete})`}</title>
                      </line>
                    );
                  })}

                  {/* Nodes */}
                  {(topology.nodes || []).map((node) => {
                    const ptPos = positions.get(node.id);
                    if (!ptPos) return null;
                    const isPrimary = highlightedNodes.primary.has(node.id);
                    const isSecondary = highlightedNodes.secondary.has(node.id);
                    const isDanger = highlightedNodes.danger.has(node.id);
                    const dimmed =
                      hasFilter && !isPrimary && !isSecondary && !isDanger;
                    const radius = Math.min(28, 16 + node.totalDegree * 2);
                    const fillColor = isDanger
                      ? "#ef4444"
                      : isPrimary
                        ? "#7c3aed"
                        : ROLE_COLORS[node.role] || "#475569";

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${ptPos.x}, ${ptPos.y})`}
                        opacity={dimmed ? 0.25 : 1}
                        className="cursor-pointer"
                        onClick={() => {
                          setActiveTab("blast");
                          handleAnalyzeBlast(node.name);
                        }}
                      >
                        {(isPrimary || isSecondary || isDanger) && (
                          <circle
                            r={radius + 6}
                            fill="none"
                            stroke={
                              isDanger
                                ? "#ef4444"
                                : isPrimary
                                  ? "#7c3aed"
                                  : "#3b82f6"
                            }
                            strokeWidth={2.2}
                            strokeDasharray={isSecondary ? "4 3" : undefined}
                          />
                        )}
                        <circle
                          r={radius}
                          fill={fillColor}
                          stroke="var(--semi-color-bg-0)"
                          strokeWidth={2}
                        />
                        <text
                          textAnchor="middle"
                          dy="0.35em"
                          fontSize="10"
                          fontWeight="700"
                          fill="#ffffff"
                        >
                          {node.columnCount}
                        </text>
                        <text
                          textAnchor="middle"
                          y={radius + 14}
                          fontSize="11"
                          fontWeight={isPrimary ? "700" : "500"}
                          fill="var(--semi-color-text-0)"
                        >
                          {node.name}
                        </text>
                        <title>{`${node.name} | role: ${node.role} | in: ${node.inDegree}, out: ${node.outDegree}, cols: ${node.columnCount}`}</title>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            {/* Role Legend */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {Object.entries(ROLE_COLORS).map(([role, color]) => (
                <span
                  key={role}
                  className="inline-flex items-center gap-1"
                  style={{ color: "var(--semi-color-text-1)" }}
                >
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  {role}
                </span>
              ))}
              <span
                className="ml-auto"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("graph.clickHint")}
              </span>
            </div>
          </div>

          {/* Right: Analytics, Path Finder, Blast Radius & Exports */}
          <div className="lg:col-span-5 flex flex-col">
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              size="small"
              type="line"
            >
              <TabPane tab={pt("graph.tabTopology")} itemKey="explore">
                <div className="pt-3 flex flex-col gap-3 text-xs">
                  {topology && (
                    <div className="grid grid-cols-3 gap-2">
                      <div
                        className="p-2.5 rounded-md"
                        style={{
                          backgroundColor: "var(--semi-color-fill-0)",
                          border: "1px solid var(--semi-color-border)",
                        }}
                      >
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
                      <div
                        className="p-2.5 rounded-md"
                        style={{
                          backgroundColor: "var(--semi-color-fill-0)",
                          border: "1px solid var(--semi-color-border)",
                        }}
                      >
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
                      <div
                        className="p-2.5 rounded-md"
                        style={{
                          backgroundColor: "var(--semi-color-fill-0)",
                          border: "1px solid var(--semi-color-border)",
                        }}
                      >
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
                        className="font-semibold mb-1"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.topHubs")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {topology.hubs.slice(0, 6).map((h) => (
                          <Tag
                            key={h.table}
                            color="violet"
                            className="cursor-pointer"
                            onClick={() => {
                              setActiveTab("blast");
                              handleAnalyzeBlast(h.table);
                            }}
                          >
                            {h.table} (deg {h.totalDegree})
                          </Tag>
                        ))}
                      </div>
                    </div>
                  )}

                  {topology?.bridgeTables?.length > 0 && (
                    <div>
                      <div
                        className="font-semibold mb-1"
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
                        className="font-semibold mb-1"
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
                        className="font-semibold mb-1"
                        style={{ color: "var(--semi-color-text-0)" }}
                      >
                        {pt("graph.searchResults")} ({searchResult.matchCount})
                      </div>
                      <div className="max-h-44 overflow-y-auto flex flex-col gap-1">
                        {searchResult.matches.slice(0, 12).map((m) => (
                          <div
                            key={`${m.kind}-${m.id}`}
                            className="flex items-center justify-between px-2 py-1 rounded"
                            style={{
                              backgroundColor: "var(--semi-color-fill-0)",
                              border: "1px solid var(--semi-color-border)",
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
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </TabPane>

              <TabPane tab={pt("graph.tabPath")} itemKey="path">
                <div className="pt-3 flex flex-col gap-2.5 text-xs">
                  <div className="grid grid-cols-2 gap-2">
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
                  </div>
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    onClick={handleFindPath}
                    disabled={!fromTable || !toTable}
                  >
                    {pt("graph.findPathBtn")}
                  </Button>

                  {pathResult && (
                    <div className="flex flex-col gap-2 mt-1">
                      {pathResult.found ? (
                        <>
                          <div className="flex items-center justify-between">
                            <Tag color="green">
                              {pathResult.hops} {pt("graph.hops")}:{" "}
                              {pathResult.tables.join(" → ")}
                            </Tag>
                            <Button
                              size="small"
                              type="tertiary"
                              icon={<IconCopy />}
                              onClick={() =>
                                handleCopy(
                                  pathResult.suggestedJoinSql,
                                  "SQL JOIN",
                                )
                              }
                            >
                              SQL
                            </Button>
                          </div>
                          <pre
                            className="p-2.5 rounded-md font-mono text-[11px] overflow-x-auto max-h-60"
                            style={{
                              backgroundColor: "var(--semi-color-fill-1)",
                              color: "var(--semi-color-text-0)",
                              border: "1px solid var(--semi-color-border)",
                            }}
                          >
                            {pathResult.suggestedJoinSql}
                          </pre>
                        </>
                      ) : (
                        <Tag color="orange">{pt("graph.noPath")}</Tag>
                      )}
                    </div>
                  )}
                </div>
              </TabPane>

              <TabPane tab={pt("graph.tabBlast")} itemKey="blast">
                <div className="pt-3 flex flex-col gap-2.5 text-xs">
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
                        {blastResult.impactedViews.length > 0 && (
                          <Tag color="blue">
                            {blastResult.impactedViews.length} Views
                          </Tag>
                        )}
                      </div>
                      <div className="max-h-60 overflow-y-auto flex flex-col gap-1.5">
                        {blastResult.impactedNodes.map((n) => (
                          <div
                            key={`${n.tableId}-${n.depth}`}
                            className="p-2 rounded-md flex items-center justify-between"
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
                                hop {n.depth} · via {n.viaParent} ({n.onDelete})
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

              <TabPane tab={pt("graph.tabExport")} itemKey="export">
                <div className="pt-3 flex flex-col gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Select
                      size="small"
                      className="flex-1"
                      value={exportFormat}
                      onChange={setExportFormat}
                      optionList={EXPORT_FORMATS.map((f) => ({
                        value: f.id,
                        label: f.label,
                      }))}
                    />
                    <Button
                      size="small"
                      type="tertiary"
                      icon={<IconCopy />}
                      disabled={!exportCode}
                      onClick={() =>
                        handleCopy(exportCode, exportFormat.toUpperCase())
                      }
                    />
                    <Button
                      size="small"
                      type="tertiary"
                      icon={<IconDownload />}
                      disabled={!exportCode}
                      onClick={handleDownloadExport}
                    />
                  </div>
                  <Spin spinning={exportLoading}>
                    <pre
                      className="p-2.5 rounded-md font-mono text-[11px] overflow-auto"
                      style={{
                        backgroundColor: "var(--semi-color-fill-1)",
                        color: "var(--semi-color-text-0)",
                        border: "1px solid var(--semi-color-border)",
                        height: 330,
                      }}
                    >
                      {exportCode || pt("graph.exportEmpty")}
                    </pre>
                  </Spin>
                </div>
              </TabPane>
            </Tabs>
          </div>
        </div>
      </Spin>
    </Modal>
  );
}
