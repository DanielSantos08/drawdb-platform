import {
  Button,
  Input,
  Select,
  TabPane,
  Tabs,
  Tag,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import {
  IconClose,
  IconCopy,
  IconPlus,
  IconSearch,
} from "@douyinfe/semi-icons";
import { usePlatformI18n } from "../../i18n/platformI18n";
import { copyTextToClipboard } from "../../utils/clipboard";

export default function GraphInspectorPanel({
  topology,
  inspectorTab,
  setInspectorTab,
  searchQuery,
  setSearchQuery,
  searchResult,
  tableOptions,
  joinTables = ["", ""],
  setJoinTables,
  pathResult,
  onFindPath,
  blastTable,
  setBlastTable,
  blastResult,
  onAnalyzeBlast,
  onSelectNode,
  onClose,
}) {
  const { pt } = usePlatformI18n();

  return (
    <aside
      className="ddb-glass-surface ddb-graph-inspector"
      aria-label={pt("graph.inspectorTitle")}
    >
      <div className="ddb-panel-header px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <i className="fa-solid fa-diagram-project text-xs text-[var(--semi-color-primary)]" />
          <span className="text-xs font-semibold truncate ddb-text-primary">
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
          onClick={onClose}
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
                    <div className="ddb-text-muted">
                      {pt("graph.components")}
                    </div>
                    <div className="text-base font-bold ddb-text-primary">
                      {topology.connectedComponents.length}
                    </div>
                  </div>
                  <div className="ddb-metric-card">
                    <div className="ddb-text-muted">{pt("graph.cycles")}</div>
                    <div
                      className={`text-base font-bold ${
                        topology.dependencyCycles.length > 0
                          ? "text-red-500"
                          : "ddb-text-primary"
                      }`}
                    >
                      {topology.dependencyCycles.length}
                    </div>
                  </div>
                  <Tooltip content={pt("graph.densityHint")}>
                    <div className="ddb-metric-card cursor-help">
                      <div className="ddb-text-muted">
                        {pt("graph.density")}
                      </div>
                      <div className="text-base font-bold ddb-text-primary">
                        {topology.density}
                      </div>
                    </div>
                  </Tooltip>
                </div>
              )}

              {topology?.hubs?.length > 0 && (
                <div>
                  <div className="font-semibold mb-1.5 ddb-text-primary">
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
                          if (found) onSelectNode(found.id);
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
                  <div className="font-semibold mb-1.5 ddb-text-primary">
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
                  <div className="font-semibold mb-1.5 ddb-text-primary">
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
                <div aria-live="polite">
                  <div className="font-semibold mb-1.5 ddb-text-primary">
                    {pt("graph.searchResults")} ({searchResult.matchCount})
                  </div>
                  <div className="flex flex-col gap-1">
                    {searchResult.matches.slice(0, 12).map((m) => (
                      <button
                        key={`${m.kind}-${m.id}`}
                        type="button"
                        className="ddb-list-item w-full text-left flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer"
                        onClick={() => {
                          if (m.tableId) onSelectNode(m.tableId);
                        }}
                      >
                        <span className="font-mono truncate ddb-text-primary">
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
            <div className="pt-2.5 flex flex-col gap-2 text-xs">
              {joinTables.map((tbl, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono w-4 text-center ddb-text-muted shrink-0">
                    {idx + 1}.
                  </span>
                  <Select
                    size="small"
                    filter
                    className="flex-1 min-w-0"
                    optionList={tableOptions}
                    value={tbl || undefined}
                    onChange={(val) =>
                      setJoinTables?.((prev) =>
                        prev.map((item, i) => (i === idx ? val : item)),
                      )
                    }
                    placeholder={
                      idx === 0
                        ? pt("graph.fromTable")
                        : idx === joinTables.length - 1
                          ? pt("graph.toTable")
                          : pt("graph.viaTable")
                    }
                  />
                  {joinTables.length > 2 && (
                    <button
                      type="button"
                      className="ddb-icon-btn shrink-0"
                      aria-label={pt("common.remove")}
                      onClick={() =>
                        setJoinTables?.((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                    >
                      <IconClose size="extra-small" />
                    </button>
                  )}
                </div>
              ))}
              <div className="flex items-center gap-2">
                {joinTables.length < 8 && (
                  <Button
                    size="small"
                    type="tertiary"
                    icon={<IconPlus size="small" />}
                    onClick={() => setJoinTables?.((prev) => [...prev, ""])}
                  >
                    {pt("graph.addTableStep")}
                  </Button>
                )}
                <Button
                  size="small"
                  theme="solid"
                  type="primary"
                  className="flex-1"
                  onClick={onFindPath}
                  disabled={joinTables.filter(Boolean).length < 2}
                >
                  {pt("graph.findPathBtn")}
                </Button>
              </div>

              {pathResult &&
                (pathResult.found ? (
                  <div className="flex flex-col gap-2" aria-live="polite">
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
                  onClick={() => onAnalyzeBlast(blastTable)}
                  disabled={!blastTable}
                >
                  {pt("graph.analyzeBtn")}
                </Button>
              </div>

              {blastResult && (
                <div className="flex flex-col gap-2" aria-live="polite">
                  <div className="flex flex-wrap gap-1.5">
                    <Tag color="orange">
                      {blastResult.totalImpactedTables} {pt("graph.impacted")}
                    </Tag>
                    <Tag color="red">
                      {blastResult.cascadeImpactedTables} CASCADE
                    </Tag>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {blastResult.impactedNodes.map((n) => (
                      <div
                        key={`${n.tableId}-${n.depth}`}
                        className="ddb-list-item p-2 rounded-lg flex items-center justify-between"
                      >
                        <div>
                          <div className="font-semibold ddb-text-primary">
                            {n.table}
                          </div>
                          <div className="ddb-text-muted">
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
  );
}
