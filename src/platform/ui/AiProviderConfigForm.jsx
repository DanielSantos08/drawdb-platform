import { useEffect, useMemo, useState } from "react";
import { Button, Input, Select, Tag, Toast } from "@douyinfe/semi-ui";
import { usePlatformI18n } from "../i18n/platformI18n";

export const AI_PROVIDER_PRESETS = [
  {
    id: "openai",
    labelKey: "ai.providerOpenAi",
    backendProvider: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    showUrlByDefault: false,
  },
  {
    id: "openrouter",
    labelKey: "ai.providerOpenRouter",
    backendProvider: "openai_compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    showUrlByDefault: false,
  },
  {
    id: "groq",
    labelKey: "ai.providerGroq",
    backendProvider: "openai_compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    showUrlByDefault: false,
  },
  {
    id: "ollama",
    labelKey: "ai.providerOllama",
    backendProvider: "openai_compatible",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "qwen2.5-coder:14b",
    showUrlByDefault: true,
  },
  {
    id: "anthropic",
    labelKey: "ai.providerAnthropic",
    backendProvider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    showUrlByDefault: false,
  },
  {
    id: "gemini",
    labelKey: "ai.providerGemini",
    backendProvider: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    defaultModel: "gemini-2.0-flash",
    showUrlByDefault: false,
  },
  {
    id: "custom",
    labelKey: "ai.providerCustom",
    backendProvider: "openai_compatible",
    baseUrl: "",
    defaultModel: "gpt-4o-mini",
    showUrlByDefault: true,
  },
];

export function detectPresetId(cfg) {
  if (!cfg) return "openai";
  if (cfg.provider === "anthropic") return "anthropic";
  if (cfg.provider === "gemini") return "gemini";
  const url = String(cfg.baseUrl || "").toLowerCase();
  if (url.includes("openrouter.ai")) return "openrouter";
  if (url.includes("groq.com")) return "groq";
  if (url.includes("11434") || url.includes("ollama")) return "ollama";
  if (!url || url.includes("api.openai.com")) return "openai";
  return "custom";
}

