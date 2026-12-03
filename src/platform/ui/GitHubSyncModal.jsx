import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Input,
  Modal,
  Select,
  TabPane,
  Tabs,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function GitHubSyncModal({ visible, onClose }) {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [conn, setConn] = useState(null);
  const [tokenInput, setTokenInput] = useState("");
  const [apiBaseInput, setApiBaseInput] = useState("https://api.github.com");

  const [repoOwner, setRepoOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [branch, setBranch] = useState("main");
  const [filePath, setFilePath] = useState("schema/schema.sql");
  const [format, setFormat] = useState("sql");
  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [lastResult, setLastResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const apiClient = platform?.apiClient;
  const workspace = platform?.activeWorkspace;
  const diagramId = platform?.activeDiagramId;

  const loadState = useCallback(async () => {
    if (!apiClient || !workspace) return;
    try {
      const c = await apiClient.getGitHubConnection(workspace.id);
      setConn(c);
      setApiBaseInput(c.apiBaseUrl || "https://api.github.com");
    } catch {
      setConn(null);
    }
    if (diagramId) {
      try {
        const link = await apiClient.getDiagramGitHubLink(diagramId);
        if (link) {
          setRepoOwner(link.repoOwner);
          setRepoName(link.repoName);
          setBranch(link.branch);
          setFilePath(link.filePath);
          setFormat(link.format);
        }
      } catch {
        // Not linked yet
      }
    }
  }, [apiClient, workspace, diagramId]);

  useEffect(() => {
    if (visible) {
      setLastResult(null);
      loadState();
    }
  }, [visible, loadState]);

  if (!platform) return null;

  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const handleConnect = async () => {
    if (!workspace || !tokenInput.trim()) return;
    setBusy(true);
    try {
      const saved = await apiClient.connectGitHub(workspace.id, {
        token: tokenInput.trim(),
        apiBaseUrl: apiBaseInput.trim() || "https://api.github.com",
      });
      setConn(saved);
      setTokenInput("");
      Toast.success(pt("gh.connectSuccess"));
    } catch (err) {
      Toast.error(err.message || pt("gh.connectError"));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!workspace) return;
    setBusy(true);
    try {
      await apiClient.disconnectGitHub(workspace.id);
      setConn({
        connected: false,
        apiBaseUrl: "https://api.github.com",
        tokenHint: null,
      });
      Toast.info(pt("gh.disconnectedToast"));
    } catch (err) {
      Toast.error(err.message || pt("gh.disconnectError"));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLink = async () => {
    if (!diagramId || !repoOwner.trim() || !repoName.trim()) {
      Toast.warning(pt("gh.missingRepo"));
      return false;
    }
    await apiClient.linkDiagramGitHub(diagramId, {
      repoOwner: repoOwner.trim(),
      repoName: repoName.trim(),
      branch: branch.trim() || "main",
      filePath: filePath.trim() || "schema/schema.sql",
      format,
    });
    return true;
  };

  const handlePush = async (mode) => {
    setBusy(true);
    setLastResult(null);
    try {
      const ok = await handleSaveLink();
      if (!ok) return;
      const res = await apiClient.pushDiagramGitHub(diagramId, {
        mode,
        ...(commitMessage.trim()
          ? { commitMessage: commitMessage.trim() }
          : {}),
        ...(prTitle.trim() ? { prTitle: prTitle.trim() } : {}),
      });
      setLastResult({
        type: "success",
        message:
          mode === "pull_request" && res.pullRequest
            ? pt("gh.prCreated", {
                number: res.pullRequest.number,
                branch: res.branch,
                url: res.pullRequest.htmlUrl,
              })
            : pt("gh.commitCreated", {
                sha: res.commitSha.slice(0, 7),
                branch: res.branch,
                files: res.filesWritten.join(", "),
              }),
      });
      Toast.success(pt("gh.pushSuccess"));
    } catch (err) {
      Toast.error(err.message || pt("gh.pushError"));
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    setBusy(true);
    setLastResult(null);
    try {
      const ok = await handleSaveLink();
      if (!ok) return;
      const res = await apiClient.pullDiagramGitHub(diagramId, {
        branch: branch.trim() || "main",
        filePath: filePath.trim(),
        mode: "replace",
      });
      setLastResult({
        type: "success",
        message: pt("gh.pullSummary", {
          tables: res.tableCount,
          rels: res.relationshipCount,
          revision: res.revision,
        }),
      });
      Toast.success(pt("gh.pullSuccess"));
    } catch (err) {
      Toast.error(err.message || pt("gh.pullError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={pt("gh.modalTitle")}
      visible={visible}
      onCancel={onClose}
      footer={
        <Button type="primary" onClick={onClose}>
          {pt("common.close")}
        </Button>
      }
      width={620}
    >
      <Tabs type="line">
        <TabPane tab={pt("gh.tabSync")} itemKey="sync">
          <div className="space-y-3 pt-3">
            {!conn?.connected && (
              <Banner
                type="warning"
                fullMode={false}
                closeIcon={null}
                description={pt("gh.connectBanner")}
              />
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.ownerLabel")}
                </div>
                <Input
                  value={repoOwner}
                  onChange={setRepoOwner}
                  placeholder={pt("gh.ownerPlaceholder")}
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.repoLabel")}
                </div>
                <Input
                  value={repoName}
                  onChange={setRepoName}
                  placeholder={pt("gh.repoPlaceholder")}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.branchLabel")}
                </div>
                <Input value={branch} onChange={setBranch} placeholder="main" />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.filePathLabel")}
                </div>
                <Input
                  value={filePath}
                  onChange={setFilePath}
                  placeholder="schema/schema.sql"
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.formatLabel")}
                </div>
                <Select
                  value={format}
                  onChange={setFormat}
                  style={{ width: "100%" }}
                  optionList={[
                    { value: "sql", label: "SQL DDL" },
                    { value: "dbml", label: "DBML" },
                    { value: "both", label: "SQL + DBML" },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Input
                value={commitMessage}
                onChange={setCommitMessage}
                placeholder={pt("gh.commitPlaceholder")}
              />
              <Input
                value={prTitle}
                onChange={setPrTitle}
                placeholder={pt("gh.prTitlePlaceholder")}
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                type="primary"
                theme="solid"
                loading={busy}
                disabled={!conn?.connected || !diagramId}
                onClick={() => handlePush("pull_request")}
              >
                {pt("gh.pushPrBtn")}
              </Button>
              <Button
                type="secondary"
                loading={busy}
                disabled={!conn?.connected || !diagramId}
                onClick={() => handlePush("commit")}
              >
                {pt("gh.pushCommitBtn")}
              </Button>
              <Button
                type="tertiary"
                loading={busy}
                disabled={!conn?.connected || !diagramId}
                onClick={handlePull}
              >
                {pt("gh.pullBtn")}
              </Button>
            </div>

            {lastResult && (
              <Banner
                type={lastResult.type}
                fullMode={false}
                closeIcon={null}
                description={lastResult.message}
              />
            )}
          </div>
        </TabPane>

        <TabPane tab={pt("gh.tabConfig")} itemKey="config">
          <div className="space-y-3 pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                {pt("gh.statusIn", { name: workspace?.name || "Workspace" })}
              </span>
              <Tag color={conn?.connected ? "green" : "grey"}>
                {conn?.connected
                  ? pt("gh.connected", { hint: conn.tokenHint })
                  : pt("gh.disconnected")}
              </Tag>
            </div>

            {!isAdmin ? (
              <Banner
                type="info"
                fullMode={false}
                closeIcon={null}
                description={pt("gh.adminOnly")}
              />
            ) : (
              <>
                <div>
                  <div className="text-xs font-medium mb-1">
                    {pt("gh.tokenLabel")}
                  </div>
                  <Input
                    mode="password"
                    value={tokenInput}
                    onChange={setTokenInput}
                    placeholder="github_pat_..."
                  />
                </div>
                <div>
                  <div className="text-xs font-medium mb-1">
                    {pt("gh.apiBaseLabel")}
                  </div>
                  <Input value={apiBaseInput} onChange={setApiBaseInput} />
                </div>
                <div className="flex gap-2">
                  <Button
                    type="primary"
                    theme="solid"
                    loading={busy}
                    onClick={handleConnect}
                  >
                    {pt("gh.saveTokenBtn")}
                  </Button>
                  {conn?.connected && (
                    <Button
                      type="danger"
                      theme="light"
                      loading={busy}
                      onClick={handleDisconnect}
                    >
                      {pt("gh.disconnectBtn")}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </TabPane>
      </Tabs>
    </Modal>
  );
}
