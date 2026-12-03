import { useCallback, useEffect, useState } from "react";
import { Button, Empty, Input, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function ServerRevisionsPanel() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [summaryInput, setSummaryInput] = useState("");
  const [restoringId, setRestoringId] = useState(null);

  const diagramId = platform?.activeDiagramId;
  const apiClient = platform?.apiClient;
  const latestVersion = platform?.latestVersion ?? 0;
  const canWrite = platform?.diagramAccess?.canWrite !== false;

  const fetchVersions = useCallback(async () => {
    if (!diagramId || !apiClient) return;
    setLoading(true);
    try {
      const items = await apiClient.listRevisions(diagramId, 100, "version");
      setVersions(items);
    } catch (err) {
      Toast.error(err.message || pt("rev.loadError"));
    } finally {
      setLoading(false);
    }
  }, [diagramId, apiClient, pt]);

  useEffect(() => {
    fetchVersions();
  }, [fetchVersions, latestVersion]);

  const handleCreateVersion = async (e) => {
    e?.preventDefault();
    if (!diagramId || !apiClient || !canWrite) return;
    setCreating(true);
    try {
      const res = await apiClient.createVersion(diagramId, summaryInput);
      const nextNum = res?.latestVersion ?? latestVersion + 1;
      platform.setLatestVersion?.(nextNum);
      setSummaryInput("");
      Toast.success(pt("rev.versionCreated", { version: nextNum }));
      await fetchVersions();
    } catch (err) {
      Toast.error(err.message || pt("rev.versionCreateError"));
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (ver) => {
    if (!diagramId || !apiClient) return;
    setRestoringId(ver.revisionId);
    try {
      const restored = await apiClient.restoreRevision(
        diagramId,
        ver.revisionId,
      );
      platform.applyFullServerRecord?.(restored);
      Toast.success(
        pt("rev.restored", { revision: ver.versionNumber ?? ver.revision }),
      );
    } catch (err) {
      Toast.error(err.message || pt("rev.restoreError"));
    } finally {
      setRestoringId(null);
    }
  };

  if (!diagramId) {
    return (
      <div className="p-6">
        <Empty description={pt("rev.emptyDiagram")} />
      </div>
    );
  }

  const nextVersionNumber = latestVersion + 1;

  return (
    <div className="p-4 space-y-4">
      {/* Manual Version Creator */}
      {canWrite && (
        <form
          onSubmit={handleCreateVersion}
          className="p-3 rounded-lg space-y-2.5"
          style={{
            border: "1px solid var(--semi-color-border)",
            backgroundColor: "var(--semi-color-fill-0)",
          }}
        >
          <div
            className="text-xs font-semibold"
            style={{ color: "var(--semi-color-text-0)" }}
          >
            {pt("rev.createTitle")}
          </div>
          <Input
            value={summaryInput}
            onChange={setSummaryInput}
            maxLength={200}
            placeholder={pt("rev.summaryPlaceholder")}
          />
          <Button
            htmlType="submit"
            type="primary"
            theme="solid"
            block
            loading={creating}
          >
            {pt("rev.saveVersionBtn", { version: nextVersionNumber })}
          </Button>
        </form>
      )}

      <div
        className="flex items-center justify-between pb-2"
        style={{ borderBottom: "1px solid var(--semi-color-border)" }}
      >
        <span
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: "var(--semi-color-text-2)" }}
        >
          {pt("rev.header", { count: versions.length })}
        </span>
        <Button size="small" type="tertiary" onClick={fetchVersions}>
          {pt("common.refresh")}
        </Button>
      </div>

      {loading && versions.length === 0 ? (
        <div className="flex justify-center py-10">
          <Spin size="large" />
        </div>
      ) : versions.length === 0 ? (
        <div className="py-6">
          <Empty description={pt("rev.emptyHistory")} />
        </div>
      ) : (
        <div className="space-y-2.5">
          {versions.map((ver) => {
            const num = ver.versionNumber ?? ver.revision;
            const isLatest = num === latestVersion;
            return (
              <div
                key={ver.revisionId}
                className="p-3 rounded-lg space-y-1.5"
                style={{
                  border: "1px solid var(--semi-color-border)",
                  backgroundColor: "var(--semi-color-fill-0)",
                  color: "var(--semi-color-text-0)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-sm">v{num}</span>
                    <Tag color="blue" size="small">
                      {pt("rev.versionBadge")}
                    </Tag>
                    {isLatest && (
                      <Tag color="green" size="small">
                        {pt("rev.current")}
                      </Tag>
                    )}
                  </div>
                  {canWrite && (
                    <Button
                      size="small"
                      type="secondary"
                      loading={restoringId === ver.revisionId}
                      onClick={() => handleRestore(ver)}
                    >
                      {pt("rev.restore")}
                    </Button>
                  )}
                </div>

                <div className="text-sm font-medium">{ver.summary}</div>

                <div
                  className="flex items-center justify-between text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  <span>
                    {pt("rev.by", {
                      name: ver.actor?.name || pt("common.system"),
                    })}
                  </span>
                  <span>
                    {pt("rev.counts", {
                      tables: ver.tableCount,
                      rels: ver.relationshipCount,
                    })}
                  </span>
                </div>

                <div
                  className="text-[11px]"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {new Date(ver.createdAt).toLocaleString()}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