export default function AiProviderConfigForm({
  apiClient,
  workspace,
  isAdmin,
  cfgView,
  onSaved,
  compact = false,
  onCancel,
}) {
  const { pt } = usePlatformI18n();

  const [presetId, setPresetId] = useState(() => detectPresetId(cfgView));
  const [baseUrl, setBaseUrl] = useState(
    cfgView?.baseUrl || "https://api.openai.com/v1",
  );
  const [model, setModel] = useState(cfgView?.model || "gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const detected = detectPresetId(cfgView);
    setPresetId(detected);
    if (cfgView?.baseUrl) setBaseUrl(cfgView.baseUrl);
    if (cfgView?.model) setModel(cfgView.model);
    setApiKey("");
    setShowAdvancedUrl(detected === "custom" || detected === "ollama");
  }, [cfgView]);

  const activePreset = useMemo(
    () =>
      AI_PROVIDER_PRESETS.find((p) => p.id === presetId) ||
      AI_PROVIDER_PRESETS[0],
    [presetId],
  );

  const handleSelectPreset = (nextId) => {
    const preset =
      AI_PROVIDER_PRESETS.find((p) => p.id === nextId) ||
      AI_PROVIDER_PRESETS[0];
    setPresetId(preset.id);
    if (preset.baseUrl) {
      setBaseUrl(preset.baseUrl);
    }
    setModel(preset.defaultModel);
    setShowAdvancedUrl(preset.showUrlByDefault);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!apiClient || !workspace || !model.trim() || !isAdmin) return;
    setSaving(true);
    try {
      const saved = await apiClient.updateWorkspaceAiConfig(workspace.id, {
        provider: activePreset.backendProvider,
        baseUrl: baseUrl.trim() || activePreset.baseUrl || undefined,
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setApiKey("");
      Toast.success(pt("ai.configSaved"));
      onSaved?.(saved);
    } catch (err) {
      Toast.error(err.message || pt("ai.configError"));
    } finally {
      setSaving(false);
    }
  };

  const quickChips = AI_PROVIDER_PRESETS.filter((p) => p.id !== "custom");

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Quick Provider Chips */}
      {isAdmin && (
        <div className="space-y-1.5">
          <div
            className="text-[11px] font-medium uppercase tracking-wider"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {pt("int.quickPresets")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {quickChips.map((preset) => {
              const selected = preset.id === presetId;
              return (
                <Button
                  key={preset.id}
                  size="small"
                  type={selected ? "primary" : "tertiary"}
                  theme={selected ? "light" : "borderless"}
                  onClick={() => handleSelectPreset(preset.id)}
                >
                  {pt(preset.labelKey)}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {/* Explicit Provider Select */}
      <div>
        <label
          htmlFor={`ai-provider-${compact ? "modal" : "page"}`}
          className="block text-xs font-medium mb-1"
        >
          {pt("ai.providerLabel")}
        </label>
        <Select
          id={`ai-provider-${compact ? "modal" : "page"}`}
          value={presetId}
          onChange={handleSelectPreset}
          disabled={!isAdmin}
          style={{ width: "100%" }}
          optionList={AI_PROVIDER_PRESETS.map((p) => ({
            value: p.id,
            label: pt(p.labelKey),
          }))}
        />
      </div>

      {/* Model */}
      <div>
        <label
          htmlFor={`ai-model-${compact ? "modal" : "page"}`}
          className="block text-xs font-medium mb-1"
        >
          {pt("ai.modelLabel")}
        </label>
        <Input
          id={`ai-model-${compact ? "modal" : "page"}`}
          value={model}
          onChange={setModel}
          disabled={!isAdmin}
          placeholder={activePreset.defaultModel}
        />
      </div>

      {/* API Key */}
      <div>
        <label
          htmlFor={`ai-key-${compact ? "modal" : "page"}`}
          className="block text-xs font-medium mb-1"
        >
          {pt("ai.apiKeyLabel")}
        </label>
        <Input
          id={`ai-key-${compact ? "modal" : "page"}`}
          mode="password"
          value={apiKey}
          onChange={setApiKey}
          disabled={!isAdmin}
          placeholder={
            cfgView?.keyHint
              ? pt("ai.apiKeyKeep", { hint: cfgView.keyHint })
              : pt("ai.apiKeyPlaceholder")
          }
        />
      </div>

      {/* Base URL (auto-populated; shown by default for Ollama/Custom, toggleable for others) */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label
            htmlFor={`ai-baseurl-${compact ? "modal" : "page"}`}
            className="text-xs font-medium"
          >
            {pt("ai.baseUrlLabel")}
          </label>
          {!activePreset.showUrlByDefault && (
            <button
              type="button"
              className="text-[11px] underline cursor-pointer"
              style={{ color: "var(--semi-color-link)" }}
              onClick={() => setShowAdvancedUrl((v) => !v)}
            >
              {pt("ai.advancedUrlToggle")}
            </button>
          )}
        </div>
        {showAdvancedUrl || activePreset.showUrlByDefault ? (
          <Input
            id={`ai-baseurl-${compact ? "modal" : "page"}`}
            value={baseUrl}
            onChange={setBaseUrl}
            disabled={!isAdmin}
            placeholder={
              activePreset.baseUrl || "https://your-llm-gateway.example/v1"
            }
          />
        ) : (
          <div
            className="px-3 py-1.5 rounded-md text-xs font-mono truncate flex items-center justify-between gap-2"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
              color: "var(--semi-color-text-2)",
            }}
          >
            <span className="truncate">{baseUrl || activePreset.baseUrl}</span>
            <Tag size="small" color="green" className="shrink-0">
              Auto
            </Tag>
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="flex items-center justify-end gap-2 pt-2">
          {onCancel && (
            <Button type="tertiary" onClick={onCancel}>
              {pt("common.cancel")}
            </Button>
          )}
          <Button
            htmlType="submit"
            type="primary"
            theme="solid"
            loading={saving}
            disabled={!model.trim()}
          >
            {pt("common.save")}
          </Button>
        </div>
      )}
    </form>
  );
}
