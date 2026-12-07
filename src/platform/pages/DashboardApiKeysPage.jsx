import { useCallback, useEffect, useMemo, useState } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  Select,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import { IconCode, IconCopy, IconKey } from "@douyinfe/semi-icons";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";

const MCP_READ_TOOLS = [
  "list_diagrams",
  "get_diagram_overview",
  "describe_table",
  "search_schema",
  "export_schema",
  "diff_revisions",
  "list_revisions",
  "list_versions",
  "analyze_schema_quality",
  "analyze_graph_topology",
  "find_table_path",
  "analyze_blast_radius",
  "dynamic_graph_search",
  "get_dialect_capabilities",
  "get_github_status",
];

const MCP_WRITE_TOOLS = [
  "create_diagram",
  "delete_diagram",
  "update_diagram_metadata",
  "import_schema",
  "auto_layout_diagram",
  "create_version",
  "restore_revision",
  "create_table",
  "update_table",
  "delete_table",
  "add_column",
  "update_column",
  "delete_column",
  "create_relationship",
  "update_relationship",
  "delete_relationship",
  "create_view",
  "update_view",
  "delete_view",
  "add_index",
  "delete_index",
  "upsert_enum",
  "delete_enum",
  "upsert_custom_type",
  "delete_custom_type",
  "add_diagram_note",
  "update_diagram_note",
  "delete_diagram_note",
  "create_subject_area",
  "update_subject_area",
  "delete_subject_area",
  "set_sql_header",
  "link_github_repository",
  "push_to_github",
  "pull_from_github",
];

