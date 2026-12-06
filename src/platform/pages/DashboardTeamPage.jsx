import { useCallback, useEffect, useMemo, useState } from "react";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  Banner,
  Button,
  Input,
  Modal,
  Select,
  Tag,
  Toast,
} from "@douyinfe/semi-ui";
import {
  IconCopy,
  IconDeleteStroked,
  IconEdit,
  IconLink,
  IconPlus,
  IconUserGroup,
} from "@douyinfe/semi-icons";
import { usePlatformSession } from "../session/PlatformSessionContext";
import { usePlatformI18n } from "../i18n/platformI18n";
import { initialsOf } from "../utils/platformUiUtils";

export default function DashboardTeamPage() {
  const session = usePlatformSession();
  const { pt } = usePlatformI18n();

  const apiClient = session?.apiClient;
  const workspaces = session?.workspaces ?? [];
  const activeWorkspace = session?.activeWorkspace;
  const authUser = session?.authUser;

  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(false);

  // Create team modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [busy, setBusy] = useState(false);

  // Rename workspace modal
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");

  // Add existing member form
  const [memberIdentifier, setMemberIdentifier] = useState("");
  const [memberRole, setMemberRole] = useState("editor");

  // Invite link form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("editor");
  const [mintedInviteUrl, setMintedInviteUrl] = useState(null);

  const roleOptions = useMemo(
    () => [
      { value: "viewer", label: pt("ws.role.viewer") },
      { value: "editor", label: pt("ws.role.editor") },
      { value: "admin", label: pt("ws.role.admin") },
      { value: "owner", label: pt("ws.role.owner") },
    ],
    [pt],
  );

  const isTeam = activeWorkspace?.kind === "team";
  const isOwner = activeWorkspace?.myRole === "owner";
  const isAdmin =
    activeWorkspace?.myRole === "owner" || activeWorkspace?.myRole === "admin";
  const canManageMembers = isTeam && isAdmin;

  const assignableRoles = useMemo(
    () =>
      isOwner
        ? roleOptions
        : roleOptions.filter(
            (o) => o.value === "editor" || o.value === "viewer",
          ),
    [isOwner, roleOptions],
  );

  const loadWorkspaceDetails = useCallback(async () => {
    if (!apiClient || !activeWorkspace) return;
    setLoading(true);
    try {
      const memberList = await apiClient.listWorkspaceMembers(
        activeWorkspace.id,
      );
      setMembers(memberList);
      if (
        activeWorkspace.kind === "team" &&
        (activeWorkspace.myRole === "owner" ||
          activeWorkspace.myRole === "admin")
      ) {
        const inviteList = await apiClient.listWorkspaceInvites(
          activeWorkspace.id,
        );
        setInvites(inviteList);
      } else {
        setInvites([]);
      }
    } catch {
      setMembers([]);
      setInvites([]);
    } finally {
      setLoading(false);
    }
  }, [apiClient, activeWorkspace]);

  useEffect(() => {
    setMintedInviteUrl(null);
    loadWorkspaceDetails();
  }, [loadWorkspaceDetails]);

  const handleCreateTeam = async () => {
    if (!newTeamName.trim()) return;
    setBusy(true);
    try {
      const created = await apiClient.createWorkspace(newTeamName.trim());
      setNewTeamName("");
      setCreateOpen(false);
      await session.refreshSession(created.id);
      Toast.success(pt("ws.teamCreated", { name: created.name }));
    } catch (err) {
      Toast.error(err.message || pt("ws.teamCreateError"));
    } finally {
      setBusy(false);
    }
  };

  const handleRenameWorkspace = async () => {
    if (!activeWorkspace || !renameValue.trim()) return;
    setBusy(true);
    try {
      await apiClient.renameWorkspace(activeWorkspace.id, renameValue.trim());
      setRenameOpen(false);
      await session.refreshSession(activeWorkspace.id);
      Toast.success(pt("team.workspaceRenamed"));
    } catch (err) {
      Toast.error(err.message || pt("ws.teamCreateError"));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWorkspace = () => {
    if (!activeWorkspace || !isTeam || !isOwner) return;
    Modal.confirm({
      title: pt("team.deleteWorkspace"),
      content: pt("team.deleteWorkspaceConfirm", {
        name: activeWorkspace.name,
      }),
      okText: pt("team.deleteWorkspace"),
      cancelText: pt("common.cancel"),
      okType: "danger",
      onOk: async () => {
        try {
          await apiClient.deleteWorkspace(activeWorkspace.id);
          await session.refreshSession();
          Toast.success(pt("team.workspaceDeleted"));
        } catch (err) {
          Toast.error(err.message || pt("ws.teamCreateError"));
        }
      },
    });
  };

  const handleAddMember = async (e) => {
    e?.preventDefault();
    if (!memberIdentifier.trim() || !activeWorkspace) return;
    setBusy(true);
    try {
      await apiClient.upsertWorkspaceMember(activeWorkspace.id, {
        identifier: memberIdentifier.trim(),
        role: memberRole,
      });
      setMemberIdentifier("");
      await loadWorkspaceDetails();
      await session.refreshSession(activeWorkspace.id);
      Toast.success(pt("ws.memberUpdated"));
    } catch (err) {
      Toast.error(err.message || pt("ws.memberAddError"));
    } finally {
      setBusy(false);
    }
  };

  const handleChangeRole = async (userId, role) => {
    if (!activeWorkspace) return;
    try {
      await apiClient.upsertWorkspaceMember(activeWorkspace.id, {
        identifier: userId,
        role,
      });
      await loadWorkspaceDetails();
      Toast.success(pt("ws.roleUpdated"));
    } catch (err) {
      Toast.error(err.message || pt("ws.roleUpdateError"));
    }
  };

  const handleRemoveMember = async (userId) => {
    if (!activeWorkspace) return;
    try {
      await apiClient.removeWorkspaceMember(activeWorkspace.id, userId);
      await loadWorkspaceDetails();
      await session.refreshSession(activeWorkspace.id);
      Toast.success(pt("ws.memberRemoved"));
    } catch (err) {
      Toast.error(err.message || pt("ws.memberRemoveError"));
    }
  };

  const handleCreateInvite = async (e) => {
    e?.preventDefault();
    if (!activeWorkspace) return;
    setBusy(true);
    try {
      const res = await apiClient.createWorkspaceInvite(activeWorkspace.id, {
        email: inviteEmail.trim() || null,
        role: inviteRole,
        expiresInDays: 7,
      });
      const url = `${window.location.origin}/invite/${res.token}`;
      setMintedInviteUrl(url);
      setInviteEmail("");
      await loadWorkspaceDetails();
      Toast.success(pt("team.inviteCreated"));
    } catch (err) {
      Toast.error(err.message || pt("ws.memberAddError"));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (inviteId) => {
    if (!activeWorkspace) return;
    try {
      await apiClient.revokeWorkspaceInvite(activeWorkspace.id, inviteId);
      await loadWorkspaceDetails();
      Toast.info(pt("team.inviteRevoked"));
    } catch (err) {
      Toast.error(err.message || pt("ws.memberRemoveError"));
    }
  };

  const copyText = (value, label) => {
    copyTextToClipboard(value).then((ok) => {
      if (ok) Toast.success(pt("common.copied", { label }));
      else Toast.info(value);
    });
  };

  const getInviteStatus = (inv) => {
    if (inv.acceptedAt) {
      return { color: "green", label: pt("team.inviteStatusAccepted") };
    }
    if (new Date(inv.expiresAt).getTime() <= Date.now()) {
      return { color: "grey", label: pt("team.inviteStatusExpired") };
    }
    return { color: "amber", label: pt("team.inviteStatusPending") };
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="ddb-row-sm-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {pt("team.pageTitle")}
          </h1>
          <p
            className="text-sm mt-1"
            style={{ color: "var(--semi-color-text-2)" }}
          >
            {pt("team.pageSubtitle")}
          </p>
        </div>
        <Button
          type="primary"
          theme="solid"
          className="shrink-0 self-start"
          icon={<IconPlus />}
          onClick={() => setCreateOpen(true)}
        >
          {pt("ws.createTeamBtn")}
        </Button>
      </div>

      {/* Workspace Selector Strip */}
      <div className="flex flex-wrap gap-2">
        {workspaces.map((ws) => {
          const selected = ws.id === activeWorkspace?.id;
          return (
            <button
              key={ws.id}
              type="button"
              onClick={() => session.setActiveWorkspaceId(ws.id)}
              className="px-3.5 py-2 rounded-lg text-sm font-medium flex items-center gap-2 cursor-pointer transition-colors"
              style={{
                backgroundColor: selected
                  ? "var(--semi-color-primary-light-default)"
                  : "var(--semi-color-bg-1)",
                border: selected
                  ? "1px solid var(--semi-color-primary)"
                  : "1px solid var(--semi-color-border)",
                color: selected
                  ? "var(--semi-color-primary)"
                  : "var(--semi-color-text-0)",
              }}
            >
              <IconUserGroup size="small" />
              <span>{ws.name}</span>
              <Tag size="small" color={ws.kind === "team" ? "blue" : "grey"}>
                {pt(`ws.roleShort.${ws.myRole}`)}
              </Tag>
            </button>
          );
        })}
      </div>

      {/* Active Workspace Details Card */}
      {activeWorkspace && (
        <section
          className="p-5 rounded-xl ddb-row-sm-center justify-between gap-4"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg font-semibold">{activeWorkspace.name}</h2>
              <Tag
                size="small"
                color={activeWorkspace.kind === "team" ? "blue" : "grey"}
              >
                {activeWorkspace.kind === "team"
                  ? pt("ws.teamKind")
                  : pt("ws.personalKind")}
              </Tag>
              <Tag size="small" color="cyan">
                {pt(`ws.roleShort.${activeWorkspace.myRole}`)}
              </Tag>
            </div>
            <div
              className="text-xs"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("dash.resultsCount", {
                count: activeWorkspace.diagramCount ?? 0,
              })}{" "}
              ·{" "}
              {members.length === 1
                ? pt("team.memberCountOne")
                : pt("team.memberCountMany", { count: members.length })}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && (
              <Button
                type="secondary"
                icon={<IconEdit />}
                onClick={() => {
                  setRenameValue(activeWorkspace.name);
                  setRenameOpen(true);
                }}
              >
                {pt("team.renameWorkspace")}
              </Button>
            )}
            {isTeam && isOwner && (
              <Button
                type="danger"
                theme="light"
                icon={<IconDeleteStroked />}
                onClick={handleDeleteWorkspace}
              >
                {pt("team.deleteWorkspace")}
              </Button>
            )}
          </div>
        </section>
      )}

      {!isTeam && (
        <Banner
          type="info"
          fullMode={false}
          closeIcon={null}
          description={pt("team.personalHint")}
        />
      )}

      {/* Main 2-column Grid: Members + Invite Links */}
      <div className="ddb-grid-2col-xl gap-6">
        {/* Members Card */}
        <section
          className="p-5 rounded-xl space-y-4"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">
              {pt("team.membersTitle")} ({members.length})
            </h2>
          </div>

          {canManageMembers && (
            <form onSubmit={handleAddMember} className="ddb-row-sm gap-2">
              <Input
                value={memberIdentifier}
                onChange={setMemberIdentifier}
                placeholder={pt("ws.invitePlaceholder")}
                aria-label={pt("ws.invitePlaceholder")}
                className="flex-1"
              />
              <Select
                value={memberRole}
                onChange={setMemberRole}
                style={{ width: 175 }}
                optionList={assignableRoles}
              />
              <Button
                htmlType="submit"
                type="primary"
                theme="solid"
                loading={busy}
                disabled={!memberIdentifier.trim()}
              >
                {pt("ws.addBtn")}
              </Button>
            </form>
          )}

          <div className="space-y-2">
            {loading ? (
              <div
                className="text-sm py-4"
                style={{ color: "var(--semi-color-text-2)" }}
              >
                {pt("common.loading")}
              </div>
            ) : (
              members.map((m) => (
                <div
                  key={m.userId}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg"
                  style={{
                    backgroundColor: "var(--semi-color-fill-0)",
                    border: "1px solid var(--semi-color-border)",
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                      style={{ backgroundColor: m.avatarColor || "#2563eb" }}
                    >
                      {initialsOf(m.displayName || m.username)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">
                        {m.displayName}{" "}
                        <span
                          className="font-normal text-xs"
                          style={{ color: "var(--semi-color-text-2)" }}
                        >
                          @{m.username}
                        </span>
                        {m.userId === authUser?.id && (
                          <Tag size="small" color="green" className="ms-1.5">
                            {pt("common.you")}
                          </Tag>
                        )}
                      </div>
                      <div
                        className="text-xs truncate"
                        style={{ color: "var(--semi-color-text-2)" }}
                      >
                        {m.email}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canManageMembers && m.userId !== authUser?.id ? (
                      <>
                        <Select
                          size="small"
                          value={m.role}
                          style={{ width: 130 }}
                          onChange={(r) => handleChangeRole(m.userId, r)}
                          optionList={assignableRoles}
                        />
                        <Button
                          size="small"
                          type="danger"
                          theme="light"
                          onClick={() => handleRemoveMember(m.userId)}
                        >
                          {pt("ws.removeBtn")}
                        </Button>
                      </>
                    ) : (
                      <Tag size="small" color="blue">
                        {pt(`ws.roleShort.${m.role}`)}
                      </Tag>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Invite Links Card */}
        <section
          className="p-5 rounded-xl space-y-4"
          style={{
            backgroundColor: "var(--semi-color-bg-1)",
            border: "1px solid var(--semi-color-border)",
          }}
        >
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <IconLink />
              <span>{pt("team.invitesTitle")}</span>
            </h2>
            <p
              className="text-xs mt-1"
              style={{ color: "var(--semi-color-text-2)" }}
            >
              {pt("team.invitesSubtitle")}
            </p>
          </div>

          {!canManageMembers ? (
            <Banner
              type="info"
              fullMode={false}
              closeIcon={null}
              description={
                isTeam ? pt("int.adminRequired") : pt("team.personalHint")
              }
            />
          ) : (
            <>
              <form onSubmit={handleCreateInvite} className="ddb-row-sm gap-2">
                <Input
                  type="email"
                  value={inviteEmail}
                  onChange={setInviteEmail}
                  placeholder={pt("team.inviteEmailPlaceholder")}
                  aria-label={pt("team.inviteEmailPlaceholder")}
                  className="flex-1"
                />
                <Select
                  value={inviteRole}
                  onChange={setInviteRole}
                  style={{ width: 175 }}
                  optionList={assignableRoles}
                />
                <Button
                  htmlType="submit"
                  type="primary"
                  theme="solid"
                  loading={busy}
                >
                  {pt("team.createInviteBtn")}
                </Button>
              </form>

              {mintedInviteUrl && (
                <Banner
                  type="success"
                  fullMode={false}
                  closeIcon={null}
                  title={pt("team.inviteCopyTitle")}
                  description={
                    <div className="flex gap-2 mt-2">
                      <Input value={mintedInviteUrl} readonly />
                      <Button
                        icon={<IconCopy />}
                        onClick={() =>
                          copyText(mintedInviteUrl, pt("team.inviteLinkLabel"))
                        }
                      >
                        {pt("common.copy")}
                      </Button>
                    </div>
                  }
                />
              )}

              <div className="space-y-2">
                {invites.length === 0 ? (
                  <div
                    className="text-xs py-4 text-center rounded-lg"
                    style={{
                      color: "var(--semi-color-text-2)",
                      backgroundColor: "var(--semi-color-fill-0)",
                    }}
                  >
                    {pt("team.noInvites")}
                  </div>
                ) : (
                  invites.map((inv) => {
                    const status = getInviteStatus(inv);
                    const isPending =
                      !inv.acceptedAt &&
                      new Date(inv.expiresAt).getTime() > Date.now();
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-3 p-3 rounded-lg text-xs"
                        style={{
                          backgroundColor: "var(--semi-color-fill-0)",
                          border: "1px solid var(--semi-color-border)",
                        }}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold truncate">
                              {inv.email || pt("team.anyEmail")}
                            </span>
                            <Tag size="small" color="blue">
                              {inv.role}
                            </Tag>
                            <Tag size="small" color={status.color}>
                              {status.label}
                            </Tag>
                          </div>
                          <div style={{ color: "var(--semi-color-text-2)" }}>
                            {pt("dev.expiresAt")}:{" "}
                            {new Date(inv.expiresAt).toLocaleDateString()}
                          </div>
                        </div>

                        {isPending && (
                          <Button
                            size="small"
                            type="danger"
                            theme="light"
                            onClick={() => handleRevokeInvite(inv.id)}
                          >
                            {pt("auth.revokeBtn")}
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Create Team Modal */}
      <Modal
        title={pt("ws.createTeamTitle")}
        visible={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreateTeam}
        confirmLoading={busy}
        okText={pt("ws.createTeamBtn")}
        cancelText={pt("common.cancel")}
        width={420}
        style={{ maxWidth: "calc(100vw - 24px)" }}
      >
        <Input
          autoFocus
          value={newTeamName}
          onChange={setNewTeamName}
          placeholder={pt("ws.teamNamePlaceholder")}
          onEnterPress={handleCreateTeam}
        />
      </Modal>

      {/* Rename Workspace Modal */}
      <Modal
        title={pt("team.renameWorkspace")}
        visible={renameOpen}
        onCancel={() => setRenameOpen(false)}
        onOk={handleRenameWorkspace}
        confirmLoading={busy}
        okText={pt("common.save")}
        cancelText={pt("common.cancel")}
        width={420}
        style={{ maxWidth: "calc(100vw - 24px)" }}
      >
        <Input
          autoFocus
          value={renameValue}
          onChange={setRenameValue}
          onEnterPress={handleRenameWorkspace}
        />
      </Modal>
    </div>
  );
}
