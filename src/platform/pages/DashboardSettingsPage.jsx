import { useCallback, useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Banner,
  Button,
  Input,
  Modal,
  Select,
  Switch,
  TabPane,
  Tabs,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import {
  IconDesktop,
  IconExit,
  IconLock,
  IconMoon,
  IconRefresh,
  IconSetting,
  IconShield,
  IconSun,
  IconUser,
} from "@douyinfe/semi-icons";
import { DB } from "../../data/constants";
import { SettingsContext } from "../../context/SettingsContext";
import { COLLAB_PALETTE } from "../identity/clientIdentity";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import {
  DIALECT_OPTIONS,
  evaluatePasswordStrength,
  initialsOf,
} from "../utils/platformUiUtils";

const LANGUAGE_OPTIONS = [
  { value: "pt-BR", label: "Português (Brasil)" },
  { value: "en", label: "English" },
];

function parseUserAgent(ua) {
  if (!ua) return "Unknown device";
  const s = String(ua);
  let browser = "Browser";
  if (/Edg\//i.test(s)) browser = "Microsoft Edge";
  else if (/Firefox\//i.test(s)) browser = "Firefox";
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = "Chrome";
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = "Safari";
  else if (/curl\//i.test(s)) browser = "cURL";

  let os = "";
  if (/Windows/i.test(s)) os = "Windows";
  else if (/Macintosh|Mac OS X/i.test(s)) os = "macOS";
  else if (/Android/i.test(s)) os = "Android";
  else if (/iPhone|iPad/i.test(s)) os = "iOS";
  else if (/Linux/i.test(s)) os = "Linux";

  return os ? `${browser} · ${os}` : browser;
}

export default function DashboardSettingsPage() {
  const session = usePlatformSession();
  const { settings, setSettings } = useContext(SettingsContext);
  const { i18n } = useTranslation();
  const { pt, ptError, locale } = usePlatformI18n();
  const navigate = useNavigate();

  const user = session?.authUser;
  const apiClient = session?.apiClient;

  // Profile state
  const [displayName, setDisplayName] = useState("");
  const [avatarColor, setAvatarColor] = useState("#2563eb");
  const [savingProfile, setSavingProfile] = useState(false);

  // Preferences state
  const [themePref, setThemePref] = useState(settings.mode || "light");
  const [langPref, setLangPref] = useState(locale === "pt" ? "pt-BR" : "en");
  const [defaultDb, setDefaultDb] = useState(DB.POSTGRES);
  const [editorPrefs, setEditorPrefs] = useState({
    showGrid: true,
    snapToGrid: false,
    showDataTypes: true,
    showCardinality: true,
    showRelationshipLabels: true,
    showComments: false,
    autosave: true,
  });
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Security / Password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  // Active Sessions state
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName || user.username);
    setAvatarColor(user.avatarColor || "#2563eb");
    const prefs = user.preferences || {};
    if (prefs.theme === "dark" || prefs.theme === "light") {
      setThemePref(prefs.theme);
    }
    if (prefs.language) {
      setLangPref(
        prefs.language.toLowerCase().startsWith("pt") ? "pt-BR" : "en",
      );
    }
    setDefaultDb(prefs.defaultDatabase || DB.POSTGRES);
    setEditorPrefs({
      showGrid: prefs.editor?.showGrid ?? true,
      snapToGrid: prefs.editor?.snapToGrid ?? false,
      showDataTypes: prefs.editor?.showDataTypes ?? true,
      showCardinality: prefs.editor?.showCardinality ?? true,
      showRelationshipLabels: prefs.editor?.showRelationshipLabels ?? true,
      showComments: prefs.editor?.showComments ?? false,
      autosave: prefs.editor?.autosave ?? true,
    });
  }, [user]);

  const loadSessions = useCallback(async () => {
    if (!apiClient || !user) return;
    setLoadingSessions(true);
    try {
      const list = await apiClient.listSessions();
      setSessions(list);
    } catch {
      setSessions([]);
    } finally {
      setLoadingSessions(false);
    }
  }, [apiClient, user]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleSaveProfile = async (e) => {
    e?.preventDefault();
    if (!displayName.trim()) return;
    setSavingProfile(true);
    try {
      await apiClient.updateProfile({
        displayName: displayName.trim(),
        avatarColor,
      });
      await session.refreshSession();
      Toast.success(pt("auth.profileSaved"));
    } catch (err) {
      Toast.error(err.message || pt("auth.profileError"));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleThemeSelect = (mode) => {
    setThemePref(mode);
    setSettings((prev) => ({ ...prev, mode }));
  };

  const handleLanguageSelect = (nextLang) => {
    setLangPref(nextLang);
    i18n.changeLanguage(nextLang);
  };

  const handleEditorToggle = (key, checked) => {
    setEditorPrefs((prev) => ({ ...prev, [key]: checked }));
    setSettings((prev) => ({ ...prev, [key]: checked }));
  };

  const handleSavePreferences = async () => {
    setSavingPrefs(true);
    try {
      await apiClient.updatePreferences({
        theme: themePref,
        language: langPref,
        defaultDatabase: defaultDb,
        editor: editorPrefs,
      });
      setSettings((prev) => ({
        ...prev,
        mode: themePref,
        ...editorPrefs,
      }));
      if (i18n.language !== langPref) {
        i18n.changeLanguage(langPref);
      }
      await session.refreshSession();
      Toast.success(pt("set.prefsSaved"));
    } catch (err) {
      Toast.error(err.message || pt("auth.profileError"));
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleChangePassword = async (e) => {
    e?.preventDefault();
    setPasswordError("");
    if (newPassword.length < 8) {
      setPasswordError(pt("portal.weakPassword"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(pt("portal.passwordMismatch"));
      return;
    }
    setSavingPassword(true);
    try {
      await apiClient.updateProfile({
        currentPassword,
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      Toast.success(pt("set.passwordUpdated"));
      await loadSessions();
    } catch (err) {
      setPasswordError(ptError(err, "auth.profileError"));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRevokeSession = async (sess) => {
    try {
      await apiClient.revokeSession(sess.id);
      Toast.info(pt("set.sessionRevoked"));
      if (sess.isCurrent) {
        await session.refreshSession();
        navigate("/login", { replace: true });
      } else {
        await loadSessions();
      }
    } catch (err) {
      Toast.error(err.message || pt("auth.signOutError"));
    }
  };

  const handleSignOutAll = () => {
    Modal.confirm({
      title: pt("auth.signOutAll"),
      content: pt("set.sessionsSubtitle"),
      okText: pt("auth.signOutAll"),
      cancelText: pt("common.cancel"),
      okType: "danger",
      onOk: async () => {
        try {
          await session.logout(true);
          Toast.info(pt("auth.signedOut"));
          navigate("/login", { replace: true });
        } catch (err) {
          Toast.error(err.message || pt("auth.signOutError"));
        }
      },
    });
  };

  const strength = evaluatePasswordStrength(newPassword);

  const editorToggleItems = [
    { key: "showGrid", label: pt("set.prefGrid") },
    { key: "snapToGrid", label: pt("set.prefSnap") },
    { key: "showDataTypes", label: pt("set.prefDataTypes") },
    { key: "showCardinality", label: pt("set.prefCardinality") },
    { key: "showRelationshipLabels", label: pt("set.prefRelLabels") },
    { key: "showComments", label: pt("set.prefComments") },
    { key: "autosave", label: pt("set.prefAutosave") },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          {pt("set.pageTitle")}
        </h1>
        <p
          className="text-sm mt-1"
          style={{ color: "var(--semi-color-text-2)" }}
        >
          {pt("set.pageSubtitle")}
        </p>
      </div>

      <Tabs type="line" defaultActiveKey="profile">
        {/* TAB 1: PROFILE */}
        <TabPane
          itemKey="profile"
          tab={
            <span className="inline-flex items-center gap-1.5">
              <IconUser size="small" />
              <span>{pt("set.tabProfile")}</span>
            </span>
          }
        >
          <div className="pt-5 max-w-2xl">
            <section
              className="p-6 rounded-xl space-y-6"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              {/* Identity Header */}
              <div className="flex items-center gap-4">
                <div
                  className="w-14 h-14 rounded-full flex items-center justify-center text-white text-lg font-bold shrink-0"
                  style={{ backgroundColor: avatarColor }}
                >
                  {initialsOf(displayName || user?.username)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-lg font-semibold truncate">
                      {displayName || user?.displayName}
                    </span>
                    {user?.instanceRole === "instance_owner" && (
                      <Tag color="violet" size="small">
                        {pt("auth.instanceOwner")}
                      </Tag>
                    )}
                  </div>
                  <div
                    className="text-xs mt-0.5 truncate"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    @{user?.username} · {user?.email}
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-5">
                <div>
                  <label
                    htmlFor="set-display-name"
                    className="block text-xs font-medium mb-1.5"
                  >
                    {pt("auth.profileNameLabel")}
                  </label>
                  <Input
                    id="set-display-name"
                    value={displayName}
                    onChange={setDisplayName}
                    maxLength={80}
                    size="large"
                  />
                </div>

                <div>
                  <div className="text-xs font-medium mb-2">
                    {pt("auth.avatarColorLabel")}
                  </div>
                  <div className="flex gap-2.5 flex-wrap">
                    {COLLAB_PALETTE.map((hex) => {
                      const active = avatarColor === hex;
                      return (
                        <button
                          key={hex}
                          type="button"
                          aria-label={pt("set.colorSwatchLabel", { hex })}
                          aria-pressed={active}
                          onClick={() => setAvatarColor(hex)}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            active ? "scale-110" : ""
                          }`}
                          style={{
                            backgroundColor: hex,
                            boxShadow: active
                              ? "0 0 0 2px var(--semi-color-bg-1), 0 0 0 4px var(--semi-color-primary)"
                              : "none",
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                <Button
                  htmlType="submit"
                  type="primary"
                  theme="solid"
                  loading={savingProfile}
                  disabled={!displayName.trim()}
                >
                  {pt("auth.saveProfile")}
                </Button>
              </form>
            </section>
          </div>
        </TabPane>

        {/* TAB 2: SYNCED PREFERENCES */}
        <TabPane
          itemKey="preferences"
          tab={
            <span className="inline-flex items-center gap-1.5">
              <IconSetting size="small" />
              <span>{pt("set.tabPreferences")}</span>
            </span>
          }
        >
          <div className="pt-5 max-w-3xl space-y-6">
            <section
              className="p-6 rounded-xl space-y-6"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              {/* Theme & Language */}
              <div className="ddb-grid-2col-sm gap-5">
                <div>
                  <div className="text-xs font-medium mb-2">
                    {pt("set.themeLabel")}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      icon={<IconSun />}
                      theme={themePref === "light" ? "solid" : "light"}
                      type={themePref === "light" ? "primary" : "tertiary"}
                      onClick={() => handleThemeSelect("light")}
                    >
                      {pt("set.themeLight")}
                    </Button>
                    <Button
                      icon={<IconMoon />}
                      theme={themePref === "dark" ? "solid" : "light"}
                      type={themePref === "dark" ? "primary" : "tertiary"}
                      onClick={() => handleThemeSelect("dark")}
                    >
                      {pt("set.themeDark")}
                    </Button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="set-language"
                    className="block text-xs font-medium mb-2"
                  >
                    {pt("set.languageLabel")}
                  </label>
                  <Select
                    id="set-language"
                    value={langPref}
                    onChange={handleLanguageSelect}
                    style={{ width: "100%" }}
                    optionList={LANGUAGE_OPTIONS}
                  />
                </div>
              </div>

              {/* Default SQL Dialect */}
              <div className="max-w-sm">
                <label
                  htmlFor="set-default-db"
                  className="block text-xs font-medium mb-2"
                >
                  {pt("set.defaultDbLabel")}
                </label>
                <Select
                  id="set-default-db"
                  value={defaultDb}
                  onChange={setDefaultDb}
                  style={{ width: "100%" }}
                  optionList={DIALECT_OPTIONS}
                />
              </div>

              {/* Editor Preferences Switches */}
              <div
                className="pt-5 space-y-3"
                style={{ borderTop: "1px solid var(--semi-color-border)" }}
              >
                <h2 className="text-sm font-semibold">
                  {pt("set.editorPrefsTitle")}
                </h2>
                <div className="ddb-grid-2col-sm gap-3">
                  {editorToggleItems.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg"
                      style={{
                        backgroundColor: "var(--semi-color-fill-0)",
                        border: "1px solid var(--semi-color-border)",
                      }}
                    >
                      <span className="text-xs font-medium">{item.label}</span>
                      <Switch
                        size="small"
                        aria-label={item.label}
                        checked={Boolean(editorPrefs[item.key])}
                        onChange={(checked) =>
                          handleEditorToggle(item.key, checked)
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-2">
                <Button
                  type="primary"
                  theme="solid"
                  loading={savingPrefs}
                  onClick={handleSavePreferences}
                >
                  {pt("common.save")}
                </Button>
              </div>
            </section>
          </div>
        </TabPane>

        {/* TAB 3: SECURITY & ACTIVE SESSIONS */}
        <TabPane
          itemKey="security"
          tab={
            <span className="inline-flex items-center gap-1.5">
              <IconShield size="small" />
              <span>{pt("set.tabSecurity")}</span>
            </span>
          }
        >
          <div className="pt-5 ddb-grid-2col-xl gap-6">
            {/* Change Password Card */}
            <section
              className="p-6 rounded-xl space-y-4"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <IconLock />
                  <span>{pt("set.changePasswordTitle")}</span>
                </h2>
                <p
                  className="text-xs mt-1"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("set.changePasswordHint")}
                </p>
              </div>

              {passwordError && (
                <div role="alert">
                  <Banner
                    type="danger"
                    fullMode={false}
                    closeIcon={null}
                    description={passwordError}
                  />
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="set-cur-pw"
                    className="block text-xs font-medium mb-1"
                  >
                    {pt("set.currentPassword")}
                  </label>
                  <Input
                    id="set-cur-pw"
                    mode="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={setCurrentPassword}
                  />
                </div>

                <div>
                  <label
                    htmlFor="set-new-pw"
                    className="block text-xs font-medium mb-1"
                  >
                    {pt("set.newPassword")}
                  </label>
                  <Input
                    id="set-new-pw"
                    mode="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={setNewPassword}
                  />
                  {strength && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div
                        className="flex-1 h-1.5 rounded-full overflow-hidden"
                        style={{ backgroundColor: "var(--semi-color-fill-2)" }}
                      >
                        <div
                          className="h-full transition-all"
                          style={{
                            width: `${strength.pct}%`,
                            backgroundColor: strength.color,
                          }}
                        />
                      </div>
                      <span
                        className="text-[11px] font-medium"
                        style={{ color: strength.color }}
                      >
                        {pt(strength.labelKey)}
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="set-confirm-pw"
                    className="block text-xs font-medium mb-1"
                  >
                    {pt("set.confirmNewPassword")}
                  </label>
                  <Input
                    id="set-confirm-pw"
                    mode="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                  />
                </div>

                <Button
                  htmlType="submit"
                  type="primary"
                  theme="solid"
                  loading={savingPassword}
                  disabled={
                    !currentPassword || !newPassword || !confirmPassword
                  }
                >
                  {pt("set.updatePasswordBtn")}
                </Button>
              </form>
            </section>

            {/* Active Sessions Card */}
            <section
              className="p-6 rounded-xl space-y-4"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <h2 className="text-base font-semibold flex items-center gap-2">
                    <IconDesktop />
                    <span>
                      {pt("set.sessionsTitle")} ({sessions.length})
                    </span>
                  </h2>
                  <p
                    className="text-xs mt-1"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {pt("set.sessionsSubtitle")}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="small"
                    type="tertiary"
                    icon={<IconRefresh />}
                    aria-label={pt("common.refresh")}
                    onClick={loadSessions}
                  />
                  <Button
                    size="small"
                    type="danger"
                    theme="light"
                    icon={<IconExit />}
                    onClick={handleSignOutAll}
                  >
                    {pt("auth.signOutAll")}
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5">
                {loadingSessions ? (
                  <div
                    className="text-xs py-4"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {pt("common.loading")}
                  </div>
                ) : (
                  sessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-lg text-xs"
                      style={{
                        backgroundColor: "var(--semi-color-fill-0)",
                        border: "1px solid var(--semi-color-border)",
                      }}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm">
                            {parseUserAgent(s.userAgent)}
                          </span>
                          {s.isCurrent && (
                            <Tag size="small" color="green">
                              {pt("set.currentDevice")}
                            </Tag>
                          )}
                        </div>
                        <div
                          className="text-[11px] flex flex-wrap gap-x-3 gap-y-0.5"
                          style={{ color: "var(--semi-color-text-2)" }}
                        >
                          {s.ipAddress && <span>IP: {s.ipAddress}</span>}
                          <span>
                            {pt("set.lastSeen")}:{" "}
                            {new Date(s.lastSeenAt).toLocaleString()}
                          </span>
                          <span>
                            {pt("set.expires")}:{" "}
                            {new Date(s.expiresAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>

                      <Button
                        size="small"
                        type="danger"
                        theme="light"
                        onClick={() => handleRevokeSession(s)}
                      >
                        {pt("set.revokeSession")}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </TabPane>
      </Tabs>
    </div>
  );
}
