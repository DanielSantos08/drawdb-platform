import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMatch, useParams } from "react-router-dom";
import { Toast } from "@douyinfe/semi-ui";
import { useTranslation } from "react-i18next";
import { CollabContext } from "../context/CollabContext";
import { translatePlatform } from "./i18n/platformI18n";
import ExtensionsContext from "../context/ExtensionsContext";
import {
  useAreas,
  useDiagram,
  useEnums,
  useNotes,
  useTypes,
  useViews,
} from "../hooks";
import { getActiveShareTokenFromUrl } from "./api/diagramApiClient";
import { RealtimeCollabClient } from "./ws/RealtimeCollabClient";
import {
  applyIncomingDeltaToSetters,
  applySnapshotDocumentToSetters,
} from "./sync/applyIncomingDelta";
import {
  PlatformInternalContext,
  usePlatform,
} from "./context/PlatformInternalContext";
import { usePlatformSession } from "./session/PlatformSessionContext";
import HeaderCollabBar from "./ui/HeaderCollabBar";
import SvgCollabOverlay from "./ui/SvgCollabOverlay";
import CollabSharePanel from "./ui/CollabSharePanel";
import ServerRevisionsPanel from "./ui/ServerRevisionsPanel";
import AiAssistantSidePanel from "./ui/AiAssistantSidePanel";
import CodeExportModal from "./ui/CodeExportModal";
import GraphWorkspaceCanvas from "./ui/GraphWorkspaceCanvas";

