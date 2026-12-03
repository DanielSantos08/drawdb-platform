import { useContext, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Banner, Button, Input, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { IconMoon, IconSun } from "@douyinfe/semi-icons";
import iconDark from "../../assets/icon_dark_64.png";
import { SettingsContext } from "../../context/SettingsContext";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { sanitizeRedirectPath } from "../routes/RouteGuards";
import { evaluatePasswordStrength } from "../utils/platformUiUtils";

const DIALECT_PILLS = [
  "PostgreSQL",
  "MySQL",
  "SQLite",
  "MariaDB",
  "SQL Server",
  "Oracle",
];

export default function AuthPortalPage() {
  const session = usePlatformSession();
  const { settings, setSettings } = useContext(SettingsContext);
  const { i18n } = useTranslation();
  const { pt, ptError, locale } = usePlatformI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { token: inviteToken } = useParams();

  const redirectTo = useMemo(
    () => sanitizeRedirectPath(searchParams.get("redirect")),
    [searchParams],
  );

  const [mode, setMode] = useState(() => (inviteToken ? "register" : "login"));
  const [submitting, setSubmitting] = useState(false);

  // Invite preview state
  const [inviteLoading, setInviteLoading] = useState(Boolean(inviteToken));
  const [inviteInfo, setInviteInfo] = useState(null);
  const [inviteError, setInviteError] = useState(null);

  // Form fields
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState("");

  const canRegister =
    Boolean(inviteInfo) ||
    !session?.hasAnyUser ||
    session?.allowPublicSignup !== false;

  // Redirect already authenticated user (unless accepting an invite)
  useEffect(() => {
    if (!session?.authChecked) return;
    if ((session.authUser || !session.authRequired) && !inviteToken) {
      navigate(redirectTo, { replace: true });
    }
  }, [session, inviteToken, navigate, redirectTo]);

  // Default to register tab on fresh bootstrap instance (first admin)
  useEffect(() => {
    if (session?.authChecked && !session.hasAnyUser && !inviteToken) {
      setMode("register");
    }
  }, [session?.authChecked, session?.hasAnyUser, inviteToken]);

  // Load invite metadata if visiting /invite/:token
  useEffect(() => {
    if (!inviteToken || !session?.apiClient) return undefined;
    let cancelled = false;
    setInviteLoading(true);
    setInviteError(null);
    session.apiClient
      .inspectInvite(inviteToken)
      .then((inv) => {
        if (cancelled) return;
        setInviteInfo(inv);
        if (inv?.email) setEmail(inv.email);
      })
      .catch((err) => {
        if (cancelled) return;
        setInviteInfo(null);
        setInviteError(ptError(err, "portal.inviteInvalid"));
      })
      .finally(() => {
        if (!cancelled) setInviteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inviteToken, session?.apiClient, ptError]);

  const strength = useMemo(
    () => (mode === "register" ? evaluatePasswordStrength(password) : null),
    [mode, password],
  );

  const toggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      mode: prev.mode === "dark" ? "light" : "dark",
    }));
  };

  const toggleLanguage = () => {
    const next = locale === "pt" ? "en" : "pt-BR";
    i18n.changeLanguage(next);
  };

  const validateForm = () => {
    const errs = {};
    if (mode === "login") {
      if (!identifier.trim()) {
        errs.identifier = pt("auth.emailOrUsername");
      }
      if (!password) {
        errs.password = pt("auth.password");
      }
    } else {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        errs.email = pt("portal.invalidEmail");
      }
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim())) {
        errs.username = pt("portal.invalidUsername");
      }
      if (password.length < 8) {
        errs.password = pt("portal.weakPassword");
      }
      if (password !== confirmPassword) {
        errs.confirmPassword = pt("portal.passwordMismatch");
      }
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleAcceptAsSignedIn = async () => {
    if (!inviteToken || !session?.apiClient) return;
    setSubmitting(true);
    setFormError("");
    try {
      const res = await session.apiClient.acceptInvite(inviteToken);
      await session.refreshSession(res?.workspaceId || null);
      Toast.success(pt("portal.inviteAccepted"));
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setFormError(ptError(err, "portal.inviteInvalid"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    if (!validateForm()) return;

    setSubmitting(true);
    try {
      let targetWsId = null;
      if (mode === "login") {
        await session.apiClient.login({
          identifier: identifier.trim(),
          password,
        });
        if (inviteToken && inviteInfo) {
          const acc = await session.apiClient.acceptInvite(inviteToken);
          targetWsId = acc?.workspaceId || null;
          Toast.success(pt("portal.inviteAccepted"));
        } else {
          Toast.success(pt("auth.loginSuccess"));
        }
      } else {
        const res = await session.apiClient.register({
          email: email.trim(),
          username: username.trim(),
          password,
          displayName: displayName.trim() || username.trim(),
          ...(inviteToken ? { inviteToken } : {}),
        });
        targetWsId = res?.acceptedInvite?.workspaceId || null;
        Toast.success(
          inviteToken
            ? pt("portal.inviteAccepted")
            : pt("auth.registerSuccess"),
        );
      }

      setPassword("");
      setConfirmPassword("");
      await session.refreshSession(targetWsId);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setFormError(ptError(err, "auth.authError"));
    } finally {
      setSubmitting(false);
    }
  };

  if (!session?.authChecked || inviteLoading) {
    return (
      <div
        className="min-h-screen w-full flex items-center justify-center"
        style={{ backgroundColor: "var(--semi-color-bg-0)" }}
      >
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div
      className="min-h-screen w-full ddb-auth-split"
      style={{
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2 focus:rounded-md"
        style={{
          backgroundColor: "var(--semi-color-primary)",
          color: "#ffffff",
        }}
      >
        {pt("portal.skipToContent")}
      </a>

      {/* Left Brand Showcase */}
      <aside
        className="ddb-auth-aside flex-col justify-between p-12"
        style={{
          backgroundColor: "var(--semi-color-fill-0)",
          borderRight: "1px solid var(--semi-color-border)",
        }}
      >
        <div className="flex items-center gap-3">
          <img src={iconDark} alt="drawDB" className="w-10 h-10 rounded-lg" />
          <div>
            <div className="font-bold text-lg tracking-tight">drawDB</div>
            <div
              className="text-xs font-medium"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("portal.brandTagline")}
            </div>
          </div>
        </div>

        <div className="space-y-6 max-w-lg">
          <h2
            className="text-3xl font-bold leading-tight tracking-tight"
            style={{ color: "var(--semi-color-text-0)" }}
          >
            {pt("portal.heroTitle")}
          </h2>
          <p
            className="text-sm leading-relaxed"
            style={{ color: "var(--semi-color-text-1)" }}
          >
            {pt("portal.heroDesc")}
          </p>

          <ul className="space-y-2.5 text-sm">
            {[
              pt("portal.featRealtime"),
              pt("portal.featAi"),
              pt("portal.featMcp"),
              pt("portal.featRbac"),
            ].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: "var(--semi-color-primary)" }}
                />
                <span style={{ color: "var(--semi-color-text-0)" }}>
                  {item}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2 pt-2">
            {DIALECT_PILLS.map((db) => (
              <Tag key={db} size="small" type="light" color="blue">
                <span className="font-mono">{db}</span>
              </Tag>
            ))}
          </div>
        </div>

        <div
          className="text-xs font-mono"
          style={{ color: "var(--semi-color-text-2)" }}
        >
          SQLite WAL · AES-256-GCM · Streamable HTTP MCP
        </div>
      </aside>

      {/* Right Authentication Panel */}
      <main
        id="main-content"
        className="flex flex-col justify-between ddb-auth-main-pad"
      >
        {/* Top bar: Mobile Brand + Theme/Language Toggles */}
        <header className="flex items-center justify-between gap-2">
          <div className="ddb-auth-mobile-brand items-center gap-2">
            <img src={iconDark} alt="drawDB" className="w-8 h-8 rounded" />
            <span className="font-bold text-base">drawDB</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="small"
              type="tertiary"
              aria-label={pt("set.languageLabel")}
              onClick={toggleLanguage}
            >
              <span className="font-mono text-xs">
                {locale === "pt" ? "PT-BR" : "EN"}
              </span>
            </Button>
            <Button
              size="small"
              type="tertiary"
              aria-label={pt("set.themeLabel")}
              icon={settings.mode === "dark" ? <IconSun /> : <IconMoon />}
              onClick={toggleTheme}
            />
          </div>
        </header>

        {/* Centered Form Card */}
        <div className="w-full max-w-md mx-auto my-auto py-8 space-y-5">
          {inviteError && (
            <Banner
              type="danger"
              fullMode={false}
              closeIcon={null}
              description={inviteError}
            />
          )}

          {inviteInfo && (
            <Banner
              type="info"
              fullMode={false}
              closeIcon={null}
              title={pt("portal.inviteTitle")}
              description={pt("portal.inviteDesc", {
                workspace: inviteInfo.workspaceName || "Workspace",
                role: inviteInfo.role,
              })}
            />
          )}

          {/* If already authenticated and visiting /invite/:token */}
          {session.authUser && inviteToken ? (
            <div
              className="p-6 rounded-xl space-y-4"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <h1 className="text-xl font-semibold tracking-tight">
                {pt("portal.inviteTitle")}
              </h1>
              <div className="text-sm">
                <span style={{ color: "var(--semi-color-text-2)" }}>
                  {session.authUser.displayName} ({session.authUser.email})
                </span>
              </div>
              {formError && (
                <div role="alert">
                  <Banner
                    type="danger"
                    fullMode={false}
                    closeIcon={null}
                    description={formError}
                  />
                </div>
              )}
              {inviteInfo ? (
                <Button
                  type="primary"
                  theme="solid"
                  size="large"
                  block
                  loading={submitting}
                  onClick={handleAcceptAsSignedIn}
                >
                  {pt("portal.inviteAcceptBtn")}
                </Button>
              ) : (
                <Button
                  type="primary"
                  theme="solid"
                  size="large"
                  block
                  onClick={() => navigate("/dashboard", { replace: true })}
                >
                  {pt("dash.backToDashboard")}
                </Button>
              )}
            </div>
          ) : (
            <div
              className="ddb-auth-card-pad rounded-xl space-y-5 shadow-sm"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div className="space-y-1">
                <h1 className="text-xl font-semibold tracking-tight">
                  {mode === "login"
                    ? pt("auth.loginTitle")
                    : pt("auth.registerTitle")}
                </h1>
                <p
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {mode === "login"
                    ? pt("auth.loginBanner")
                    : pt("auth.registerBanner")}
                </p>
              </div>

              {!session.hasAnyUser && (
                <Banner
                  type="info"
                  fullMode={false}
                  closeIcon={null}
                  description={pt("portal.bootstrapNotice")}
                />
              )}

              {!canRegister && (
                <Banner
                  type="warning"
                  fullMode={false}
                  closeIcon={null}
                  description={pt("portal.signupDisabled")}
                />
              )}

              {formError && (
                <div role="alert">
                  <Banner
                    type="danger"
                    fullMode={false}
                    closeIcon={null}
                    description={formError}
                  />
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {mode === "login" ? (
                  <>
                    <div>
                      <label
                        htmlFor="login-identifier"
                        className="block text-xs font-medium mb-1.5"
                      >
                        {pt("auth.emailOrUsername")}
                      </label>
                      <Input
                        id="login-identifier"
                        autoFocus
                        autoComplete="username"
                        size="large"
                        value={identifier}
                        onChange={(v) => {
                          setIdentifier(v);
                          setFieldErrors((p) => ({ ...p, identifier: "" }));
                        }}
                        validateStatus={
                          fieldErrors.identifier ? "error" : "default"
                        }
                        aria-invalid={Boolean(fieldErrors.identifier)}
                        aria-describedby={
                          fieldErrors.identifier
                            ? "login-identifier-err"
                            : undefined
                        }
                        placeholder={pt("auth.emailOrUsernamePlaceholder")}
                      />
                      {fieldErrors.identifier && (
                        <div
                          id="login-identifier-err"
                          role="alert"
                          className="text-xs mt-1"
                          style={{ color: "var(--semi-color-danger)" }}
                        >
                          {fieldErrors.identifier}
                        </div>
                      )}
                    </div>
                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-medium mb-1.5"
                      >
                        {pt("auth.password")}
                      </label>
                      <Input
                        id="login-password"
                        mode="password"
                        autoComplete="current-password"
                        size="large"
                        value={password}
                        onChange={(v) => {
                          setPassword(v);
                          setFieldErrors((p) => ({ ...p, password: "" }));
                        }}
                        validateStatus={
                          fieldErrors.password ? "error" : "default"
                        }
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={
                          fieldErrors.password
                            ? "login-password-err"
                            : undefined
                        }
                        placeholder="••••••••"
                      />
                      {fieldErrors.password && (
                        <div
                          id="login-password-err"
                          role="alert"
                          className="text-xs mt-1"
                          style={{ color: "var(--semi-color-danger)" }}
                        >
                          {fieldErrors.password}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label
                        htmlFor="reg-email"
                        className="block text-xs font-medium mb-1.5"
                      >
                        {pt("auth.email")}
                      </label>
                      <Input
                        id="reg-email"
                        autoFocus
                        autoComplete="email"
                        size="large"
                        disabled={Boolean(inviteInfo?.email)}
                        value={email}
                        onChange={(v) => {
                          setEmail(v);
                          setFieldErrors((p) => ({ ...p, email: "" }));
                        }}
                        validateStatus={fieldErrors.email ? "error" : "default"}
                        aria-invalid={Boolean(fieldErrors.email)}
                        aria-describedby={
                          fieldErrors.email ? "reg-email-err" : undefined
                        }
                        placeholder={pt("auth.emailOrUsernamePlaceholder")}
                      />
                      {fieldErrors.email && (
                        <div
                          id="reg-email-err"
                          role="alert"
                          className="text-xs mt-1"
                          style={{ color: "var(--semi-color-danger)" }}
                        >
                          {fieldErrors.email}
                        </div>
                      )}
                    </div>

                    <div className="ddb-grid-2col-sm gap-3">
                      <div>
                        <label
                          htmlFor="reg-username"
                          className="block text-xs font-medium mb-1.5"
                        >
                          {pt("auth.username")}
                        </label>
                        <Input
                          id="reg-username"
                          autoComplete="username"
                          size="large"
                          value={username}
                          onChange={(v) => {
                            setUsername(v);
                            setFieldErrors((p) => ({ ...p, username: "" }));
                          }}
                          validateStatus={
                            fieldErrors.username ? "error" : "default"
                          }
                          aria-invalid={Boolean(fieldErrors.username)}
                          placeholder={pt("auth.usernamePlaceholder")}
                        />
                        {fieldErrors.username && (
                          <div
                            role="alert"
                            className="text-xs mt-1"
                            style={{ color: "var(--semi-color-danger)" }}
                          >
                            {fieldErrors.username}
                          </div>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="reg-displayname"
                          className="block text-xs font-medium mb-1.5"
                        >
                          {pt("auth.displayName")}
                        </label>
                        <Input
                          id="reg-displayname"
                          autoComplete="name"
                          size="large"
                          value={displayName}
                          onChange={setDisplayName}
                          placeholder={pt("auth.displayNamePlaceholder")}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-password"
                        className="block text-xs font-medium mb-1.5"
                      >
                        {pt("auth.passwordMin")}
                      </label>
                      <Input
                        id="reg-password"
                        mode="password"
                        autoComplete="new-password"
                        size="large"
                        value={password}
                        onChange={(v) => {
                          setPassword(v);
                          setFieldErrors((p) => ({ ...p, password: "" }));
                        }}
                        validateStatus={
                          fieldErrors.password ? "error" : "default"
                        }
                        aria-invalid={Boolean(fieldErrors.password)}
                        placeholder="••••••••"
                      />
                      {strength && (
                        <div className="mt-1.5 space-y-1">
                          <div
                            className="h-1.5 w-full rounded-full overflow-hidden"
                            style={{
                              backgroundColor: "var(--semi-color-fill-1)",
                            }}
                          >
                            <div
                              className="h-full transition-all duration-200"
                              style={{
                                width: `${strength.pct}%`,
                                backgroundColor: strength.color,
                              }}
                            />
                          </div>
                          <div
                            className="text-[11px] font-medium"
                            style={{ color: strength.color }}
                          >
                            {strength.level === "weak"
                              ? pt("portal.strengthWeak")
                              : strength.level === "medium"
                                ? pt("portal.strengthMedium")
                                : pt("portal.strengthStrong")}
                          </div>
                        </div>
                      )}
                      {fieldErrors.password && (
                        <div
                          role="alert"
                          className="text-xs mt-1"
                          style={{ color: "var(--semi-color-danger)" }}
                        >
                          {fieldErrors.password}
                        </div>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="reg-confirm"
                        className="block text-xs font-medium mb-1.5"
                      >
                        {pt("portal.confirmPassword")}
                      </label>
                      <Input
                        id="reg-confirm"
                        mode="password"
                        autoComplete="new-password"
                        size="large"
                        value={confirmPassword}
                        onChange={(v) => {
                          setConfirmPassword(v);
                          setFieldErrors((p) => ({
                            ...p,
                            confirmPassword: "",
                          }));
                        }}
                        validateStatus={
                          fieldErrors.confirmPassword ? "error" : "default"
                        }
                        aria-invalid={Boolean(fieldErrors.confirmPassword)}
                        placeholder="••••••••"
                      />
                      {fieldErrors.confirmPassword && (
                        <div
                          role="alert"
                          className="text-xs mt-1"
                          style={{ color: "var(--semi-color-danger)" }}
                        >
                          {fieldErrors.confirmPassword}
                        </div>
                      )}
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
                  {mode === "login"
                    ? pt("auth.signInBtn")
                    : pt("auth.registerBtn")}
                </Button>
              </form>

              {(canRegister || mode === "register") && (
                <div
                  className="text-center text-xs pt-2"
                  style={{
                    borderTop: "1px solid var(--semi-color-border)",
                    color: "var(--semi-color-text-2)",
                  }}
                >
                  {mode === "login" ? (
                    <button
                      type="button"
                      className="underline cursor-pointer"
                      style={{ color: "var(--semi-color-link)" }}
                      onClick={() => {
                        setMode("register");
                        setFieldErrors({});
                        setFormError("");
                      }}
                    >
                      {pt("auth.switchToRegister")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="underline cursor-pointer"
                      style={{ color: "var(--semi-color-link)" }}
                      onClick={() => {
                        setMode("login");
                        setFieldErrors({});
                        setFormError("");
                      }}
                    >
                      {pt("auth.switchToLogin")}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <footer
          className="text-center text-xs"
          style={{ color: "var(--semi-color-text-2)" }}
        >
          drawDB Self-Hosted Platform
        </footer>
      </main>
    </div>
  );
}
