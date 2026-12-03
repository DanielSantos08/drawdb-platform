import { useCallback, useEffect, useState } from "react";
import { Banner, Button, Input, Select, Tag, Toast } from "@douyinfe/semi-ui";
import { IconGithubLogo } from "@douyinfe/semi-icons";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";

const AI_PRESETS = [
  {
    label: "OpenAI",
    provider: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    label: "OpenRouter",
    provider: "openai_compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
  {
    label: "Groq",
    provider: "openai_compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
  },
  {
    label: "Ollama Local",
    provider: "openai_compatible",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5-coder:14b",
  },
];

export default function DashboardIntegrationsPage() {
  const session = usePlatformSession();
  const { pt } = usePlatformI18n();

  const apiClient = session?.apiClient;
  const workspace = session?.activeWorkspace;

  // AI provider state
  const [aiCfg, setAiCfg] = useState(null);
  const [provider, setProvider] = useState("openai_compatible");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [savingAi, setSavingAi] = useState(false);

  // GitHub state
  const [ghConn, setGhConn] = useState(null);
  const [ghToken, setGhToken] = useState("");
  const [ghApiBase, setGhApiBase] = useState("https://api.github.com");
  const [savingGh, setSavingGh] = useState(false);

  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const loadAll = useCallback(async () => {
    if (!apiClient || !workspace) return;
    try {
      const c = await apiClient.getWorkspaceAiConfig(workspace.id);
      setAiCfg(c);
      setProvider(c.provider || "openai_compatible");
      setBaseUrl(c.baseUrl || "https://api.openai.com/v1");
      setModel(c.model || "gpt-4o-mini");
    } catch {
      setAiCfg(null);
    }

    try {
      const g = await apiClient.getGitHubConnection(workspace.id);
      setGhConn(g);
      setGhApiBase(g.apiBaseUrl || "https://api.github.com");
    } catch {
      setGhConn(null);
    }
  }, [apiClient, workspace]);

  useEffect(() => {
    setApiKey("");
    setGhToken("");
    loadAll();
  }, [loadAll]);

  const handleSaveAi = async (e) => {
    e?.preventDefault();
    if (!workspace || !model.trim() || !isAdmin) return;
    setSavingAi(true);
    try {
      const saved = await apiClient.updateWorkspaceAiConfig(workspace.id, {
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setAiCfg(saved);
      setApiKey("");
      Toast.success(pt("ai.configSaved"));
    } catch (err) {
      Toast.error(err.message || pt("ai.configError"));
    } finally {
      setSavingAi(false);
    }
  };

  const handleSaveGitHub = async (e) => {
    e?.preventDefault();
    if (!workspace || !ghToken.trim() || !isAdmin) return;
    setSavingGh(true);
    try {
      const saved = await apiClient.connectGitHub(workspace.id, {
        token: ghToken.trim(),
        apiBaseUrl: ghApiBase.trim() || "https://api.github.com",
      });
      setGhConn(saved);
      setGhToken("");
      Toast.success(pt("gh.connectSuccess"));
    } catch (err) {
      Toast.error(err.message || pt("gh.connectError"));
    } finally {
      setSavingGh(false);
    }
  };

  const handleDisconnectGitHub = async () => {
    if (!workspace || !isAdmin) return;
    setSavingGh(true);
    try {
      await apiClient.disconnectGitHub(workspace.id);
      setGhConn({
        connected: false,
        apiBaseUrl: "https://api.github.com",
        tokenHint: null,
      });
      Toast.info(pt("gh.disconnectedToast"));
    } catch (err) {
      Toast.error(err.message || pt("gh.disconnectError"));
    } finally {
      setSavingGh(false);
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

      {!isAdmin && (
        <Banner
          type="info"
          fullMode={false}
          closeIcon={null}
          description={pt("int.adminRequired")}
        />
      )}

      <div className="ddb-grid-2col-xl gap-6">
        {/* AI Architect Card */}
        <section
          className="p-6 rounded-xl space-y-5"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <i className="fa-solid fa-wand-magic-sparkles text-sm" />
                <span>{pt("int.aiCardTitle")}</span>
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

          {/* Quick presets */}
          {isAdmin && (
            <div>
              <div
                className="text-[11px] font-medium uppercase tracking-wider mb-1.5"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("int.quickPresets")}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AI_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    size="small"
                    type="tertiary"
                    onClick={() => {
                      setProvider(preset.provider);
                      setBaseUrl(preset.baseUrl);
                      setModel(preset.model);
                    }}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSaveAi} className="space-y-3.5">
            <div>
              <label
                htmlFor="int-ai-provider"
                className="block text-xs font-medium mb-1"
              >
                {pt("ai.providerLabel")}
              </label>
              <Select
                id="int-ai-provider"
                value={provider}
                onChange={setProvider}
                disabled={!isAdmin}
                style={{ width: "100%" }}
                optionList={[
                  {
                    value: "openai_compatible",
                    label: pt("ai.providerOpenAi"),
                  },
                  { value: "anthropic", label: pt("ai.providerAnthropic") },
                  { value: "gemini", label: pt("ai.providerGemini") },
                ]}
              />
            </div>

            {provider === "openai_compatible" && (
              <div>
                <label
                  htmlFor="int-ai-baseurl"
                  className="block text-xs font-medium mb-1"
                >
                  {pt("ai.baseUrlLabel")}
                </label>
                <Input
                  id="int-ai-baseurl"
                  value={baseUrl}
                  onChange={setBaseUrl}
                  disabled={!isAdmin}
                  placeholder="https://api.openai.com/v1"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="int-ai-model"
                className="block text-xs font-medium mb-1"
              >
                {pt("ai.modelLabel")}
              </label>
              <Input
                id="int-ai-model"
                value={model}
                onChange={setModel}
                disabled={!isAdmin}
                placeholder="gpt-4o-mini"
              />
            </div>

            <div>
              <label
                htmlFor="int-ai-key"
                className="block text-xs font-medium mb-1"
              >
                {pt("ai.apiKeyLabel")}
              </label>
              <Input
                id="int-ai-key"
                mode="password"
                value={apiKey}
                onChange={setApiKey}
                disabled={!isAdmin}
                placeholder={
                  aiCfg?.keyHint
                    ? pt("ai.apiKeyKeep", { hint: aiCfg.keyHint })
                    : pt("ai.apiKeyPlaceholder")
                }
              />
            </div>

            {isAdmin && (
              <div className="pt-1">
                <Button
                  htmlType="submit"
                  type="primary"
                  theme="solid"
                  loading={savingAi}
                  disabled={!model.trim()}
                >
                  {pt("common.save")}
                </Button>
              </div>
            )}
          </form>
        </section>

        {/* GitHub Connection Card */}
        <section
          className="p-6 rounded-xl space-y-5 flex flex-col justify-between"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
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

            <form onSubmit={handleSaveGitHub} className="space-y-3.5">
              <div>
                <label
                  htmlFor="int-gh-token"
                  className="block text-xs font-medium mb-1"
                >
                  {pt("gh.tokenLabel")}
                </label>
                <Input
                  id="int-gh-token"
                  mode="password"
                  value={ghToken}
                  onChange={setGhToken}
                  disabled={!isAdmin}
                  placeholder={
                    ghConn?.connected
                      ? pt("ai.apiKeyKeep", { hint: ghConn.tokenHint })
                      : "github_pat_..."
                  }
                />
              </div>

              <div>
                <label
                  htmlFor="int-gh-base"
                  className="block text-xs font-medium mb-1"
                >
                  {pt("gh.apiBaseLabel")}
                </label>
                <Input
                  id="int-gh-base"
                  value={ghApiBase}
                  onChange={setGhApiBase}
                  disabled={!isAdmin}
                  placeholder="https://api.github.com"
                />
              </div>

              {isAdmin && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    htmlType="submit"
                    type="primary"
                    theme="solid"
                    loading={savingGh}
                    disabled={!ghToken.trim()}
                  >
                    {pt("gh.saveTokenBtn")}
                  </Button>
                  {ghConn?.connected && (
                    <Button
                      type="danger"
                      theme="light"
                      loading={savingGh}
                      onClick={handleDisconnectGitHub}
                    >
                      {pt("gh.disconnectBtn")}
                    </Button>
                  )}
                </div>
              )}
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
