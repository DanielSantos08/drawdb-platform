import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

function startMockGitHubApiServer() {
  const branches = new Map<string, string>([["main", "sha_main_0001"]]);
  // key: `${branch}:${path}` -> { sha, content }
  const files = new Map<string, { sha: string; content: string }>();
  const pullRequests: Array<{
    number: number;
    title: string;
    head: string;
    base: string;
    html_url: string;
  }> = [];
  let commitCounter = 1;

  const server = http.createServer(async (req, res) => {
    const auth = req.headers.authorization;
    if (auth !== "Bearer ghp_MockValidGitHubToken9988") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Bad credentials" }));
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body =
      chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && url.pathname === "/user/repos") {
      return send(200, [
        {
          full_name: "acme/core-db",
          name: "core-db",
          owner: { login: "acme" },
          default_branch: "main",
          private: true,
        },
      ]);
    }

    if (req.method === "GET" && url.pathname === "/repos/acme/core-db/branches") {
      return send(
        200,
        [...branches.entries()].map(([name, sha]) => ({ name, commit: { sha } })),
      );
    }

    const refMatch = url.pathname.match(
      /^\/repos\/acme\/core-db\/git\/ref\/heads\/(.+)$/,
    );
    if (req.method === "GET" && refMatch) {
      const sha = branches.get(decodeURIComponent(refMatch[1]!));
      if (!sha) return send(404, { message: "Not Found" });
      return send(200, { object: { sha } });
    }

    if (req.method === "POST" && url.pathname === "/repos/acme/core-db/git/refs") {
      const branchName = String(body.ref).replace(/^refs\/heads\//, "");
      branches.set(branchName, body.sha);
      return send(201, { ref: body.ref, object: { sha: body.sha } });
    }

    const contentsMatch = url.pathname.match(
      /^\/repos\/acme\/core-db\/contents\/(.+)$/,
    );
    if (contentsMatch) {
      const filePath = decodeURIComponent(contentsMatch[1]!);
      if (req.method === "GET") {
        const ref = url.searchParams.get("ref") || "main";
        const found = files.get(`${ref}:${filePath}`);
        if (!found) return send(404, { message: "Not Found" });
        return send(200, {
          sha: found.sha,
          encoding: "base64",
          content: Buffer.from(found.content, "utf8").toString("base64"),
        });
      }
      if (req.method === "PUT") {
        const branch = String(body.branch || "main");
        const decoded = Buffer.from(String(body.content), "base64").toString("utf8");
        const sha = `commit_sha_${++commitCounter}`;
        files.set(`${branch}:${filePath}`, { sha, content: decoded });
        branches.set(branch, sha);
        return send(200, {
          commit: {
            sha,
            html_url: `https://github.com/acme/core-db/commit/${sha}`,
          },
        });
      }
    }

    if (req.method === "POST" && url.pathname === "/repos/acme/core-db/pulls") {
      const pr = {
        number: pullRequests.length + 1,
        title: String(body.title),
        head: String(body.head),
        base: String(body.base),
        html_url: `https://github.com/acme/core-db/pull/${pullRequests.length + 1}`,
      };
      pullRequests.push(pr);
      return send(201, pr);
    }

    send(404, { message: `Unhandled mock route: ${req.method} ${url.pathname}` });
  });

  return new Promise<{
    baseUrl: string;
    files: typeof files;
    branches: typeof branches;
    pullRequests: typeof pullRequests;
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        files,
        branches,
        pullRequests,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe("Task 4 Validation Gate: Bidirectional GitHub Sync (Encrypted Credentials, Push PR, Pull + Live WS Broadcast & RBAC)", () => {
  it("encrypts GitHub token at rest, pushes DDL/DBML via Pull Request, pulls updated SQL live to WS peers, and blocks Viewers", async () => {
    const mockGh = await startMockGitHubApiServer();
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // Register Owner and Viewer in a Team Workspace
      const ownerReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "gh_owner@acme.io",
          username: "gh_owner",
          password: "StrongPassword!11",
          displayName: "GitHub Owner",
        }),
      });
      const ownerCookie = ownerReg.headers.get("set-cookie")!.split(";")[0]!;

      const viewerReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "gh_viewer@acme.io",
          username: "gh_viewer",
          password: "StrongPassword!22",
          displayName: "GitHub Viewer",
        }),
      });
      const viewerCookie = viewerReg.headers.get("set-cookie")!.split(";")[0]!;

      const teamRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ name: "GitOps Team" }),
      });
      const teamWs = (
        (await teamRes.json()) as { workspace: { id: string } }
      ).workspace;

      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ identifier: "gh_viewer", role: "viewer" }),
      });

      // 1. Viewer cannot connect GitHub integration (403)
      const viewerConnAttempt = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/github`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: viewerCookie },
          body: JSON.stringify({
            token: "ghp_MockValidGitHubToken9988",
            apiBaseUrl: mockGh.baseUrl,
          }),
        },
      );
      assert.equal(viewerConnAttempt.status, 403);

      // 2. Owner connects GitHub -> token encrypted in SQLite and never leaked in API response!
      const rawToken = "ghp_MockValidGitHubToken9988";
      const connectRes = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/github`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ token: rawToken, apiBaseUrl: mockGh.baseUrl }),
        },
      );
      assert.equal(connectRes.status, 200);
      const connView = (await connectRes.json()) as {
        connected: boolean;
        tokenHint: string;
      };
      assert.equal(connView.connected, true);
      assert.equal(connView.tokenHint, "...9988");
      assert.equal(JSON.stringify(connView).includes(rawToken), false);

      const dbRow = server.sqlite
        .prepare(
          `SELECT token_encrypted FROM workspace_github_connections WHERE workspace_id = ?`,
        )
        .get(teamWs.id) as { token_encrypted: string };
      assert.ok(dbRow.token_encrypted.startsWith("v1:"));
      assert.equal(dbRow.token_encrypted.includes(rawToken), false);

      // Verify repository listing via connected token
      const reposRes = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/github/repos`,
        { headers: { Cookie: ownerCookie } },
      );
      assert.equal(reposRes.status, 200);
      const repos = (await reposRes.json()) as {
        items: Array<{ fullName: string }>;
      };
      assert.equal(repos.items[0]?.fullName, "acme/core-db");

      // 3. Create diagram with table, link to GitHub, and Push as Pull Request (SQL + DBML = "both")!
      const diagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({
          workspaceId: teamWs.id,
          name: "Orders Service",
          database: "postgresql",
        }),
      });
      const diag = (await diagRes.json()) as { diagramId: string };

      server.schemaMutationService.createTable({
        diagramId: diag.diagramId,
        name: "orders",
        columns: [
          { name: "id", type: "UUID", primary: true, notNull: true },
          { name: "total_cents", type: "INTEGER", notNull: true },
        ],
      });

      const linkRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({
            repoOwner: "acme",
            repoName: "core-db",
            branch: "main",
            filePath: "db/orders.sql",
            format: "both",
          }),
        },
      );
      assert.equal(linkRes.status, 200);

      const pushRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github/push`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({
            mode: "pull_request",
            prBranch: "feat/orders-schema",
            prTitle: "Add orders schema",
          }),
        },
      );
      assert.equal(pushRes.status, 200);
      const pushData = (await pushRes.json()) as {
        branch: string;
        filesWritten: string[];
        pullRequest: { number: number; htmlUrl: string };
      };
      assert.equal(pushData.branch, "feat/orders-schema");
      assert.deepEqual(pushData.filesWritten, ["db/orders.sql", "db/orders.dbml"]);
      assert.equal(pushData.pullRequest.number, 1);

      const pushedSql = mockGh.files.get("feat/orders-schema:db/orders.sql");
      assert.ok(pushedSql?.content.includes("orders"));
      const pushedDbml = mockGh.files.get("feat/orders-schema:db/orders.dbml");
      assert.ok(pushedDbml?.content.includes("Table orders"));

      // 4. Viewer cannot Push or Pull (403)
      const viewerPush = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github/push`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: viewerCookie },
          body: JSON.stringify({ mode: "commit" }),
        },
      );
      assert.equal(viewerPush.status, 403);

      // 5. Pull updated SQL from GitHub main branch -> updates diagram + broadcasts live over WebSocket!
      mockGh.files.set("main:db/orders.sql", {
        sha: "sha_remote_updated_99",
        content: `
          CREATE TABLE customers (
            id INT PRIMARY KEY,
            email VARCHAR(255) NOT NULL
          );
          CREATE TABLE shipments (
            id INT PRIMARY KEY,
            customer_id INT REFERENCES customers(id)
          );
        `,
      });

      const ws = new WebSocket(wsUrl, { headers: { Cookie: viewerCookie } });
      await new Promise<void>((r) => ws.once("open", () => r()));
      ws.send(
        JSON.stringify({
          type: "room.join",
          diagramId: diag.diagramId,
          clientId: "viewer-live",
          name: "Viewer",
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

      const livePullPromise = new Promise<Record<string, unknown>>((resolve) => {
        const fn = (raw: WebSocket.RawData) => {
          const m = JSON.parse(raw.toString("utf8"));
          if (m.type === "diagram.snapshot" && m.source === "github-pull") {
            ws.off("message", fn);
            resolve(m);
          }
        };
        ws.on("message", fn);
      });

      const pullRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github/pull`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ branch: "main", mode: "replace" }),
        },
      );
      assert.equal(pullRes.status, 200);
      const pullResult = (await pullRes.json()) as {
        tableCount: number;
        relationshipCount: number;
      };
      assert.equal(pullResult.tableCount, 2);
      assert.equal(pullResult.relationshipCount, 1);

      const liveBroadcast = await livePullPromise;
      assert.equal(
        (liveBroadcast.document as { tables: unknown[] }).tables.length,
        2,
      );

      // 6. Create manual Version v1, push that version to GitHub, and verify metadata_json persistence
      const verRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ summary: "Orders v1 release" }),
        },
      );
      assert.equal(verRes.status, 201);
      const verCreated = (await verRes.json()) as {
        version: { revisionId: string; versionNumber: number };
      };
      assert.equal(verCreated.version.versionNumber, 1);

      const verPushRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/github/push`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({
            mode: "pull_request",
            revisionId: verCreated.version.revisionId,
          }),
        },
      );
      assert.equal(verPushRes.status, 200);

      const versionsList = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams/${diag.diagramId}/revisions?kind=version`,
          { headers: { Cookie: ownerCookie } },
        )
      ).json()) as {
        items: Array<{
          revisionId: string;
          metadata?: {
            github?: { repoOwner: string; repoName: string; prNumber?: number };
          };
        }>;
      };
      const syncedVer = versionsList.items.find(
        (i) => i.revisionId === verCreated.version.revisionId,
      );
      assert.equal(syncedVer?.metadata?.github?.repoOwner, "acme");
      assert.equal(syncedVer?.metadata?.github?.repoName, "core-db");
      assert.ok(syncedVer?.metadata?.github?.prNumber);

      ws.close();
    } finally {
      await server.close();
      await mockGh.close();
    }
  });
});
