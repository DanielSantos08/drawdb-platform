import { useCallback, useEffect, useMemo, useState } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Banner,
  Button,
  Input,
  Radio,
  RadioGroup,
  Spin,
  Switch,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import { IconLink } from "@douyinfe/semi-icons";
import { usePlatform } from "../context/PlatformInternalContext";
import { usePlatformI18n } from "../i18n/platformI18n";

export default function CollabSharePanel() {
  const platform = usePlatform();
  const { pt } = usePlatformI18n();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(null);
  const [embedClean, setEmbedClean] = useState(false);

  const diagramId = platform?.activeDiagramId;
  const apiClient = platform?.apiClient;
  const canManage = platform?.diagramAccess?.canManageShare !== false;

  const loadSettings = useCallback(async () => {
    if (!diagramId || !apiClient || !canManage) return;
    setLoading(true);
    try {
      const data = await apiClient.getShareSettings(diagramId);
      setSettings(data);
    } catch {
      setSettings(null);
    } finally {
      setLoading(false);
    }
  }, [diagramId, apiClient, canManage]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const shareUrl = useMemo(() => {
    if (!diagramId) return window.location.href;
    const base = `${window.location.origin}/editor/diagrams/${diagramId}`;
    const params = new URLSearchParams();
    if (settings?.enabled && settings?.shareToken) {
      params.set("shareToken", settings.shareToken);
    }
    if (embedClean) {
      params.set("hideHeader", "true");
      params.set("hideSidebar", "true");
      params.set("hideToolbar", "true");
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }, [diagramId, settings, embedClean]);

  const handleVisibilityChange = async (nextVisibility) => {
    if (!diagramId || !apiClient) return;
    setSaving(true);
    try {
      const updated = await apiClient.updateShareSettings(diagramId, {
        visibility: nextVisibility,
      });
      setSettings(updated);
      Toast.success(pt("share.updated"));
    } catch (err) {
      Toast.error(err.message || pt("share.updateError"));
    } finally {
      setSaving(false);
    }
  };

  const handleRotateToken = async () => {
    if (!diagramId || !apiClient || !settings?.enabled) return;
    setSaving(true);
    try {
      const updated = await apiClient.updateShareSettings(diagramId, {
        visibility: settings.visibility,
        rotateToken: true,
      });
      setSettings(updated);
      Toast.success(pt("share.rotated"));
    } catch (err) {
      Toast.error(err.message || pt("share.rotateError"));
    } finally {
      setSaving(false);
    }
  };

  const copyLink = () => {
    copyTextToClipboard(shareUrl).then((ok) => {
      if (ok) Toast.success(pt("share.linkCopied"));
      else Toast.info(shareUrl);
    });
  };

  if (!diagramId) {
    return (
      <div
        className="py-4 text-sm"
        style={{ color: "var(--semi-color-text-2)" }}
      >
        {pt("share.noDiagram")}
      </div>
    );
  }

  if (!canManage) {
    return (
      <Banner
        type="warning"
        fullMode={false}
        closeIcon={null}
        description={pt("share.noPermission")}
      />
    );
  }

  return (
    <div className="space-y-4 overflow-x-hidden">
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-sm font-semibold"
          style={{ color: "var(--semi-color-text-0)" }}
        >
          {pt("share.title")}
        </span>
        <Tag
          color={
            settings?.visibility === "public_edit"
              ? "amber"
              : settings?.visibility === "public_view"
                ? "green"
                : "grey"
          }
          size="small"
        >
          {settings?.visibility === "public_edit"
            ? pt("share.badgeEdit")
            : settings?.visibility === "public_view"
              ? pt("share.badgeView")
              : pt("share.badgeRestricted")}
        </Tag>
      </div>

      {loading ? (
        <div className="flex justify-center py-6">
          <Spin />
        </div>
      ) : (
        <>
          <RadioGroup
            direction="vertical"
            value={settings?.visibility || "disabled"}
            disabled={saving}
            onChange={(e) => handleVisibilityChange(e.target.value)}
            style={{ width: "100%", gap: 10 }}
          >
            <Radio
              value="disabled"
              style={{
                alignItems: "flex-start",
                marginRight: 0,
                maxWidth: "100%",
              }}
            >
              <div className="leading-snug whitespace-normal">
                <div className="font-semibold text-xs">
                  {pt("share.optRestrictedTitle")}
                </div>
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("share.optRestrictedDesc")}
                </div>
              </div>
            </Radio>
            <Radio
              value="public_view"
              style={{
                alignItems: "flex-start",
                marginRight: 0,
                maxWidth: "100%",
              }}
            >
              <div className="leading-snug whitespace-normal">
                <div className="font-semibold text-xs">
                  {pt("share.optViewTitle")}
                </div>
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("share.optViewDesc")}
                </div>
              </div>
            </Radio>
            <Radio
              value="public_edit"
              style={{
                alignItems: "flex-start",
                marginRight: 0,
                maxWidth: "100%",
              }}
            >
              <div className="leading-snug whitespace-normal">
                <div className="font-semibold text-xs">
                  {pt("share.optEditTitle")}
                </div>
                <div
                  className="text-xs"
                  style={{ color: "var(--semi-color-text-2)" }}
                >
                  {pt("share.optEditDesc")}
                </div>
              </div>
            </Radio>
          </RadioGroup>

          <div className="flex gap-2 pt-1 min-w-0">
            <Input
              value={shareUrl}
              readonly
              size="default"
              className="flex-1 min-w-0"
            />
            <Button
              theme="solid"
              type="primary"
              size="default"
              className="shrink-0"
              icon={<IconLink />}
              onClick={copyLink}
            >
              {pt("common.copy")}
            </Button>
          </div>

          {settings?.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                size="small"
                type="warning"
                theme="light"
                loading={saving}
                onClick={handleRotateToken}
              >
                {pt("share.rotateToken")}
              </Button>
              <Button
                size="small"
                type="danger"
                theme="light"
                loading={saving}
                onClick={() => handleVisibilityChange("disabled")}
              >
                {pt("share.revokePublic")}
              </Button>
            </div>
          )}

          <div
            className="flex items-center justify-between gap-2 pt-2.5"
            style={{ borderTop: "1px solid var(--semi-color-border)" }}
          >
            <span
              className="text-xs"
              style={{ color: "var(--semi-color-text-1)" }}
            >
              {pt("share.cleanEmbed")}
            </span>
            <Switch
              checked={embedClean}
              onChange={setEmbedClean}
              size="small"
            />
          </div>
        </>
      )}
    </div>
  );
}
