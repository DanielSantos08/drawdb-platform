import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { Banner, Button, Empty, Spin, Tag, Toast } from "@douyinfe/semi-ui";
import { db } from "../../data/db";
import { databases } from "../../data/databases";
import { SettingsContext } from "../../context/SettingsContext";
import Thumbnail from "../../components/Thumbnail";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function DashboardTemplatesPage() {
  const session = usePlatformSession();
  const { settings } = useContext(SettingsContext);
  const { pt } = usePlatformI18n();
  const navigate = useNavigate();
  const [creatingId, setCreatingId] = useState(null);

  const canCreateInActive =
    !session?.activeWorkspace || session.activeWorkspace.myRole !== "viewer";

  const templates = useLiveQuery(() =>
    db.templates.where({ custom: 0 }).toArray(),
  );

  const handleUseTemplate = async (tpl) => {
    if (!session?.apiClient || !canCreateInActive) return;
    setCreatingId(tpl.templateId || tpl.id);
    try {
      const created = await session.apiClient.createDiagram({
        workspaceId: session.activeWorkspaceId || undefined,
        name: tpl.title || "Template Diagram",
        description: tpl.description || "",
        database: tpl.database || "postgresql",
        tables: tpl.tables ?? [],
        references: tpl.relationships ?? [],
        areas: tpl.subjectAreas ?? [],
        notes: tpl.notes ?? [],
        views: tpl.views ?? [],
        enums: tpl.enums ?? [],
        types: tpl.types ?? [],
        sqlHeader: tpl.sqlHeader ?? "",
      });
      Toast.success(pt("dash.diagramCreated"));
      session.refreshSession(session.activeWorkspaceId);
      navigate(`/editor/diagrams/${created.diagramId}`);
    } catch (err) {
      Toast.error(err.message || "Failed to create diagram from template");
    } finally {
      setCreatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {pt("dash.templatesTitle")}
        </h1>
        <p className="text-sm" style={{ color: "var(--semi-color-text-2)" }}>
          {pt("dash.templatesSubtitle")}
        </p>
      </div>

      {!canCreateInActive && (
        <Banner
          type="warning"
          fullMode={false}
          closeIcon={null}
          description={pt("common.readOnlyWarning")}
        />
      )}

      {templates === undefined ? (
        <div className="flex justify-center py-16">
          <Spin size="large" />
        </div>
      ) : templates.length === 0 ? (
        <Empty description={pt("dash.emptyDiagramsTitle")} />
      ) : (
        <div className="ddb-grid-templates">
          {templates.map((tpl, idx) => {
            const dbMeta = databases[tpl.database] || {};
            const key = tpl.templateId || tpl.id || idx;
            return (
              <div
                key={key}
                className="rounded-xl overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-md"
                style={{
                  backgroundColor: "var(--semi-color-bg-1)",
                  border: "1px solid var(--semi-color-border)",
                }}
              >
                <div
                  className="h-44 overflow-hidden"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    borderBottom: "1px solid var(--semi-color-border)",
                  }}
                >
                  <Thumbnail
                    diagram={tpl}
                    i={`dash-tpl-${idx}`}
                    zoom={0.32}
                    theme={settings.mode === "dark" ? "dark" : "light"}
                  />
                </div>
                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold truncate">
                        {tpl.title}
                      </h2>
                      <Tag size="small" color="blue">
                        <span className="font-mono">
                          {dbMeta.name || tpl.database || "SQL"}
                        </span>
                      </Tag>
                    </div>
                    {tpl.description && (
                      <p
                        className="text-xs line-clamp-2"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {tpl.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2">
                    <span
                      className="text-xs font-mono"
                      style={{ color: "var(--semi-color-text-2)" }}
                    >
                      {pt("dash.tablesCount", {
                        count: tpl.tables?.length ?? 0,
                      })}
                    </span>
                    <Button
                      size="small"
                      type="primary"
                      theme="solid"
                      disabled={!canCreateInActive}
                      loading={creatingId === (tpl.templateId || tpl.id)}
                      onClick={() => handleUseTemplate(tpl)}
                    >
                      {pt("dash.useTemplate")}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
