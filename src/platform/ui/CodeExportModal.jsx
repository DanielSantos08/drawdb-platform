import { useMemo } from "react";
import { Button, Modal, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { IconCopy, IconDownload } from "@douyinfe/semi-icons";
import { usePlatformI18n } from "../i18n/platformI18n";
import { copyTextToClipboard } from "../utils/clipboard";

export default function CodeExportModal({
  visible,
  onClose,
  title,
  formatLabel,
  dialectLabel,
  filename,
  code,
  loading,
}) {
  const { pt } = usePlatformI18n();

  const stats = useMemo(() => {
    const text = String(code || "");
    const lines = text ? text.split("\n").length : 0;
    const kb = (new Blob([text]).size / 1024).toFixed(1);
    return { lines, kb };
  }, [code]);

  const handleCopy = async () => {
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (ok) {
      Toast.success(pt("common.copied", { label: formatLabel || "Code" }));
    } else {
      Toast.error(pt("common.copyFailed"));
    }
  };

  const handleDownload = () => {
    if (!code) return;
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "schema.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      footer={null}
      width={780}
      centered
      title={
        <div className="flex items-center gap-2.5 flex-wrap pr-6">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[var(--semi-color-primary-light-default)] text-[var(--semi-color-primary)]">
            <i className="fa-solid fa-file-export text-xs" />
          </span>
          <span
            className="text-base font-semibold"
            style={{ color: "var(--semi-color-text-0)" }}
          >
            {title || pt("export.modalTitle")}
          </span>
          {formatLabel && (
            <Tag color="blue" size="small">
              {formatLabel}
            </Tag>
          )}
          {dialectLabel && (
            <Tag color="violet" size="small">
              {dialectLabel}
            </Tag>
          )}
        </div>
      }
      bodyStyle={{ padding: "12px 20px 20px" }}
    >
      <div className="flex flex-col gap-3">
        {/* Action bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div
            className="flex items-center gap-2 text-xs"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            <span className="ddb-kbd-pill">{filename}</span>
            {!loading && code && (
              <span>
                {stats.lines} {pt("export.lines")} · {stats.kb} KB
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="small"
              type="tertiary"
              icon={<IconCopy />}
              disabled={loading || !code}
              onClick={handleCopy}
            >
              {pt("common.copy")}
            </Button>
            <Button
              size="small"
              theme="solid"
              type="primary"
              icon={<IconDownload />}
              disabled={loading || !code}
              onClick={handleDownload}
            >
              {pt("export.download")}
            </Button>
          </div>
        </div>

        {/* Code surface */}
        <Spin spinning={Boolean(loading)}>
          <pre
            className="ddb-code-surface p-4 overflow-auto m-0"
            style={{ height: 420 }}
          >
            {code || (loading ? "" : pt("graph.exportEmpty"))}
          </pre>
        </Spin>
      </div>
    </Modal>
  );
}
