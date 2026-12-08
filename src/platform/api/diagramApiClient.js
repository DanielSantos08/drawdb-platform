function resolveApiBase() {
  const configured = import.meta.env.VITE_PLATFORM_API_URL;
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return "/api/v1";
}

export function getActiveShareTokenFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("shareToken")?.trim() || null;
  } catch {
    return null;
  }
}

function buildHeaders(identity, extra = {}) {
  const shareToken = getActiveShareTokenFromUrl();
  return {
    "Content-Type": "application/json",
    "X-Requested-With": "drawdb-ui",
    ...(identity?.clientId ? { "X-Client-Id": identity.clientId } : {}),
    ...(identity?.name ? { "X-Client-Name": identity.name } : {}),
    ...(identity?.color ? { "X-Client-Color": identity.color } : {}),
    ...(shareToken ? { "X-Share-Token": shareToken } : {}),
    ...extra,
  };
}

async function requestJson(path, options = {}) {
  const response = await fetch(`${resolveApiBase()}${path}`, {
    credentials: "include",
    ...options,
  });

  if (response.status === 204) {
    return null;
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const err = new Error(
      body?.error || `Platform API request failed (${response.status})`,
    );
    err.status = response.status;
    err.code = body?.code;
    err.details = body?.details;
    throw err;
  }

  return body;
}

