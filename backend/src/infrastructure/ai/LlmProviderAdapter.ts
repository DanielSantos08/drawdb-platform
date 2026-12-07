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
}

export interface LlmInvokeConfig {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string | null;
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

export class LlmProviderAdapter {
  async complete(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
  ): Promise<LlmCompletionResult> {
    const safeBaseUrl = assertSafeOutboundUrl(config.baseUrl, "LLM base URL");
    const safeConfig: LlmInvokeConfig = { ...config, baseUrl: safeBaseUrl };
    switch (safeConfig.provider) {
      case "anthropic":
        return this.completeAnthropic(safeConfig, messages, tools);
      case "gemini":
        return this.completeGemini(safeConfig, messages, tools);
      case "openai_compatible":
      default:
        return this.completeOpenAiCompatible(safeConfig, messages, tools);
    }
  }

  private async completeOpenAiCompatible(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
  ): Promise<LlmCompletionResult> {
    const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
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

    const payload: Record<string, unknown> = {
      model: config.model,
      messages: wireMessages,
      temperature: 0.2,
    };
    if (tools.length > 0) {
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

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `AI provider request failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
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
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    const parsedToolCalls: LlmToolCallRequest[] = (msg?.tool_calls ?? []).map(
      (tc, idx) => {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments
            ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
            : {};
        } catch {
          parsedArgs = {};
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
    };
  }

  private async completeAnthropic(
    config: LlmInvokeConfig,
    messages: LlmChatMessage[],
    tools: LlmToolDefinition[],
  ): Promise<LlmCompletionResult> {
    const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/v1/messages`;
    const systemPrompt = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");

    const nonSystem = messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        if (m.role === "tool") {
          return {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: m.toolCallId ?? "tool_0",
                content: m.content,
              },
            ],
          };
        }
        if (m.role === "assistant" && m.toolCalls?.length) {
          return {
            role: "assistant",
            content: [
              ...(m.content ? [{ type: "text", text: m.content }] : []),
              ...m.toolCalls.map((tc) => ({
                type: "tool_use",
                id: tc.id,
                name: tc.name,
                input: tc.arguments,
              })),
            ],
          };
        }
        return { role: m.role, content: m.content };
      });

    const payload: Record<string, unknown> = {
      model: config.model,
      max_tokens: 2048,
      system: systemPrompt,
      messages: nonSystem,
    };
    if (tools.length > 0) {
      payload.tools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(config.apiKey ? { "x-api-key": config.apiKey } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `Anthropic request failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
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

    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

    const payload: Record<string, unknown> = {
      ...(systemText
        ? { systemInstruction: { parts: [{ text: systemText }] } }
        : {}),
      contents,
    };
    if (tools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ];
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new DomainError(
        `Gemini request failed (HTTP ${res.status}): ${errText.slice(0, 240)}`,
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
