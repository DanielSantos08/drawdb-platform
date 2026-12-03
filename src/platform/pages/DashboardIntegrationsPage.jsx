import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Banner, TabPane, Tabs, Tag } from "@douyinfe/semi-ui";
import { IconGithubLogo, IconKey } from "@douyinfe/semi-icons";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import AiProviderConfigForm from "../ui/AiProviderConfigForm";
import GitHubConnectionForm from "../ui/GitHubConnectionForm";
import DashboardApiKeysPage from "./DashboardApiKeysPage";

const VALID_TABS = new Set(["ai", "github", "mcp"]);

export default function DashboardIntegrationsPage() {
  const session = usePlatformSession();
  const { pt } = usePlatformI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const apiClient = session?.apiClient;
  const workspace = session?.activeWorkspace;

  const requestedTab = searchParams.get("tab");
  const activeTab = VALID_TABS.has(requestedTab) ? requestedTab : "ai";

  const [aiCfg, setAiCfg] = useState(null);
  const [ghConn, setGhConn] = useState(null);

  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const loadWorkspaceIntegrations = useCallback(async () => {
    if (!apiClient || !workspace) return;
    try {
      const c = await apiClient.getWorkspaceAiConfig(workspace.id);
      setAiCfg(c);
    } catch {
      setAiCfg(null);
    }

    try {
      const g = await apiClient.getGitHubConnection(workspace.id);
      setGhConn(g);
    } catch {
      setGhConn(null);
    }
  }, [apiClient, workspace]);

  useEffect(() => {
    loadWorkspaceIntegrations();
  }, [loadWorkspaceIntegrations]);

  const handleTabChange = (nextKey) => {
    if (nextKey === "ai") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextKey }, { replace: true });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="ddb-row-sm-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {pt("int.pageTitle")}
          </h1>
          <p
            className="text-sm mt-1"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {pt("int.pageSubtitle")}
          </p>
        </div>
        {workspace && (
          <Tag size="large" color="blue" className="shrink-0 self-start">
            {workspace.name} · {pt(`ws.roleShort.${workspace.myRole}`)}
          </Tag>
        )}
      </div>

      <Tabs
        type="line"
        activeKey={activeTab}
        onChange={handleTabChange}
        lazyRender
      >
        {/* TAB 1: AI ARCHITECT (WORKSPACE) */}
        <TabPane
          itemKey="ai"
          tab={
            <span className="inline-flex items-center gap-2">
              <i className="fa-solid fa-wand-magic-sparkles text-xs" />
              <span>{pt("int.tabAi")}</span>
              <Tag size="small" color="blue">
                {pt("int.scopeWorkspace")}
              </Tag>
            </span>
          }
        >
          <div className="pt-5 max-w-3xl space-y-4">
            {!isAdmin && (
              <Banner
                type="info"
                fullMode={false}
                closeIcon={null}
                description={pt("int.adminRequired")}
              />
            )}

            <section
              className="p-6 rounded-xl space-y-5"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold">
                    {pt("int.aiCardTitle")}
                  </h2>
                  <p
                    className="text-xs mt-1"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {pt("int.aiCardDesc")}
                  </p>
                </div>
                <Tag
                  color={aiCfg?.configured ? "green" : "grey"}
                  size="small"
                  className="shrink-0"
                >
                  {aiCfg?.configured
                    ? pt("int.aiConfigured", { model: aiCfg.model })
                    : pt("ai.notConfigured")}
                </Tag>
              </div>

              <AiProviderConfigForm
                apiClient={apiClient}
                workspace={workspace}
                isAdmin={isAdmin}
                cfgView={aiCfg}
                onSaved={setAiCfg}
              />
            </section>
          </div>
        </TabPane>

        {/* TAB 2: GITHUB (WORKSPACE) */}
        <TabPane
          itemKey="github"
          tab={
            <span className="inline-flex items-center gap-2">
              <IconGithubLogo size="small" />
              <span>{pt("int.tabGithub")}</span>
              <Tag size="small" color="blue">
                {pt("int.scopeWorkspace")}
              </Tag>
            </span>
          }
        >
          <div className="pt-5 space-y-4">
            {!isAdmin && (
              <Banner
                type="info"
                fullMode={false}
                closeIcon={null}
                description={pt("int.adminRequired")}
              />
            )}

            <section
              className="p-6 rounded-xl space-y-5"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold flex items-center gap-2">
                    <IconGithubLogo />
                    <span>{pt("int.ghCardTitle")}</span>
                  </h2>
                  <p
                    className="text-xs mt-1"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {pt("int.ghCardDesc")}
                  </p>
                </div>
                <Tag
                  color={ghConn?.connected ? "green" : "grey"}
                  size="small"
                  className="shrink-0"
                >
                  {ghConn?.connected
                    ? pt("gh.connected", { hint: ghConn.tokenHint })
                    : pt("gh.disconnected")}
                </Tag>
              </div>

              <GitHubConnectionForm
                apiClient={apiClient}
                workspace={workspace}
                isAdmin={isAdmin}
                connection={ghConn}
                onConnectionChange={setGhConn}
              />
            </section>
          </div>
        </TabPane>

        {/* TAB 3: MCP & PERSONAL API KEYS */}
        <TabPane
          itemKey="mcp"
          tab={
            <span className="inline-flex items-center gap-2">
              <IconKey size="small" />
              <span>{pt("int.tabMcp")}</span>
              <Tag size="small" color="violet">
                {pt("int.scopePersonal")}
              </Tag>
            </span>
          }
        >
          <div className="pt-5">
            <DashboardApiKeysPage embedded />
          </div>
        </TabPane>
      </Tabs>
    </div>
  );
}
