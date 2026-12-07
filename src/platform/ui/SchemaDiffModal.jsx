import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Modal, Select, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { IconCopy, IconDownload } from "@douyinfe/semi-icons";
import { useDiagram } from "../../hooks";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { copyTextToClipboard } from "../utils/clipboard";

function badgeColorForChange(summaryLine) {
  const s = String(summaryLine || "").toLowerCase();
  if (s.startsWith("drop") || s.includes("removed")) return "red";
  if (s.startsWith("create") || s.startsWith("add")) return "green";
  return "blue";
}

export default function SchemaDiffModal({ visible, onClose, versions }) {
  const platform = usePlatform();
  const { database } = useDiagram();
  const { pt } = usePlatformI18n();

  const apiClient = platform?.apiClient;
  const diagramId = platform?.activeDiagramId;

  const [fromRev, setFromRev] = useState(null);
  const [toRev, setToRev] = useState("current");
  const [loading, setLoading] = useState(false);
  const [diffResult, setDiffResult] = useState(null);

  const versionOptions = useMemo(() => {
    const sorted = [...(versions || [])].sort(
      (a, b) => (b.revision || 0) - (a.revision || 0),
    );
    return sorted.map((v) => ({
      value: v.revision,
      label: `${v.versionNumber ? `v${v.versionNumber}` : `rev ${v.revision}`} — ${v.summary || pt("diff.noSummary")}`,
    }));
  }, [versions, pt]);

  const toOptions = useMemo(
    () => [
      { value: "current", label: pt("diff.currentLive") },
      ...versionOptions,
    ],
    [versionOptions, pt],
  );

  useEffect(() => {
    if (!visible) return;
    if (versionOptions.length > 0) {
      setFromRev(
        (prev) => prev ?? versionOptions[versionOptions.length - 1].value,
      );
    }
    setToRev("current");
  }, [visible, versionOptions]);

  const runDiff = useCallback(async () => {
    if (!apiClient || !diagramId || !fromRev) return;
    setLoading(true);
    try {
      const res = await apiClient.diffDiagramRevisions(
        diagramId,
        fromRev,
        toRev === "current" ? undefined : toRev,
        database,
      );
      setDiffResult(res);
    } catch (err) {
      Toast.error(err.message || pt("diff.error"));
      setDiffResult(null);
    } finally {
      setLoading(false);
    }
  }, [apiClient, diagramId, fromRev, toRev, database, pt]);

  useEffect(() => {
    if (visible && fromRev) {
      runDiff();
    }
  }, [visible, fromRev, toRev, runDiff]);

  const handleCopySql = async () => {
    if (!diffResult?.sql) return;
    const ok = await copyTextToClipboard(diffResult.sql);
    if (ok) Toast.success(pt("common.copied", { label: "Migration SQL" }));
    else Toast.error(pt("common.copyFailed"));
  };

  const handleDownloadSql = () => {
    if (!diffResult?.sql) return;
    const blob = new Blob([diffResult.sql], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `migration-rev${fromRev}-to-${toRev}.sql`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      footer={null}
      width={820}
      centered
      title={
        <div className="flex items-center gap-2.5 pr-6">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[var(--semi-color-primary-light-default)] text-[var(--semi-color-primary)]">
            <i className="fa-solid fa-code-compare text-xs" />
          </span>
          <span className="text-base font-semibold ddb-text-primary">
            {pt("diff.title")}
          </span>
          {diffResult?.dialect && (
            <Tag color="violet" size="small">
              {diffResult.dialect}
            </Tag>
          )}
        </div>
      }
      bodyStyle={{ padding: "12px 20px 20px" }}
    >
      <div className="flex flex-col gap-3">
        {/* Version Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <div className="text-xs font-medium mb-1 ddb-text-secondary">
              {pt("diff.fromLabel")}
            </div>
            <Select
              className="w-full"
              size="small"
              optionList={versionOptions}
              value={fromRev}
              onChange={setFromRev}
              placeholder={pt("diff.selectBaseline")}
            />
          </div>
          <div>
            <div className="text-xs font-medium mb-1 ddb-text-secondary">
              {pt("diff.toLabel")}
            </div>
            <Select
              className="w-full"
              size="small"
              optionList={toOptions}
              value={toRev}
              onChange={setToRev}
            />
          </div>
        </div>

        <Spin spinning={loading}>
          {!diffResult ? (
            <div className="py-10 text-center text-xs ddb-text-muted">
              {versionOptions.length === 0
                ? pt("diff.needVersion")
                : pt("diff.selectHint")}
            </div>
          ) : (
            <div className="flex flex-col gap-3" aria-live="polite">
              {/* Summary operations list */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Tag
                    color={diffResult.changesCount > 0 ? "blue" : "grey"}
                    size="small"
                  >
                    {diffResult.changesCount} {pt("diff.changes")}
                  </Tag>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="small"
                    type="tertiary"
                    icon={<IconCopy />}
                    disabled={!diffResult.sql}
                    onClick={handleCopySql}
                  >
                    {pt("common.copy")}
                  </Button>
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    icon={<IconDownload />}
                    disabled={!diffResult.sql}
                    onClick={handleDownloadSql}
                  >
                    {pt("export.download")}
                  </Button>
                </div>
              </div>

              {diffResult.summary?.length > 0 && (
                <div className="max-h-36 overflow-y-auto flex flex-col gap-1">
                  {diffResult.summary.map((line, idx) => (
                    <div
                      key={`${idx}-${line}`}
                      className="ddb-list-item px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono truncate ddb-text-primary">
                        {line}
                      </span>
                      <Tag color={badgeColorForChange(line)} size="small">
                        {line.split(" ")[0]}
                      </Tag>
                    </div>
                  ))}
                </div>
              )}

              {/* Migration SQL Preview */}
              <pre
                className="ddb-code-surface p-3.5 overflow-auto m-0"
                style={{ height: 300 }}
              >
                {diffResult.sql || pt("diff.noChangesSql")}
              </pre>
            </div>
          )}
        </Spin>
      </div>
    </Modal>
  );
}
