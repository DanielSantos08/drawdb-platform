import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  TabPane,
  Tabs,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import { IconExternalOpen, IconRefresh } from "@douyinfe/semi-icons";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import GitHubConnectionForm from "./GitHubConnectionForm";

const FORMAT_OPTIONS = [
  { id: "sql", label: "SQL DDL", ext: ".sql", descKey: "gh.formatSqlDesc" },
  { id: "dbml", label: "DBML", ext: ".dbml", descKey: "gh.formatDbmlDesc" },
  {
    id: "json",
    label: "drawDB JSON",
    ext: ".drawdb.json",
    descKey: "gh.formatJsonDesc",
  },
  {
    id: "mermaid",
    label: "Mermaid ERD",
    ext: ".mmd",
    descKey: "gh.formatMermaidDesc",
  },
  {
    id: "prisma",
    label: "Prisma",
    ext: ".prisma",
    descKey: "gh.formatPrismaDesc",
  },
  {
    id: "drizzle",
    label: "Drizzle TS",
    ext: ".drizzle.ts",
    descKey: "gh.formatDrizzleDesc",
  },
  {
    id: "sqlalchemy",
    label: "SQLAlchemy",
    ext: ".sqlalchemy.py",
    descKey: "gh.formatSqlAlchemyDesc",
  },
  {
    id: "django",
    label: "Django",
    ext: ".django.py",
    descKey: "gh.formatDjangoDesc",
  },
  {
    id: "graphml",
    label: "GraphML 1.0",
    ext: ".graphml",
    descKey: "gh.formatGraphmlDesc",
  },
  {
    id: "graphql",
    label: "GraphQL SDL",
    ext: ".graphql",
    descKey: "gh.formatGraphqlDesc",
  },
  {
    id: "pgq",
    label: "SQL/PGQ",
    ext: ".pgq.sql",
    descKey: "gh.formatPgqDesc",
  },
];

function slugifyName(raw) {
  const s = String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "schema";
}

function buildPreviewPaths(
  rawPath,
  formats,
  includeVersionSnapshots,
  versionNum,
) {
  const cleaned = String(rawPath || "schemas/schema")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  const lower = cleaned.toLowerCase();
  const knownExts = [".drawdb.json", ".sql", ".dbml", ".json", ".mmd"];
  const matched = knownExts.find((ext) => lower.endsWith(ext));

  let baseDir = cleaned || "schemas";
  let stem = "schema";
  let isDirMode = true;

  if (matched) {
    isDirMode = false;
    const without = cleaned.slice(0, -matched.length);
    const idx = without.lastIndexOf("/");
    if (idx === -1) {
      baseDir = "";
      stem = without || "schema";
    } else {
      baseDir = without.slice(0, idx);
      stem = without.slice(idx + 1) || "schema";
    }
  }

  const prefix = baseDir ? `${baseDir}/` : "";
  const activeFormats = formats.length > 0 ? formats : ["sql"];
  const extFor = (f) => FORMAT_OPTIONS.find((o) => o.id === f)?.ext || `.${f}`;

  const latest = activeFormats.map((f) => `${prefix}${stem}${extFor(f)}`);
  const hasManifest =
    isDirMode || activeFormats.some((f) => f !== "sql" && f !== "dbml");
  if (hasManifest) {
    latest.push(`${prefix}manifest.json`);
  }

  const versionFolder = includeVersionSnapshots
    ? `${prefix}versions/v${Math.max(1, versionNum || 1)}/`
    : null;

  return { latest, versionFolder };
}

