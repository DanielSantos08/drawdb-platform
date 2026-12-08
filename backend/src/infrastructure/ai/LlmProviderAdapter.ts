import type { AiProviderKind } from "../../domain/entities/ai.js";
import { DomainError } from "../../domain/errors.js";
import { assertSafeOutboundUrl } from "../security/urlSecurity.js";

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: LlmToolCallRequest[];
}

export interface LlmCompletionResult {
  content: string;
  toolCalls: LlmToolCallRequest[];
  toolsFallbackUsed?: boolean;
}

export interface LlmInvokeConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string | null;
}

export interface LlmConnectionTestResult {
  ok: boolean;
  provider: AiProviderKind;
  model: string;
  baseUrl: string;
  latencyMs: number;
  message: string;
  availableModels?: string[];
}

export function defaultBaseUrlForProvider(provider: AiProviderKind): string {
  switch (provider) {
    case "anthropic":
      return "https://api.anthropic.com";
    case "gemini":
      return "https://generativelanguage.googleapis.com";
    case "openai_compatible":
    default:
      return "https://api.openai.com/v1";
  }
}

export function isLocalLlmUrl(baseUrl: string): boolean {
  return /(localhost|127\.0\.0\.1|::1|host\.docker\.internal|ollama|:11434|:1234)/i.test(
    baseUrl,
  );
}

function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    /(^|\/)o[134](-|$)/.test(m) ||
    /(^|\/)gpt-5/.test(m) ||
    m.includes("deepseek-r1")
  );
}

/**
 * Gemini's functionDeclarations schema rejects JSON Schema union `type: ["number", "string"]`
 * arrays and unsupported keywords like `additionalProperties`. Normalize recursively.
 */
function sanitizeSchemaForGemini(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeSchemaForGemini(item));
  }
  if (!node || typeof node !== "object") {
    return node;
  }
  const obj = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "additionalProperties" || k === "$schema") continue;
    if (k === "type" && Array.isArray(v)) {
      const preferred =
        v.find((t) => t === "string") ??
        v.find((t) => typeof t === "string" && t !== "null") ??
        "string";
      out[k] = String(preferred);
      continue;
    }
    out[k] = sanitizeSchemaForGemini(v);
  }
  return out;
}