export function createDiagramApiClient(getIdentity) {
  const headers = (extra) => buildHeaders(getIdentity(), extra);

  return {
    // -------------------------------------------------------------------------
    // Auth, Sessions, Preferences & Personal API Keys (ddb_live_...)
    // -------------------------------------------------------------------------
    async getAuthConfig() {
      return requestJson("/auth/config", { method: "GET", headers: headers() });
    },

    async getAuthMe() {
      return requestJson("/auth/me", { method: "GET", headers: headers() });
    },

    async listSessions() {
      const data = await requestJson("/auth/sessions", {
        method: "GET",
        headers: headers(),
      });
      return data?.items ?? [];
    },

    async revokeSession(sessionId) {
      return requestJson(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    async getPreferences() {
      const data = await requestJson("/auth/preferences", {
        method: "GET",
        headers: headers(),
      });
      return data?.preferences ?? {};
    },

    async updatePreferences(preferences) {
      return requestJson("/auth/preferences", {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(preferences),
      });
    },

    async register(payload) {
      return requestJson("/auth/register", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async login(payload) {
      return requestJson("/auth/login", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async logout() {
      return requestJson("/auth/logout", {
        method: "POST",
        headers: headers(),
      });
    },

    async logoutAll() {
      return requestJson("/auth/logout-all", {
        method: "POST",
        headers: headers(),
      });
    },

    async updateProfile(payload) {
      return requestJson("/auth/profile", {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async listApiKeys() {
      const data = await requestJson("/api-keys", {
        method: "GET",
        headers: headers(),
      });
      return data?.items ?? [];
    },

    async createApiKey(payload) {
      return requestJson("/api-keys", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async revokeApiKey(apiKeyId) {
      return requestJson(`/api-keys/${encodeURIComponent(apiKeyId)}`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    // -------------------------------------------------------------------------
    // Workspaces & Team Members (RBAC)
    // -------------------------------------------------------------------------
    async listWorkspaces() {
      const data = await requestJson("/workspaces", {
        method: "GET",
        headers: headers(),
      });
      return data?.items ?? [];
    },

    async createWorkspace(name) {
      const data = await requestJson("/workspaces", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ name }),
      });
      return data?.workspace;
    },

    async renameWorkspace(workspaceId, name) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: headers(),
          body: JSON.stringify({ name }),
        },
      );
      return data?.workspace;
    },

    async deleteWorkspace(workspaceId) {
      return requestJson(`/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    async listWorkspaceMembers(workspaceId) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/members`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async upsertWorkspaceMember(workspaceId, payload) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/members`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
      return data?.member;
    },

    async removeWorkspaceMember(workspaceId, userId) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
        {
          method: "DELETE",
          headers: headers(),
        },
      );
    },

    async listWorkspaceInvites(workspaceId) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/invites`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async createWorkspaceInvite(workspaceId, payload) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/invites`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    async revokeWorkspaceInvite(workspaceId, inviteId) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/invites/${encodeURIComponent(inviteId)}`,
        {
          method: "DELETE",
          headers: headers(),
        },
      );
    },

    async inspectInvite(token) {
      const data = await requestJson(`/invites/${encodeURIComponent(token)}`, {
        method: "GET",
        headers: headers(),
      });
      return data?.invite;
    },

    async acceptInvite(token) {
      return requestJson(`/invites/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: headers(),
      });
    },

    // -------------------------------------------------------------------------
    // Diagrams & Revisions
    // -------------------------------------------------------------------------
    async listDiagrams(workspaceId, filters = {}) {
      const qs = new URLSearchParams();
      if (workspaceId) qs.set("workspaceId", workspaceId);
      if (filters.search) qs.set("search", filters.search);
      if (filters.database) qs.set("database", filters.database);
      if (filters.starred) qs.set("starred", "true");
      const query = qs.toString();
      const data = await requestJson(`/diagrams${query ? `?${query}` : ""}`, {
        method: "GET",
        headers: headers(),
      });
      return data?.items ?? [];
    },

    async createDiagram(payload) {
      return requestJson("/diagrams", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async duplicateDiagram(diagramId, payload = {}) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/duplicate`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    async updateDiagramMeta(diagramId, payload) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/meta`, {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async starDiagram(diagramId) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/star`, {
        method: "PUT",
        headers: headers(),
      });
    },

    async unstarDiagram(diagramId) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/star`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    async getDiagram(diagramId) {
      try {
        return await requestJson(`/diagrams/${encodeURIComponent(diagramId)}`, {
          method: "GET",
          headers: headers(),
        });
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    },

    async saveDiagram(diagramId, payload) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async deleteDiagram(diagramId) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    async listRevisions(diagramId, limit = 50, kind = undefined) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (kind) qs.set("kind", kind);
      const data = await requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/revisions?${qs.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async createVersion(diagramId, summary = "") {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/versions`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(
            summary.trim() ? { summary: summary.trim() } : {},
          ),
        },
      );
    },

    async importDiagramSchema(diagramId, payload) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/import`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async restoreRevision(diagramId, revisionId) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/revisions/${encodeURIComponent(revisionId)}/restore`,
        {
          method: "POST",
          headers: headers(),
        },
      );
    },

    // -------------------------------------------------------------------------
    // Granular Public Sharing
    // -------------------------------------------------------------------------
    async getShareSettings(diagramId) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/share`, {
        method: "GET",
        headers: headers(),
      });
    },

    async updateShareSettings(diagramId, payload) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/share`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    async revokeShare(diagramId) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/share`, {
        method: "DELETE",
        headers: headers(),
      });
    },

    // -------------------------------------------------------------------------
    // GitHub Bidirectional Sync
    // -------------------------------------------------------------------------
    async getGitHubConnection(workspaceId) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async connectGitHub(workspaceId, payload) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github`,
        {
          method: "PUT",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    async disconnectGitHub(workspaceId) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github`,
        {
          method: "DELETE",
          headers: headers(),
        },
      );
    },

    async listGitHubRepos(workspaceId) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github/repos`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async listGitHubBranches(workspaceId, owner, repo) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async listGitHubFiles(workspaceId, owner, repo, branch = "main") {
      const qs = new URLSearchParams({ branch });
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/files?${qs.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async getDiagramGitHubLink(diagramId) {
      const data = await requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/github`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.link ?? null;
    },

    async linkDiagramGitHub(diagramId, payload) {
      const data = await requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/github`,
        {
          method: "PUT",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
      return data?.link ?? null;
    },

    async pushDiagramGitHub(diagramId, payload) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/github/push`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    async pullDiagramGitHub(diagramId, payload) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/github/pull`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    // -------------------------------------------------------------------------
    // AI Assistant & SQL AI Import
    // -------------------------------------------------------------------------
    async getWorkspaceAiConfig(workspaceId) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/ai-config`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async updateWorkspaceAiConfig(workspaceId, payload) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/ai-config`,
        {
          method: "PUT",
          headers: headers(),
          body: JSON.stringify(payload),
        },
      );
    },

    async testWorkspaceAiConfig(workspaceId, payload) {
      return requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/ai-config/test`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload || {}),
        },
      );
    },

    async discoverWorkspaceAiModels(workspaceId, payload) {
      const data = await requestJson(
        `/workspaces/${encodeURIComponent(workspaceId)}/ai-config/models`,
        {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(payload || {}),
        },
      );
      return data?.models ?? [];
    },

    async listAiMessages(diagramId) {
      const data = await requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/ai/messages`,
        {
          method: "GET",
          headers: headers(),
        },
      );
      return data?.items ?? [];
    },

    async sendAiChat(diagramId, message) {
      return requestJson(`/diagrams/${encodeURIComponent(diagramId)}/ai/chat`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ message }),
      });
    },

    async streamAiChat(diagramId, message, { onEvent, signal } = {}) {
      const response = await fetch(
        `${resolveApiBase()}/diagrams/${encodeURIComponent(diagramId)}/ai/chat/stream`,
        {
          method: "POST",
          credentials: "include",
          headers: headers({ Accept: "text/event-stream" }),
          body: JSON.stringify({ message }),
          signal,
        },
      );

      if (!response.ok || !response.body) {
        let errBody = null;
        try {
          errBody = await response.json();
        } catch {
          errBody = null;
        }
        throw new Error(
          errBody?.error || `AI stream request failed (${response.status})`,
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let donePayload = null;

      let reading = true;
      while (reading) {
        const { value, done } = await reader.read();
        if (done) {
          reading = false;
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr) continue;
          let ev;
          try {
            ev = JSON.parse(jsonStr);
          } catch {
            continue;
          }
          if (ev.type === "error") {
            throw new Error(ev.message || "AI streaming error");
          }
          if (ev.type === "done") {
            donePayload = ev;
          }
          onEvent?.(ev);
        }
      }

      return donePayload;
    },

    async clearAiMessages(diagramId) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/ai/messages`,
        {
          method: "DELETE",
          headers: headers(),
        },
      );
    },

    async importSqlWithAi(payload) {
      return requestJson("/ai/import-sql", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
    },

    // -------------------------------------------------------------------------
    // Graph Topology, Dynamic Search, Blast Radius & Multi-Format Exports
    // -------------------------------------------------------------------------
    async exportDiagramFormat(diagramId, format, dialect) {
      const params = new URLSearchParams({ format });
      if (dialect) params.set("dialect", dialect);
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/export?${params.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async analyzeDiagramGraph(diagramId) {
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/graph/analyze`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async findDiagramTablePath(diagramId, fromOrTables, to) {
      const params = Array.isArray(fromOrTables)
        ? new URLSearchParams({ tables: fromOrTables.join(",") })
        : new URLSearchParams({ from: fromOrTables, to });
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/graph/path?${params.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async analyzeDiagramBlastRadius(diagramId, table, maxDepth = 5) {
      const params = new URLSearchParams({
        table,
        maxDepth: String(maxDepth),
      });
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/graph/blast-radius?${params.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async searchDiagramGraph(diagramId, q) {
      const params = new URLSearchParams({ q: q || "" });
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/graph/search?${params.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async getDiagramDialectCapabilities(diagramId, dialect) {
      const params = dialect ? `?dialect=${encodeURIComponent(dialect)}` : "";
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/dialect-capabilities${params}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },

    async diffDiagramRevisions(diagramId, fromRevision, toRevision, dialect) {
      const params = new URLSearchParams({
        fromRevision: String(fromRevision),
      });
      if (
        toRevision !== undefined &&
        toRevision !== null &&
        toRevision !== ""
      ) {
        params.set("toRevision", String(toRevision));
      }
      if (dialect) params.set("dialect", dialect);
      return requestJson(
        `/diagrams/${encodeURIComponent(diagramId)}/diff?${params.toString()}`,
        {
          method: "GET",
          headers: headers(),
        },
      );
    },
  };
}