export default function GitHubSyncModal({ visible, onClose, onSyncComplete }) {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [conn, setConn] = useState(null);

  const [repos, setRepos] = useState([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [branches, setBranches] = useState([]);
  const [repoFiles, setRepoFiles] = useState([]);
  const [manualRepoMode, setManualRepoMode] = useState(false);

  const [repoOwner, setRepoOwner] = useState("");
  const [repoName, setRepoName] = useState("");
  const [branch, setBranch] = useState("main");
  const [filePath, setFilePath] = useState("schemas/schema");
  const [formats, setFormats] = useState(["sql", "dbml", "json"]);
  const [includeVersionSnapshots, setIncludeVersionSnapshots] = useState(true);
  const [pullFileOverride, setPullFileOverride] = useState("");

  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [lastResult, setLastResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const apiClient = platform?.apiClient;
  const workspace = platform?.activeWorkspace;
  const diagramId = platform?.activeDiagramId;
  const diagramName = platform?.activeDiagramName;
  const latestVersion = platform?.latestVersion ?? 0;

  const loadFilesFor = useCallback(
    async (owner, repo, targetBranch) => {
      if (!apiClient || !workspace || !owner || !repo || !targetBranch) {
        setRepoFiles([]);
        return;
      }
      try {
        const list = await apiClient.listGitHubFiles(
          workspace.id,
          owner,
          repo,
          targetBranch,
        );
        setRepoFiles(list);
      } catch {
        setRepoFiles([]);
      }
    },
    [apiClient, workspace],
  );

  const loadBranchesFor = useCallback(
    async (owner, repo, activeBr) => {
      if (!apiClient || !workspace || !owner || !repo) {
        setBranches([]);
        setRepoFiles([]);
        return;
      }
      try {
        const list = await apiClient.listGitHubBranches(
          workspace.id,
          owner,
          repo,
        );
        setBranches(list);
        const resolved = activeBr || list[0]?.name || "main";
        loadFilesFor(owner, repo, resolved);
      } catch {
        setBranches([]);
      }
    },
    [apiClient, workspace, loadFilesFor],
  );

  const loadRepos = useCallback(async () => {
    if (!apiClient || !workspace) return;
    setLoadingRepos(true);
    try {
      const list = await apiClient.listGitHubRepos(workspace.id);
      setRepos(list);
    } catch {
      setRepos([]);
    } finally {
      setLoadingRepos(false);
    }
  }, [apiClient, workspace]);

  const loadState = useCallback(async () => {
    if (!apiClient || !workspace) return;
    try {
      const c = await apiClient.getGitHubConnection(workspace.id);
      setConn(c);
      if (c?.connected) {
        loadRepos();
      } else {
        setRepos([]);
      }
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
          setFormats(
            Array.isArray(link.formats) && link.formats.length > 0
              ? link.formats
              : link.format === "both"
                ? ["sql", "dbml"]
                : [link.format || "sql"],
          );
          setIncludeVersionSnapshots(link.includeVersionSnapshots !== false);
          loadBranchesFor(link.repoOwner, link.repoName, link.branch);
        } else {
          setFilePath(`schemas/${slugifyName(diagramName)}`);
        }
      } catch {
        setFilePath(`schemas/${slugifyName(diagramName)}`);
      }
    }
  }, [
    apiClient,
    workspace,
    diagramId,
    diagramName,
    loadRepos,
    loadBranchesFor,
  ]);

  useEffect(() => {
    if (visible) {
      setLastResult(null);
      setPullFileOverride("");
      loadState();
    }
  }, [visible, loadState]);

  const preview = useMemo(
    () =>
      buildPreviewPaths(
        filePath,
        formats,
        includeVersionSnapshots,
        latestVersion || 1,
      ),
    [filePath, formats, includeVersionSnapshots, latestVersion],
  );

  if (!platform) return null;

  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const selectedFullName =
    repoOwner && repoName ? `${repoOwner}/${repoName}` : undefined;

  const handlePickRepo = (fullName) => {
    const picked = repos.find((r) => r.fullName === fullName);
    if (!picked) return;
    setRepoOwner(picked.owner);
    setRepoName(picked.name);
    const br = picked.defaultBranch || "main";
    setBranch(br);
    loadBranchesFor(picked.owner, picked.name, br);
  };

  const handleBranchChange = (nextBr) => {
    setBranch(nextBr);
    if (repoOwner && repoName && nextBr) {
      loadFilesFor(repoOwner, repoName, nextBr);
    }
  };

  const toggleFormat = (fmtId) => {
    setFormats((prev) => {
      if (prev.includes(fmtId)) {
        if (prev.length === 1) {
          Toast.warning(pt("gh.minOneFormat"));
          return prev;
        }
        return prev.filter((f) => f !== fmtId);
      }
      return [...prev, fmtId];
    });
  };

  const handleSaveLink = async () => {
    if (!diagramId || !repoOwner.trim() || !repoName.trim()) {
      Toast.warning(pt("gh.missingRepo"));
      return false;
    }
    if (formats.length === 0) {
      Toast.warning(pt("gh.minOneFormat"));
      return false;
    }
    await apiClient.linkDiagramGitHub(diagramId, {
      repoOwner: repoOwner.trim(),
      repoName: repoName.trim(),
      branch: branch.trim() || "main",
      filePath: filePath.trim() || `schemas/${slugifyName(diagramName)}`,
      formats,
      includeVersionSnapshots,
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
        formats,
        includeVersionSnapshots,
        ...(commitMessage.trim()
          ? { commitMessage: commitMessage.trim() }
          : {}),
        ...(prTitle.trim() ? { prTitle: prTitle.trim() } : {}),
      });
      setLastResult({
        type: "success",
        url: res.pullRequest?.htmlUrl || res.commitUrl || null,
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
      onSyncComplete?.();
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
      const targetFile = pullFileOverride.trim() || filePath.trim();
      const res = await apiClient.pullDiagramGitHub(diagramId, {
        branch: branch.trim() || "main",
        filePath: targetFile,
        mode: "replace",
      });
      setLastResult({
        type: "success",
        url: null,
        message: pt("gh.pullSummary", {
          tables: res.tableCount,
          rels: res.relationshipCount,
          revision: res.revision,
        }),
      });
      Toast.success(pt("gh.pullSuccess"));
      onSyncComplete?.();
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
      width={680}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      bodyStyle={{ maxHeight: "76vh", overflowY: "auto" }}
    >
      <Tabs type="line">
        <TabPane tab={pt("gh.tabSync")} itemKey="sync">
          <div className="space-y-3.5 pt-3">
            {!conn?.connected && (
              <Banner
                type="warning"
                fullMode={false}
                closeIcon={null}
                description={pt("gh.connectBanner")}
              />
            )}

            {/* Auto Repository Picker (loaded from workspace token) */}
            {conn?.connected && repos.length > 0 && !manualRepoMode && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">
                    {pt("gh.selectRepoLabel")}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="small"
                      theme="borderless"
                      type="tertiary"
                      icon={<IconRefresh size="small" />}
                      loading={loadingRepos}
                      onClick={loadRepos}
                      aria-label={pt("common.refresh")}
                    />
                    <button
                      type="button"
                      className="text-[11px] underline cursor-pointer"
                      style={{ color: "var(--semi-color-link)" }}
                      onClick={() => setManualRepoMode(true)}
                    >
                      {pt("gh.manualToggle")}
                    </button>
                  </div>
                </div>
                <Select
                  filter
                  value={selectedFullName}
                  onChange={handlePickRepo}
                  loading={loadingRepos}
                  placeholder={pt("gh.selectRepoPlaceholder")}
                  style={{ width: "100%" }}
                  optionList={repos.map((r) => ({
                    value: r.fullName,
                    label: `${r.fullName}${r.private ? " 🔒" : ""}`,
                  }))}
                />
              </div>
            )}

            {/* Manual Owner/Repo Inputs */}
            {(manualRepoMode || !conn?.connected || repos.length === 0) && (
              <div className="space-y-1.5">
                {conn?.connected && repos.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className="text-[11px] underline cursor-pointer"
                      style={{ color: "var(--semi-color-link)" }}
                      onClick={() => setManualRepoMode(false)}
                    >
                      {pt("gh.selectRepoLabel")}
                    </button>
                  </div>
                )}
                <div className="ddb-grid-2col-sm gap-2.5">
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
              </div>
            )}

            {/* Branch + Base Directory / Path */}
            <div className="ddb-grid-2col-sm gap-2.5">
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.branchLabel")}
                </div>
                {branches.length > 0 ? (
                  <Select
                    filter
                    allowCreate
                    value={branch}
                    onChange={handleBranchChange}
                    style={{ width: "100%" }}
                    optionList={branches.map((b) => ({
                      value: b.name,
                      label: b.name,
                    }))}
                  />
                ) : (
                  <Input
                    value={branch}
                    onChange={setBranch}
                    placeholder="main"
                  />
                )}
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.filePathLabel")}
                </div>
                <Input
                  value={filePath}
                  onChange={setFilePath}
                  placeholder="schemas/core-ecommerce"
                />
                <div
                  className="text-[11px] mt-1"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("gh.filePathHint")}
                </div>
              </div>
            </div>

            {/* Multi-Format Export Selection */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium">{pt("gh.formatLabel")}</div>
              <div className="ddb-grid-2col-sm gap-2">
                {FORMAT_OPTIONS.map((opt) => {
                  const active = formats.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-active={active ? "true" : "false"}
                      className="ddb-format-pill justify-between text-left"
                      onClick={() => toggleFormat(opt.id)}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold">
                          {active ? "✓" : "○"} {opt.label}
                        </span>
                      </span>
                      <span
                        className="text-[11px] truncate"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {pt(opt.descKey)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <Checkbox
                checked={includeVersionSnapshots}
                onChange={(e) => setIncludeVersionSnapshots(e.target.checked)}
              >
                <span className="text-xs">{pt("gh.includeVersionsLabel")}</span>
              </Checkbox>
            </div>

            {/* Live Git Directory Tree Preview */}
            <div
              className="rounded-lg p-2.5 text-[11px] font-mono space-y-1"
              style={{
                backgroundColor: "var(--semi-color-fill-0)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div
                className="font-sans text-[11px] font-semibold mb-1"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("gh.treePreviewTitle")}
              </div>
              {preview.latest.map((p) => (
                <div key={p} className="truncate">
                  ├── {p}
                </div>
              ))}
              {preview.versionFolder && (
                <div
                  className="truncate"
                  style={{ color: "var(--semi-color-primary)" }}
                >
                  └── {preview.versionFolder} ({formats.join(", ")},
                  metadata.json)
                </div>
              )}
            </div>

            {/* Commit & PR Messages */}
            <div className="ddb-grid-2col-sm gap-2.5">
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

            {/* Optional Pull File Selector when files exist in repo */}
            {conn?.connected && repoFiles.length > 0 && (
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("gh.pullFileLabel")}
                </div>
                <Select
                  filter
                  showClear
                  value={pullFileOverride || undefined}
                  onChange={(v) => setPullFileOverride(v || "")}
                  placeholder={pt("gh.pullFileAuto")}
                  style={{ width: "100%" }}
                  optionList={repoFiles.map((f) => ({
                    value: f.path,
                    label: `${f.path} (${f.format.toUpperCase()})`,
                  }))}
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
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
                description={
                  <div className="space-y-1.5">
                    <div>{lastResult.message}</div>
                    {lastResult.url && (
                      <a
                        href={lastResult.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium underline"
                        style={{ color: "var(--semi-color-link)" }}
                      >
                        <span>{pt("gh.openOnGithub")}</span>
                        <IconExternalOpen size="small" />
                      </a>
                    )}
                  </div>
                }
              />
            )}
          </div>
        </TabPane>

        <TabPane tab={pt("gh.tabConfig")} itemKey="config">
          <div className="space-y-3 pt-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold">
                {pt("gh.statusIn", { name: workspace?.name || "Workspace" })}
              </span>
              <Tag color={conn?.connected ? "green" : "grey"}>
                {conn?.connected
                  ? pt("gh.connected", { hint: conn.tokenHint })
                  : pt("gh.disconnected")}
              </Tag>
            </div>

            <GitHubConnectionForm
              compact
              apiClient={apiClient}
              workspace={workspace}
              isAdmin={isAdmin}
              connection={conn}
              onConnectionChange={(next) => {
                setConn(next);
                if (next?.connected) {
                  loadRepos();
                } else {
                  setRepos([]);
                }
              }}
            />
          </div>
        </TabPane>
      </Tabs>
    </Modal>
  );
}
