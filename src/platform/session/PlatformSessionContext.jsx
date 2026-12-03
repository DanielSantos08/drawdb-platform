import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { SettingsContext } from "../../context/SettingsContext";
import {
  loadClientIdentity,
  saveClientIdentity,
} from "../identity/clientIdentity";
import { createDiagramApiClient } from "../api/diagramApiClient";
import "../platform.css";

const ACTIVE_WS_STORAGE_KEY = "drawdb_active_workspace_v1";

export const PlatformSessionContext = createContext(null);

export function usePlatformSession() {
  return useContext(PlatformSessionContext);
}

export function PlatformSessionProvider({ children }) {
  const { i18n } = useTranslation();
  const { setSettings } = useContext(SettingsContext);

  const [identity, setIdentity] = useState(loadClientIdentity);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(true);
  const [allowPublicSignup, setAllowPublicSignup] = useState(true);
  const [hasAnyUser, setHasAnyUser] = useState(true);
  const [authUser, setAuthUser] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState(() => {
    try {
      return window.localStorage.getItem(ACTIVE_WS_STORAGE_KEY) || null;
    } catch {
      return null;
    }
  });

  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const authRequiredRef = useRef(true);
  const authUserRef = useRef(null);
  const authInitPromiseRef = useRef(null);
  const hydratedPrefsForUserRef = useRef(null);

  const apiClient = useMemo(
    () => createDiagramApiClient(() => identityRef.current),
    [],
  );

  const setActiveWorkspaceId = useCallback((wsId) => {
    setActiveWorkspaceIdState(wsId);
    try {
      if (wsId) window.localStorage.setItem(ACTIVE_WS_STORAGE_KEY, wsId);
      else window.localStorage.removeItem(ACTIVE_WS_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const applySyncedUserPreferences = useCallback(
    (user) => {
      if (!user || hydratedPrefsForUserRef.current === user.id) return;
      hydratedPrefsForUserRef.current = user.id;
      const prefs = user.preferences;
      if (!prefs || typeof prefs !== "object") return;

      if (prefs.language && i18n?.language !== prefs.language) {
        i18n.changeLanguage(prefs.language);
      }

      const settingsPatch = {};
      if (prefs.theme === "light" || prefs.theme === "dark") {
        settingsPatch.mode = prefs.theme;
      }
      if (prefs.editor && typeof prefs.editor === "object") {
        Object.entries(prefs.editor).forEach(([k, v]) => {
          if (typeof v === "boolean") settingsPatch[k] = v;
        });
      }
      if (Object.keys(settingsPatch).length > 0) {
        setSettings?.((prev) => ({ ...prev, ...settingsPatch }));
      }
    },
    [i18n, setSettings],
  );

  const refreshSession = useCallback(
    async (preferWorkspaceId = null) => {
      try {
        const me = await apiClient.getAuthMe();
        const isAuthReq = Boolean(me?.authRequired);
        authRequiredRef.current = isAuthReq;
        setAuthRequired(isAuthReq);
        setAllowPublicSignup(me?.allowPublicSignup !== false);
        setHasAnyUser(me?.hasAnyUser !== false);

        if (me?.authenticated && me.user) {
          authUserRef.current = me.user;
          setAuthUser(me.user);
          applySyncedUserPreferences(me.user);

          const syncedIdentity = {
            clientId: me.user.id,
            name: me.user.displayName || me.user.username,
            color: me.user.avatarColor || identityRef.current.color,
          };
          setIdentity(syncedIdentity);
          saveClientIdentity(syncedIdentity);

          const wsList = await apiClient.listWorkspaces();
          setWorkspaces(wsList);
          const chosen =
            preferWorkspaceId ||
            (wsList.some((w) => w.id === activeWorkspaceIdRef.current)
              ? activeWorkspaceIdRef.current
              : wsList[0]?.id || null);
          setActiveWorkspaceId(chosen);
        } else {
          hydratedPrefsForUserRef.current = null;
          authUserRef.current = null;
          setAuthUser(null);
          setWorkspaces([]);
          setActiveWorkspaceId(null);
        }
      } catch {
        // Backend starting up or offline
      } finally {
        setAuthChecked(true);
      }
    },
    [apiClient, applySyncedUserPreferences, setActiveWorkspaceId],
  );

  useEffect(() => {
    authInitPromiseRef.current = refreshSession();
  }, [refreshSession]);

  const logout = useCallback(
    async (allDevices = false) => {
      if (allDevices) {
        await apiClient.logoutAll();
      } else {
        await apiClient.logout();
      }
      hydratedPrefsForUserRef.current = null;
      await refreshSession();
    },
    [apiClient, refreshSession],
  );

  const updateIdentity = useCallback((patch) => {
    setIdentity((prev) => {
      const next = { ...prev, ...patch };
      saveClientIdentity(next);
      return next;
    });
  }, []);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId],
  );

  const value = useMemo(
    () => ({
      apiClient,
      identity,
      identityRef,
      updateIdentity,
      authChecked,
      authRequired,
      authRequiredRef,
      allowPublicSignup,
      hasAnyUser,
      authUser,
      authUserRef,
      authInitPromiseRef,
      workspaces,
      activeWorkspaceId,
      activeWorkspaceIdRef,
      activeWorkspace,
      setActiveWorkspaceId,
      refreshSession,
      logout,
    }),
    [
      apiClient,
      identity,
      updateIdentity,
      authChecked,
      authRequired,
      allowPublicSignup,
      hasAnyUser,
      authUser,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      setActiveWorkspaceId,
      refreshSession,
      logout,
    ],
  );

  return (
    <PlatformSessionContext.Provider value={value}>
      {children}
    </PlatformSessionContext.Provider>
  );
}
