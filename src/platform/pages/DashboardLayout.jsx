import { useContext, useEffect, useState } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dropdown,
  Input,
  Modal,
  SideSheet,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import {
  IconApps,
  IconChevronDown,
  IconCopy,
  IconExit,
  IconGlobe,
  IconKey,
  IconMenu,
  IconMoon,
  IconPlus,
  IconSetting,
  IconSun,
  IconUserGroup,
} from "@douyinfe/semi-icons";
import iconDark from "../../assets/icon_dark_64.png";
import { SettingsContext } from "../../context/SettingsContext";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import DashboardDiagramsPage from "./DashboardDiagramsPage";
import DashboardTemplatesPage from "./DashboardTemplatesPage";
import DashboardTeamPage from "./DashboardTeamPage";
import DashboardIntegrationsPage from "./DashboardIntegrationsPage";
import DashboardApiKeysPage from "./DashboardApiKeysPage";
import DashboardSettingsPage from "./DashboardSettingsPage";
import { initialsOf } from "../utils/platformUiUtils";

export default function DashboardLayout() {
  const session = usePlatformSession();
  const { settings, setSettings } = useContext(SettingsContext);
  const { i18n } = useTranslation();
  const { pt, locale } = usePlatformI18n();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [creatingTeam, setCreatingTeam] = useState(false);

  useEffect(() => {
    document.title = "Dashboard | drawDB";
  }, []);

  const user = session?.authUser;
  const activeWorkspace = session?.activeWorkspace;
  const workspaces = session?.workspaces ?? [];

  const navItems = [
    {
      to: "/dashboard",
      label: pt("dash.nav.diagrams"),
      icon: <IconApps />,
      exact: true,
    },
    {
      to: "/dashboard/templates",
      label: pt("dash.nav.templates"),
      icon: <IconCopy />,
    },
    ...(user
      ? [
          {
            to: "/dashboard/team",
            label: pt("dash.nav.team"),
            icon: <IconUserGroup />,
          },
          {
            to: "/dashboard/integrations",
            label: pt("dash.nav.integrations"),
            icon: <IconGlobe />,
          },
          {
            to: "/dashboard/api-keys",
            label: pt("dash.nav.apiKeys"),
            icon: <IconKey />,
          },
          {
            to: "/dashboard/settings",
            label: pt("dash.nav.settings"),
            icon: <IconSetting />,
          },
        ]
      : []),
  ];

  const isNavActive = (item) => {
    if (item.exact) {
      return (
        location.pathname === "/dashboard" ||
        location.pathname === "/dashboard/"
      );
    }
    return location.pathname.startsWith(item.to);
  };

  const toggleTheme = () => {
    const nextMode = settings.mode === "dark" ? "light" : "dark";
    setSettings((prev) => ({ ...prev, mode: nextMode }));
    if (user && session?.apiClient) {
      session.apiClient.updatePreferences({ theme: nextMode }).catch(() => {});
    }
  };

  const toggleLanguage = () => {
    const nextLang = locale === "pt" ? "en" : "pt-BR";
    i18n.changeLanguage(nextLang);
    if (user && session?.apiClient) {
      session.apiClient
        .updatePreferences({ language: nextLang })
        .catch(() => {});
    }
  };

  const handleLogout = async () => {
    try {
      await session.logout(false);
      Toast.info(pt("auth.signedOut"));
      navigate("/login", { replace: true });
    } catch (err) {
      Toast.error(err.message || pt("auth.signOutError"));
    }
  };

  const handleCreateTeam = async () => {
    if (!teamName.trim()) return;
    setCreatingTeam(true);
    try {
      const created = await session.apiClient.createWorkspace(teamName.trim());
      setTeamName("");
      setCreateTeamOpen(false);
      await session.refreshSession(created.id);
      Toast.success(pt("ws.teamCreated", { name: created.name }));
    } catch (err) {
      Toast.error(err.message || pt("ws.teamCreateError"));
    } finally {
      setCreatingTeam(false);
    }
  };

  const sidebarContent = (
    <div className="h-full flex flex-col justify-between">
      <div className="space-y-4">
        {/* Brand */}
        <Link
          to="/dashboard"
          className="flex items-center gap-2.5 px-2 py-1 rounded-lg"
          onClick={() => setMobileNavOpen(false)}
        >
          <img src={iconDark} alt="drawDB" className="w-8 h-8 rounded-md" />
          <div className="min-w-0">
            <div className="font-bold text-sm leading-tight">drawDB</div>
            <div
              className="text-[11px] truncate"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              Self-Hosted
            </div>
          </div>
        </Link>

        {/* Workspace Switcher */}
        {user && (
          <Dropdown
            trigger="custom"
            visible={wsDropdownOpen}
            onClickOutSide={() => setWsDropdownOpen(false)}
            position="bottomLeft"
            render={
              <Dropdown.Menu style={{ width: 224 }}>
                {workspaces.map((ws) => (
                  <Dropdown.Item
                    key={ws.id}
                    active={ws.id === activeWorkspace?.id}
                    onClick={() => {
                      session.setActiveWorkspaceId(ws.id);
                      setWsDropdownOpen(false);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="truncate font-medium">{ws.name}</span>
                      <Tag
                        size="small"
                        color={ws.kind === "team" ? "blue" : "grey"}
                      >
                        {pt(`ws.roleShort.${ws.myRole}`)}
                      </Tag>
                    </div>
                  </Dropdown.Item>
                ))}
                <Dropdown.Divider />
                <Dropdown.Item
                  icon={<IconPlus />}
                  onClick={() => {
                    setWsDropdownOpen(false);
                    setCreateTeamOpen(true);
                  }}
                >
                  {pt("ws.createTeamBtn")}
                </Dropdown.Item>
              </Dropdown.Menu>
            }
          >
            <button
              type="button"
              onClick={() => setWsDropdownOpen((o) => !o)}
              className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: "var(--semi-color-fill-0)",
                border: "1px solid var(--semi-color-border)",
                color: "var(--semi-color-text-0)",
              }}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">
                  {activeWorkspace?.name || pt("header.workspaces")}
                </div>
                <div
                  className="text-[11px] truncate"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {activeWorkspace?.kind === "team"
                    ? pt("ws.teamKind")
                    : pt("ws.personalKind")}{" "}
                  · {activeWorkspace?.diagramCount ?? 0}{" "}
                  {pt("dash.nav.diagrams").toLowerCase()}
                </div>
              </div>
              <IconChevronDown size="small" />
            </button>
          </Dropdown>
        )}

        {/* Primary Nav */}
        <nav aria-label="Dashboard" className="space-y-1">
          {navItems.map((item) => {
            const active = isNavActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors"
                style={{
                  backgroundColor: active
                    ? "var(--semi-color-primary-light-default)"
                    : "transparent",
                  color: active
                    ? "var(--semi-color-primary)"
                    : "var(--semi-color-text-1)",
                }}
              >
                <span className="shrink-0 flex items-center">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom User & Quick Controls */}
      <div
        className="pt-3 space-y-2.5"
        style={{ borderTop: "1px solid var(--semi-color-border)" }}
      >
        {user && (
          <Link
            to="/dashboard/settings"
            onClick={() => setMobileNavOpen(false)}
            className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg transition-colors"
            style={{ color: "var(--semi-color-text-0)" }}
          >
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
              style={{ backgroundColor: user.avatarColor || "#2563eb" }}
            >
              {initialsOf(user.displayName)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate">
                {user.displayName}
              </div>
              <div
                className="text-[11px] truncate"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                @{user.username}
              </div>
            </div>
          </Link>
        )}

        <div className="flex items-center justify-between gap-1 px-1">
          <div className="flex items-center gap-1">
            <Button
              size="small"
              type="tertiary"
              aria-label={pt("set.themeLabel")}
              icon={settings.mode === "dark" ? <IconSun /> : <IconMoon />}
              onClick={toggleTheme}
            />
            <Button
              size="small"
              type="tertiary"
              aria-label={pt("set.languageLabel")}
              onClick={toggleLanguage}
            >
              <span className="font-mono text-[11px]">
                {locale === "pt" ? "PT" : "EN"}
              </span>
            </Button>
          </div>
          {user && (
            <Button
              size="small"
              type="tertiary"
              aria-label={pt("auth.signOut")}
              icon={<IconExit />}
              onClick={handleLogout}
            >
              {pt("auth.signOut")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen w-full flex"
      style={{
        backgroundColor: "var(--semi-color-bg-0)",
        color: "var(--semi-color-text-0)",
      }}
    >
      {/* Skip-to-content accessibility link */}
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

      {/* Desktop Sidebar */}
      <aside
        className="ddb-sidebar-desktop w-[248px] shrink-0 p-4 sticky top-0 h-screen"
        style={{
          backgroundColor: "var(--semi-color-bg-1)",
          borderRight: "1px solid var(--semi-color-border)",
        }}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      <SideSheet
        placement="left"
        width={264}
        visible={mobileNavOpen}
        onCancel={() => setMobileNavOpen(false)}
        headerStyle={{ display: "none" }}
      >
        <div className="h-full pt-2">{sidebarContent}</div>
      </SideSheet>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Topbar */}
        <header
          className="ddb-mobile-header items-center justify-between px-4 py-3 sticky top-0 z-20"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            borderBottom: "1px solid var(--semi-color-border)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <Button
              size="small"
              type="tertiary"
              aria-label="Menu"
              icon={<IconMenu />}
              onClick={() => setMobileNavOpen(true)}
            />
            <span className="font-bold text-sm">drawDB</span>
          </div>
          {activeWorkspace && (
            <Tag size="small" color="blue">
              {activeWorkspace.name}
            </Tag>
          )}
        </header>

        <main
          id="main-content"
          className="flex-1 w-full max-w-[1400px] mx-auto ddb-main-pad"
        >
          <Routes>
            <Route index element={<DashboardDiagramsPage />} />
            <Route path="templates" element={<DashboardTemplatesPage />} />
            <Route path="team" element={<DashboardTeamPage />} />
            <Route
              path="integrations"
              element={<DashboardIntegrationsPage />}
            />
            <Route path="api-keys" element={<DashboardApiKeysPage />} />
            <Route path="settings" element={<DashboardSettingsPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>

      {/* Quick Create Team Modal from Sidebar */}
      <Modal
        title={pt("ws.createTeamTitle")}
        visible={createTeamOpen}
        onCancel={() => setCreateTeamOpen(false)}
        onOk={handleCreateTeam}
        confirmLoading={creatingTeam}
        okText={pt("ws.createTeamBtn")}
        cancelText={pt("common.cancel")}
        width={420}
      >
        <Input
          autoFocus
          value={teamName}
          onChange={setTeamName}
          placeholder={pt("ws.teamNamePlaceholder")}
          onEnterPress={handleCreateTeam}
        />
      </Modal>
    </div>
  );
}