function formatFetchNetworkError(err: unknown, baseUrl: string): DomainError {
  const msg = err instanceof Error ? err.message : String(err);
  const isAbort =
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError");
  if (isAbort) {
    return new DomainError(
      isLocalLlmUrl(baseUrl)
        ? `Local LLM request timed out at ${baseUrl}. Make sure the model is loaded in Ollama and try a smaller prompt or faster model.`
        : `AI provider request timed out at ${baseUrl}.`,
      "AI_PROVIDER_TIMEOUT",
      504,
    );
  }
  const localHint = isLocalLlmUrl(baseUrl)
    ? " Make sure Ollama is running (e.g. `ollama serve`). If drawDB Platform is running inside Docker, use `http://host.docker.internal:11434/v1` instead of `localhost`."
    : "";
  return new DomainError(
    `Could not reach AI provider at ${baseUrl}: ${msg}.${localHint}`,
    "AI_PROVIDER_UNREACHABLE",
    502,
  );
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  baseUrl: string,
  timeoutMs: number,
  maxRetries = 2,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (
        (res.status === 429 || res.status === 503 || res.status === 504) &&
        attempt < maxRetries
      ) {
        const delayMs = 800 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      const isAbort =
        err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError");
      if (isAbort || attempt >= maxRetries) {
        throw formatFetchNetworkError(err, baseUrl);
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw formatFetchNetworkError(lastError, baseUrl);
}

export class LlmProviderAdapter {
  async complete(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    options?: { maxTokens?: number; signal?: AbortSignal },
  ): Promise<LlmCompletionResult> {
    const safeBaseUrl = assertSafeOutboundUrl(config.baseUrl, "LLM base URL");
    const safeConfig: LlmInvokeConfig = { ...config, baseUrl: safeBaseUrl };
    switch (safeConfig.provider) {
      case "anthropic":
        return this.completeAnthropic(safeConfig, messages, tools, options);
      case "gemini":
        return this.completeGemini(safeConfig, messages, tools, options);
      case "openai_compatible":
      default:
        return this.completeOpenAiCompatible(safeConfig, messages, tools, options);
    }
  }

  /**
   * Streams text tokens live via `onDelta` while still accumulating structured
   * tool calls cleanly across fragmented SSE chunks.
   */
  async completeStream(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    callbacks: { onDelta: (text: string) => void; signal?: AbortSignal },
    options?: { maxTokens?: number },
  ): Promise<LlmCompletionResult> {
    const safeBaseUrl = assertSafeOutboundUrl(config.baseUrl, "LLM base URL");
    const safeConfig: LlmInvokeConfig = { ...config, baseUrl: safeBaseUrl };
    if (safeConfig.provider === "openai_compatible") {
      return this.streamOpenAiCompatible(safeConfig, messages, tools, callbacks, options);
    }
    const res = await this.complete(safeConfig, messages, tools, {
      ...options,
      signal: callbacks.signal,
    });
    if (res.content) {
      callbacks.onDelta(res.content);
    }
    return res;
  }

  /**
   * Lists available models for local Ollama (`/api/tags`) or OpenAI-compatible (`/models`).
   */
  async discoverModels(
    provider: AiProviderKind,
    baseUrl: string,
    apiKey: string | null,
  ): Promise<string[]> {
    const safeBaseUrl = assertSafeOutboundUrl(baseUrl, "LLM base URL");
    if (provider !== "openai_compatible") {
      return [];
    }

    // Try Ollama native /api/tags first when pointing to Ollama/local
    if (isLocalLlmUrl(safeBaseUrl)) {
      const ollamaRoot = safeBaseUrl.replace(/\/v1\/?$/i, "");
      try {
        const res = await fetch(`${ollamaRoot}/api/tags`, {
          method: "GET",
          signal: AbortSignal.timeout(6_000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            models?: Array<{ name?: string; model?: string }>;
          };
          const names = (data.models ?? [])
            .map((m) => m.name || m.model || "")
            .filter(Boolean);
          if (names.length > 0) return names;
        }
      } catch {
        // Fall through to OpenAI-compatible /models
      }
    }

    try {
      const res = await fetch(`${safeBaseUrl.replace(/\/+$/, "")}/models`, {
        method: "GET",
        headers: {
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      return (data.data ?? [])
        .map((m) => m.id || "")
        .filter(Boolean)
        .slice(0, 60);
    } catch {
      return [];
    }
  }

  /**
   * Tests provider connectivity, authentication, and model availability.
   */
  async testConnection(
    config: LlmInvokeConfig,
  ): Promise<LlmConnectionTestResult> {
    const started = Date.now();
    const safeBaseUrl = assertSafeOutboundUrl(config.baseUrl, "LLM base URL");
    const safeConfig: LlmInvokeConfig = { ...config, baseUrl: safeBaseUrl };

    // For local Ollama, check /api/tags first to give instant, helpful feedback
    if (
      safeConfig.provider === "openai_compatible" &&
      isLocalLlmUrl(safeBaseUrl)
    ) {
      const models = await this.discoverModels(
        safeConfig.provider,
        safeBaseUrl,
        safeConfig.apiKey,
      );
      if (models.length > 0) {
        const hasExact = models.some(
          (m) =>
            m === safeConfig.model ||
            m === `${safeConfig.model}:latest` ||
            m.split(":")[0] === safeConfig.model,
        );
        if (!hasExact) {
          return {
            ok: false,
            provider: safeConfig.provider,
            model: safeConfig.model,
            baseUrl: safeBaseUrl,
            latencyMs: Date.now() - started,
            message: `Connected to Ollama, but model "${safeConfig.model}" is not installed. Installed models: ${models.slice(0, 8).join(", ")}`,
            availableModels: models,
          };
        }
        return {
          ok: true,
          provider: safeConfig.provider,
          model: safeConfig.model,
          baseUrl: safeBaseUrl,
          latencyMs: Date.now() - started,
          message: `Connected to local Ollama (${models.length} model(s) detected; "${safeConfig.model}" ready).`,
          availableModels: models,
        };
      }
    }

    // Minimal 1-turn probe without tools (tiny maxTokens so OpenRouter doesn't reserve 128K!)
    await this.complete(
      safeConfig,
      [{ role: "user", content: "Reply with OK." }],
      [],
      { maxTokens: 32 },
    );
    return {
      ok: true,
      provider: safeConfig.provider,
      model: safeConfig.model,
      baseUrl: safeBaseUrl,
      latencyMs: Date.now() - started,
      message: `Connected successfully to ${safeConfig.model}.`,
    };
  }

  private async completeOpenAiCompatible(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    options?: { maxTokens?: number },
  ): Promise<LlmCompletionResult> {
    const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const isLocal = isLocalLlmUrl(config.baseUrl);
    const timeoutMs = isLocal ? 180_000 : 60_000;
    const defaultMaxTokens = options?.maxTokens ?? (isLocal ? 2048 : 2048);

    const buildBody = (
      includeTools: boolean,
      maxTokensOverride?: number,
    ): Record<string, unknown> => {
      const wireMessages = messages.map((m) => {
        if (m.role === "tool") {
          return {
            role: "tool",
            tool_call_id: m.toolCallId ?? "call_0",
            content: m.content,
          };
        }
        if (m.role === "assistant" && m.toolCalls?.length) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: {
                name: tc.name,
                arguments: JSON.stringify(tc.arguments),
              },
            })),
          };
        }
        return { role: m.role, content: m.content };
      });

      const resolvedMaxTokens = maxTokensOverride ?? defaultMaxTokens;
      const payload: Record<string, unknown> = {
        model: config.model,
        messages: wireMessages,
      };
      if (isReasoningModel(config.model)) {
        payload.max_completion_tokens = resolvedMaxTokens;
      } else {
        payload.temperature = 0.2;
        payload.max_tokens = resolvedMaxTokens;
      }
      if (includeTools && tools.length > 0) {
        payload.tools = tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
        payload.tool_choice = "auto";
      }
      return payload;
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(config.apiKey && !isLocal
        ? { Authorization: `Bearer ${config.apiKey}` }
        : config.apiKey && isLocal
          ? { Authorization: `Bearer ${config.apiKey}` }
          : {}),
    };

    let res = await fetchWithRetry(
      endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(buildBody(tools.length > 0)),
      },
      config.baseUrl,
      timeoutMs,
    );

    let toolsFallbackUsed = false;

    // Graceful automatic fallback when an Ollama or custom model does not support OpenAI `tools`
    if (!res.ok && res.status === 400 && tools.length > 0) {
      const errText = await res.text().catch(() => "");
      if (
        /does not support tools|tool_choice|tools.*not supported|function calling/i.test(
          errText,
        )
      ) {
        toolsFallbackUsed = true;
        res = await fetchWithRetry(
          endpoint,
          {
            method: "POST",
            headers,
            body: JSON.stringify(buildBody(false)),
          },
          config.baseUrl,
          timeoutMs,
        );
      } else {
        throw new DomainError(
          `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
          "AI_PROVIDER_ERROR",
          502,
        );
      }
    }

    // Auto-cap max_tokens if OpenRouter returns HTTP 402 ("can only afford N")
    if (!res.ok && res.status === 402) {
      const errText = await res.text().catch(() => "");
      const affordMatch = errText.match(/can only afford\s+(\d+)/i);
      const affordable = affordMatch ? Number(affordMatch[1]) : 0;
      if (affordable >= 128 && affordable < defaultMaxTokens) {
        const capped = Math.max(64, Math.floor(affordable * 0.8));
        res = await fetchWithRetry(
          endpoint,
          {
            method: "POST",
            headers,
            body: JSON.stringify(buildBody(!toolsFallbackUsed && tools.length > 0, capped)),
          },
          config.baseUrl,
          timeoutMs,
        );
      } else {
        throw new DomainError(
          `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
          "AI_PROVIDER_ERROR",
          502,
        );
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
        "AI_PROVIDER_ERROR",
        502,
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string | Record<string, unknown> };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    const parsedToolCalls: LlmToolCallRequest[] = (msg?.tool_calls ?? []).map(
      (tc, idx) => {
        let parsedArgs: Record<string, unknown> = {};
        const rawArgs = tc.function?.arguments;
        if (typeof rawArgs === "string") {
          try {
            parsedArgs = rawArgs
              ? (JSON.parse(rawArgs) as Record<string, unknown>)
              : {};
          } catch {
            parsedArgs = {};
          }
        } else if (rawArgs && typeof rawArgs === "object") {
          parsedArgs = rawArgs;
        }
        return {
          id: tc.id || `call_${idx}`,
          name: tc.function?.name || "",
          arguments: parsedArgs,
        };
      },
    );

    return {
      content: msg?.content ?? "",
      toolCalls: parsedToolCalls.filter((tc) => Boolean(tc.name)),
      ...(toolsFallbackUsed ? { toolsFallbackUsed: true } : {}),
    };
  }

  private async streamOpenAiCompatible(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    callbacks: { onDelta: (text: string) => void; signal?: AbortSignal },
    options?: { maxTokens?: number },
  ): Promise<LlmCompletionResult> {
    const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const isLocal = isLocalLlmUrl(config.baseUrl);
    const timeoutMs = isLocal ? 180_000 : 60_000;
    const defaultMaxTokens = options?.maxTokens ?? 2048;

    const buildBody = (
      includeTools: boolean,
      maxTokensOverride?: number,
    ): Record<string, unknown> => {
      const wireMessages = messages.map((m) => {
        if (m.role === "tool") {
          return {
            role: "tool",
            tool_call_id: m.toolCallId ?? "call_0",
            content: m.content,
          };
        }
        if (m.role === "assistant" && m.toolCalls?.length) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: {
                name: tc.name,
                arguments: JSON.stringify(tc.arguments),
              },
            })),
          };
        }
        return { role: m.role, content: m.content };
      });

      const resolvedMaxTokens = maxTokensOverride ?? defaultMaxTokens;
      const payload: Record<string, unknown> = {
        model: config.model,
        messages: wireMessages,
        stream: true,
      };
      if (isReasoningModel(config.model)) {
        payload.max_completion_tokens = resolvedMaxTokens;
      } else {
        payload.temperature = 0.2;
        payload.max_tokens = resolvedMaxTokens;
      }
      if (includeTools && tools.length > 0) {
        payload.tools = tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }));
        payload.tool_choice = "auto";
      }
      return payload;
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    };

    const makeSignal = () =>
      callbacks.signal
        ? AbortSignal.any([callbacks.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);

    const doFetch = async (includeTools: boolean, maxTokensOverride?: number) => {
      try {
        return await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(buildBody(includeTools, maxTokensOverride)),
          signal: makeSignal(),
        });
      } catch (err) {
        if (callbacks.signal?.aborted) {
          throw new DomainError("Generation stopped by user.", "AI_ABORTED", 499);
        }
        throw formatFetchNetworkError(err, config.baseUrl);
      }
    };

    let toolsFallbackUsed = false;
    let res = await doFetch(tools.length > 0);

    if (!res.ok && res.status === 400 && tools.length > 0) {
      const errText = await res.text().catch(() => "");
      if (
        /does not support tools|tool_choice|tools.*not supported|function calling/i.test(
          errText,
        )
      ) {
        toolsFallbackUsed = true;
        res = await doFetch(false);
      } else {
        throw new DomainError(
          `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
          "AI_PROVIDER_ERROR",
          502,
        );
      }
    }

    if (!res.ok && res.status === 402) {
      const errText = await res.text().catch(() => "");
      const affordMatch = errText.match(/can only afford\s+(\d+)/i);
      const affordable = affordMatch ? Number(affordMatch[1]) : 0;
      if (affordable >= 128 && affordable < defaultMaxTokens) {
        const capped = Math.max(64, Math.floor(affordable * 0.8));
        res = await doFetch(!toolsFallbackUsed && tools.length > 0, capped);
      } else {
        throw new DomainError(
          `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
          "AI_PROVIDER_ERROR",
          502,
        );
      }
    }

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
        "AI_PROVIDER_ERROR",
        502,
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullContent = "";
    const toolAcc = new Map<
      number,
      { id: string; name: string; argsRaw: string }
    >();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === "[DONE]") continue;
        let parsed: {
          choices?: Array<{
            delta?: {
              content?: string | null;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        };
        try {
          parsed = JSON.parse(dataStr) as typeof parsed;
        } catch {
          continue;
        }
        const delta = parsed.choices?.[0]?.delta;
        if (delta?.content) {
          fullContent += delta.content;
          callbacks.onDelta(delta.content);
        }
        if (delta?.tool_calls?.length) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const prev = toolAcc.get(idx) ?? {
              id: tc.id || `call_${idx}`,
              name: "",
              argsRaw: "",
            };
            if (tc.id) prev.id = tc.id;
            if (tc.function?.name) prev.name += tc.function.name;
            if (tc.function?.arguments) prev.argsRaw += tc.function.arguments;
            toolAcc.set(idx, prev);
          }
        }
      }
    }

    const toolCalls: LlmToolCallRequest[] = [];
    for (const [, acc] of Array.from(toolAcc.entries()).sort(
      (a, b) => a[0] - b[0],
    )) {
      if (!acc.name) continue;
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = acc.argsRaw
          ? (JSON.parse(acc.argsRaw) as Record<string, unknown>)
          : {};
      } catch {
        parsedArgs = {};
      }
      toolCalls.push({
        id: acc.id,
        name: acc.name,
        arguments: parsedArgs,
      });
    }

    return {
      content: fullContent,
      toolCalls,
      ...(toolsFallbackUsed ? { toolsFallbackUsed: true } : {}),
    };
  }

  private async completeAnthropic(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    options?: { maxTokens?: number },
  ): Promise<LlmCompletionResult> {
    const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/v1/messages`;
    const systemPrompt = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    // Anthropic requires strict alternating user/assistant roles, so consecutive
    // tool_result blocks (from parallel tool calls) MUST be merged into one user turn.
    const merged: Array<{ role: "user" | "assistant"; content: unknown[] }> = [];
    const pushBlock = (role: "user" | "assistant", blocks: unknown[]) => {
      const last = merged[merged.length - 1];
      if (last && last.role === role) {
        last.content.push(...blocks);
      } else {
        merged.push({ role, content: [...blocks] });
      }
    };

    for (const m of messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        pushBlock("user", [
          {
            type: "tool_result",
            tool_use_id: m.toolCallId ?? "tool_0",
            content: m.content,
          },
        ]);
      } else if (m.role === "assistant" && m.toolCalls?.length) {
        pushBlock("assistant", [
          ...(m.content ? [{ type: "text", text: m.content }] : []),
          ...m.toolCalls.map((tc) => ({
            type: "tool_use",
            id: tc.id,
            name: tc.name,
            input: tc.arguments,
          })),
        ]);
      } else {
        const role = m.role === "assistant" ? "assistant" : "user";
        pushBlock(role, [{ type: "text", text: m.content || " " }]);
      }
    }

    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: options?.maxTokens ?? 4096,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: merged,
    };
    if (tools.length > 0) {
      payload.tools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const res = await fetchWithRetry(
      endpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-version": "2023-06-01",
          ...(config.apiKey ? { "x-api-key": config.apiKey } : {}),
        },
        body: JSON.stringify(payload),
      },
      config.baseUrl,
      60_000,
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `Anthropic request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
        "AI_PROVIDER_ERROR",
        502,
      );
    }

    const data = (await res.json()) as {
      content?: Array<
        | { type: "text"; text: string }
        | {
            type: "tool_use";
            id: string;
            name: string;
            input: Record<string, unknown>;
          }
      >;
    };

    const textParts: string[] = [];
    const toolCalls: LlmToolCallRequest[] = [];
    for (const block of data.content ?? []) {
      if (block.type === "text") textParts.push(block.text);
      if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id,
          name: block.name,
          arguments: block.input ?? {},
        });
      }
    }

    return { content: textParts.join("\n").trim(), toolCalls };
  }

  private async completeGemini(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
    options?: { maxTokens?: number },
  ): Promise<LlmCompletionResult> {
    const base = config.baseUrl.replace(/\/+$/, "");
    const keyQuery = config.apiKey
      ? `?key=${encodeURIComponent(config.apiKey)}`
      : "";
    const endpoint = `${base}/v1beta/models/${encodeURIComponent(config.model)}:generateContent${keyQuery}`;

    const systemText = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    const contents: Array<{ role: "user" | "model"; parts: unknown[] }> = [];
    const pushParts = (role: "user" | "model", parts: unknown[]) => {
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push(...parts);
      } else {
        contents.push({ role, parts: [...parts] });
      }
    };

    for (const m of messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        let parsedResp: unknown = { result: m.content };
        try {
          const parsed = JSON.parse(m.content) as unknown;
          parsedResp =
            parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? parsed
              : { result: parsed };
        } catch {
          parsedResp = { result: m.content };
        }
        pushParts("user", [
          {
            functionResponse: {
              name: m.toolName || "tool",
              response: parsedResp,
            },
          },
        ]);
      } else if (m.role === "assistant" && m.toolCalls?.length) {
        pushParts("model", [
          ...(m.content ? [{ text: m.content }] : []),
          ...m.toolCalls.map((tc) => ({
            functionCall: {
              name: tc.name,
              args: tc.arguments,
            },
          })),
        ]);
      } else {
        const role = m.role === "assistant" ? "model" : "user";
        pushParts(role, [{ text: m.content || " " }]);
      }
    }

    const payload: Record<string, unknown> = {
      ...(systemText
        ? { systemInstruction: { parts: [{ text: systemText }] } }
        : {}),
      ...(options?.maxTokens
        ? { generationConfig: { maxOutputTokens: options.maxTokens } }
        : {}),
      contents,
    };
    if (tools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: sanitizeSchemaForGemini(t.parameters),
          })),
        },
      ];
    }

    const res = await fetchWithRetry(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
      config.baseUrl,
      60_000,
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `Gemini request failed (HTTP ${res.status}): ${errText.slice(0, 280)}`,
        "AI_PROVIDER_ERROR",
        502,
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const texts: string[] = [];
    const calls: LlmToolCallRequest[] = [];
    parts.forEach((p, idx) => {
      if (p.text) texts.push(p.text);
      if (p.functionCall?.name) {
        calls.push({
          id: `gemini_call_${idx}`,
          name: p.functionCall.name,
          arguments: p.functionCall.args ?? {},
        });
      }
    });

    return { content: texts.join("\n").trim(), toolCalls: calls };
  }
}
