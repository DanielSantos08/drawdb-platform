import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Input,
  Modal,
  Select,
  Tag,
  TextArea,
  Toast,
} from "@douyinfe/semi-ui";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function AiAssistantSidePanel() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);

  // Provider config state
  const [provider, setProvider] = useState("openai_compatible");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [cfgView, setCfgView] = useState(null);

  const apiClient = platform?.apiClient;
  const diagramId = platform?.activeDiagramId;
  const workspace = platform?.activeWorkspace;
  const open = Boolean(platform?.aiPanelOpen);

  const loadHistoryAndConfig = useCallback(async () => {
    if (!apiClient || !open) return;
    if (workspace) {
      try {
        const c = await apiClient.getWorkspaceAiConfig(workspace.id);
        setCfgView(c);
        setProvider(c.provider || "openai_compatible");
        setBaseUrl(c.baseUrl || "https://api.openai.com/v1");
        setModel(c.model || "gpt-4o-mini");
      } catch {
        setCfgView(null);
      }
    }
    if (diagramId) {
      try {
        const list = await apiClient.listAiMessages(diagramId);
        setMessages(list);
      } catch {
        setMessages([]);
      }
    }
  }, [apiClient, open, workspace, diagramId]);

  useEffect(() => {
    loadHistoryAndConfig();
  }, [loadHistoryAndConfig]);

  if (!platform || !open) return null;

  const canWrite = platform.diagramAccess?.canWrite !== false;
  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const handleSend = async () => {
    if (!prompt.trim() || !diagramId) return;
    const text = prompt.trim();
    setPrompt("");
    setSending(true);
    try {
      const res = await apiClient.sendAiChat(diagramId, text);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      if (res.assistantMessage?.toolCalls?.some((t) => t.ok)) {
        const latest = await apiClient.getDiagram(diagramId);
        if (latest) platform.applyFullServerRecord?.(latest);
      }
    } catch (err) {
      Toast.error(err.message || pt("ai.chatError"));
    } finally {
      setSending(false);
    }
  };

  const handleSaveAiConfig = async () => {
    if (!workspace || !model.trim()) return;
    try {
      const saved = await apiClient.updateWorkspaceAiConfig(workspace.id, {
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setCfgView(saved);
      setApiKey("");
      setConfigOpen(false);
      Toast.success(pt("ai.configSaved"));
    } catch (err) {
      Toast.error(err.message || pt("ai.configError"));
    }
  };

  return (
    <div
      className="fixed right-3 top-[72px] bottom-[68px] w-[340px] max-w-[calc(100vw-24px)] z-30 rounded-xl shadow-2xl flex flex-col overflow-hidden theme"
      style={{
        border: "1px solid var(--semi-color-border)",
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      <div
        className="px-3.5 py-3 flex items-center justify-between gap-2"
        style={{ borderBottom: "1px solid var(--semi-color-border)" }}
      >
        <div className="min-w-0">
          <div className="font-semibold text-sm flex items-center gap-2">
            <span className="truncate">{pt("ai.title")}</span>
            {!canWrite && (
              <Tag size="small" color="amber">
                {pt("common.readOnlyShort")}
              </Tag>
            )}
          </div>
          <div
            className="text-[11px] truncate"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {cfgView?.configured ? `${cfgView.model}` : pt("ai.notConfigured")}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isAdmin && (
            <Button
              size="small"
              type="tertiary"
              onClick={() => setConfigOpen(true)}
            >
              {pt("ai.configBtn")}
            </Button>
          )}
          <Button
            size="small"
            type="tertiary"
            onClick={() => platform.setAiPanelOpen(false)}
          >
            ✕
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!cfgView?.configured && (
          <Banner
            type="info"
            fullMode={false}
            closeIcon={null}
            description={pt("ai.setupBanner")}
          />
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`p-2.5 rounded-lg text-xs whitespace-pre-wrap ${
              m.role === "user" ? "ms-6 text-white" : "me-4"
            }`}
            style={
              m.role === "user"
                ? { backgroundColor: "var(--semi-color-primary)" }
                : {
                    backgroundColor: "var(--semi-color-fill-0)",
                    color: "var(--semi-color-text-0)",
                    border: "1px solid var(--semi-color-border)",
                  }
            }
          >
            <div>{m.content}</div>
            {m.toolCalls?.length > 0 && (
              <div
                className="mt-2 pt-1.5 space-y-1"
                style={{ borderTop: "1px solid var(--semi-color-border)" }}
              >
                {m.toolCalls.map((tc, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-1.5 text-[11px] min-w-0"
                  >
                    <Tag
                      size="small"
                      color={tc.ok ? "green" : "red"}
                      className="shrink-0"
                    >
                      {tc.name}
                    </Tag>
                    <span className="truncate min-w-0 opacity-80">
                      {tc.summary}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div
        className="p-3 space-y-2"
        style={{ borderTop: "1px solid var(--semi-color-border)" }}
      >
        <TextArea
          rows={2}
          value={prompt}
          onChange={setPrompt}
          disabled={sending || !diagramId}
          placeholder={
            canWrite ? pt("ai.placeholderWrite") : pt("ai.placeholderRead")
          }
          onEnterPress={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <Button
          type="primary"
          theme="solid"
          block
          loading={sending}
          disabled={!diagramId || !prompt.trim()}
          onClick={handleSend}
        >
          {pt("ai.sendBtn")}
        </Button>
      </div>

      <Modal
        title={pt("ai.configModalTitle")}
        visible={configOpen}
        onCancel={() => setConfigOpen(false)}
        onOk={handleSaveAiConfig}
        okText={pt("common.save")}
        cancelText={pt("common.cancel")}
      >
        <div className="space-y-3">
          <div>
            <div className="text-xs font-medium mb-1">
              {pt("ai.providerLabel")}
            </div>
            <Select
              value={provider}
              style={{ width: "100%" }}
              onChange={(v) => {
                setProvider(v);
                if (v === "openai_compatible")
                  setBaseUrl("https://api.openai.com/v1");
                if (v === "anthropic") setBaseUrl("https://api.anthropic.com");
                if (v === "gemini")
                  setBaseUrl("https://generativelanguage.googleapis.com");
              }}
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
          <div>
            <div className="text-xs font-medium mb-1">
              {pt("ai.baseUrlLabel")}
            </div>
            <Input
              value={baseUrl}
              onChange={setBaseUrl}
              placeholder="http://localhost:11434/v1"
            />
          </div>
          <div>
            <div className="text-xs font-medium mb-1">
              {pt("ai.modelLabel")}
            </div>
            <Input
              value={model}
              onChange={setModel}
              placeholder="gpt-4o-mini / claude-sonnet-4-20250514 / llama3.2"
            />
          </div>
          <div>
            <div className="text-xs font-medium mb-1">
              {pt("ai.apiKeyLabel")}
            </div>
            <Input
              mode="password"
              value={apiKey}
              onChange={setApiKey}
              placeholder={
                cfgView?.keyHint
                  ? pt("ai.apiKeyKeep", { hint: cfgView.keyHint })
                  : pt("ai.apiKeyPlaceholder")
              }
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
