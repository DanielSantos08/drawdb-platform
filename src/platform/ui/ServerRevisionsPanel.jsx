import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  Empty,
  Input,
  Select,
  Spin,
  Tag,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import {
  IconExternalOpen,
  IconGithubLogo,
  IconRefresh,
  IconSetting,
} from "@douyinfe/semi-icons";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import GitHubSyncModal from "./GitHubSyncModal";
import SchemaDiffModal from "./SchemaDiffModal";

export default function ServerRevisionsPanel() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [summaryInput, setSummaryInput] = useState("");
  const [restoringId, setRestoringId] = useState(null);
  const [diffModalOpen, setDiffModalOpen] = useState(false);

  // Integrated GitHub state
  const [ghConn, setGhConn] = useState(null);
  const [ghLink, setGhLink] = useState(null);
  const [syncOnSave, setSyncOnSave] = useState(false);
  const [pushMode, setPushMode] = useState("commit");
  const [pushingId, setPushingId] = useState(null);
  const [pullingGh, setPullingGh] = useState(false);
  const [ghModalOpen, setGhModalOpen] = useState(false);

  const diagramId = platform?.activeDiagramId;
  const workspace = platform?.activeWorkspace;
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

  const loadGitHubState = useCallback(async () => {
    if (!apiClient || !workspace || !diagramId) {
      setGhConn(null);
      setGhLink(null);
      return;
    }
    try {
      const c = await apiClient.getGitHubConnection(workspace.id);
      setGhConn(c);
      if (c?.connected) {
        const link = await apiClient.getDiagramGitHubLink(diagramId);
        setGhLink(link);
      } else {
        setGhLink(null);
      }
    } catch {
      setGhConn(null);
      setGhLink(null);
    }
  }, [apiClient, workspace, diagramId]);

  useEffect(() => {
    fetchVersions();
  }, [fetchVersions, latestVersion]);

  useEffect(() => {
    loadGitHubState();
  }, [loadGitHubState]);

  const ghReady = Boolean(ghConn?.connected && ghLink);

  const handleCreateVersion = async (e) => {
    e?.preventDefault();
    if (!diagramId || !apiClient || !canWrite) return;
    setCreating(true);
    try {
      const res = await apiClient.createVersion(diagramId, summaryInput);
      const nextNum = res?.latestVersion ?? latestVersion + 1;
      const revisionId = res?.version?.revisionId;
      platform.setLatestVersion?.(nextNum);
      setSummaryInput("");
      Toast.success(pt("rev.versionCreated", { version: nextNum }));

      if (syncOnSave && ghReady && revisionId) {
        try {
          await apiClient.pushDiagramGitHub(diagramId, {
            mode: pushMode,
            revisionId,
          });
          Toast.success(pt("gh.versionPushed", { version: nextNum }));
        } catch (ghErr) {
          Toast.error(ghErr.message || pt("gh.pushError"));
        }
      }

      await fetchVersions();
    } catch (err) {
      Toast.error(err.message || pt("rev.versionCreateError"));
    } finally {
      setCreating(false);
    }
  };

  const handlePushVersion = async (ver) => {
    if (!diagramId || !apiClient || !ghReady) return;
    setPushingId(ver.revisionId);
    try {
      await apiClient.pushDiagramGitHub(diagramId, {
        mode: pushMode,
        revisionId: ver.revisionId,
      });
      Toast.success(
        pt("gh.versionPushed", { version: ver.versionNumber ?? ver.revision }),
      );
      await fetchVersions();
    } catch (err) {
      Toast.error(err.message || pt("gh.pushError"));
    } finally {
      setPushingId(null);
    }
  };

  const handlePullGitHub = async () => {
    if (!diagramId || !apiClient || !ghReady) return;
    setPullingGh(true);
    try {
      const res = await apiClient.pullDiagramGitHub(diagramId, {
        branch: ghLink.branch,
        filePath: ghLink.filePath,
        mode: "replace",
      });
      Toast.success(
        pt("gh.pullSummary", {
          tables: res.tableCount,
          rels: res.relationshipCount,
          revision: res.revision,
        }),
      );
      const latest = await apiClient.getDiagram(diagramId);
      if (latest) platform.applyFullServerRecord?.(latest);
    } catch (err) {
      Toast.error(err.message || pt("gh.pullError"));
    } finally {
      setPullingGh(false);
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
      {/* Integrated GitHub Status Strip when Workspace GitHub is Connected */}
      {ghConn?.connected && (
        <div
          className="p-2.5 rounded-lg flex items-center justify-between gap-2 flex-wrap"
          style={{
            border: "1px solid var(--semi-color-border)",
            backgroundColor: "var(--semi-color-fill-0)",
          }}
        >
          {ghLink ? (
            <>
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <IconGithubLogo size="small" className="shrink-0" />
                <span className="text-xs font-mono font-medium truncate">
                  {ghLink.repoOwner}/{ghLink.repoName}
                </span>
                <Tag size="small" color="green" className="shrink-0">
                  {ghLink.branch}
                </Tag>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {canWrite && (
                  <Button
                    size="small"
                    type="tertiary"
                    loading={pullingGh}
                    onClick={handlePullGitHub}
                  >
                    {pt("gh.pullShortBtn")}
                  </Button>
                )}
                <Tooltip content={pt("gh.modalTitle")}>
                  <Button
                    size="small"
                    type="tertiary"
                    aria-label={pt("gh.modalTitle")}
                    icon={<IconSetting size="small" />}
                    onClick={() => setGhModalOpen(true)}
                  />
                </Tooltip>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between gap-2 w-full flex-wrap">
              <span
                className="text-xs flex items-center gap-1.5 min-w-0"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                <IconGithubLogo size="small" className="shrink-0" />
                <span>{pt("gh.notLinkedHint")}</span>
              </span>
              <Button
                size="small"
                type="secondary"
                onClick={() => setGhModalOpen(true)}
              >
                {pt("gh.linkRepoBtn")}
              </Button>
            </div>
          )}
        </div>
      )}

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
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold ddb-text-primary">
              {pt("rev.createTitle")}
            </div>
            {versions.length > 0 && (
              <Button
                size="small"
                type="tertiary"
                onClick={() => setDiffModalOpen(true)}
              >
                <span className="inline-flex items-center gap-1.5 text-xs">
                  <i className="fa-solid fa-code-compare" />
                  <span>{pt("diff.openBtn")}</span>
                </span>
              </Button>
            )}
          </div>
          <Input
            value={summaryInput}
            onChange={setSummaryInput}
            maxLength={200}
            placeholder={pt("rev.summaryPlaceholder")}
          />

          {ghReady && (
            <div className="space-y-2 pt-0.5">
              <Checkbox
                checked={syncOnSave}
                onChange={(e) => setSyncOnSave(e.target.checked)}
              >
                <span className="text-xs">{pt("gh.syncOnSave")}</span>
              </Checkbox>
              {syncOnSave && (
                <Select
                  size="small"
                  value={pushMode}
                  onChange={setPushMode}
                  style={{ width: "100%" }}
                  optionList={[
                    { value: "commit", label: pt("gh.modeCommit") },
                    { value: "pull_request", label: pt("gh.modePr") },
                  ]}
                />
              )}
            </div>
          )}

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
        className="flex items-center justify-between gap-2 pb-2"
        style={{ borderBottom: "1px solid var(--semi-color-border)" }}
      >
        <span
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: "var(--semi-color-text-2)" }}
        >
          {pt("rev.header", { count: versions.length })}
        </span>
        <Button
          size="small"
          type="tertiary"
          icon={<IconRefresh size="small" />}
          onClick={fetchVersions}
        >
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
            const ghMeta = ver.metadata?.github;
            const ghHref =
              ghMeta?.prUrl ||
              ghMeta?.commitUrl ||
              (ghMeta
                ? `https://github.com/${ghMeta.repoOwner}/${ghMeta.repoName}/commit/${ghMeta.commitSha}`
                : null);

            return (
              <div
                key={ver.revisionId}
                className="p-3 rounded-lg space-y-2"
                style={{
                  border: "1px solid var(--semi-color-border)",
                  backgroundColor: "var(--semi-color-fill-0)",
                  color: "var(--semi-color-text-0)",
                }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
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
                    <div className="flex items-center gap-1 shrink-0">
                      {ghReady && (
                        <Tooltip content={pt("gh.pushVersionTooltip")}>
                          <Button
                            size="small"
                            type="tertiary"
                            icon={<IconGithubLogo size="small" />}
                            loading={pushingId === ver.revisionId}
                            onClick={() => handlePushVersion(ver)}
                          >
                            {pt("gh.pushVersionBtn")}
                          </Button>
                        </Tooltip>
                      )}
                      <Button
                        size="small"
                        type="secondary"
                        loading={restoringId === ver.revisionId}
                        onClick={() => handleRestore(ver)}
                      >
                        {pt("rev.restore")}
                      </Button>
                    </div>
                  )}
                </div>

                <div className="text-sm font-medium break-words">
                  {ver.summary}
                </div>

                {ghMeta && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <a
                      href={ghHref || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded"
                      style={{
                        backgroundColor:
                          "var(--semi-color-success-light-default)",
                        color: "var(--semi-color-success)",
                        border: "1px solid var(--semi-color-border)",
                      }}
                    >
                      <IconGithubLogo size="extra-small" />
                      <span>
                        {ghMeta.prNumber
                          ? `PR #${ghMeta.prNumber}`
                          : ghMeta.commitSha.slice(0, 7)}
                      </span>
                      <IconExternalOpen size="extra-small" />
                    </a>
                    <span
                      className="text-[11px] font-mono truncate"
                      style={{ color: "var(--semi-color-text-2)" }}
                    >
                      {ghMeta.branch}
                    </span>
                  </div>
                )}

                <div
                  className="flex items-center justify-between text-xs gap-2 flex-wrap"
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

      <GitHubSyncModal
        visible={ghModalOpen}
        onClose={() => {
          setGhModalOpen(false);
          loadGitHubState();
        }}
        onSyncComplete={() => {
          loadGitHubState();
          fetchVersions();
        }}
      />

      <SchemaDiffModal
        visible={diffModalOpen}
        onClose={() => setDiffModalOpen(false)}
        versions={versions}
      />
    </div>
  );
}
