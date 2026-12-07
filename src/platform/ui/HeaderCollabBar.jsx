import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Button,
  Dropdown,
  Modal,
  Tag,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import {
  IconApps,
  IconCode,
  IconExit,
  IconGithubLogo,
  IconHistory,
  IconKey,
  IconSetting,
  IconUserGroup,
} from "@douyinfe/semi-icons";
import { useLayout } from "../../hooks";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import AuthAndAccountModal from "./AuthAndAccountModal";
import ChangesHistorySidesheet from "./ChangesHistorySidesheet";
import GitHubSyncModal from "./GitHubSyncModal";
import { initialsOf } from "../utils/platformUiUtils";

export default function HeaderCollabBar() {
  const platform = usePlatform();
  const session = usePlatformSession();
  const { layout, setLayout } = useLayout();
  const navigate = useNavigate();
  const { pt } = usePlatformI18n();

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [ghModalOpen, setGhModalOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);

  if (!platform) return null;

  const {
    connectionStatus,
    participants,
    identity,
    authUser,
    activeWorkspace,
    diagramAccess,
    aiActivity,
    activeDiagramId,
    latestVersion,
    authModalOpen,
    setAuthModalOpen,
    aiPanelOpen,
    setAiPanelOpen,
    canvasViewMode,
    setCanvasViewMode,
  } = platform;

  const mcpHttpUrl = `${window.location.origin}/mcp`;

  const httpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        "drawdb-selfhosted": {
          url: mcpHttpUrl,
          headers: {
            Authorization: pt("mcp.keyPlaceholder"),
          },
        },
      },
    },
    null,
    2,
  );

  const copyText = (value, label) => {
    copyTextToClipboard(value).then((ok) => {
      if (ok) Toast.success(pt("common.copied", { label }));
      else Toast.info(value);
    });
  };

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    try {
      await session.logout(false);
      Toast.info(pt("auth.signedOut"));
      navigate("/login", { replace: true });
    } catch (err) {
      Toast.error(err.message || pt("auth.signOutError"));
    }
  };

  const versionSuffix = latestVersion > 0 ? ` · v${latestVersion}` : "";
  const statusMeta =
    connectionStatus === "connected"
      ? {
          color: "green",
          dotColor: "#16a34a",
          compactLabel:
            latestVersion > 0 ? `v${latestVersion}` : pt("header.live"),
          fullLabel: `${pt("header.live")}${versionSuffix}`,
        }
      : connectionStatus === "connecting" || connectionStatus === "reconnecting"
        ? {
            color: "amber",
            dotColor: "#d97706",
            compactLabel: "...",
            fullLabel: pt("header.syncing"),
          }
        : {
            color: "grey",
            dotColor: "#71717a",
            compactLabel:
              latestVersion > 0 ? `v${latestVersion}` : pt("header.local"),
            fullLabel: `${pt("header.local")}${versionSuffix}`,
          };

  const peerParticipants = authUser
    ? participants.filter((p) => p.clientId !== identity.clientId)
    : participants;

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {/* Live AI / MCP activity pill */}
      {aiActivity?.active && (
        <Tag
          color="violet"
          size="default"
          className="animate-pulse font-medium"
        >
          {pt("header.aiToolLabel", { tool: aiActivity.toolName })}
        </Tag>
      )}

      {/* Connection status & Manual Version badge */}
      {activeDiagramId && (
        <Tooltip content={statusMeta.fullLabel}>
          <Tag color={statusMeta.color} size="default">
            <span className="inline-flex items-center gap-1">
              <span
                className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: statusMeta.dotColor }}
              />
              <span className="ddb-hdr-full">{statusMeta.fullLabel}</span>
              <span className="ddb-hdr-compact">{statusMeta.compactLabel}</span>
            </span>
          </Tag>
        </Tooltip>
      )}

      {activeDiagramId && diagramAccess?.canWrite === false && (
        <Tag color="orange" size="default">
          {pt("common.readOnlyShort")}
        </Tag>
      )}

      {/* Remote active collaborators avatar stack */}
      {peerParticipants.length > 0 && (
        <div className="flex items-center -space-x-1.5 mx-0.5">
          {peerParticipants.slice(0, 3).map((p) => {
            const isSelf = p.clientId === identity.clientId;
            return (
              <Tooltip
                key={p.sessionId}
                content={`${p.actor?.name || "User"}${isSelf ? ` (${pt("common.you")})` : ""}`}
              >
                <div
                  className="w-6 h-6 rounded-full flex items-center justify-center text-white text-[10px] font-bold cursor-default"
                  style={{
                    backgroundColor: p.actor?.color || "#2563eb",
                    boxShadow: "0 0 0 2px var(--semi-color-bg-0)",
                  }}
                >
                  {initialsOf(p.actor?.name)}
                </div>
              </Tooltip>
            );
          })}
          {peerParticipants.length > 3 && (
            <div
              className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold"
              style={{
                backgroundColor: "var(--semi-color-fill-2)",
                color: "var(--semi-color-text-0)",
                boxShadow: "0 0 0 2px var(--semi-color-bg-0)",
              }}
            >
              +{peerParticipants.length - 3}
            </div>
          )}
        </div>
      )}

      {/* ERD <-> Graph Workspace Segmented Switcher */}
      {activeDiagramId && (
        <Tooltip content={pt("graph.tooltip")}>
          <div
            className="ddb-segmented"
            role="tablist"
            aria-label={pt("graph.viewSwitcher")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={canvasViewMode !== "graph"}
              className="ddb-segmented-btn"
              data-active={canvasViewMode !== "graph"}
              onClick={() => setCanvasViewMode?.("erd")}
            >
              <i className="fa-solid fa-table-cells-large text-[11px]" />
              <span className="ddb-hdr-full">{pt("graph.erdTab")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={canvasViewMode === "graph"}
              className="ddb-segmented-btn"
              data-active={canvasViewMode === "graph"}
              onClick={() => setCanvasViewMode?.("graph")}
            >
              <i className="fa-solid fa-diagram-project text-[11px]" />
              <span className="ddb-hdr-full">{pt("graph.button")}</span>
            </button>
          </div>
        </Tooltip>
      )}

      {/* Automatic Changes Activity Log button */}
      {activeDiagramId && (
        <Tooltip content={pt("chg.tooltip")}>
          <Button
            size="small"
            type="tertiary"
            aria-label={pt("chg.button")}
            icon={<IconHistory size="small" />}
            className="!rounded-md"
            onClick={() => setChangesOpen(true)}
          >
            <span className="ddb-hdr-full">{pt("chg.button")}</span>
          </Button>
        </Tooltip>
      )}

      {/* Diagram-contextual GitHub Push/Pull button */}
      {authUser && activeDiagramId && (
        <Tooltip content={pt("header.githubSync")}>
          <Button
            size="small"
            type="tertiary"
            aria-label={pt("header.githubSync")}
            icon={<IconGithubLogo size="small" />}
            className="!rounded-md"
            onClick={() => setGhModalOpen(true)}
          >
            <span className="ddb-hdr-full">GitHub</span>
          </Button>
        </Tooltip>
      )}

      {/* 1-Click Focus / Hide Side Panels button */}
      {activeDiagramId && (
        <Tooltip
          content={
            layout.sidebar || aiPanelOpen
              ? pt("header.focusMode")
              : pt("header.exitFocusMode")
          }
        >
          <Button
            size="small"
            type={!layout.sidebar && !aiPanelOpen ? "primary" : "tertiary"}
            theme={!layout.sidebar && !aiPanelOpen ? "light" : "borderless"}
            aria-label={
              layout.sidebar || aiPanelOpen
                ? pt("header.focusMode")
                : pt("header.exitFocusMode")
            }
            className="!rounded-md"
            onClick={() => {
              const shouldHide = layout.sidebar || aiPanelOpen;
              setLayout((prev) => ({
                ...prev,
                sidebar: !shouldHide,
              }));
              if (shouldHide && aiPanelOpen) {
                setAiPanelOpen(false);
              }
            }}
          >
            <i
              className={`fa-solid ${
                !layout.sidebar && !aiPanelOpen ? "fa-compress" : "fa-expand"
              } text-xs`}
            />
          </Button>
        </Tooltip>
      )}

      {/* AI Architect Side Panel Toggle */}
      <Tooltip content={pt("header.aiTooltip")}>
        <Button
          size="small"
          type={aiPanelOpen ? "primary" : "secondary"}
          theme={aiPanelOpen ? "solid" : "light"}
          className="!rounded-md"
          onClick={() => setAiPanelOpen(!aiPanelOpen)}
        >
          <span className="inline-flex items-center gap-1">
            <i className="fa-solid fa-wand-magic-sparkles text-xs" />
            {pt("header.ai")}
          </span>
        </Button>
      </Tooltip>

      {/* Account / Dashboard Menu or Sign In */}
      {authUser ? (
        <Dropdown
          trigger="custom"
          visible={accountMenuOpen}
          onClickOutSide={() => setAccountMenuOpen(false)}
          position="bottomRight"
          render={
            <Dropdown.Menu style={{ width: 236 }}>
              <div
                className="px-3 py-2"
                style={{ borderBottom: "1px solid var(--semi-color-border)" }}
              >
                <div
                  className="text-xs font-semibold truncate"
                  style={{ color: "var(--semi-color-text-0)" }}
                >
                  {authUser.displayName}
                </div>
                <div
                  className="text-[11px] truncate flex items-center gap-1.5 mt-0.5"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  <span>@{authUser.username}</span>
                  {activeWorkspace && (
                    <Tag size="small" color="blue">
                      {activeWorkspace.name}
                    </Tag>
                  )}
                </div>
              </div>
              <Dropdown.Item
                icon={<IconApps />}
                onClick={() => {
                  setAccountMenuOpen(false);
                  navigate("/dashboard");
                }}
              >
                {pt("dash.backToDashboard")}
              </Dropdown.Item>
              <Dropdown.Item
                icon={<IconUserGroup />}
                onClick={() => {
                  setAccountMenuOpen(false);
                  navigate("/dashboard/team");
                }}
              >
                {pt("dash.nav.team")}
              </Dropdown.Item>
              <Dropdown.Item
                icon={<IconCode />}
                onClick={() => {
                  setAccountMenuOpen(false);
                  setMcpModalOpen(true);
                }}
              >
                {pt("header.mcpServer")}
              </Dropdown.Item>
              <Dropdown.Item
                icon={<IconKey />}
                onClick={() => {
                  setAccountMenuOpen(false);
                  navigate("/dashboard/integrations?tab=mcp");
                }}
              >
                {pt("dash.nav.apiKeys")}
              </Dropdown.Item>
              <Dropdown.Item
                icon={<IconSetting />}
                onClick={() => {
                  setAccountMenuOpen(false);
                  navigate("/dashboard/settings");
                }}
              >
                {pt("dash.nav.settings")}
              </Dropdown.Item>
              <Dropdown.Divider />
              <Dropdown.Item
                type="danger"
                icon={<IconExit />}
                onClick={handleSignOut}
              >
                {pt("auth.signOut")}
              </Dropdown.Item>
            </Dropdown.Menu>
          }
        >
          <button
            type="button"
            aria-label={authUser.displayName}
            title={`${authUser.displayName} — ${pt("header.accountTooltip")}`}
            onClick={() => setAccountMenuOpen((open) => !open)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-bold cursor-pointer shrink-0 transition-transform hover:scale-105"
            style={{
              backgroundColor: authUser.avatarColor || "#2563eb",
              boxShadow: "0 0 0 2px var(--semi-color-border)",
            }}
          >
            {initialsOf(authUser.displayName)}
          </button>
        </Dropdown>
      ) : (
        <Button
          size="small"
          type="primary"
          theme="solid"
          className="!rounded-md"
          onClick={() => setAuthModalOpen(true)}
        >
          {pt("header.signIn")}
        </Button>
      )}

      {/* Modals & Sidesheets */}
      <ChangesHistorySidesheet
        visible={changesOpen}
        onClose={() => setChangesOpen(false)}
      />
      <AuthAndAccountModal
        visible={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
      />
      <GitHubSyncModal
        visible={ghModalOpen}
        onClose={() => setGhModalOpen(false)}
      />

      <Modal
        title={pt("mcp.modalTitle")}
        visible={mcpModalOpen}
        onCancel={() => setMcpModalOpen(false)}
        footer={
          <div className="flex justify-between w-full">
            <Button
              type="secondary"
              onClick={() => {
                setMcpModalOpen(false);
                navigate("/dashboard/integrations?tab=mcp");
              }}
            >
              {pt("mcp.manageKeys")}
            </Button>
            <Button type="primary" onClick={() => setMcpModalOpen(false)}>
              {pt("common.close")}
            </Button>
          </div>
        }
        width={620}
        style={{ maxWidth: "calc(100vw - 24px)" }}
      >
        <div className="space-y-4 text-sm">
          <p style={{ color: "var(--semi-color-text-1)" }}>
            {pt("mcp.description")}
          </p>

          {activeDiagramId && (
            <div
              className="p-2.5 rounded-md flex items-center justify-between gap-2"
              style={{
                backgroundColor: "var(--semi-color-fill-0)",
                border: "1px solid var(--semi-color-border)",
                color: "var(--semi-color-text-0)",
              }}
            >
              <div className="min-w-0">
                <span
                  className="text-xs block"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("mcp.currentDiagramId")}
                </span>
                <code className="font-mono text-xs break-all">
                  {activeDiagramId}
                </code>
              </div>
              <Button
                size="small"
                onClick={() =>
                  copyText(activeDiagramId, pt("mcp.diagramIdLabel"))
                }
              >
                {pt("mcp.copyId")}
              </Button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <span
                className="font-semibold"
                style={{ color: "var(--semi-color-text-0)" }}
              >
                {pt("mcp.streamableHttp")}
              </span>
              <Button
                size="small"
                theme="borderless"
                onClick={() =>
                  copyText(httpConfigSnippet, pt("mcp.configLabel"))
                }
              >
                {pt("mcp.copyJson")}
              </Button>
            </div>
            <pre
              className="p-3 rounded-md text-xs overflow-x-auto font-mono"
              style={{
                backgroundColor: "var(--semi-color-fill-1)",
                color: "var(--semi-color-text-0)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              {httpConfigSnippet}
            </pre>
          </div>
        </div>
      </Modal>
    </div>
  );
}
