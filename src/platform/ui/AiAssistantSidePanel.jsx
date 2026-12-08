import { copyTextToClipboard } from "../utils/clipboard";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Banner,
  Button,
  Modal,
  Tag,
  TextArea,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import { IconCopy, IconDeleteStroked, IconRefresh } from "@douyinfe/semi-icons";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import AiProviderConfigForm from "./AiProviderConfigForm";

function renderInlineMarkdown(text, keyPrefix) {
  const nodes = [];
  const pattern =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)]+)|\*[^*\n]+\*)/g;
  let lastIdx = 0;
  let match;
  let partIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-in-${partIdx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (match[2] && match[3]) {
      nodes.push(
        <a
          key={key}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline break-all"
          style={{ color: "var(--semi-color-link)" }}
        >
          {match[2]}
        </a>,
      );
    } else if (match[4]) {
      nodes.push(
        <a
          key={key}
          href={match[4]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline break-all"
          style={{ color: "var(--semi-color-link)" }}
        >
          {match[4]}
        </a>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(token);
    }
    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

function AiMarkdownMessage({ content, copyLabel, onCopyCode }) {
  const blocks = useMemo(() => {
    const raw = String(content ?? "");
    const segments = raw.split(/(```[\s\S]*?```)/g);
    const out = [];

    segments.forEach((seg, segIdx) => {
      if (!seg) return;
      if (seg.startsWith("```") && seg.endsWith("```")) {
        const inner = seg.slice(3, -3);
        const firstNewline = inner.indexOf("\n");
        const lang =
          firstNewline > 0 ? inner.slice(0, firstNewline).trim() : "";
        const code =
          firstNewline > 0
            ? inner.slice(firstNewline + 1).trimEnd()
            : inner.trim();
        out.push({ type: "code", lang, code, key: `code-${segIdx}` });
        return;
      }

      const lines = seg.split("\n");
      let idx = 0;
      while (idx < lines.length) {
        const line = lines[idx];
        const trimmed = line.trim();
        if (!trimmed) {
          idx += 1;
          continue;
        }

        // Heading (# / ## / ###)
        const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (headingMatch) {
          out.push({
            type: "heading",
            level: headingMatch[1].length,
            text: headingMatch[2],
            key: `h-${segIdx}-${idx}`,
          });
          idx += 1;
          continue;
        }

        // Unordered or ordered list block
        const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
        if (listMatch) {
          const ordered = /^\d+\.$/.test(listMatch[2]);
          const items = [];
          const startIdx = idx;
          while (idx < lines.length) {
            const m = lines[idx].match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
            if (!m) break;
            items.push({
              indent: m[1].length >= 2,
              text: m[3],
              key: `li-${segIdx}-${idx}`,
            });
            idx += 1;
          }
          out.push({
            type: ordered ? "ol" : "ul",
            items,
            key: `list-${segIdx}-${startIdx}`,
          });
          continue;
        }

        // Paragraph (group consecutive plain lines)
        const paraLines = [];
        const startIdx = idx;
        while (idx < lines.length) {
          const cur = lines[idx];
          if (
            !cur.trim() ||
            /^#{1,4}\s+/.test(cur.trim()) ||
            /^\s*([-*]|\d+\.)\s+/.test(cur)
          ) {
            break;
          }
          paraLines.push(cur);
          idx += 1;
        }
        out.push({
          type: "p",
          text: paraLines.join("\n"),
          key: `p-${segIdx}-${startIdx}`,
        });
      }
    });

    return out;
  }, [content]);

  return (
    <div className="ddb-ai-md leading-relaxed break-words">
      {blocks.map((block) => {
        if (block.type === "code") {
          return (
            <div key={block.key} className="relative">
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span
                  className="text-[10px] uppercase tracking-wider font-mono"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {block.lang || "code"}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded cursor-pointer"
                  style={{
                    color: "var(--semi-color-text-2)",
                    backgroundColor: "var(--semi-color-fill-1)",
                  }}
                  onClick={() => onCopyCode?.(block.code)}
                >
                  <IconCopy style={{ fontSize: 10 }} />
                  <span>{copyLabel}</span>
                </button>
              </div>
              <pre>
                <code>{block.code}</code>
              </pre>
            </div>
          );
        }

        if (block.type === "heading") {
          return (
            <div
              key={block.key}
              className="font-semibold text-[12.5px] pt-1"
              style={{ color: "var(--semi-color-text-0)" }}
            >
              {renderInlineMarkdown(block.text, block.key)}
            </div>
          );
        }

        if (block.type === "ol" || block.type === "ul") {
          const ListTag = block.type === "ol" ? "ol" : "ul";
          return (
            <ListTag
              key={block.key}
              className={`${
                block.type === "ol" ? "list-decimal" : "list-disc"
              } ps-4 space-y-1`}
            >
              {block.items.map((item) => (
                <li
                  key={item.key}
                  className={item.indent ? "ms-3 list-disc" : ""}
                >
                  {renderInlineMarkdown(item.text, item.key)}
                </li>
              ))}
            </ListTag>
          );
        }

        return (
          <p key={block.key} className="m-0">
            {block.text.split("\n").map((line, lIdx) => (
              <Fragment key={`${block.key}-l-${lIdx}`}>
                {lIdx > 0 && <br />}
                {renderInlineMarkdown(line, `${block.key}-l-${lIdx}`)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export default function AiAssistantSidePanel() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [streamingTools, setStreamingTools] = useState([]);
  const [activeToolName, setActiveToolName] = useState(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgView, setCfgView] = useState(null);
  const messagesEndRef = useRef(null);
  const streamAbortRef = useRef(null);

  const apiClient = platform?.apiClient;
  const diagramId = platform?.activeDiagramId;
  const workspace = platform?.activeWorkspace;
  const open = Boolean(platform?.aiPanelOpen);
  const liveAiActivity = platform?.aiActivity;

  const scrollToBottom = useCallback((behavior = "smooth") => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior, block: "end" });
    });
  }, []);

  const loadHistoryAndConfig = useCallback(async () => {
    if (!apiClient || !open) return;
    let targetWorkspaceId = workspace?.id || null;
    if (diagramId) {
      try {
        const [list, diag] = await Promise.all([
          apiClient.listAiMessages(diagramId),
          apiClient.getDiagram(diagramId).catch(() => null),
        ]);
        setMessages(list);
        if (diag?.workspaceId) {
          targetWorkspaceId = diag.workspaceId;
        }
      } catch {
        setMessages([]);
      }
    }
    if (targetWorkspaceId) {
      try {
        const c = await apiClient.getWorkspaceAiConfig(targetWorkspaceId);
        setCfgView(c);
      } catch {
        setCfgView(null);
      }
    }
  }, [apiClient, open, workspace, diagramId]);

  useEffect(() => {
    loadHistoryAndConfig();
  }, [loadHistoryAndConfig]);

  // Smooth auto-scroll whenever messages change, streaming text grows, or loading bubble appears
  useEffect(() => {
    if (open) {
      scrollToBottom(messages.length <= 2 ? "auto" : "smooth");
    }
  }, [
    messages.length,
    sending,
    streamingContent.length,
    streamingTools.length,
    open,
    scrollToBottom,
  ]);

  // Live elapsed timer while awaiting local/remote LLM response
  useEffect(() => {
    if (!sending) {
      setElapsedSeconds(0);
      return undefined;
    }
    const started = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.max(1, Math.floor((Date.now() - started) / 1000)));
    }, 500);
    return () => clearInterval(timer);
  }, [sending]);

  if (!platform || !open) return null;

  const canWrite = platform.diagramAccess?.canWrite !== false;
  const isAdmin =
    workspace?.myRole === "owner" || workspace?.myRole === "admin";

  const isLocalProvider = Boolean(
    cfgView?.baseUrl &&
      /(localhost|127\.0\.0\.1|::1|ollama|:11434)/i.test(cfgView.baseUrl),
  );

  const thinkingStatusText = (() => {
    if (activeToolName) {
      return pt("ai.runningTool", { tool: activeToolName });
    }
    if (liveAiActivity?.active && liveAiActivity?.toolName) {
      return pt("ai.runningTool", { tool: liveAiActivity.toolName });
    }
    if (elapsedSeconds < 2) {
      return pt("ai.thinkingAnalyzing");
    }
    if (elapsedSeconds < 7) {
      return pt("ai.thinkingProvider", {
        model: cfgView?.configured ? cfgView.model : "LLM",
      });
    }
    return isLocalProvider
      ? pt("ai.thinkingLocalHint")
      : pt("ai.thinkingRemoteHint");
  })();

  const sendMessageText = async (rawText, retryOptimisticId = null) => {
    const text = String(rawText || "").trim();
    if (!text || !diagramId || sending) return;

    const tempId =
      retryOptimisticId ||
      `opt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // 1. Optimistic immediate display of user's message (and clear input immediately)
    setPrompt("");
    setMessages((prev) => {
      if (retryOptimisticId) {
        return prev.map((m) =>
          m.id === retryOptimisticId
            ? { ...m, failed: false, errorMsg: null }
            : m,
        );
      }
      return [
        ...prev,
        {
          id: tempId,
          role: "user",
          content: text,
          optimistic: true,
          failed: false,
        },
      ];
    });
    setSending(true);
    setStreamingContent("");
    setStreamingTools([]);
    setActiveToolName(null);
    const ac = new AbortController();
    streamAbortRef.current = ac;
    scrollToBottom("smooth");

    try {
      const donePayload = await apiClient.streamAiChat(diagramId, text, {
        signal: ac.signal,
        onEvent: (ev) => {
          if (ev.type === "delta" && ev.text) {
            setStreamingContent((prev) => prev + ev.text);
          } else if (ev.type === "tool_start" && ev.name) {
            setActiveToolName(ev.name);
          } else if (ev.type === "tool_done" && ev.toolCall) {
            setActiveToolName(null);
            setStreamingTools((prev) => [...prev, ev.toolCall]);
          }
        },
      });
      if (donePayload?.userMessage && donePayload?.assistantMessage) {
        setMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempId);
          return [
            ...withoutTemp,
            donePayload.userMessage,
            donePayload.assistantMessage,
          ];
        });
        if (donePayload.assistantMessage?.toolCalls?.some((t) => t.ok)) {
          const latest = await apiClient.getDiagram(diagramId);
          if (latest) {
            platform.applyFullServerRecord?.(latest);
          }
        }
      }
    } catch (err) {
      if (ac.signal.aborted) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        Toast.info(pt("ai.stopped"));
      } else {
        const msg = err.message || pt("ai.chatError");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempId ? { ...m, failed: true, errorMsg: msg } : m,
          ),
        );
        Toast.error(msg);
      }
    } finally {
      streamAbortRef.current = null;
      setSending(false);
      setStreamingContent("");
      setStreamingTools([]);
      setActiveToolName(null);
    }
  };

  const handleStopStream = () => {
    streamAbortRef.current?.abort();
  };

  const handleSend = () => {
    void sendMessageText(prompt);
  };

  const handleClearChat = async () => {
    if (!diagramId || !canWrite || sending) return;
    try {
      await apiClient.clearAiMessages(diagramId);
      setMessages([]);
      Toast.info(pt("ai.clearChatSuccess"));
    } catch (err) {
      Toast.error(err.message || pt("ai.chatError"));
    }
  };

  const quickPrompts = canWrite
    ? [
        pt("ai.quickAudit"),
        pt("ai.quickIndexes"),
        pt("ai.quickLayout"),
        pt("ai.quickVersion"),
      ]
    : [pt("ai.quickAudit")];

  return (
    <div
      className="fixed right-3 top-[72px] bottom-[68px] w-[380px] max-w-[calc(100vw-24px)] z-30 rounded-xl shadow-2xl flex flex-col overflow-hidden theme"
      style={{
        border: "1px solid var(--semi-color-border)",
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      {/* Header */}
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
          {messages.length > 0 && canWrite && (
            <Tooltip content={pt("ai.clearChatBtn")}>
              <Button
                size="small"
                type="tertiary"
                icon={<IconDeleteStroked size="small" />}
                disabled={sending}
                aria-label={pt("ai.clearChatBtn")}
                onClick={handleClearChat}
              />
            </Tooltip>
          )}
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
            aria-label={pt("common.close")}
            onClick={() => platform.setAiPanelOpen(false)}
          >
            ✕
          </Button>
        </div>
      </div>

      {/* Message Stream */}
      <div
        className="flex-1 overflow-y-auto p-3 space-y-3"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
      >
        {!cfgView?.configured && (
          <Banner
            type="info"
            fullMode={false}
            closeIcon={null}
            description={pt("ai.setupBanner")}
          />
        )}

        {/* Quick starter prompts on empty conversation */}
        {cfgView?.configured && messages.length === 0 && !sending && (
          <div className="space-y-2 py-2">
            <div
              className="text-xs"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("ai.emptyHint")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  className="text-left text-[11px] px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    border: "1px solid var(--semi-color-border)",
                    color: "var(--semi-color-text-1)",
                  }}
                  onClick={() => sendMessageText(qp)}
                >
                  {qp}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`p-2.5 rounded-lg text-xs ${
              m.role === "user" ? "ms-6 text-white whitespace-pre-wrap" : "me-3"
            }`}
            style={
              m.role === "user"
                ? {
                    backgroundColor: m.failed
                      ? "var(--semi-color-danger)"
                      : "var(--semi-color-primary)",
                  }
                : {
                    backgroundColor: "var(--semi-color-fill-0)",
                    color: "var(--semi-color-text-0)",
                    border: "1px solid var(--semi-color-border)",
                  }
            }
          >
            {m.role === "user" ? (
              <div>{m.content}</div>
            ) : (
              <AiMarkdownMessage
                content={m.content}
                copyLabel={pt("common.copy")}
                onCopyCode={(code) => {
                  copyTextToClipboard(code).then((ok) => {
                    if (ok)
                      Toast.success(pt("common.copied", { label: "SQL" }));
                  });
                }}
              />
            )}

            {m.failed && (
              <div className="mt-2 pt-1.5 flex items-center justify-between gap-2 border-t border-white/25 text-[11px]">
                <span className="truncate">
                  {m.errorMsg || pt("ai.failedSend")}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white shrink-0 cursor-pointer"
                  onClick={() => sendMessageText(m.content, m.id)}
                >
                  <IconRefresh style={{ fontSize: 11 }} />
                  <span>{pt("ai.retryBtn")}</span>
                </button>
              </div>
            )}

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

        {/* Live Streaming Assistant Bubble (real-time tokens + per-tool badges) */}
        {sending && (
          <div
            role="status"
            aria-live="polite"
            className="me-3 p-3 rounded-lg space-y-2"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
              color: "var(--semi-color-text-0)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="ddb-ai-dots shrink-0" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span
                  className="text-xs font-medium truncate"
                  style={{ color: "var(--semi-color-text-1)" }}
                >
                  {thinkingStatusText}
                </span>
              </div>
              {elapsedSeconds > 0 && (
                <span
                  className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded shrink-0"
                  style={{
                    backgroundColor: "var(--semi-color-fill-1)",
                    color: "var(--semi-color-text-2)",
                  }}
                >
                  {elapsedSeconds}s
                </span>
              )}
            </div>

            {streamingTools.length > 0 && (
              <div className="space-y-1">
                {streamingTools.map((tc, i) => (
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

            {streamingContent ? (
              <div className="text-xs pt-1">
                <AiMarkdownMessage
                  content={streamingContent}
                  copyLabel={pt("common.copy")}
                  onCopyCode={(code) => {
                    copyTextToClipboard(code).then((ok) => {
                      if (ok)
                        Toast.success(pt("common.copied", { label: "Code" }));
                    });
                  }}
                />
              </div>
            ) : (
              <div className="ddb-ai-progress-track" aria-hidden="true">
                <div className="ddb-ai-progress-bar" />
              </div>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <div
        className="p-3 space-y-2"
        style={{ borderTop: "1px solid var(--semi-color-border)" }}
      >
        <TextArea
          rows={2}
          value={prompt}
          onChange={setPrompt}
          disabled={sending || !diagramId}
          aria-label={pt("ai.title")}
          placeholder={
            messages.length === 0
              ? canWrite
                ? pt("ai.placeholderWrite")
                : pt("ai.placeholderRead")
              : ""
          }
          onEnterPress={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        {sending ? (
          <Button type="danger" theme="light" block onClick={handleStopStream}>
            {pt("ai.stopBtn")}
          </Button>
        ) : (
          <Button
            type="primary"
            theme="solid"
            block
            disabled={!diagramId || !prompt.trim()}
            onClick={handleSend}
          >
            {pt("ai.sendBtn")}
          </Button>
        )}
      </div>

      <Modal
        title={pt("ai.configModalTitle")}
        visible={configOpen}
        onCancel={() => setConfigOpen(false)}
        footer={null}
        width={520}
        style={{ maxWidth: "calc(100vw - 24px)" }}
      >
        <AiProviderConfigForm
          compact
          apiClient={apiClient}
          workspace={
            cfgView?.workspaceId
              ? { ...(workspace || {}), id: cfgView.workspaceId }
              : workspace
          }
          isAdmin={isAdmin}
          cfgView={cfgView}
          onCancel={() => setConfigOpen(false)}
          onSaved={(saved) => {
            setCfgView(saved);
            setConfigOpen(false);
          }}
        />
      </Modal>
    </div>
  );
}
