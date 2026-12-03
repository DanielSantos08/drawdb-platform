import { useEffect, useState } from "react";
import { Banner, Button, Input, Tag, Toast } from "@douyinfe/semi-ui";
import { IconExternalOpen, IconRefresh } from "@douyinfe/semi-icons";
import { usePlatformI18n } from "../i18n/platformI18n";

const GITHUB_PAT_CREATE_URL =
  "https://github.com/settings/personal-access-tokens/new";

export default function GitHubConnectionForm({
  apiClient,
  workspace,
  isAdmin,
  connection,
  onConnectionChange,
  compact = false,
}) {
  const { pt } = usePlatformI18n();

  const [tokenInput, setTokenInput] = useState("");
  const [apiBaseInput, setApiBaseInput] = useState(
    connection?.apiBaseUrl || "https://api.github.com",
  );
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [verifiedRepos, setVerifiedRepos] = useState(null);
  const [verifyError, setVerifyError] = useState("");

  useEffect(() => {
    setApiBaseInput(connection?.apiBaseUrl || "https://api.github.com");
    setVerifiedRepos(null);
    setVerifyError("");
  }, [connection?.apiBaseUrl, workspace?.id]);

  const runConnectionTest = async () => {
    if (!apiClient || !workspace) return;
    setTesting(true);
    setVerifyError("");
    try {
      const repos = await apiClient.listGitHubRepos(workspace.id);
      setVerifiedRepos(repos);
      if (repos.length === 0) {
        Toast.warning(pt("gh.noReposFound"));
      } else {
        Toast.success(pt("gh.verifiedRepos", { count: repos.length }));
      }
    } catch (err) {
      setVerifiedRepos(null);
      setVerifyError(err.message || pt("gh.connectError"));
      Toast.error(err.message || pt("gh.connectError"));
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (e) => {
    e?.preventDefault();
    if (!apiClient || !workspace || !tokenInput.trim() || !isAdmin) return;
    setBusy(true);
    setVerifyError("");
    try {
      const saved = await apiClient.connectGitHub(workspace.id, {
        token: tokenInput.trim(),
        apiBaseUrl: apiBaseInput.trim() || "https://api.github.com",
      });
      setTokenInput("");
      onConnectionChange?.(saved);
      Toast.success(pt("gh.connectSuccess"));
      // Auto-verify accessible repositories right after saving
      try {
        const repos = await apiClient.listGitHubRepos(workspace.id);
        setVerifiedRepos(repos);
      } catch (verifyErr) {
        setVerifyError(verifyErr.message || "");
      }
    } catch (err) {
      Toast.error(err.message || pt("gh.connectError"));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!apiClient || !workspace || !isAdmin) return;
    setBusy(true);
    try {
      await apiClient.disconnectGitHub(workspace.id);
      const cleared = {
        connected: false,
        apiBaseUrl: "https://api.github.com",
        tokenHint: null,
      };
      setVerifiedRepos(null);
      setVerifyError("");
      onConnectionChange?.(cleared);
      Toast.info(pt("gh.disconnectedToast"));
    } catch (err) {
      Toast.error(err.message || pt("gh.disconnectError"));
    } finally {
      setBusy(false);
    }
  };

  const guidePanel = (
    <div
      className="p-4 rounded-xl space-y-3"
      style={{
        backgroundColor: "var(--semi-color-fill-0)",
        border: "1px solid var(--semi-color-border)",
      }}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-semibold">{pt("gh.guideTitle")}</span>
        <a
          href={GITHUB_PAT_CREATE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium underline"
          style={{ color: "var(--semi-color-link)" }}
        >
          <span>{pt("gh.guideOpenBtn")}</span>
          <IconExternalOpen size="small" />
        </a>
      </div>

      <ol
        className="text-xs space-y-2 list-decimal ps-4 leading-relaxed"
        style={{ color: "var(--semi-color-text-1)" }}
      >
        <li>{pt("gh.guideStep1")}</li>
        <li>{pt("gh.guideStep2")}</li>
        <li>{pt("gh.guideStep3")}</li>
      </ol>

      <p
        className="text-[11px] leading-relaxed pt-2"
        style={{
          color: "var(--semi-color-text-2)",
          borderTop: "1px solid var(--semi-color-border)",
        }}
      >
        {pt("gh.guideAppNote")}
      </p>
    </div>
  );

  return (
    <div className={compact ? "space-y-4" : "ddb-grid-2col-xl gap-6"}>
      {/* Left: Token Form & Live Verification */}
      <div className="space-y-4">
        {!isAdmin ? (
          <Banner
            type="info"
            fullMode={false}
            closeIcon={null}
            description={pt("gh.adminOnly")}
          />
        ) : (
          <form onSubmit={handleConnect} className="space-y-3.5">
            <div>
              <label
                htmlFor={`gh-token-${compact ? "modal" : "page"}`}
                className="block text-xs font-medium mb-1"
              >
                {pt("gh.tokenLabel")}
              </label>
              <Input
                id={`gh-token-${compact ? "modal" : "page"}`}
                mode="password"
                value={tokenInput}
                onChange={setTokenInput}
                placeholder={
                  connection?.connected
                    ? pt("ai.apiKeyKeep", { hint: connection.tokenHint })
                    : "github_pat_..."
                }
              />
            </div>

            <div>
              <label
                htmlFor={`gh-base-${compact ? "modal" : "page"}`}
                className="block text-xs font-medium mb-1"
              >
                {pt("gh.apiBaseLabel")}
              </label>
              <Input
                id={`gh-base-${compact ? "modal" : "page"}`}
                value={apiBaseInput}
                onChange={setApiBaseInput}
                placeholder="https://api.github.com"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                htmlType="submit"
                type="primary"
                theme="solid"
                loading={busy}
                disabled={!tokenInput.trim()}
              >
                {pt("gh.saveTokenBtn")}
              </Button>
              {connection?.connected && (
                <>
                  <Button
                    type="secondary"
                    icon={<IconRefresh />}
                    loading={testing}
                    onClick={runConnectionTest}
                  >
                    {pt("gh.testBtn")}
                  </Button>
                  <Button
                    type="danger"
                    theme="light"
                    loading={busy}
                    onClick={handleDisconnect}
                  >
                    {pt("gh.disconnectBtn")}
                  </Button>
                </>
              )}
            </div>
          </form>
        )}

        {verifyError && (
          <div role="alert">
            <Banner
              type="danger"
              fullMode={false}
              closeIcon={null}
              description={verifyError}
            />
          </div>
        )}

        {verifiedRepos && (
          <div
            className="p-3 rounded-lg space-y-2"
            style={{
              backgroundColor: "var(--semi-color-fill-0)",
              border: "1px solid var(--semi-color-border)",
            }}
          >
            <div className="text-xs font-semibold flex items-center gap-2">
              <Tag
                size="small"
                color={verifiedRepos.length > 0 ? "green" : "amber"}
              >
                {pt("gh.verifiedRepos", { count: verifiedRepos.length })}
              </Tag>
            </div>
            {verifiedRepos.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {verifiedRepos.slice(0, 8).map((r) => (
                  <code
                    key={r.fullName}
                    className="px-2 py-0.5 rounded text-[11px] font-mono"
                    style={{
                      backgroundColor: "var(--semi-color-bg-1)",
                      border: "1px solid var(--semi-color-border)",
                      color: "var(--semi-color-text-0)",
                    }}
                  >
                    {r.fullName}
                  </code>
                ))}
              </div>
            ) : (
              <p
                className="text-xs"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("gh.noReposFound")}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Right / Bottom: Guided 3-Step Generator */}
      {guidePanel}
    </div>
  );
}
