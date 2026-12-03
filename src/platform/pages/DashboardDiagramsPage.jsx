import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Banner,
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Select,
  Skeleton,
  Tag,
  TextArea,
  Toast,
  Tooltip,
} from "@douyinfe/semi-ui";
import {
  IconCopy,
  IconDeleteStroked,
  IconEdit,
  IconExternalOpen,
  IconGithubLogo,
  IconGridView,
  IconListView,
  IconMore,
  IconPlus,
  IconSearch,
  IconStar,
  IconStarStroked,
} from "@douyinfe/semi-icons";
import { databases } from "../../data/databases";
import { DB } from "../../data/constants";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { DIALECT_OPTIONS } from "../utils/platformUiUtils";

export default function DashboardDiagramsPage() {
  const session = usePlatformSession();
  const { pt } = usePlatformI18n();
  const navigate = useNavigate();
  const searchInputRef = useRef(null);

  const [diagrams, setDiagrams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters & view state
  const [search, setSearch] = useState("");
  const [dialectFilter, setDialectFilter] = useState("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [sortBy, setSortBy] = useState("recent");
  const [viewMode, setViewMode] = useState("grid");

  // Create Diagram Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newDialect, setNewDialect] = useState(DB.POSTGRES);
  const [newWorkspaceId, setNewWorkspaceId] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  // Edit / Rename / Move Modal state
  const [editingDiagram, setEditingDiagram] = useState(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editWorkspaceId, setEditWorkspaceId] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);

  // Delete confirm modal
  const [deletingDiagram, setDeletingDiagram] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Controlled card actions dropdown (always closes before modals open)
  const [openMenuId, setOpenMenuId] = useState(null);

  const apiClient = session?.apiClient;
  const activeWorkspace = session?.activeWorkspace;
  const activeWorkspaceId = session?.activeWorkspaceId;
  const workspaces = useMemo(
    () => session?.workspaces ?? [],
    [session?.workspaces],
  );
  const writableWorkspaces = useMemo(
    () => workspaces.filter((w) => w.myRole !== "viewer"),
    [workspaces],
  );
  const canCreateInActive =
    !activeWorkspace || activeWorkspace.myRole !== "viewer";

  const loadDiagrams = useCallback(async () => {
    if (!apiClient) return;
    setLoading(true);
    setError("");
    try {
      const items = await apiClient.listDiagrams(
        activeWorkspaceId || undefined,
      );
      setDiagrams(items);
    } catch (err) {
      setError(err.message || "Failed to load diagrams");
    } finally {
      setLoading(false);
    }
  }, [apiClient, activeWorkspaceId]);

  useEffect(() => {
    loadDiagrams();
  }, [loadDiagrams]);

  // Global Ctrl/Cmd+K shortcut focuses search box
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredDiagrams = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = diagrams.filter((d) => {
      if (starredOnly && !d.isStarred) return false;
      if (dialectFilter !== "all" && d.database !== dialectFilter) return false;
      if (
        q &&
        !d.name.toLowerCase().includes(q) &&
        !(d.description || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "tables") return (b.tableCount || 0) - (a.tableCount || 0);
      return (
        new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime()
      );
    });
    return list;
  }, [diagrams, search, dialectFilter, starredOnly, sortBy]);

  const openCreateModal = () => {
    setNewName("");
    setNewDesc("");
    setNewDialect(
      session?.authUser?.preferences?.defaultDatabase || DB.POSTGRES,
    );
    setNewWorkspaceId(
      canCreateInActive
        ? activeWorkspaceId || writableWorkspaces[0]?.id || ""
        : writableWorkspaces[0]?.id || "",
    );
    setCreateError("");
    setCreateOpen(true);
  };

  const handleCreateDiagram = async (e) => {
    e?.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) {
      setCreateError(pt("dash.diagramName"));
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      const created = await apiClient.createDiagram({
        name: cleanName,
        description: newDesc.trim(),
        database: newDialect,
        ...(newWorkspaceId ? { workspaceId: newWorkspaceId } : {}),
      });
      setCreateOpen(false);
      Toast.success(pt("dash.diagramCreated"));
      session.refreshSession(newWorkspaceId || activeWorkspaceId);
      navigate(`/editor/diagrams/${created.diagramId}`);
    } catch (err) {
      setCreateError(err.message || "Failed to create diagram");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStar = async (e, diagram) => {
    e.stopPropagation();
    const nextStarred = !diagram.isStarred;
    setDiagrams((prev) =>
      prev.map((d) =>
        d.diagramId === diagram.diagramId
          ? { ...d, isStarred: nextStarred }
          : d,
      ),
    );
    try {
      if (nextStarred) {
        await apiClient.starDiagram(diagram.diagramId);
        Toast.success(pt("dash.starAdded"));
      } else {
        await apiClient.unstarDiagram(diagram.diagramId);
        Toast.info(pt("dash.starRemoved"));
      }
    } catch (err) {
      setDiagrams((prev) =>
        prev.map((d) =>
          d.diagramId === diagram.diagramId
            ? { ...d, isStarred: !nextStarred }
            : d,
        ),
      );
      Toast.error(err.message);
    }
  };

  const handleDuplicate = async (diagram) => {
    try {
      const copy = await apiClient.duplicateDiagram(diagram.diagramId, {
        name: `${diagram.name} ${pt("dash.copySuffix")}`,
        workspaceId: activeWorkspaceId || diagram.workspaceId || undefined,
      });
      Toast.success(pt("dash.diagramDuplicated"));
      setDiagrams((prev) => [
        {
          diagramId: copy.diagramId,
          workspaceId: copy.workspaceId,
          ownerUserId: copy.ownerUserId,
          name: copy.name,
          description: copy.description || "",
          database: copy.database,
          revision: copy.revision,
          latestVersion: copy.latestVersion ?? 0,
          sizeBytes: copy.sizeBytes ?? 0,
          tableCount: copy.tables?.length ?? 0,
          relationshipCount: copy.references?.length ?? 0,
          isStarred: false,
          githubLinked: false,
          owner: copy.owner,
          lastModified: copy.lastModified,
          createdAt: copy.createdAt,
        },
        ...prev,
      ]);
      session.refreshSession(activeWorkspaceId);
    } catch (err) {
      Toast.error(err.message);
    }
  };

  const openEditMeta = (diagram) => {
    setEditingDiagram(diagram);
    setEditName(diagram.name);
    setEditDesc(diagram.description || "");
    setEditWorkspaceId(diagram.workspaceId || activeWorkspaceId || "");
  };

  const handleSaveMeta = async () => {
    if (!editingDiagram || !editName.trim()) return;
    setSavingMeta(true);
    try {
      await apiClient.updateDiagramMeta(editingDiagram.diagramId, {
        name: editName.trim(),
        description: editDesc.trim(),
        ...(editWorkspaceId && editWorkspaceId !== editingDiagram.workspaceId
          ? { workspaceId: editWorkspaceId }
          : {}),
      });
      Toast.success(pt("dash.diagramUpdated"));
      setEditingDiagram(null);
      await loadDiagrams();
      await session.refreshSession(activeWorkspaceId);
    } catch (err) {
      Toast.error(err.message);
    } finally {
      setSavingMeta(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingDiagram) return;
    setDeleting(true);
    try {
      await apiClient.deleteDiagram(deletingDiagram.diagramId);
      setDiagrams((prev) =>
        prev.filter((d) => d.diagramId !== deletingDiagram.diagramId),
      );
      Toast.success(pt("dash.diagramDeleted"));
      setDeletingDiagram(null);
      await session.refreshSession(activeWorkspaceId);
    } catch (err) {
      Toast.error(err.message);
    } finally {
      setDeleting(false);
    }
  };

  const renderCardMenu = (diagram) => {
    const isOpen = openMenuId === diagram.diagramId;
    return (
      <Dropdown
        trigger="custom"
        visible={isOpen}
        onClickOutSide={() => setOpenMenuId(null)}
        position="bottomRight"
        render={
          <Dropdown.Menu>
            <Dropdown.Item
              icon={<IconExternalOpen />}
              onClick={() => {
                setOpenMenuId(null);
                navigate(`/editor/diagrams/${diagram.diagramId}`);
              }}
            >
              {pt("dash.openEditor")}
            </Dropdown.Item>
            {canCreateInActive && (
              <Dropdown.Item
                icon={<IconEdit />}
                onClick={() => {
                  setOpenMenuId(null);
                  openEditMeta(diagram);
                }}
              >
                {pt("dash.rename")}
              </Dropdown.Item>
            )}
            {writableWorkspaces.length > 0 && (
              <Dropdown.Item
                icon={<IconCopy />}
                onClick={() => {
                  setOpenMenuId(null);
                  handleDuplicate(diagram);
                }}
              >
                {pt("dash.duplicate")}
              </Dropdown.Item>
            )}
            {canCreateInActive && (
              <>
                <Dropdown.Divider />
                <Dropdown.Item
                  type="danger"
                  icon={<IconDeleteStroked />}
                  onClick={() => {
                    setOpenMenuId(null);
                    setDeletingDiagram(diagram);
                  }}
                >
                  {pt("dash.delete")}
                </Dropdown.Item>
              </>
            )}
          </Dropdown.Menu>
        }
      >
        <Button
          size="small"
          type="tertiary"
          theme="borderless"
          aria-label={pt("dash.moreActions")}
          aria-expanded={isOpen}
          icon={<IconMore />}
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenuId((cur) =>
              cur === diagram.diagramId ? null : diagram.diagramId,
            );
          }}
        />
      </Dropdown>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold tracking-tight truncate">
              {activeWorkspace?.name || pt("dash.nav.diagrams")}
            </h1>
            {activeWorkspace && (
              <Tag
                size="small"
                color={activeWorkspace.kind === "team" ? "blue" : "grey"}
              >
                {activeWorkspace.kind === "team"
                  ? pt("ws.teamKind")
                  : pt("ws.personalKind")}
              </Tag>
            )}
            {activeWorkspace?.myRole && (
              <Tag size="small" color="cyan">
                {pt(`ws.roleShort.${activeWorkspace.myRole}`)}
              </Tag>
            )}
          </div>
          <p
            className="text-xs"
            style={{ color: "var(--semi-color-text-2)" }}
            role="status"
            aria-live="polite"
          >
            {pt("dash.resultsCount", { count: filteredDiagrams.length })}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="tertiary"
            onClick={() => navigate("/dashboard/templates")}
          >
            {pt("dash.nav.templates")}
          </Button>
          {writableWorkspaces.length > 0 && (
            <Button
              type="primary"
              theme="solid"
              icon={<IconPlus />}
              onClick={openCreateModal}
            >
              {pt("dash.newDiagram")}
            </Button>
          )}
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div
        className="p-3 rounded-xl flex flex-wrap items-center gap-2.5"
        style={{
          backgroundColor: "var(--semi-color-bg-1)",
          border: "1px solid var(--semi-color-border)",
        }}
      >
        <div className="flex-1 min-w-[220px]">
          <Input
            ref={searchInputRef}
            prefix={<IconSearch />}
            showClear
            value={search}
            onChange={setSearch}
            placeholder={pt("dash.searchPlaceholder")}
            aria-label={pt("dash.searchPlaceholder")}
          />
        </div>

        <Select
          value={dialectFilter}
          onChange={setDialectFilter}
          style={{ width: 165 }}
          aria-label={pt("dash.dialectLabel")}
          optionList={[
            { value: "all", label: pt("dash.filterAllDialects") },
            ...DIALECT_OPTIONS,
          ]}
        />

        <Button
          type={starredOnly ? "primary" : "tertiary"}
          theme={starredOnly ? "light" : "borderless"}
          icon={starredOnly ? <IconStar /> : <IconStarStroked />}
          onClick={() => setStarredOnly((v) => !v)}
        >
          {pt("dash.filterStarred")}
        </Button>

        <Select
          value={sortBy}
          onChange={setSortBy}
          aria-label={pt("dash.sortLabel")}
          style={{ width: 180 }}
          optionList={[
            { value: "recent", label: pt("dash.sortRecent") },
            { value: "name", label: pt("dash.sortName") },
            { value: "tables", label: pt("dash.sortTables") },
          ]}
        />

        <div
          className="flex items-center rounded-md p-0.5"
          style={{
            backgroundColor: "var(--semi-color-fill-0)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <Button
            size="small"
            theme={viewMode === "grid" ? "solid" : "borderless"}
            type={viewMode === "grid" ? "primary" : "tertiary"}
            aria-label={pt("dash.viewGrid")}
            icon={<IconGridView />}
            onClick={() => setViewMode("grid")}
          />
          <Button
            size="small"
            theme={viewMode === "list" ? "solid" : "borderless"}
            type={viewMode === "list" ? "primary" : "tertiary"}
            aria-label={pt("dash.viewList")}
            icon={<IconListView />}
            onClick={() => setViewMode("list")}
          />
        </div>
      </div>

      {/* Error State */}
      {error && (
        <Banner
          type="danger"
          fullMode={false}
          closeIcon={null}
          description={
            <div className="flex items-center justify-between gap-3">
              <span>{error}</span>
              <Button size="small" onClick={loadDiagrams}>
                {pt("common.refresh")}
              </Button>
            </div>
          }
        />
      )}

      {/* Loading Skeletons */}
      {loading ? (
        <div className="ddb-grid-diagrams">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="p-4 rounded-xl space-y-3"
              style={{
                backgroundColor: "var(--semi-color-bg-1)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <Skeleton
                loading
                active
                placeholder={<Skeleton.Paragraph rows={3} />}
              />
            </div>
          ))}
        </div>
      ) : filteredDiagrams.length === 0 ? (
        <div
          className="py-16 px-6 rounded-xl flex flex-col items-center text-center space-y-3"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px dashed var(--semi-color-border)",
          }}
        >
          <Empty
            title={pt("dash.emptyDiagramsTitle")}
            description={
              starredOnly
                ? pt("dash.emptyStarredDesc")
                : pt("dash.emptyDiagramsDesc")
            }
          />
          {!starredOnly && writableWorkspaces.length > 0 && (
            <Button
              type="primary"
              theme="solid"
              icon={<IconPlus />}
              onClick={openCreateModal}
            >
              {pt("dash.newDiagram")}
            </Button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="ddb-grid-diagrams">
          {filteredDiagrams.map((d) => {
            const dbMeta = databases[d.database] || {};
            return (
              <article
                key={d.diagramId}
                className="group relative p-4 rounded-xl flex flex-col justify-between gap-3 transition-all hover:shadow-md"
                style={{
                  backgroundColor: "var(--semi-color-bg-1)",
                  border: "1px solid var(--semi-color-border)",
                }}
              >
                <div className="space-y-2.5">
                  {/* Top row: Dialect + Star + Menu */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {dbMeta.image ? (
                        <img
                          src={dbMeta.image}
                          alt={dbMeta.name || d.database}
                          className="w-5 h-5 object-contain shrink-0"
                        />
                      ) : (
                        <span
                          className="w-5 h-5 rounded flex items-center justify-center text-[10px] font-mono font-bold shrink-0"
                          style={{
                            backgroundColor: "var(--semi-color-fill-1)",
                            color: "var(--semi-color-text-1)",
                          }}
                        >
                          SQL
                        </span>
                      )}
                      <span
                        className="text-[11px] font-mono uppercase truncate"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {dbMeta.name || d.database}
                      </span>
                    </div>

                    <div className="relative z-10 flex items-center gap-0.5 shrink-0">
                      <Tooltip content={pt("dash.filterStarred")}>
                        <Button
                          size="small"
                          type="tertiary"
                          theme="borderless"
                          aria-label={pt("dash.filterStarred")}
                          icon={
                            d.isStarred ? (
                              <IconStar style={{ color: "#f59e0b" }} />
                            ) : (
                              <IconStarStroked />
                            )
                          }
                          onClick={(e) => handleToggleStar(e, d)}
                        />
                      </Tooltip>
                      {renderCardMenu(d)}
                    </div>
                  </div>

                  {/* Title & Description (Stretched Link for WCAG A11y) */}
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold truncate">
                      <Link
                        to={`/editor/diagrams/${d.diagramId}`}
                        className="before:content-[''] before:absolute before:inset-0 focus-visible:outline-2 rounded"
                        style={{
                          color: "var(--semi-color-text-0)",
                          outlineColor: "var(--semi-color-primary)",
                        }}
                      >
                        {d.name}
                      </Link>
                    </h2>
                    {d.description ? (
                      <p
                        className="text-xs line-clamp-2 min-h-[32px]"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {d.description}
                      </p>
                    ) : (
                      <div className="min-h-[16px]" />
                    )}
                  </div>
                </div>

                {/* Footer Metadata */}
                <div
                  className="pt-2.5 space-y-2"
                  style={{ borderTop: "1px solid var(--semi-color-border)" }}
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Tag
                      size="small"
                      color={d.latestVersion > 0 ? "blue" : "grey"}
                    >
                      <span className="font-mono">
                        {d.latestVersion > 0
                          ? `v${d.latestVersion}`
                          : pt("dash.draftBadge")}
                      </span>
                    </Tag>
                    <Tag size="small" type="ghost">
                      {pt("dash.tablesCount", { count: d.tableCount ?? 0 })}
                    </Tag>
                    <Tag size="small" type="ghost">
                      {pt("dash.relsCount", {
                        count: d.relationshipCount ?? 0,
                      })}
                    </Tag>
                    {d.githubLinked && (
                      <Tooltip content="GitHub">
                        <Tag size="small" color="green">
                          <IconGithubLogo size="extra-small" />
                        </Tag>
                      </Tooltip>
                    )}
                  </div>

                  <div
                    className="text-[11px] flex items-center justify-between gap-2"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    <span className="truncate">
                      {new Date(d.lastModified).toLocaleString()}
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* List View */
        <div
          className="rounded-xl overflow-hidden"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          {filteredDiagrams.map((d, idx) => {
            const dbMeta = databases[d.database] || {};
            return (
              <div
                key={d.diagramId}
                className="relative px-4 py-3 flex items-center justify-between gap-4 transition-colors hover:opacity-95"
                style={{
                  borderTop:
                    idx > 0 ? "1px solid var(--semi-color-border)" : undefined,
                }}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="relative z-10 shrink-0">
                    <Button
                      size="small"
                      type="tertiary"
                      theme="borderless"
                      aria-label={pt("dash.filterStarred")}
                      icon={
                        d.isStarred ? (
                          <IconStar style={{ color: "#f59e0b" }} />
                        ) : (
                          <IconStarStroked />
                        )
                      }
                      onClick={(e) => handleToggleStar(e, d)}
                    />
                  </div>
                  {dbMeta.image && (
                    <img
                      src={dbMeta.image}
                      alt={dbMeta.name || d.database}
                      className="w-5 h-5 object-contain shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">
                      <Link
                        to={`/editor/diagrams/${d.diagramId}`}
                        className="before:content-[''] before:absolute before:inset-0 focus-visible:outline-2 rounded"
                        style={{
                          color: "var(--semi-color-text-0)",
                          outlineColor: "var(--semi-color-primary)",
                        }}
                      >
                        {d.name}
                      </Link>
                    </div>
                    {d.description && (
                      <div
                        className="text-xs truncate"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {d.description}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Tag
                    size="small"
                    color={d.latestVersion > 0 ? "blue" : "grey"}
                  >
                    <span className="font-mono">
                      {d.latestVersion > 0
                        ? `v${d.latestVersion}`
                        : pt("dash.draftBadge")}
                    </span>
                  </Tag>
                  <span
                    className="ddb-hide-below-md text-xs font-mono"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {pt("dash.tablesCount", { count: d.tableCount ?? 0 })} ·{" "}
                    {pt("dash.relsCount", { count: d.relationshipCount ?? 0 })}
                  </span>
                  <span
                    className="ddb-hide-below-lg text-xs"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {new Date(d.lastModified).toLocaleDateString()}
                  </span>
                  <div className="relative z-10">{renderCardMenu(d)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create New Diagram Modal (Zero StartModal friction!) */}
      <Modal
        title={pt("dash.newDiagram")}
        visible={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreateDiagram}
        confirmLoading={creating}
        okText={pt("dash.createAndOpen")}
        cancelText={pt("common.cancel")}
        width={480}
      >
        <form onSubmit={handleCreateDiagram} className="space-y-4">
          {createError && (
            <div role="alert">
              <Banner
                type="danger"
                fullMode={false}
                closeIcon={null}
                description={createError}
              />
            </div>
          )}
          <div>
            <label
              htmlFor="new-diagram-name"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramName")}
            </label>
            <Input
              id="new-diagram-name"
              autoFocus
              value={newName}
              onChange={(v) => {
                setNewName(v);
                setCreateError("");
              }}
              maxLength={200}
              placeholder={pt("dash.diagramNamePlaceholder")}
            />
          </div>
          <div>
            <label
              htmlFor="new-diagram-desc"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramDesc")}
            </label>
            <TextArea
              id="new-diagram-desc"
              rows={2}
              maxCount={500}
              value={newDesc}
              onChange={setNewDesc}
              placeholder={pt("dash.diagramDescPlaceholder")}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              {pt("dash.dialectLabel")}
            </label>
            <Select
              value={newDialect}
              onChange={setNewDialect}
              style={{ width: "100%" }}
              optionList={DIALECT_OPTIONS}
            />
          </div>
          {writableWorkspaces.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">
                {pt("dash.workspaceLabel")}
              </label>
              <Select
                value={newWorkspaceId}
                onChange={setNewWorkspaceId}
                style={{ width: "100%" }}
                optionList={writableWorkspaces.map((w) => ({
                  value: w.id,
                  label: `${w.name} (${w.myRole})`,
                }))}
              />
            </div>
          )}
        </form>
      </Modal>

      {/* Edit Metadata / Move Workspace Modal */}
      <Modal
        title={pt("dash.rename")}
        visible={Boolean(editingDiagram)}
        onCancel={() => setEditingDiagram(null)}
        onOk={handleSaveMeta}
        confirmLoading={savingMeta}
        okText={pt("common.save")}
        cancelText={pt("common.cancel")}
        width={480}
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="edit-diagram-name"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramName")}
            </label>
            <Input
              id="edit-diagram-name"
              value={editName}
              onChange={setEditName}
              maxLength={200}
            />
          </div>
          <div>
            <label
              htmlFor="edit-diagram-desc"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramDesc")}
            </label>
            <TextArea
              id="edit-diagram-desc"
              rows={2}
              maxCount={500}
              value={editDesc}
              onChange={setEditDesc}
            />
          </div>
          {writableWorkspaces.length > 1 && (
            <div>
              <label className="block text-xs font-medium mb-1">
                {pt("dash.moveWorkspace")}
              </label>
              <Select
                value={editWorkspaceId}
                onChange={setEditWorkspaceId}
                style={{ width: "100%" }}
                optionList={writableWorkspaces.map((w) => ({
                  value: w.id,
                  label: `${w.name} (${w.myRole})`,
                }))}
              />
            </div>
          )}
        </div>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        title={pt("dash.deleteConfirmTitle")}
        visible={Boolean(deletingDiagram)}
        onCancel={() => setDeletingDiagram(null)}
        onOk={handleConfirmDelete}
        confirmLoading={deleting}
        okButtonProps={{ type: "danger", theme: "solid" }}
        okText={pt("dash.delete")}
        cancelText={pt("common.cancel")}
        width={420}
      >
        <p className="text-sm" style={{ color: "var(--semi-color-text-1)" }}>
          {pt("dash.deleteConfirmDesc", { name: deletingDiagram?.name || "" })}
        </p>
      </Modal>
    </div>
  );
}
