import { useCallback, useEffect, useState } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  Modal,
  TabPane,
  Tabs,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import { COLLAB_PALETTE } from "../identity/clientIdentity";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function AuthAndAccountModal({ visible, onClose }) {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [authMode, setAuthMode] = useState("login");
  const [submitting, setSubmitting] = useState(false);

  // Login / Register state
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");

  // Profile state
  const [profileName, setProfileName] = useState("");
  const [profileColor, setProfileColor] = useState("#2563eb");

  // API Keys state
  const [apiKeys, setApiKeys] = useState([]);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [allowWriteScope, setAllowWriteScope] = useState(true);
  const [mintedSecret, setMintedSecret] = useState(null);

  const user = platform?.authUser;
  const apiClient = platform?.apiClient;

  const loadApiKeys = useCallback(async () => {
    if (!apiClient || !user) return;
    setLoadingKeys(true);
    try {
      const list = await apiClient.listApiKeys();
      setApiKeys(list);
    } catch (err) {
      Toast.error(err.message || pt("auth.keyLoadError"));
    } finally {
      setLoadingKeys(false);
    }
  }, [apiClient, user, pt]);

  useEffect(() => {
    if (visible && user) {
      setProfileName(user.displayName || user.username);
      setProfileColor(user.avatarColor || "#2563eb");
      setMintedSecret(null);
      loadApiKeys();
    }
  }, [visible, user, loadApiKeys]);

  if (!platform) return null;

  const handleAuthSubmit = async (e) => {
    e?.preventDefault();
    setSubmitting(true);
    try {
      if (authMode === "login") {
        await apiClient.login({ identifier, password });
        Toast.success(pt("auth.loginSuccess"));
      } else {
        await apiClient.register({
          email,
          username,
          password,
          displayName: displayName || username,
        });
        Toast.success(pt("auth.registerSuccess"));
      }
      setPassword("");
      await platform.refreshAuthAndWorkspaces();
      onClose?.();
    } catch (err) {
      Toast.error(err.message || pt("auth.authError"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveProfile = async () => {
    setSubmitting(true);
    try {
      await apiClient.updateProfile({
        displayName: profileName,
        avatarColor: profileColor,
      });
      await platform.refreshAuthAndWorkspaces();
      Toast.success(pt("auth.profileSaved"));
    } catch (err) {
      Toast.error(err.message || pt("auth.profileError"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) {
      Toast.warning(pt("auth.keyNameRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const scopes = allowWriteScope
        ? ["schema:read", "schema:write"]
        : ["schema:read"];
      const res = await apiClient.createApiKey({
        name: newKeyName.trim(),
        scopes,
      });
      setMintedSecret(res.key || res.secret || null);
      setNewKeyName("");
      await loadApiKeys();
      Toast.success(pt("auth.keyCreated"));
    } catch (err) {
      Toast.error(err.message || pt("auth.keyCreateError"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeKey = async (keyId) => {
    try {
      await apiClient.revokeApiKey(keyId);
      Toast.info(pt("auth.keyRevoked"));
      await loadApiKeys();
    } catch (err) {
      Toast.error(err.message || pt("auth.keyRevokeError"));
    }
  };

  const handleLogout = async (allDevices = false) => {
    try {
      if (allDevices) {
        await apiClient.logoutAll();
      } else {
        await apiClient.logout();
      }
      await platform.refreshAuthAndWorkspaces();
      Toast.info(pt("auth.signedOut"));
      onClose?.();
    } catch (err) {
      Toast.error(err.message || pt("auth.signOutError"));
    }
  };

  const mcpSnippetWithKey = JSON.stringify(
    {
      mcpServers: {
        "drawdb-selfhosted": {
          url: `${window.location.origin}/mcp`,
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
  );

  // Unauthenticated view: Login / Register
  if (!user) {
    return (
      <Modal
        title={
          authMode === "login"
            ? pt("auth.loginTitle")
            : pt("auth.registerTitle")
        }
        visible={visible}
        onCancel={onClose}
        maskClosable={!platform.authRequired}
        closable={!platform.authRequired}
        zIndex={1200}
        footer={null}
        width={440}
        style={{ maxWidth: "calc(100vw - 24px)" }}
      >
        <form onSubmit={handleAuthSubmit} className="space-y-4">
          {platform.authRequired && (
            <Banner
              type="info"
              fullMode={false}
              closeIcon={null}
              description={
                authMode === "login"
                  ? pt("auth.loginBanner")
                  : pt("auth.registerBanner")
              }
            />
          )}

          {authMode === "login" ? (
            <>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.emailOrUsername")}
                </div>
                <Input
                  value={identifier}
                  onChange={setIdentifier}
                  placeholder={pt("auth.emailOrUsernamePlaceholder")}
                  size="large"
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.password")}
                </div>
                <Input
                  mode="password"
                  value={password}
                  onChange={setPassword}
                  placeholder="••••••••"
                  size="large"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.email")}
                </div>
                <Input
                  value={email}
                  onChange={setEmail}
                  placeholder={pt("auth.emailOrUsernamePlaceholder")}
                  size="large"
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.username")}
                </div>
                <Input
                  value={username}
                  onChange={setUsername}
                  placeholder={pt("auth.usernamePlaceholder")}
                  size="large"
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.displayName")}
                </div>
                <Input
                  value={displayName}
                  onChange={setDisplayName}
                  placeholder={pt("auth.displayNamePlaceholder")}
                  size="large"
                />
              </div>
              <div>
                <div className="text-xs font-medium mb-1">
                  {pt("auth.passwordMin")}
                </div>
                <Input
                  mode="password"
                  value={password}
                  onChange={setPassword}
                  placeholder="••••••••"
                  size="large"
                />
              </div>
            </>
          )}

          <Button
            htmlType="submit"
            type="primary"
            theme="solid"
            block
            size="large"
            loading={submitting}
          >
            {authMode === "login"
              ? pt("auth.signInBtn")
              : pt("auth.registerBtn")}
          </Button>

          <div
            className="text-center text-xs pt-1"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {authMode === "login" ? (
              <button
                type="button"
                className="underline cursor-pointer"
                style={{ color: "var(--semi-color-link)" }}
                onClick={() => setAuthMode("register")}
              >
                {pt("auth.switchToRegister")}
              </button>
            ) : (
              <button
                type="button"
                className="underline cursor-pointer"
                style={{ color: "var(--semi-color-link)" }}
                onClick={() => setAuthMode("login")}
              >
                {pt("auth.switchToLogin")}
              </button>
            )}
          </div>
        </form>
      </Modal>
    );
  }

  // Authenticated view: Profile + Personal API Keys
  return (
    <Modal
      title={pt("auth.accountTitle")}
      visible={visible}
      onCancel={onClose}
      footer={
        <div className="flex justify-between w-full gap-2 flex-wrap">
          <div className="flex gap-2">
            <Button
              type="danger"
              theme="light"
              onClick={() => handleLogout(false)}
            >
              {pt("auth.signOut")}
            </Button>
            <Button type="tertiary" onClick={() => handleLogout(true)}>
              {pt("auth.signOutAll")}
            </Button>
          </div>
          <Button type="primary" onClick={onClose}>
            {pt("common.close")}
          </Button>
        </div>
      }
      width={660}
      style={{ maxWidth: "calc(100vw - 24px)" }}
    >
      <Tabs type="line">
        <TabPane tab={pt("auth.tabProfile")} itemKey="profile">
          <div className="space-y-4 pt-3">
            <div
              className="flex items-center gap-2 text-xs flex-wrap"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              <span>@{user.username}</span>
              <span>·</span>
              <span>{user.email}</span>
            </div>

            <div>
              <div className="text-xs font-medium mb-1">
                {pt("auth.profileNameLabel")}
              </div>
              <Input
                value={profileName}
                onChange={setProfileName}
                maxLength={80}
              />
            </div>

            <div>
              <div className="text-xs font-medium mb-1.5">
                {pt("auth.avatarColorLabel")}
              </div>
              <div className="flex gap-2 flex-wrap">
                {COLLAB_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setProfileColor(hex)}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      profileColor === hex ? "scale-110" : ""
                    }`}
                    style={{
                      backgroundColor: hex,
                      boxShadow:
                        profileColor === hex
                          ? "0 0 0 2px var(--semi-color-bg-0), 0 0 0 4px var(--semi-color-primary)"
                          : "none",
                    }}
                  />
                ))}
              </div>
            </div>

            <Button
              type="primary"
              theme="solid"
              loading={submitting}
              onClick={handleSaveProfile}
            >
              {pt("auth.saveProfile")}
            </Button>
          </div>
        </TabPane>

        <TabPane tab={pt("auth.tabApiKeys")} itemKey="apikeys">
          <div className="space-y-4 pt-3">
            <p
              className="text-xs"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("auth.apiKeysIntro")}
            </p>

            <div
              className="p-3 rounded-lg space-y-3"
              style={{
                border: "1px solid var(--semi-color-border)",
                backgroundColor: "var(--semi-color-fill-0)",
              }}
            >
              <div className="flex gap-2">
                <Input
                  placeholder={pt("auth.keyNamePlaceholder")}
                  value={newKeyName}
                  onChange={setNewKeyName}
                />
                <Button
                  type="primary"
                  theme="solid"
                  loading={submitting}
                  onClick={handleCreateKey}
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
            </div>

            {mintedSecret && (
              <Banner
                type="success"
                fullMode={false}
                closeIcon={null}
                title={pt("auth.copyNowTitle")}
                description={
                  <div className="space-y-2 mt-1">
                    <div className="flex gap-2">
                      <Input value={mintedSecret} readonly />
                      <Button
                        onClick={() => {
                          copyTextToClipboard(mintedSecret).then((ok) => {
                            if (ok) Toast.success(pt("auth.keyCopied"));
                            else Toast.info(mintedSecret);
                          });
                        }}
                      >
                        {pt("common.copy")}
                      </Button>
                    </div>
                    <pre
                      className="p-2 rounded text-[11px] overflow-x-auto font-mono"
                      style={{
                        backgroundColor: "var(--semi-color-fill-1)",
                        color: "var(--semi-color-text-0)",
                        border: "1px solid var(--semi-color-border)",
                      }}
                    >
                      {mcpSnippetWithKey}
                    </pre>
                  </div>
                }
              />
            )}

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {loadingKeys ? (
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("common.loading")}
                </div>
              ) : apiKeys.length === 0 ? (
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("auth.noApiKeys")}
                </div>
              ) : (
                apiKeys.map((k) => (
                  <div
                    key={k.id}
                    className="flex items-center justify-between p-2.5 rounded text-xs gap-2"
                    style={{
                      border: "1px solid var(--semi-color-border)",
                      backgroundColor: "var(--semi-color-fill-0)",
                      color: "var(--semi-color-text-0)",
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold flex items-center gap-2 flex-wrap">
                        <span>{k.name}</span>
                        <code style={{ color: "var(--semi-color-text-2)" }}>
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
                        className="text-[11px] mt-0.5"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {pt("auth.lastUsed")}:{" "}
                        {k.lastUsedAt
                          ? new Date(k.lastUsedAt).toLocaleString()
                          : pt("common.never")}
                      </div>
                    </div>
                    {!k.revokedAt && (
                      <Button
                        size="small"
                        type="danger"
                        theme="light"
                        onClick={() => handleRevokeKey(k.id)}
                      >
                        {pt("auth.revokeBtn")}
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </TabPane>
      </Tabs>
    </Modal>
  );
}
