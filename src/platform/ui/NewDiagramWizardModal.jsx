import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Tag,
  TextArea,
  Toast,
} from "@douyinfe/semi-ui";
import {
  IconCopy,
  IconGithubLogo,
  IconRefresh,
  IconUpload,
} from "@douyinfe/semi-icons";
import { DB } from "../../data/constants";
import { databases } from "../../data/databases";
import {
  fromSchemaQuery,
  schemaQueries,
} from "../../utils/importFrom/schemaQuery";
import { usePlatformI18n } from "../i18n/platformI18n";
import GitHubConnectionForm from "./GitHubConnectionForm";

const STEP = {
  DETAILS: 0,
  DATABASE: 1,
  SOURCE: 2,
  IMPORT_DETAIL: 3,
};

const SOURCE_KIND = {
  BLANK: "blank",
  DB_QUERY: "database_query",
  SQL: "sql",
  DBML: "dbml",
  JSON: "json",
  ORM: "orm",
  GITHUB: "github",
};

const ORM_CHOICES = [
  { id: "prisma", label: "Prisma", accept: ".prisma,.txt" },
  { id: "drizzle", label: "Drizzle TS", accept: ".ts,.js,.txt" },
  { id: "sqlalchemy", label: "SQLAlchemy", accept: ".py,.txt" },
  { id: "django", label: "Django", accept: ".py,.txt" },
];