export default function DashboardApiKeysPage({ embedded = false }) {
  const session = usePlatformSession();
  const { pt } = usePlatformI18n();
  const apiClient = session?.apiClient;

  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [newKeyName, setNewKeyName] = useState("");
  const [allowWriteScope, setAllowWriteScope] = useState(true);
  const [expiresInDays, setExpiresInDays] = useState("none");
  const [mintedSecret, setMintedSecret] = useState(null);

  const expiryOptions = useMemo(
    () => [
      { value: "none", label: pt("dev.expiryNever") },
      { value: "30", label: pt("dev.expiry30") },
      { value: "90", label: pt("dev.expiry90") },
      { value: "365", label: pt("dev.expiry365") },
    ],
    [pt],
  );

  const loadKeys = useCallback(async () => {
    if (!apiClient) return;
    setLoading(true);
    try {
      const list = await apiClient.listApiKeys();
      setKeys(list);
    } catch (err) {
      Toast.error(err.message || pt("auth.keyLoadError"));
    } finally {
      setLoading(false);
    }
  }, [apiClient, pt]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleCreateKey = async (e) => {
    e?.preventDefault();
    if (!newKeyName.trim()) {
      Toast.warning(pt("auth.keyNameRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const scopes = allowWriteScope
        ? ["schema:read", "schema:write"]
        : ["schema:read"];
      const payload = {
        name: newKeyName.trim(),
        scopes,
        expiresInDays: expiresInDays === "none" ? null : Number(expiresInDays),
      };
      const res = await apiClient.createApiKey(payload);
      setMintedSecret(res.key || res.secret || null);
      setNewKeyName("");
      await loadKeys();
      Toast.success(pt("auth.keyCreated"));
    } catch (err) {
      Toast.error(err.message || pt("auth.keyCreateError"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (keyId) => {
    try {
      await apiClient.revokeApiKey(keyId);
      Toast.info(pt("auth.keyRevoked"));
      await loadKeys();
    } catch (err) {
      Toast.error(err.message || pt("auth.keyRevokeError"));
    }
  };

  const mcpEndpoint = `${window.location.origin}/mcp`;

  const mcpConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "drawdb-selfhosted": {
              url: mcpEndpoint,
              headers: {
                Authorization: mintedSecret
                  ? `Bearer ${mintedSecret}`
                  : pt("mcp.keyPlaceholder"),
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpoint, mintedSecret, pt],
  );

  const copyText = (value, label) => {
    copyTextToClipboard(value).then((ok) => {
      if (ok) Toast.success(pt("common.copied", { label }));
      else Toast.info(value);
    });
  };

  return (
    <div className="space-y-6">
      {/* Header (omitted when embedded inside Integrations hub tab) */}
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {pt("dev.pageTitle")}
          </h1>
          <p
            className="text-sm mt-1"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {pt("dev.pageSubtitle")}
          </p>
        </div>
      )}

      {/* Main Grid: API Keys (3fr) + MCP Setup (2fr) */}
      <div className="ddb-grid-apikeys">
        {/* Personal API Keys */}
        <section
          className="p-6 rounded-xl space-y-5"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <IconKey />
              <span>{pt("auth.tabApiKeys")}</span>
            </h2>
            <p
              className="text-xs mt-1"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("auth.apiKeysIntro")}
            </p>
          </div>

          <form
            onSubmit={handleCreateKey}
            className="p-4 rounded-lg space-y-3"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
            }}
          >
            <div className="ddb-row-sm gap-2">
              <Input
                value={newKeyName}
                onChange={setNewKeyName}
                placeholder={pt("auth.keyNamePlaceholder")}
                aria-label={pt("auth.keyNamePlaceholder")}
                className="flex-1"
              />
              <Select
                value={expiresInDays}
                onChange={setExpiresInDays}
                aria-label={pt("dev.expiryLabel")}
                style={{ width: 155 }}
                optionList={expiryOptions}
              />
              <Button
                htmlType="submit"
                type="primary"
                theme="solid"
                loading={submitting}
              >
                {pt("auth.generateKey")}
              </Button>
            </div>
            <Checkbox
              checked={allowWriteScope}
              onChange={(e) => setAllowWriteScope(e.target.checked)}
            >
              {pt("auth.allowWriteScope")}
            </Checkbox>
          </form>

          {mintedSecret && (
            <Banner
              type="success"
              fullMode={false}
              closeIcon={null}
              title={pt("auth.copyNowTitle")}
              description={
                <div className="flex gap-2 mt-2">
                  <Input value={mintedSecret} readonly />
                  <Button
                    icon={<IconCopy />}
                    onClick={() => copyText(mintedSecret, "API Key")}
                  >
                    {pt("common.copy")}
                  </Button>
                </div>
              }
            />
          )}

          <div className="space-y-2">
            {loading ? (
              <div
                className="text-xs py-4"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("common.loading")}
              </div>
            ) : keys.length === 0 ? (
              <div
                className="text-xs py-6 text-center rounded-lg"
                style={{
                  color: "var(--semi-color-text-2)",
                  backgroundColor: "var(--semi-color-fill-0)",
                }}
              >
                {pt("auth.noApiKeys")}
              </div>
            ) : (
              keys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg text-xs"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    border: "1px solid var(--semi-color-border)",
                  }}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{k.name}</span>
                      <code
                        className="font-mono text-[11px]"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {k.keyPrefix}...
                      </code>
                      {k.revokedAt ? (
                        <Tag color="red" size="small">
                          {pt("auth.revokedBadge")}
                        </Tag>
                      ) : (
                        k.scopes.map((s) => (
                          <Tag key={s} color="blue" size="small">
                            {s}
                          </Tag>
                        ))
                      )}
                    </div>
                    <div
                      className="text-[11px] flex flex-wrap gap-3"
                      style={{ color: "var(--semi-color-text-2)" }}
                    >
                      <span>
                        {pt("auth.lastUsed")}:{" "}
                        {k.lastUsedAt
                          ? new Date(k.lastUsedAt).toLocaleString()
                          : pt("common.never")}
                      </span>
                      <span>
                        {pt("dev.expiresAt")}:{" "}
                        {k.expiresAt
                          ? new Date(k.expiresAt).toLocaleDateString()
                          : pt("dev.expiryNever")}
                      </span>
                    </div>
                  </div>
                  {!k.revokedAt && (
                    <Button
                      size="small"
                      type="danger"
                      theme="light"
                      onClick={() => handleRevoke(k.id)}
                    >
                      {pt("auth.revokeBtn")}
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Universal MCP Setup */}
        <section
          className="p-6 rounded-xl space-y-4"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <h2 className="text-base font-semibold flex items-center gap-2">
            <IconCode />
            <span>{pt("dev.mcpEndpointTitle")}</span>
          </h2>

          <div
            className="p-3 rounded-lg flex items-center justify-between gap-2"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
            }}
          >
            <div className="min-w-0">
              <div
                className="text-[11px]"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("dev.endpointLabel")}
              </div>
              <code className="font-mono text-xs break-all">{mcpEndpoint}</code>
            </div>
            <Button
              size="small"
              icon={<IconCopy />}
              onClick={() => copyText(mcpEndpoint, pt("dev.endpointLabel"))}
            >
              {pt("common.copy")}
            </Button>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold">
                Cursor / Claude / Antigravity / Windsurf
              </span>
              <Button
                size="small"
                theme="borderless"
                icon={<IconCopy />}
                onClick={() => copyText(mcpConfigJson, pt("mcp.configLabel"))}
              >
                {pt("mcp.copyJson")}
              </Button>
            </div>
            <pre
              className="p-3 rounded-lg text-xs overflow-x-auto font-mono"
              style={{
                backgroundColor: "var(--semi-color-fill-1)",
                color: "var(--semi-color-text-0)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              {mcpConfigJson}
            </pre>
          </div>
        </section>
      </div>

      {/* 21 Available MCP Tools Reference */}
      <section
        className="p-6 rounded-xl space-y-4"
        style={{
          backgroundColor: "var(--semi-color-bg-1)",
          border: "1px solid var(--semi-color-border)",
        }}
      >
        <h2 className="text-base font-semibold">{pt("dev.mcpToolsTitle")}</h2>
        <div className="ddb-grid-2col-md gap-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-2">
              <Tag size="small" color="cyan">
                {MCP_READ_TOOLS.length}
              </Tag>
              <span>{pt("dev.readTools")}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MCP_READ_TOOLS.map((tool) => (
                <code
                  key={tool}
                  className="px-2 py-1 rounded text-xs font-mono"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    border: "1px solid var(--semi-color-border)",
                    color: "var(--semi-color-text-0)",
                  }}
                >
                  {tool}
                </code>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-2">
              <Tag size="small" color="violet">
                {MCP_WRITE_TOOLS.length}
              </Tag>
              <span>{pt("dev.writeTools")}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MCP_WRITE_TOOLS.map((tool) => (
                <code
                  key={tool}
                  className="px-2 py-1 rounded text-xs font-mono"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    border: "1px solid var(--semi-color-border)",
                    color: "var(--semi-color-text-0)",
                  }}
                >
                  {tool}
                </code>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