export function PlatformRootProvider({ children }) {
  const { i18n } = useTranslation();
  const languageRef = useRef(i18n?.resolvedLanguage || i18n?.language || "en");
  languageRef.current = i18n?.resolvedLanguage || i18n?.language || "en";

  const session = usePlatformSession();
  const {
    apiClient,
    identity,
    identityRef,
    updateIdentity: sessionUpdateIdentity,
    authChecked,
    authRequired,
    authRequiredRef,
    authUser,
    authUserRef,
    authInitPromiseRef,
    workspaces,
    activeWorkspaceId,
    activeWorkspaceIdRef,
    activeWorkspace,
    setActiveWorkspaceId,
    refreshSession,
  } = session;

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [diagramAccess, setDiagramAccess] = useState({
    canWrite: true,
    canDelete: true,
    canManageShare: true,
    role: "owner",
  });
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [canvasViewMode, setCanvasViewMode] = useState("erd");
  const [highlightedFieldRef, setHighlightedFieldRef] = useState(null);
  const toggleHighlightedField = useCallback((ref) => {
    setHighlightedFieldRef((prev) => {
      if (
        prev &&
        ref &&
        prev.tableId === ref.tableId &&
        String(prev.fieldId) === String(ref.fieldId)
      ) {
        return null;
      }
      return ref || null;
    });
  }, []);
  const [codeExportState, setCodeExportState] = useState({
    visible: false,
    title: "",
    formatLabel: "",
    dialectLabel: "",
    filename: "",
    code: "",
    loading: false,
  });

  const [connectionStatus, setConnectionStatus] = useState("idle");
  const [sessionId, setSessionId] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [activeDiagramId, setActiveDiagramId] = useState(null);
  const [activeDiagramName, setActiveDiagramName] = useState("");
  const [currentRevision, setCurrentRevision] = useState(null);
  const [latestVersion, setLatestVersion] = useState(0);
  const [aiActivity, setAiActivity] = useState(null);

  const isApplyingRemoteRef = useRef(false);
  const remoteReleaseTimerRef = useRef(null);
  const suppressEchoSaveUntilRef = useRef(0);
  const stateSettersRef = useRef(null);
  const collabClientRef = useRef(null);
  const aiClearTimerRef = useRef(null);

  const runAsRemoteMutation = useCallback((fn) => {
    isApplyingRemoteRef.current = true;
    suppressEchoSaveUntilRef.current = Date.now() + 900;
    if (remoteReleaseTimerRef.current) {
      clearTimeout(remoteReleaseTimerRef.current);
    }
    try {
      fn();
    } finally {
      remoteReleaseTimerRef.current = setTimeout(() => {
        isApplyingRemoteRef.current = false;
        remoteReleaseTimerRef.current = null;
      }, 60);
    }
  }, []);

  const applyFullServerRecord = useCallback(
    (record) => {
      if (!record || !stateSettersRef.current) return;
      if (typeof record.revision === "number") {
        setCurrentRevision(record.revision);
        collabClientRef.current?.updateKnownRevision(record.revision);
      }
      if (typeof record.latestVersion === "number") {
        setLatestVersion(record.latestVersion);
      }
      if (typeof record.canWrite === "boolean") {
        setDiagramAccess({
          canWrite: record.canWrite,
          canDelete: Boolean(record.canDelete),
          canManageShare: Boolean(record.canManageShare),
          role: record.myRole || "viewer",
        });
      }
      const doc = record.document || record;
      runAsRemoteMutation(() => {
        applySnapshotDocumentToSetters(doc, stateSettersRef.current);
      });
    },
    [runAsRemoteMutation],
  );

  useEffect(() => {
    const client = new RealtimeCollabClient({
      getIdentity: () => identityRef.current,
      onStatusChange: (status) => {
        setConnectionStatus(status);
        if (status === "idle") {
          setParticipants([]);
          setSessionId(null);
        }
      },
      onEvent: (event) => {
        switch (event.type) {
          case "room.welcome": {
            setSessionId(event.sessionId);
            setCurrentRevision(event.revision);
            if (typeof event.latestVersion === "number") {
              setLatestVersion(event.latestVersion);
            }
            setParticipants(event.participants ?? []);
            if (typeof event.canWrite === "boolean") {
              setDiagramAccess((prev) => ({
                ...prev,
                canWrite: event.canWrite,
                role: event.role || prev.role,
              }));
            }
            if (event.document && stateSettersRef.current) {
              runAsRemoteMutation(() => {
                applySnapshotDocumentToSetters(
                  event.document,
                  stateSettersRef.current,
                );
              });
            }
            break;
          }

          case "room.presence": {
            setParticipants(event.participants ?? []);
            break;
          }

          case "peer.awareness": {
            setParticipants((prev) => {
              const exists = prev.some((p) => p.sessionId === event.sessionId);
              if (!exists) {
                return [
                  ...prev,
                  {
                    sessionId: event.sessionId,
                    clientId: event.clientId,
                    actor: event.actor,
                    awareness: event.awareness,
                  },
                ];
              }
              return prev.map((p) =>
                p.sessionId === event.sessionId
                  ? { ...p, actor: event.actor, awareness: event.awareness }
                  : p,
              );
            });
            break;
          }

          case "collab.ack": {
            if (typeof event.revision === "number") {
              setCurrentRevision(event.revision);
            }
            break;
          }

          case "collab.error": {
            if (event.code === "AUTH_REQUIRED") {
              setAuthModalOpen(true);
            } else if (event.code === "FORBIDDEN") {
              Toast.warning(
                event.message ||
                  translatePlatform(
                    languageRef.current,
                    "common.readOnlyWarning",
                  ),
              );
            }
            break;
          }

          case "diagram.delta": {
            if (typeof event.revision === "number") {
              setCurrentRevision(event.revision);
            }
            if (stateSettersRef.current) {
              runAsRemoteMutation(() => {
                applyIncomingDeltaToSetters(
                  event.delta,
                  stateSettersRef.current,
                );
              });
            }
            break;
          }

          case "diagram.snapshot": {
            if (typeof event.revision === "number") {
              setCurrentRevision(event.revision);
            }
            if (event.document && stateSettersRef.current) {
              runAsRemoteMutation(() => {
                applySnapshotDocumentToSetters(
                  event.document,
                  stateSettersRef.current,
                );
              });
            }
            if (
              (event.source === "mcp" || event.source === "github-pull") &&
              event.summary
            ) {
              Toast.info({
                content: event.summary,
                duration: 2.5,
              });
            }
            break;
          }

          case "diagram.version_created": {
            if (typeof event.versionNumber === "number") {
              setLatestVersion(event.versionNumber);
            }
            break;
          }

          case "diagram.ai_status": {
            if (aiClearTimerRef.current) {
              clearTimeout(aiClearTimerRef.current);
              aiClearTimerRef.current = null;
            }
            if (event.active) {
              setAiActivity({
                active: true,
                toolName: event.toolName,
                actor: event.actor,
              });
            } else {
              aiClearTimerRef.current = setTimeout(() => {
                setAiActivity(null);
              }, 1200);
            }
            break;
          }

          default:
            break;
        }
      },
    });

    collabClientRef.current = client;
    return () => {
      if (remoteReleaseTimerRef.current) {
        clearTimeout(remoteReleaseTimerRef.current);
      }
      if (aiClearTimerRef.current) {
        clearTimeout(aiClearTimerRef.current);
      }
      client.dispose();
    };
  }, [identityRef, runAsRemoteMutation]);

  useEffect(() => {
    if (activeDiagramId) {
      collabClientRef.current?.connectToDiagram(activeDiagramId);
    } else {
      collabClientRef.current?.leaveDiagram();
      setCurrentRevision(null);
      setLatestVersion(0);
    }
  }, [activeDiagramId, authUser]);

  const updateIdentity = useCallback(
    (patch) => {
      sessionUpdateIdentity(patch);
      collabClientRef.current?.sendProfileUpdate({
        ...identityRef.current,
        ...patch,
      });
    },
    [identityRef, sessionUpdateIdentity],
  );

  const emitDelta = useCallback((delta) => {
    if (isApplyingRemoteRef.current) return;
    collabClientRef.current?.sendDelta(delta);
  }, []);

  const emitAwareness = useCallback((patch) => {
    collabClientRef.current?.sendAwareness(patch);
  }, []);

  const collabValue = useMemo(
    () => ({
      emitDelta,
      emitAwareness,
      isApplyingRemoteRef,
    }),
    [emitDelta, emitAwareness],
  );

  const cloudList = useCallback(async () => {
    if (!authChecked) {
      return [];
    }
    if (authRequired && !authUser && !getActiveShareTokenFromUrl()) {
      return [];
    }
    return apiClient.listDiagrams(activeWorkspaceId || undefined);
  }, [apiClient, authChecked, authRequired, authUser, activeWorkspaceId]);

  const cloudLoad = useCallback(
    async (diagramId) => {
      if (authInitPromiseRef.current) {
        await authInitPromiseRef.current;
      }
      if (
        authRequiredRef.current &&
        !authUserRef.current &&
        !getActiveShareTokenFromUrl()
      ) {
        return null;
      }
      const loaded = await apiClient.getDiagram(diagramId);
      if (loaded) {
        if (typeof loaded.revision === "number") {
          setCurrentRevision(loaded.revision);
          collabClientRef.current?.updateKnownRevision(loaded.revision);
        }
        if (typeof loaded.latestVersion === "number") {
          setLatestVersion(loaded.latestVersion);
        }
        if (typeof loaded.name === "string") {
          setActiveDiagramName(loaded.name);
        }
        setDiagramAccess({
          canWrite: loaded.canWrite !== false,
          canDelete: Boolean(loaded.canDelete),
          canManageShare: Boolean(loaded.canManageShare),
          role: loaded.myRole || "viewer",
        });
      }
      return loaded;
    },
    [apiClient, authInitPromiseRef, authRequiredRef, authUserRef],
  );

  const cloudSave = useCallback(
    async (payload, options = {}) => {
      if (
        !options?.isNew &&
        (isApplyingRemoteRef.current ||
          Date.now() < suppressEchoSaveUntilRef.current)
      ) {
        return null;
      }

      const saved = await apiClient.saveDiagram(payload.diagramId, {
        ...payload,
        ...(activeWorkspaceIdRef.current
          ? { workspaceId: activeWorkspaceIdRef.current }
          : {}),
      });
      if (saved && typeof saved.revision === "number") {
        setCurrentRevision(saved.revision);
        collabClientRef.current?.updateKnownRevision(saved.revision);
      }
      if (saved && typeof saved.latestVersion === "number") {
        setLatestVersion(saved.latestVersion);
      }
      if (saved && typeof saved.name === "string") {
        setActiveDiagramName(saved.name);
      }
      return saved;
    },
    [apiClient, activeWorkspaceIdRef],
  );

  const cloudDelete = useCallback(
    (diagramId) => apiClient.deleteDiagram(diagramId),
    [apiClient],
  );

  const importSqlWithAi = useCallback(
    (input, dialect = "postgresql") =>
      apiClient.importSqlWithAi({
        workspaceId: activeWorkspaceIdRef.current || undefined,
        diagramId: activeDiagramId || undefined,
        input,
        dialect,
      }),
    [apiClient, activeDiagramId, activeWorkspaceIdRef],
  );

  const openCodeExport = useCallback(
    async ({
      format,
      title,
      formatLabel,
      dialect,
      dialectLabel,
      ext,
      fallbackCode,
    }) => {
      const slug =
        String(activeDiagramName || "schema")
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "schema";
      const filename = `${slug}.${ext || format}`;

      if (!activeDiagramId || !apiClient) {
        setCodeExportState({
          visible: true,
          title: title || formatLabel || format.toUpperCase(),
          formatLabel: formatLabel || format.toUpperCase(),
          dialectLabel: dialectLabel || "",
          filename,
          code: fallbackCode || "",
          loading: false,
        });
        return;
      }

      setCodeExportState({
        visible: true,
        title: title || formatLabel || format.toUpperCase(),
        formatLabel: formatLabel || format.toUpperCase(),
        dialectLabel: dialectLabel || "",
        filename,
        code: "",
        loading: true,
      });

      try {
        const res = await apiClient.exportDiagramFormat(
          activeDiagramId,
          format,
          dialect,
        );
        setCodeExportState((prev) => ({
          ...prev,
          code: res?.output ?? fallbackCode ?? "",
          loading: false,
        }));
      } catch (err) {
        if (fallbackCode) {
          setCodeExportState((prev) => ({
            ...prev,
            code: fallbackCode,
            loading: false,
          }));
        } else {
          Toast.error(err.message || "Export failed");
          setCodeExportState((prev) => ({
            ...prev,
            loading: false,
          }));
        }
      }
    },
    [activeDiagramId, activeDiagramName, apiClient],
  );

  const extensionsValue = useMemo(
    () => ({
      cloudList,
      cloudLoad,
      cloudSave,
      cloudDelete,
      importSqlWithAi,
      openCodeExport,
      cloudCurrentUserId: authUser?.id || identity.clientId,
      "header-actions-start": <HeaderCollabBar />,
      "svg-overlay": <SvgCollabOverlay />,
      "canvas-overlay": <GraphWorkspaceCanvas />,
      "share-modal-content": <CollabSharePanel />,
      "versions-panel": <ServerRevisionsPanel />,
      "right-panel": <AiAssistantSidePanel />,
    }),
    [
      cloudList,
      cloudLoad,
      cloudSave,
      cloudDelete,
      importSqlWithAi,
      openCodeExport,
      authUser?.id,
      identity.clientId,
    ],
  );

  const internalValue = useMemo(
    () => ({
      identity,
      updateIdentity,
      authRequired,
      authUser,
      authModalOpen,
      setAuthModalOpen,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      setActiveWorkspaceId,
      refreshAuthAndWorkspaces: refreshSession,
      diagramAccess,
      aiPanelOpen,
      setAiPanelOpen,
      canvasViewMode,
      setCanvasViewMode,
      highlightedFieldRef,
      setHighlightedFieldRef,
      toggleHighlightedField,
      openCodeExport,
      connectionStatus,
      sessionId,
      participants,
      activeDiagramId,
      activeDiagramName,
      setActiveDiagramId,
      currentRevision,
      latestVersion,
      setLatestVersion,
      aiActivity,
      apiClient,
      stateSettersRef,
      applyFullServerRecord,
    }),
    [
      identity,
      updateIdentity,
      authRequired,
      authUser,
      authModalOpen,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      setActiveWorkspaceId,
      refreshSession,
      diagramAccess,
      aiPanelOpen,
      canvasViewMode,
      highlightedFieldRef,
      toggleHighlightedField,
      openCodeExport,
      connectionStatus,
      sessionId,
      participants,
      activeDiagramId,
      activeDiagramName,
      currentRevision,
      latestVersion,
      aiActivity,
      apiClient,
      applyFullServerRecord,
    ],
  );

  return (
    <PlatformInternalContext.Provider value={internalValue}>
      <ExtensionsContext.Provider value={extensionsValue}>
        <CollabContext.Provider value={collabValue}>
          {children}
          <CodeExportModal
            visible={codeExportState.visible}
            onClose={() =>
              setCodeExportState((prev) => ({ ...prev, visible: false }))
            }
            title={codeExportState.title}
            formatLabel={codeExportState.formatLabel}
            dialectLabel={codeExportState.dialectLabel}
            filename={codeExportState.filename}
            code={codeExportState.code}
            loading={codeExportState.loading}
          />
        </CollabContext.Provider>
      </ExtensionsContext.Provider>
    </PlatformInternalContext.Provider>
  );
}

export function PlatformStateBridge() {
  const { id: routeId } = useParams();
  const isDiagramRoute = useMatch("/editor/diagrams/:id");
  const { setTables, setRelationships, setDatabase, setSqlHeader } =
    useDiagram();
  const { setAreas } = useAreas();
  const { setNotes } = useNotes();
  const { setTypes } = useTypes();
  const { setEnums } = useEnums();
  const { setViews } = useViews();
  const platform = usePlatform();

  const activeId = isDiagramRoute && routeId ? routeId : null;

  useEffect(() => {
    if (!platform) return undefined;
    platform.stateSettersRef.current = {
      setTables,
      setRelationships,
      setDatabase,
      setSqlHeader,
      setAreas,
      setNotes,
      setTypes,
      setEnums,
      setViews,
    };
    return () => {
      platform.stateSettersRef.current = null;
    };
  }, [
    platform,
    setTables,
    setRelationships,
    setDatabase,
    setSqlHeader,
    setAreas,
    setNotes,
    setTypes,
    setEnums,
    setViews,
  ]);

  useEffect(() => {
    if (!platform) return;
    platform.setActiveDiagramId(activeId);
  }, [platform, activeId]);

  return null;
}
