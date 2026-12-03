import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

function startIntegratedMockExternalServices() {
  const ghFiles = new Map<string, { sha: string; content: string }>();
  const ghBranches = new Map<string, string>([["main", "sha_init_0"]]);
  let prCount = 0;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body =
      chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    // Mock OpenAI-Compatible endpoint
    if (req.method === "POST" && url.pathname === "/llm/chat/completions") {
      const last = body.messages[body.messages.length - 1];
      if (last.role === "tool") {
        return send(200, {
          choices: [{ message: { role: "assistant", content: "Added audit_logs table." } }],
        });
      }
      return send(200, {
        choices: [
          {
            message: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "ai_tc_1",
                  type: "function",
                  function: {
                    name: "create_table",
                    arguments: JSON.stringify({
                      name: "audit_logs",
                      columns: [
                        { name: "id", type: "BIGSERIAL", primary: true, notNull: true },
                        { name: "action", type: "VARCHAR", size: 120, notNull: true },
                      ],
                    }),
                  },
                },
              ],
            },
          },
        ],
      });
    }

    // Mock GitHub REST v3 endpoints
    if (req.method === "GET" && url.pathname.includes("/git/ref/heads/")) {
      return send(200, { object: { sha: ghBranches.get("main") } });
    }
    if (req.method === "POST" && url.pathname.endsWith("/git/refs")) {
      ghBranches.set(String(body.ref).replace("refs/heads/", ""), body.sha);
      return send(201, { ref: body.ref });
    }
    if (url.pathname.includes("/contents/")) {
      const filePath = url.pathname.split("/contents/")[1]!;
      const branch =
        req.method === "GET" ? url.searchParams.get("ref") || "main" : body.branch;
      if (req.method === "GET") {
        const f = ghFiles.get(`${branch}:${filePath}`);
        if (!f) return send(404, { message: "Not Found" });
        return send(200, {
          sha: f.sha,
          encoding: "base64",
          content: Buffer.from(f.content, "utf8").toString("base64"),
        });
      }
      if (req.method === "PUT") {
        const decoded = Buffer.from(body.content, "base64").toString("utf8");
        const sha = `gh_sha_${ghFiles.size + 1}`;
        ghFiles.set(`${branch}:${filePath}`, { sha, content: decoded });
        return send(200, { commit: { sha } });
      }
    }
    if (req.method === "POST" && url.pathname.endsWith("/pulls")) {
      prCount += 1;
      return send(201, {
        number: prCount,
        html_url: `https://github.com/org/repo/pull/${prCount}`,
      });
    }

    send(404, { message: "Not found" });
  });

  return new Promise<{
    baseUrl: string;
    ghFiles: typeof ghFiles;
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        ghFiles,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe("Task 7 Final Validation Gate: Full Enterprise E2E & HTTP Security Hardening", () => {
  it("runs complete organization lifecycle (IAM + Team RBAC + WS + MCP + AI + GitHub + Public Share + Security Headers)", async () => {
    const mocks = await startIntegratedMockExternalServices();
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // 1. Verify HTTP Security Hardening Headers
      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(healthRes.headers.get("referrer-policy"), "no-referrer");
      assert.equal(healthRes.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.match(healthRes.headers.get("cache-control") ?? "", /no-store/);

      // 2. Register Org Owner, Editor & Viewer + Team Workspace
      const register = async (username: string, displayName: string) => {
        const r = await fetch(`${baseUrl}/api/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: `${username}@enterprise.io`,
            username,
            password: `EnterprisePass!${username}`,
            displayName,
          }),
        });
        assert.equal(r.status, 201);
        return {
          cookie: r.headers.get("set-cookie")!.split(";")[0]!,
          user: ((await r.json()) as { user: { id: string } }).user,
        };
      };

      const owner = await register("org_owner", "Org Founder");
      const editor = await register("org_editor", "Lead Engineer");
      const viewer = await register("org_viewer", "Stakeholder");

      const teamWs = (
        (await (
          await fetch(`${baseUrl}/api/v1/workspaces`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: owner.cookie },
            body: JSON.stringify({ name: "Core FinTech" }),
          })
        ).json()) as { workspace: { id: string } }
      ).workspace;

      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({ identifier: "org_editor", role: "editor" }),
      });
      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({ identifier: "org_viewer", role: "viewer" }),
      });

      // 3. Configure Workspace GitHub & AI Assistant
      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({
          token: "github_pat_enterprise_secret_1234",
          apiBaseUrl: mocks.baseUrl,
        }),
      });
      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/ai-config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({
          provider: "openai_compatible",
          baseUrl: `${mocks.baseUrl}/llm`,
          model: "enterprise-architect-v1",
          apiKey: "sk-enterprise-key-5678",
        }),
      });

      // 4. Create Team Diagram & connect Viewer over WebSocket
      const diag = (await (
        await fetch(`${baseUrl}/api/v1/diagrams`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: owner.cookie },
          body: JSON.stringify({
            workspaceId: teamWs.id,
            name: "Banking Core",
            database: "postgresql",
          }),
        })
      ).json()) as { diagramId: string };

      const ws = new WebSocket(wsUrl, { headers: { Cookie: viewer.cookie } });
      await new Promise<void>((r) => ws.once("open", () => r()));
      ws.send(
        JSON.stringify({
          type: "room.join",
          diagramId: diag.diagramId,
          clientId: "stakeholder-tab",
          name: "Stakeholder",
        }),
      );
      await new Promise<void>((resolve) => {
        const fn = (raw: WebSocket.RawData) => {
          const m = JSON.parse(raw.toString("utf8"));
          if (m.type === "room.welcome") {
            ws.off("message", fn);
            resolve();
          }
        };
        ws.on("message", fn);
      });

      const liveTableCounts: number[] = [];
      ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString("utf8"));
        if (m.type === "diagram.snapshot") {
          liveTableCounts.push(m.document.tables.length);
        }
      });

      // 5. Editor mints personal API key (ddb_live_...) -> real MCP Client creates 'users' table
      const editorKey = (
        (await (
          await fetch(`${baseUrl}/api/v1/api-keys`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: editor.cookie },
            body: JSON.stringify({
              name: "Editor Cursor MCP",
              scopes: ["schema:read", "schema:write"],
            }),
          })
        ).json()) as { key: string }
      ).key;

      const mcpTransport = new StreamableHTTPClientTransport(
        new URL(`${baseUrl}/mcp`),
        {
          requestInit: { headers: { Authorization: `Bearer ${editorKey}` } },
        },
      );
      const mcpClient = new Client({ name: "editor-mcp", version: "1.0.0" });
      await mcpClient.connect(mcpTransport);
      const mcpCreate = await mcpClient.callTool({
        name: "create_table",
        arguments: {
          diagramId: diag.diagramId,
          name: "users",
          columns: [
            { name: "id", type: "UUID", primary: true, notNull: true },
            { name: "email", type: "VARCHAR", size: 255, unique: true, notNull: true },
          ],
        },
      });
      assert.equal(Boolean(mcpCreate.isError), false);
      await mcpClient.close();

      // 6. Editor asks embedded AI Assistant to add 'audit_logs' -> executes tool call!
      const aiRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/ai/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: editor.cookie },
          body: JSON.stringify({ message: "Add an audit_logs table" }),
        },
      );
      assert.equal(aiRes.status, 200);

      // 7. Editor links GitHub & pushes SQL + DBML via Pull Request
      await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: editor.cookie },
        body: JSON.stringify({
          repoOwner: "org",
          repoName: "repo",
          branch: "main",
          filePath: "sql/banking.sql",
          format: "both",
        }),
      });
      const ghPush = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github/push`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: editor.cookie },
          body: JSON.stringify({ mode: "pull_request", prBranch: "feat/banking" }),
        },
      );
      assert.equal(ghPush.status, 200);
      assert.ok(mocks.ghFiles.get("feat/banking:sql/banking.sql")?.content.includes("audit_logs"));
      assert.ok(mocks.ghFiles.get("feat/banking:sql/banking.dbml")?.content.includes("Table users"));

      // 8. Owner enables public_view share link -> anonymous reads cleanly (canWrite: false) & cannot mutate
      const share = (await (
        await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: owner.cookie },
          body: JSON.stringify({ visibility: "public_view" }),
        })
      ).json()) as { shareToken: string };

      const publicGet = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${share.shareToken}`,
      );
      assert.equal(publicGet.status, 200);
      const publicBody = (await publicGet.json()) as {
        canWrite: boolean;
        tables: unknown[];
      };
      assert.equal(publicBody.canWrite, false);
      assert.equal(publicBody.tables.length, 2);

      // 9. Verify real-time WebSocket received updates (1 table from MCP, 2 tables from AI) & RBAC blocks escalations
      assert.ok(liveTableCounts.includes(1));
      assert.ok(liveTableCounts.includes(2));

      const editorDeleteOwnerDiag = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}`,
        { method: "DELETE", headers: { Cookie: editor.cookie } },
      );
      assert.equal(editorDeleteOwnerDiag.status, 403);

      const viewerRestoreAttempt = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/revisions/rev_fake/restore`,
        { method: "POST", headers: { Cookie: viewer.cookie } },
      );
      assert.equal(viewerRestoreAttempt.status, 403);

      ws.close();
    } finally {
      await server.close();
      await mocks.close();
    }
  });
});