function detectOrmProviderDialect(orm, code) {
  const src = String(code || "");
  if (!src.trim()) return null;
  if (orm === "prisma") {
    const m = src.match(/provider\s*=\s*["']([^"']+)["']/i);
    if (!m) return null;
    const p = m[1].toLowerCase();
    if (p.includes("postgres")) return DB.POSTGRES;
    if (p.includes("mysql")) return DB.MYSQL;
    if (p.includes("sqlite")) return DB.SQLITE;
    if (p.includes("sqlserver")) return DB.MSSQL;
  }
  if (orm === "drizzle") {
    if (/\bpgTable\s*\(/.test(src)) return DB.POSTGRES;
    if (/\bmysqlTable\s*\(/.test(src)) return DB.MYSQL;
    if (/\bsqliteTable\s*\(/.test(src)) return DB.SQLITE;
    if (/\bmssqlTable\s*\(/.test(src)) return DB.MSSQL;
  }
  return null;
}

function slugifyDiagramName(name) {
  const clean = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean || "schema";
}

export default function NewDiagramWizardModal({
  visible,
  onClose,
  apiClient,
  writableWorkspaces,
  activeWorkspaceId,
  defaultDatabase,
  onCreated,
}) {
  const { pt } = usePlatformI18n();
  const fileInputRef = useRef(null);

  const [step, setStep] = useState(STEP.DETAILS);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [selectedDb, setSelectedDb] = useState(DB.POSTGRES);
  const [selectedSource, setSelectedSource] = useState(SOURCE_KIND.BLANK);
  const [selectedOrm, setSelectedOrm] = useState("prisma");

  // Import code state (SQL / DBML / JSON / DB query output)
  const [importText, setImportText] = useState("");
  const [importFileName, setImportFileName] = useState("");

  // GitHub inline connection & repository browser state
  const [ghConn, setGhConn] = useState(null);
  const [ghLoadingConn, setGhLoadingConn] = useState(false);
  const [ghRepos, setGhRepos] = useState([]);
  const [ghLoadingRepos, setGhLoadingRepos] = useState(false);
  const [ghManualRepo, setGhManualRepo] = useState(false);
  const [ghOwner, setGhOwner] = useState("");
  const [ghRepo, setGhRepo] = useState("");
  const [ghBranches, setGhBranches] = useState([]);
  const [ghBranch, setGhBranch] = useState("main");
  const [ghFiles, setGhFiles] = useState([]);
  const [ghLoadingFiles, setGhLoadingFiles] = useState(false);
  const [ghFilePath, setGhFilePath] = useState("");
  const [ghKeepLinked, setGhKeepLinked] = useState(true);

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const selectedWorkspace = useMemo(
    () =>
      writableWorkspaces.find((w) => w.id === workspaceId) ??
      writableWorkspaces[0] ??
      null,
    [writableWorkspaces, workspaceId],
  );
  const isWorkspaceAdmin =
    selectedWorkspace?.myRole === "owner" ||
    selectedWorkspace?.myRole === "admin";

  // Reset wizard whenever opened
  useEffect(() => {
    if (!visible) return;
    setStep(STEP.DETAILS);
    setName("");
    setDescription("");
    setSelectedDb(defaultDatabase || DB.POSTGRES);
    setSelectedSource(SOURCE_KIND.BLANK);
    setImportText("");
    setImportFileName("");
    setError("");
    setSubmitting(false);

    const activeWritable = writableWorkspaces.find(
      (w) => w.id === activeWorkspaceId,
    );
    setWorkspaceId(activeWritable?.id || writableWorkspaces[0]?.id || "");

    setGhConn(null);
    setGhRepos([]);
    setGhManualRepo(false);
    setGhOwner("");
    setGhRepo("");
    setGhBranches([]);
    setGhBranch("main");
    setGhFiles([]);
    setGhFilePath("");
    setGhKeepLinked(true);
  }, [visible, defaultDatabase, activeWorkspaceId, writableWorkspaces]);

  const loadGitHubFiles = useCallback(
    async (wsId, owner, repo, targetBranch) => {
      if (!apiClient || !wsId || !owner || !repo || !targetBranch) {
        setGhFiles([]);
        return;
      }
      setGhLoadingFiles(true);
      try {
        const list = await apiClient.listGitHubFiles(
          wsId,
          owner,
          repo,
          targetBranch,
        );
        setGhFiles(list);
        if (list.length > 0) {
          setGhFilePath((prev) =>
            list.some((f) => f.path === prev) ? prev : list[0].path,
          );
        }
      } catch {
        setGhFiles([]);
      } finally {
        setGhLoadingFiles(false);
      }
    },
    [apiClient],
  );

  const loadGitHubBranches = useCallback(
    async (wsId, owner, repo, fallbackBranch = "main") => {
      if (!apiClient || !wsId || !owner || !repo) {
        setGhBranches([]);
        return;
      }
      try {
        const list = await apiClient.listGitHubBranches(wsId, owner, repo);
        setGhBranches(list);
        const resolved =
          list.find((b) => b.name === fallbackBranch)?.name ||
          list[0]?.name ||
          fallbackBranch;
        setGhBranch(resolved);
        loadGitHubFiles(wsId, owner, repo, resolved);
      } catch {
        setGhBranches([]);
        loadGitHubFiles(wsId, owner, repo, fallbackBranch);
      }
    },
    [apiClient, loadGitHubFiles],
  );

  const loadGitHubRepos = useCallback(
    async (wsId) => {
      if (!apiClient || !wsId) return;
      setGhLoadingRepos(true);
      try {
        const list = await apiClient.listGitHubRepos(wsId);
        setGhRepos(list);
      } catch {
        setGhRepos([]);
      } finally {
        setGhLoadingRepos(false);
      }
    },
    [apiClient],
  );

  const loadGitHubState = useCallback(async () => {
    if (!apiClient || !workspaceId) return;
    setGhLoadingConn(true);
    try {
      const conn = await apiClient.getGitHubConnection(workspaceId);
      setGhConn(conn);
      if (conn?.connected) {
        await loadGitHubRepos(workspaceId);
      } else {
        setGhRepos([]);
      }
    } catch {
      setGhConn(null);
    } finally {
      setGhLoadingConn(false);
    }
  }, [apiClient, workspaceId, loadGitHubRepos]);

  useEffect(() => {
    if (
      visible &&
      step === STEP.IMPORT_DETAIL &&
      selectedSource === SOURCE_KIND.GITHUB
    ) {
      loadGitHubState();
    }
  }, [visible, step, selectedSource, loadGitHubState]);

  const sourceOptions = useMemo(() => {
    const isGeneric = selectedDb === DB.GENERIC;
    return [
      {
        id: SOURCE_KIND.BLANK,
        icon: "bi-plus-square-dotted",
        title: pt("wiz.sourceBlank"),
        description: pt("wiz.sourceBlankDesc"),
      },
      {
        id: SOURCE_KIND.DB_QUERY,
        icon: "bi-database-down",
        title: pt("wiz.sourceDb"),
        description: pt("wiz.sourceDbDesc"),
        unsupported: isGeneric ? pt("wiz.notSupported") : null,
      },
      {
        id: SOURCE_KIND.SQL,
        icon: "bi-filetype-sql",
        title: pt("wiz.sourceSql"),
        description: pt("wiz.sourceSqlDesc"),
        unsupported: isGeneric ? pt("wiz.notSupported") : null,
      },
      {
        id: SOURCE_KIND.DBML,
        icon: "bi-code-square",
        title: pt("wiz.sourceDbml"),
        description: pt("wiz.sourceDbmlDesc"),
      },
      {
        id: SOURCE_KIND.JSON,
        icon: "bi-filetype-json",
        title: pt("wiz.sourceJson"),
        description: pt("wiz.sourceJsonDesc"),
      },
      {
        id: SOURCE_KIND.ORM,
        icon: "bi-boxes",
        title: pt("wiz.sourceOrm"),
        description: pt("wiz.sourceOrmDesc"),
        badge: "ORM",
      },
      {
        id: SOURCE_KIND.GITHUB,
        icon: "bi-github",
        title: pt("wiz.sourceGithub"),
        description: pt("wiz.sourceGithubDesc"),
        badge: "GitOps",
      },
    ];
  }, [selectedDb, pt]);

  const handleDetailsNext = (e) => {
    e?.preventDefault();
    if (!name.trim()) {
      setError(pt("dash.diagramName"));
      return;
    }
    setError("");
    setStep(STEP.DATABASE);
  };

  const handleDatabaseNext = () => {
    if (!selectedDb) return;
    setError("");
    // Reset unsupported source if user switched to generic
    if (
      selectedDb === DB.GENERIC &&
      (selectedSource === SOURCE_KIND.DB_QUERY ||
        selectedSource === SOURCE_KIND.SQL)
    ) {
      setSelectedSource(SOURCE_KIND.BLANK);
    }
    setStep(STEP.SOURCE);
  };

  const handleCreateBlank = async () => {
    setSubmitting(true);
    setError("");
    try {
      const created = await apiClient.createDiagram({
        name: name.trim(),
        description: description.trim(),
        database: selectedDb,
        ...(workspaceId ? { workspaceId } : {}),
      });
      Toast.success(pt("dash.diagramCreated"));
      onCreated?.(created, workspaceId);
    } catch (err) {
      setError(err.message || "Failed to create diagram");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSourceConfirm = async (overrideSourceId) => {
    const src = overrideSourceId ?? selectedSource;
    setError("");
    if (src === SOURCE_KIND.BLANK) {
      await handleCreateBlank();
      return;
    }
    setSelectedSource(src);
    setImportText("");
    setImportFileName("");
    setStep(STEP.IMPORT_DETAIL);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      setImportText(String(ev.target?.result ?? ""));
      setError("");
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handlePickGitHubRepo = (fullName) => {
    const found = ghRepos.find((r) => r.fullName === fullName);
    if (!found) return;
    setGhOwner(found.owner);
    setGhRepo(found.name);
    const defaultBr = found.defaultBranch || "main";
    setGhBranch(defaultBr);
    setGhFilePath("");
    loadGitHubBranches(workspaceId, found.owner, found.name, defaultBr);
  };

  const handleBranchChange = (nextBranch) => {
    setGhBranch(nextBranch);
    if (ghOwner && ghRepo && nextBranch) {
      loadGitHubFiles(workspaceId, ghOwner, ghRepo, nextBranch);
    }
  };

  const handleCompleteImport = async () => {
    setError("");

    // 1. Database Query JSON import
    if (selectedSource === SOURCE_KIND.DB_QUERY) {
      if (!importText.trim()) {
        setError(pt("wiz.codeRequired"));
        return;
      }
      setSubmitting(true);
      try {
        const parsed = fromSchemaQuery(importText, selectedDb);
        const created = await apiClient.createDiagram({
          name: name.trim(),
          description: description.trim(),
          database: selectedDb,
          tables: parsed.tables,
          relationships: parsed.relationships,
          enums: parsed.enums ?? [],
          types: parsed.types ?? [],
          ...(workspaceId ? { workspaceId } : {}),
        });
        Toast.success(pt("dash.diagramCreated"));
        onCreated?.(created, workspaceId);
      } catch (err) {
        setError(err.message || "Failed to parse database query result.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // 2. SQL / DBML / JSON / ORM import via backend codec
    if (
      selectedSource === SOURCE_KIND.SQL ||
      selectedSource === SOURCE_KIND.DBML ||
      selectedSource === SOURCE_KIND.JSON ||
      selectedSource === SOURCE_KIND.ORM
    ) {
      if (!importText.trim()) {
        setError(pt("wiz.codeRequired"));
        return;
      }
      setSubmitting(true);
      let createdId = null;
      try {
        const created = await apiClient.createDiagram({
          name: name.trim(),
          description: description.trim(),
          database: selectedDb,
          ...(workspaceId ? { workspaceId } : {}),
        });
        createdId = created.diagramId;
        const formatToUse =
          selectedSource === SOURCE_KIND.ORM ? selectedOrm : selectedSource;
        const imported = await apiClient.importDiagramSchema(createdId, {
          format: formatToUse,
          sourceCode: importText,
          dialect: selectedDb,
          mode: "replace",
        });
        Toast.success(pt("dash.diagramCreated"));
        onCreated?.(imported, workspaceId);
      } catch (err) {
        // Avoid leaving an empty orphan diagram if parsing fails
        if (createdId) {
          apiClient.deleteDiagram(createdId).catch(() => {});
        }
        setError(err.message || "Failed to import schema.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // 3. GitHub Repository Import
    if (selectedSource === SOURCE_KIND.GITHUB) {
      if (!ghConn?.connected) {
        setError(pt("gh.connectBanner"));
        return;
      }
      if (!ghOwner.trim() || !ghRepo.trim()) {
        setError(pt("gh.missingRepo"));
        return;
      }
      if (!ghFilePath.trim()) {
        setError(pt("wiz.githubMissingFile"));
        return;
      }
      setSubmitting(true);
      let createdId = null;
      try {
        const created = await apiClient.createDiagram({
          name: name.trim(),
          description: description.trim(),
          database: selectedDb,
          ...(workspaceId ? { workspaceId } : {}),
        });
        createdId = created.diagramId;

        const cleanFilePath = ghFilePath.trim();
        const lower = cleanFilePath.toLowerCase();
        const inferredFormat = lower.endsWith(".json")
          ? "json"
          : lower.endsWith(".dbml")
            ? "dbml"
            : "sql";

        await apiClient.linkDiagramGitHub(createdId, {
          repoOwner: ghOwner.trim(),
          repoName: ghRepo.trim(),
          branch: ghBranch.trim() || "main",
          filePath: ghKeepLinked
            ? cleanFilePath
            : `schemas/${slugifyDiagramName(name)}`,
          formats:
            inferredFormat === "json" ? ["json", "sql"] : [inferredFormat],
          includeVersionSnapshots: true,
        });

        await apiClient.pullDiagramGitHub(createdId, {
          branch: ghBranch.trim() || "main",
          filePath: cleanFilePath,
          format: inferredFormat,
          mode: "replace",
        });

        Toast.success(pt("gh.pullSuccess"));
        onCreated?.(created, workspaceId);
      } catch (err) {
        if (createdId) {
          apiClient.deleteDiagram(createdId).catch(() => {});
        }
        setError(err.message || pt("gh.pullError"));
      } finally {
        setSubmitting(false);
      }
    }
  };

  const modalTitle =
    step === STEP.DETAILS
      ? pt("dash.newDiagram")
      : step === STEP.DATABASE
        ? pt("wiz.pickDbTitle")
        : step === STEP.SOURCE
          ? pt("wiz.pickSourceTitle")
          : sourceOptions.find((o) => o.id === selectedSource)?.title ||
            pt("dash.newDiagram");

  const modalWidth = step === STEP.DETAILS ? 500 : 760;

  const renderStepPills = () => {
    const items = [
      { idx: STEP.DETAILS, label: pt("wiz.step1") },
      { idx: STEP.DATABASE, label: pt("wiz.step2") },
      { idx: STEP.SOURCE, label: pt("wiz.step3") },
    ];
    const activeIdx = step === STEP.IMPORT_DETAIL ? STEP.SOURCE : step;
    return (
      <div className="flex items-center gap-2 flex-wrap mb-4">
        {items.map((item) => {
          const isCurrent = activeIdx === item.idx;
          const isDone = activeIdx > item.idx;
          return (
            <span
              key={item.idx}
              className="text-xs px-2.5 py-1 rounded-full font-medium"
              style={{
                backgroundColor: isCurrent
                  ? "var(--semi-color-primary-light-default)"
                  : "var(--semi-color-fill-0)",
                color: isCurrent
                  ? "var(--semi-color-primary)"
                  : isDone
                    ? "var(--semi-color-success)"
                    : "var(--semi-color-text-2)",
                border: `1px solid ${
                  isCurrent
                    ? "var(--semi-color-primary)"
                    : "var(--semi-color-border)"
                }`,
              }}
            >
              {isDone ? `✓ ${item.label}` : item.label}
            </span>
          );
        })}
      </div>
    );
  };

  const renderFooter = () => {
    if (step === STEP.DETAILS) {
      return (
        <div className="flex justify-end gap-2">
          <Button type="tertiary" onClick={onClose}>
            {pt("common.cancel")}
          </Button>
          <Button type="primary" theme="solid" onClick={handleDetailsNext}>
            {pt("wiz.continue")}
          </Button>
        </div>
      );
    }

    if (step === STEP.DATABASE) {
      return (
        <div className="flex justify-between gap-2">
          <Button type="tertiary" onClick={() => setStep(STEP.DETAILS)}>
            {pt("wiz.back")}
          </Button>
          <Button
            type="primary"
            theme="solid"
            disabled={!selectedDb}
            onClick={handleDatabaseNext}
          >
            {pt("wiz.continue")}
          </Button>
        </div>
      );
    }

    if (step === STEP.SOURCE) {
      const isBlank = selectedSource === SOURCE_KIND.BLANK;
      return (
        <div className="flex justify-between gap-2">
          <Button type="tertiary" onClick={() => setStep(STEP.DATABASE)}>
            {pt("wiz.back")}
          </Button>
          <Button
            type="primary"
            theme="solid"
            loading={submitting}
            onClick={() => handleSourceConfirm()}
          >
            {isBlank ? pt("wiz.create") : pt("wiz.next")}
          </Button>
        </div>
      );
    }

    // STEP.IMPORT_DETAIL
    const canSubmitGithub =
      selectedSource !== SOURCE_KIND.GITHUB ||
      (ghConn?.connected &&
        ghOwner.trim() &&
        ghRepo.trim() &&
        ghFilePath.trim());

    return (
      <div className="flex justify-between gap-2">
        <Button
          type="tertiary"
          disabled={submitting}
          onClick={() => {
            setError("");
            setStep(STEP.SOURCE);
          }}
        >
          {pt("wiz.back")}
        </Button>
        <Button
          type="primary"
          theme="solid"
          loading={submitting}
          disabled={!canSubmitGithub}
          onClick={handleCompleteImport}
        >
          {pt("wiz.importAndOpen")}
        </Button>
      </div>
    );
  };

  const activeDbQuery = schemaQueries[selectedDb];
  const selectedGitHubFullName =
    ghOwner && ghRepo ? `${ghOwner}/${ghRepo}` : undefined;

  return (
    <Modal
      centered
      title={modalTitle}
      visible={visible}
      onCancel={onClose}
      footer={renderFooter()}
      width={modalWidth}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      bodyStyle={{ maxHeight: "72vh", overflowY: "auto" }}
    >
      {renderStepPills()}

      {error && (
        <div role="alert" className="mb-3">
          <Banner
            type="danger"
            fullMode={false}
            closeIcon={null}
            description={error}
          />
        </div>
      )}

      {/* STEP 1: ONLY Name, Description, Target Workspace */}
      {step === STEP.DETAILS && (
        <form onSubmit={handleDetailsNext} className="space-y-4">
          <div>
            <label
              htmlFor="wiz-diagram-name"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramName")}
            </label>
            <Input
              id="wiz-diagram-name"
              autoFocus
              value={name}
              onChange={(v) => {
                setName(v);
                setError("");
              }}
              maxLength={200}
              placeholder={pt("dash.diagramNamePlaceholder")}
            />
          </div>

          <div>
            <label
              htmlFor="wiz-diagram-desc"
              className="block text-xs font-medium mb-1"
            >
              {pt("dash.diagramDesc")}
            </label>
            <TextArea
              id="wiz-diagram-desc"
              rows={2}
              maxCount={500}
              value={description}
              onChange={setDescription}
              placeholder={pt("dash.diagramDescPlaceholder")}
            />
          </div>

          {writableWorkspaces.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">
                {pt("dash.workspaceLabel")}
              </label>
              <Select
                value={workspaceId}
                onChange={setWorkspaceId}
                style={{ width: "100%" }}
                optionList={writableWorkspaces.map((w) => ({
                  value: w.id,
                  label: `${w.name} (${w.myRole})`,
                }))}
              />
            </div>
          )}
        </form>
      )}

      {/* STEP 2: Visual Database Selector matching native drawDB */}
      {step === STEP.DATABASE && (
        <div className="ddb-grid-3col-sm gap-3">
          {Object.values(databases).map((dbItem) => {
            const isSelected = selectedDb === dbItem.label;
            return (
              <button
                key={dbItem.label}
                type="button"
                data-selected={isSelected ? "true" : "false"}
                className="ddb-select-card gap-3"
                onClick={() => setSelectedDb(dbItem.label)}
                onDoubleClick={() => {
                  setSelectedDb(dbItem.label);
                  setStep(STEP.SOURCE);
                }}
              >
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm">{dbItem.name}</span>
                  {dbItem.beta && (
                    <Tag size="small" color="light-blue">
                      Beta
                    </Tag>
                  )}
                </div>
                {dbItem.image && (
                  <img
                    src={dbItem.image}
                    alt={dbItem.name}
                    className="h-8 object-contain opacity-75"
                  />
                )}
                {dbItem.description && (
                  <div
                    className="text-xs leading-relaxed"
                    style={{ color: "var(--semi-color-text-2)" }}
                  >
                    {dbItem.description}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* STEP 3: Start Source Selector (Native drawDB cards + Import from GitHub) */}
      {step === STEP.SOURCE && (
        <div className="ddb-grid-3col-sm gap-3">
          {sourceOptions.map((opt) => {
            const isSelected = selectedSource === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={Boolean(opt.unsupported)}
                data-selected={isSelected ? "true" : "false"}
                className="ddb-select-card gap-2"
                onClick={() => setSelectedSource(opt.id)}
                onDoubleClick={() => {
                  if (!opt.unsupported) {
                    handleSourceConfirm(opt.id);
                  }
                }}
              >
                <div className="w-full h-8 flex items-center justify-between gap-2">
                  {opt.id === SOURCE_KIND.GITHUB ? (
                    <IconGithubLogo style={{ fontSize: 22, opacity: 0.85 }} />
                  ) : (
                    <i
                      className={`bi ${opt.icon} text-2xl leading-none opacity-70`}
                    />
                  )}
                  {opt.unsupported && <Tag size="small">{opt.unsupported}</Tag>}
                  {opt.badge && !opt.unsupported && (
                    <Tag size="small" color="blue">
                      {opt.badge}
                    </Tag>
                  )}
                </div>
                <div className="font-semibold text-sm">{opt.title}</div>
                <div
                  className="text-xs leading-relaxed"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {opt.description}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* STEP 4A: Import from Database Query */}
      {step === STEP.IMPORT_DETAIL &&
        selectedSource === SOURCE_KIND.DB_QUERY &&
        activeDbQuery && (
          <div className="space-y-3">
            <div
              className="text-xs"
              style={{ color: "var(--semi-color-text-1)" }}
            >
              {pt("wiz.queryStepHint", {
                db: databases[selectedDb]?.name || selectedDb,
              })}
            </div>
            <div
              className="rounded-lg p-3 relative"
              style={{
                backgroundColor: "var(--semi-color-fill-0)",
                border: "1px solid var(--semi-color-border)",
              }}
            >
              <div className="flex justify-end mb-1.5">
                <Button
                  size="small"
                  type="tertiary"
                  icon={<IconCopy />}
                  onClick={() => {
                    copyTextToClipboard(activeDbQuery.query).then((ok) => {
                      if (ok) {
                        Toast.success(pt("common.copied", { label: "SQL" }));
                      }
                    });
                  }}
                >
                  {pt("common.copy")}
                </Button>
              </div>
              <pre className="text-[11px] font-mono max-h-36 overflow-auto whitespace-pre-wrap m-0">
                {activeDbQuery.query}
              </pre>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {pt("wiz.pasteQueryResult")}
              </label>
              <TextArea
                rows={6}
                value={importText}
                onChange={setImportText}
                placeholder='{"tables": [...], "relationships": [...]}'
              />
            </div>
          </div>
        )}

      {/* STEP 4B: Import SQL / DBML / JSON / ORM */}
      {step === STEP.IMPORT_DETAIL &&
        (selectedSource === SOURCE_KIND.SQL ||
          selectedSource === SOURCE_KIND.DBML ||
          selectedSource === SOURCE_KIND.JSON ||
          selectedSource === SOURCE_KIND.ORM) && (
          <div className="space-y-3">
            {selectedSource === SOURCE_KIND.ORM && (
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="ddb-segmented" role="group" aria-label="ORM">
                  {ORM_CHOICES.map((orm) => (
                    <button
                      key={orm.id}
                      type="button"
                      className="ddb-segmented-btn"
                      data-active={selectedOrm === orm.id}
                      onClick={() => setSelectedOrm(orm.id)}
                    >
                      {orm.label}
                    </button>
                  ))}
                </div>
                <Tag size="small" color="violet">
                  {databases[selectedDb]?.name || selectedDb}
                </Tag>
              </div>
            )}
            {selectedSource === SOURCE_KIND.ORM &&
              (() => {
                const detected = detectOrmProviderDialect(
                  selectedOrm,
                  importText,
                );
                if (!detected || detected === selectedDb) return null;
                const detectedLabel = databases[detected]?.name || detected;
                return (
                  <Banner
                    type="info"
                    closeIcon={null}
                    description={
                      <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                        <span>
                          {pt("wiz.ormDialectMismatch", {
                            detected: detectedLabel,
                            current: databases[selectedDb]?.name || selectedDb,
                          })}
                        </span>
                        <Button
                          size="small"
                          theme="solid"
                          type="primary"
                          onClick={() => setSelectedDb(detected)}
                        >
                          {pt("wiz.ormSwitchDialect", {
                            detected: detectedLabel,
                          })}
                        </Button>
                      </div>
                    }
                  />
                );
              })()}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    selectedSource === SOURCE_KIND.ORM
                      ? ORM_CHOICES.find((o) => o.id === selectedOrm)?.accept ||
                        ".prisma,.ts,.py,.txt"
                      : selectedSource === SOURCE_KIND.SQL
                        ? ".sql,.txt"
                        : selectedSource === SOURCE_KIND.DBML
                          ? ".dbml,.txt"
                          : ".json"
                  }
                  style={{ display: "none" }}
                  onChange={handleFileUpload}
                />
                <Button
                  type="secondary"
                  icon={<IconUpload />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {pt("wiz.uploadFileBtn")}
                </Button>
                {importFileName && (
                  <Tag color="blue" size="small">
                    {importFileName}
                  </Tag>
                )}
              </div>
              <Tag size="small" color="grey">
                {databases[selectedDb]?.name || selectedDb} ·{" "}
                {(selectedSource === SOURCE_KIND.ORM
                  ? selectedOrm
                  : selectedSource
                ).toUpperCase()}
              </Tag>
            </div>
            <TextArea
              rows={10}
              value={importText}
              onChange={(v) => {
                setImportText(v);
                setError("");
              }}
              placeholder={pt("wiz.pasteCodePlaceholder")}
              style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }}
            />
          </div>
        )}

      {/* STEP 4C: Import from GitHub (Inline Connection Guide -> Auto Repo/Branch/File Picker!) */}
      {step === STEP.IMPORT_DETAIL && selectedSource === SOURCE_KIND.GITHUB && (
        <div className="space-y-4">
          {ghLoadingConn ? (
            <div
              className="py-8 text-center text-xs"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("common.loading")}
            </div>
          ) : !ghConn?.connected ? (
            <div className="space-y-3">
              <div>
                <div className="text-sm font-semibold">
                  {pt("wiz.githubConnectTitle")}
                </div>
                <div
                  className="text-xs mt-0.5"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("wiz.githubConnectSubtitle")}
                </div>
              </div>
              <GitHubConnectionForm
                compact
                apiClient={apiClient}
                workspace={selectedWorkspace}
                isAdmin={isWorkspaceAdmin}
                connection={ghConn}
                onConnectionChange={(next) => {
                  setGhConn(next);
                  if (next?.connected && workspaceId) {
                    loadGitHubRepos(workspaceId);
                  }
                }}
              />
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold">
                  {pt("gh.statusIn", {
                    name: selectedWorkspace?.name || "Workspace",
                  })}
                </span>
                <Tag color="green" size="small">
                  {pt("gh.connected", { hint: ghConn.tokenHint })}
                </Tag>
              </div>

              {/* Repository Picker */}
              {ghRepos.length > 0 && !ghManualRepo ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">
                      {pt("gh.selectRepoLabel")}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="small"
                        theme="borderless"
                        type="tertiary"
                        icon={<IconRefresh size="small" />}
                        loading={ghLoadingRepos}
                        onClick={() => loadGitHubRepos(workspaceId)}
                        aria-label={pt("common.refresh")}
                      />
                      <button
                        type="button"
                        className="text-[11px] underline cursor-pointer"
                        style={{ color: "var(--semi-color-link)" }}
                        onClick={() => setGhManualRepo(true)}
                      >
                        {pt("gh.manualToggle")}
                      </button>
                    </div>
                  </div>
                  <Select
                    filter
                    value={selectedGitHubFullName}
                    onChange={handlePickGitHubRepo}
                    loading={ghLoadingRepos}
                    placeholder={pt("gh.selectRepoPlaceholder")}
                    style={{ width: "100%" }}
                    optionList={ghRepos.map((r) => ({
                      value: r.fullName,
                      label: `${r.fullName}${r.private ? " 🔒" : ""}`,
                    }))}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  {ghRepos.length > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        className="text-[11px] underline cursor-pointer"
                        style={{ color: "var(--semi-color-link)" }}
                        onClick={() => setGhManualRepo(false)}
                      >
                        {pt("gh.selectRepoLabel")}
                      </button>
                    </div>
                  )}
                  <div className="ddb-grid-2col-sm gap-2.5">
                    <div>
                      <div className="text-xs font-medium mb-1">
                        {pt("gh.ownerLabel")}
                      </div>
                      <Input
                        value={ghOwner}
                        onChange={setGhOwner}
                        placeholder={pt("gh.ownerPlaceholder")}
                      />
                    </div>
                    <div>
                      <div className="text-xs font-medium mb-1">
                        {pt("gh.repoLabel")}
                      </div>
                      <Input
                        value={ghRepo}
                        onChange={setGhRepo}
                        placeholder={pt("gh.repoPlaceholder")}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Branch & Schema File */}
              <div className="ddb-grid-2col-sm gap-2.5">
                <div>
                  <div className="text-xs font-medium mb-1">
                    {pt("gh.branchLabel")}
                  </div>
                  {ghBranches.length > 0 ? (
                    <Select
                      filter
                      allowCreate
                      value={ghBranch}
                      onChange={handleBranchChange}
                      style={{ width: "100%" }}
                      optionList={ghBranches.map((b) => ({
                        value: b.name,
                        label: b.name,
                      }))}
                    />
                  ) : (
                    <Input
                      value={ghBranch}
                      onChange={setGhBranch}
                      placeholder="main"
                    />
                  )}
                </div>

                <div>
                  <div className="text-xs font-medium mb-1">
                    {pt("wiz.githubManualFile")}
                  </div>
                  {ghFiles.length > 0 ? (
                    <Select
                      filter
                      allowCreate
                      loading={ghLoadingFiles}
                      value={ghFilePath}
                      onChange={setGhFilePath}
                      placeholder="schemas/schema.sql"
                      style={{ width: "100%" }}
                      optionList={ghFiles.map((f) => ({
                        value: f.path,
                        label: `${f.path} (${f.format.toUpperCase()})`,
                      }))}
                    />
                  ) : (
                    <Input
                      value={ghFilePath}
                      onChange={setGhFilePath}
                      placeholder="schemas/core/schema.sql"
                    />
                  )}
                </div>
              </div>

              {ghOwner && ghRepo && !ghLoadingFiles && ghFiles.length === 0 && (
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("wiz.githubNoFiles")}
                </div>
              )}

              <Checkbox
                checked={ghKeepLinked}
                onChange={(e) => setGhKeepLinked(e.target.checked)}
              >
                <span className="text-xs">{pt("wiz.githubKeepLinked")}</span>
              </Checkbox>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
