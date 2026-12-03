import { useCallback, useEffect, useState } from "react";
import { Button, Empty, SideSheet, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

function sourceTag(source, pt) {
  switch (source) {
    case "mcp":
      return { color: "violet", text: pt("rev.source.mcp") };
    case "ai-assistant":
      return { color: "violet", text: pt("rev.source.ai-assistant") };
    case "github-pull":
      return { color: "green", text: pt("rev.source.github-pull") };
    case "collab-delta":
      return { color: "cyan", text: pt("rev.source.collab-delta") };
    case "import":
      return { color: "amber", text: pt("rev.source.import") };
    case "restore":
      return { color: "orange", text: pt("rev.source.restore") };
    default:
      return { color: "blue", text: pt("rev.source.default") };
  }
}

export default function ChangesHistorySidesheet({ visible, onClose }) {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [changes, setChanges] = useState([]);
  const [loading, setLoading] = useState(false);
  const [restoringId, setRestoringId] = useState(null);

  const diagramId = platform?.activeDiagramId;
  const apiClient = platform?.apiClient;
  const canWrite = platform?.diagramAccess?.canWrite !== false;

  const fetchChanges = useCallback(async () => {
    if (!diagramId || !apiClient || !visible) return;
    setLoading(true);
    try {
      const items = await apiClient.listRevisions(diagramId, 80, "change");
      setChanges(items);
    } catch (err) {
      Toast.error(err.message || pt("chg.loadError"));
    } finally {
      setLoading(false);
    }
  }, [diagramId, apiClient, visible, pt]);

  useEffect(() => {
    if (visible) {
      fetchChanges();
    }
  }, [visible, fetchChanges, platform?.currentRevision]);

  const handleRestore = async (item) => {
    if (!diagramId || !apiClient) return;
    setRestoringId(item.revisionId);
    try {
      const restored = await apiClient.restoreRevision(
        diagramId,
        item.revisionId,
      );
      platform.applyFullServerRecord?.(restored);
      Toast.success(pt("chg.restored"));
      await fetchChanges();
    } catch (err) {
      Toast.error(err.message || pt("chg.restoreError"));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <SideSheet
      title={pt("chg.modalTitle")}
      visible={visible}
      onCancel={onClose}
      width={420}
      style={{ maxWidth: "100vw" }}
    >
      {!diagramId ? (
        <div className="p-6">
          <Empty description={pt("rev.emptyDiagram")} />
        </div>
      ) : (
        <div className="space-y-3 pb-4">
          <p
            className="text-xs leading-relaxed"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {pt("chg.subtitle")}
          </p>

          <div
            className="flex items-center justify-between pb-2"
            style={{ borderBottom: "1px solid var(--semi-color-border)" }}
          >
            <span
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("chg.header", { count: changes.length })}
            </span>
            <Button size="small" type="tertiary" onClick={fetchChanges}>
              {pt("common.refresh")}
            </Button>
          </div>

          {loading && changes.length === 0 ? (
            <div className="flex justify-center py-12">
              <Spin size="large" />
            </div>
          ) : changes.length === 0 ? (
            <div className="py-6">
              <Empty description={pt("chg.empty")} />
            </div>
          ) : (
            <div className="space-y-2.5">
              {changes.map((item, idx) => {
                const badge = sourceTag(item.source, pt);
                const isLatestChange = idx === 0;
                return (
                  <div
                    key={item.revisionId}
                    className="p-3 rounded-lg space-y-1.5"
                    style={{
                      border: "1px solid var(--semi-color-border)",
                      backgroundColor: "var(--semi-color-fill-0)",
                      color: "var(--semi-color-text-0)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Tag color={badge.color} size="small">
                          {badge.text}
                        </Tag>
                        {isLatestChange && (
                          <Tag color="green" size="small">
                            {pt("rev.current")}
                          </Tag>
                        )}
                      </div>
                      {!isLatestChange && canWrite && (
                        <Button
                          size="small"
                          type="secondary"
                          loading={restoringId === item.revisionId}
                          onClick={() => handleRestore(item)}
                        >
                          {pt("rev.restore")}
                        </Button>
                      )}
                    </div>

                    <div className="text-sm font-medium">{item.summary}</div>

                    <div
                      className="flex items-center justify-between text-xs"
                      style={{ color: "var(--semi-color-text-2)" }}
                    >
                      <span>
                        {pt("rev.by", {
                          name: item.actor?.name || pt("common.system"),
                        })}
                      </span>
                      <span>
                        {pt("rev.counts", {
                          tables: item.tableCount,
                          rels: item.relationshipCount,
                        })}
                      </span>
                    </div>

                    <div
                      className="text-[11px]"
                      style={{ color: "var(--semi-color-text-2)" }}
                    >
                      {new Date(item.createdAt).toLocaleString()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </SideSheet>
  );
}
