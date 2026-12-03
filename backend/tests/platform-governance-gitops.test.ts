import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { createPlatformServer } from "../src/appServer.js";

function startMockGitHubServer() {
  const branches = new Map<string, string>([["main", "sha_main_init"]]);
  const files = new Map<string, { sha: string; content: string }>();
  const pullRequests: Array<{ number: number; title: string; head: string; base: string; html_url: string }> = [];
  let seq = 1;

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

    if (req.headers.authorization !== "Bearer ghp_GitOpsToken123456") {
      return send(401, { message: "Bad credentials" });
    }

    if (req.method === "GET" && url.pathname === "/user/repos") {
      return send(200, [
        {
          full_name: "org/schemas",
          name: "schemas",
          owner: { login: "org" },
          default_branch: "main",
          private: true,
        },
      ]);
    }

    if (req.method === "GET" && url.pathname === "/repos/org/schemas/branches") {
      return send(
        200,
        [...branches.entries()].map(([name, sha]) => ({ name, commit: { sha } })),
      );
    }

    const treeMatch = url.pathname.match(/^\/repos\/org\/schemas\/git\/trees\/(.+)$/);
    if (req.method === "GET" && treeMatch) {
      const targetBranch = decodeURIComponent(treeMatch[1]!);
      const prefix = `${targetBranch}:`;
      const tree = [...files.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, v]) => ({
          path: k.slice(prefix.length),
          type: "blob",
          size: v.content.length,
        }));
      return send(200, { tree });
    }

    const refMatch = url.pathname.match(
      /^\/repos\/org\/schemas\/git\/ref\/heads\/(.+)$/,
    );
    if (req.method === "GET" && refMatch) {
      const sha = branches.get(decodeURIComponent(refMatch[1]!));
      if (!sha) return send(404, { message: "Not Found" });
      return send(200, { object: { sha } });
    }

    if (req.method === "POST" && url.pathname === "/repos/org/schemas/git/refs") {
      const b = String(body.ref).replace(/^refs\/heads\//, "");
      branches.set(b, body.sha);
      return send(201, { ref: body.ref, object: { sha: body.sha } });
    }

    const contentMatch = url.pathname.match(
      /^\/repos\/org\/schemas\/contents\/(.+)$/,
    );
    if (contentMatch) {
      const filePath = decodeURIComponent(contentMatch[1]!);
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
        const content = Buffer.from(String(body.content), "base64").toString("utf8");
        const sha = `sha_${++seq}`;
        files.set(`${branch}:${filePath}`, { sha, content });
        branches.set(branch, sha);
        return send(200, {
          commit: {
            sha,
            html_url: `https://github.com/org/schemas/commit/${sha}`,
          },
        });
      }
    }

    if (req.method === "POST" && url.pathname === "/repos/org/schemas/pulls") {
      const pr = {
        number: pullRequests.length + 1,
        title: String(body.title),
        head: String(body.head),
        base: String(body.base),
        html_url: `https://github.com/org/schemas/pull/${pullRequests.length + 1}`,
      };
      pullRequests.push(pr);
      return send(201, pr);
    }

    send(404, { message: `Unhandled ${req.method} ${url.pathname}` });
  });

  return new Promise<{
    baseUrl: string;
    files: typeof files;
    pullRequests: typeof pullRequests;
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        files,
        pullRequests,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

async function callMcpTool(
  baseUrl: string,
  apiKey: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    result?: { isError?: boolean; content: Array<{ text: string }> };
    error?: { message: string };
  };
  assert.ok(body.result, `MCP returned error: ${JSON.stringify(body)}`);
  const text = body.result.content[0]?.text ?? "";
  return { isError: Boolean(body.result.isError), text };
}

describe("Governance, Multi-Format GitHub GitOps, Lossless JSON Pull & Expanded MCP/AI Tools", () => {
  it("pushes multi-format Git directories + versions/vN/ archives, browses repo files, pulls lossless drawDB JSON, and exposes audit/version/GitHub tools over MCP", async () => {
    const mockGh = await startMockGitHubServer();
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      // 1. Register user + create personal API key with full schema:read + schema:write
      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "architect@org.io",
          username: "architect",
          password: "StrongPassword!99",
          displayName: "Lead Architect",
        }),
      });
      assert.equal(regRes.status, 201);
      const cookie = regRes.headers.get("set-cookie")!.split(";")[0]!;

      const wsListRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        headers: { Cookie: cookie },
      });
      const wsList = (await wsListRes.json()) as { items: Array<{ id: string }> };
      const wsId = wsList.items[0]!.id;

      const keyRes = await fetch(`${baseUrl}/api/v1/api-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name: "CI GitOps Key",
          scopes: ["schema:read", "schema:write"],
        }),
      });
      const apiKey = ((await keyRes.json()) as { key: string }).key;

      // Connect workspace to mock GitHub
      const ghConn = await fetch(`${baseUrl}/api/v1/workspaces/${wsId}/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          token: "ghp_GitOpsToken123456",
          apiBaseUrl: mockGh.baseUrl,
        }),
      });
      assert.equal(ghConn.status, 200);

      // 2. Create diagram with tables + unindexed FK + custom position + note
      const diagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workspaceId: wsId,
          name: "Billing Core",
          database: "postgresql",
        }),
      });
      const diag = (await diagRes.json()) as { diagramId: string };

      server.schemaMutationService.createTable({
        diagramId: diag.diagramId,
        name: "accounts",
        x: 120,
        y: 240,
        color: "#0f766e",
        columns: [
          { name: "id", type: "UUID", primary: true, notNull: true },
          { name: "email", type: "VARCHAR", size: 255, unique: true, notNull: true },
          { name: "created_at", type: "TIMESTAMPTZ", notNull: true },
        ],
      });
      server.schemaMutationService.createTable({
        diagramId: diag.diagramId,
        name: "invoices",
        x: 520,
        y: 240,
        color: "#7c3aed",
        columns: [
          { name: "id", type: "UUID", primary: true, notNull: true },
          { name: "account_id", type: "UUID", notNull: true },
          { name: "amount_cents", type: "INTEGER", notNull: true },
          { name: "created_at", type: "TIMESTAMPTZ", notNull: true },
        ],
      });
      server.schemaMutationService.createRelationship({
        diagramId: diag.diagramId,
        fromTable: "invoices",
        fromColumn: "account_id",
        toTable: "accounts",
        toColumn: "id",
        cardinality: "many_to_one",
        onDelete: "Cascade",
      });
      server.schemaMutationService.addNote({
        diagramId: diag.diagramId,
        title: "PCI Scope",
        content: "Card tokens are stored externally.",
      });

      // 3. Audit schema over MCP -> detects unindexed FK invoices.account_id
      const audit1 = await callMcpTool(baseUrl, apiKey, "analyze_schema_quality", {
        diagramId: diag.diagramId,
      });
      assert.equal(audit1.isError, false);
      const report1 = JSON.parse(audit1.text) as {
        score: number;
        findings: Array<{ rule: string; column?: string }>;
      };
      assert.ok(
        report1.findings.some(
          (f) => f.rule === "FK_UNINDEXED" && f.column === "account_id",
        ),
      );

      // 4. Add index + Subject Area over MCP -> re-audit score reaches 100!
      const idxRes = await callMcpTool(baseUrl, apiKey, "add_index", {
        diagramId: diag.diagramId,
        table: "invoices",
        columns: ["account_id"],
      });
      assert.equal(idxRes.isError, false);

      const areaRes = await callMcpTool(baseUrl, apiKey, "create_subject_area", {
        diagramId: diag.diagramId,
        name: "Billing Domain",
        tables: ["accounts", "invoices"],
        color: "#3b82f6",
      });
      assert.equal(areaRes.isError, false);

      // 4b. Test full native DER primitives over MCP: View (with FK auto-join, columns + aliases, WHERE), Custom Type, SQL Header!
      const viewRes = await callMcpTool(baseUrl, apiKey, "create_view", {
        diagramId: diag.diagramId,
        name: "vw_account_invoices",
        baseTable: "invoices",
        materialized: false,
        joins: [{ type: "INNER", table: "accounts" }],
        columns: [
          { table: "accounts", column: "email", alias: "customer_email" },
          { table: "invoices", column: "amount_cents" },
        ],
        conditions: [
          {
            connector: "AND",
            table: "invoices",
            column: "amount_cents",
            operator: ">",
            value: "0",
          },
        ],
        comment: "Positive invoices joined with customer accounts",
      });
      assert.equal(viewRes.isError, false, viewRes.text);
      const createdView = (JSON.parse(viewRes.text) as { view: { baseTableId: string; joins: Array<{ on: { leftFieldId: string; rightFieldId: string } | null }>; columns: unknown[]; conditions: unknown[] } }).view;
      assert.ok(createdView.baseTableId);
      assert.ok(createdView.joins[0]?.on?.leftFieldId, "FK ON join should be auto-inferred");
      assert.equal(createdView.columns.length, 2);
      assert.equal(createdView.conditions.length, 1);

      const typeRes = await callMcpTool(baseUrl, apiKey, "upsert_custom_type", {
        diagramId: diag.diagramId,
        name: "money_amount",
        fields: [
          { name: "currency", type: "VARCHAR", size: 3 },
          { name: "cents", type: "BIGINT" },
        ],
        comment: "ISO currency + integer minor units",
      });
      assert.equal(typeRes.isError, false);

      const headerRes = await callMcpTool(baseUrl, apiKey, "set_sql_header", {
        diagramId: diag.diagramId,
        sqlHeader: 'CREATE EXTENSION IF NOT EXISTS "pgcrypto";',
      });
      assert.equal(headerRes.isError, false);

      // Verify SQL export includes header, custom type, AND native CREATE OR REPLACE VIEW!
      const sqlExportMcp = await callMcpTool(baseUrl, apiKey, "export_schema", {
        diagramId: diag.diagramId,
        format: "sql",
      });
      assert.equal(sqlExportMcp.isError, false);
      assert.ok(sqlExportMcp.text.includes('CREATE EXTENSION IF NOT EXISTS "pgcrypto";'));
      assert.ok(sqlExportMcp.text.includes('CREATE TYPE "money_amount" AS'));
      assert.ok(sqlExportMcp.text.includes('CREATE OR REPLACE VIEW "vw_account_invoices" AS'));
      assert.ok(sqlExportMcp.text.includes('AS "customer_email"'));
      assert.ok(sqlExportMcp.text.includes('INNER JOIN "accounts" ON'));
      assert.ok(sqlExportMcp.text.includes('WHERE "invoices"."amount_cents" > 0'));

      const audit2 = await callMcpTool(baseUrl, apiKey, "analyze_schema_quality", {
        diagramId: diag.diagramId,
      });
      const report2 = JSON.parse(audit2.text) as { score: number; findings: unknown[] };
      assert.ok(report2.score > report1.score);
      assert.equal(report2.score, 100);

      // 5. Link GitHub in directory mode with ALL 4 formats + version snapshots via MCP
      const linkMcp = await callMcpTool(baseUrl, apiKey, "link_github_repository", {
        diagramId: diag.diagramId,
        repoOwner: "org",
        repoName: "schemas",
        branch: "main",
        filePath: "schemas/billing-core",
        formats: ["sql", "dbml", "json", "mermaid"],
        includeVersionSnapshots: true,
      });
      assert.equal(linkMcp.isError, false);

      // 6. Push via MCP with createVersionSummary -> creates v1 AND writes latest + versions/v1/ + manifest.json!
      const pushMcp = await callMcpTool(baseUrl, apiKey, "push_to_github", {
        diagramId: diag.diagramId,
        mode: "commit",
        createVersionSummary: "Initial billing release v1",
      });
      assert.equal(pushMcp.isError, false);
      const pushed = JSON.parse(pushMcp.text) as {
        filesWritten: string[];
        versionArchivePath: string;
        formatsExported: string[];
      };
      assert.equal(pushed.versionArchivePath, "schemas/billing-core/versions/v1");
      assert.deepEqual(pushed.formatsExported, ["sql", "dbml", "json", "mermaid"]);
      assert.ok(pushed.filesWritten.includes("schemas/billing-core/schema.sql"));
      assert.ok(pushed.filesWritten.includes("schemas/billing-core/schema.dbml"));
      assert.ok(pushed.filesWritten.includes("schemas/billing-core/schema.drawdb.json"));
      assert.ok(pushed.filesWritten.includes("schemas/billing-core/schema.mmd"));
      assert.ok(pushed.filesWritten.includes("schemas/billing-core/manifest.json"));
      assert.ok(
        pushed.filesWritten.includes("schemas/billing-core/versions/v1/schema.drawdb.json"),
      );
      assert.ok(
        pushed.filesWritten.includes("schemas/billing-core/versions/v1/metadata.json"),
      );

      // Verify list_versions over MCP shows v1 with GitHub metadata attached!
      const versionsMcp = await callMcpTool(baseUrl, apiKey, "list_versions", {
        diagramId: diag.diagramId,
      });
      const versionsData = JSON.parse(versionsMcp.text) as {
        count: number;
        versions: Array<{
          versionNumber: number;
          metadata?: { github?: { repoName: string } };
        }>;
      };
      assert.equal(versionsData.count, 1);
      assert.equal(versionsData.versions[0]?.versionNumber, 1);
      assert.equal(versionsData.versions[0]?.metadata?.github?.repoName, "schemas");

      // 7. Browse repository files via REST endpoint -> returns prioritized .drawdb.json / .sql / .dbml
      const filesRes = await fetch(
        `${baseUrl}/api/v1/workspaces/${wsId}/github/repos/org/schemas/files?branch=main`,
        { headers: { Cookie: cookie } },
      );
      assert.equal(filesRes.status, 200);
      const filesBody = (await filesRes.json()) as {
        items: Array<{ path: string; format: string }>;
      };
      assert.ok(
        filesBody.items.some(
          (f) => f.path === "schemas/billing-core/schema.drawdb.json" && f.format === "json",
        ),
      );
      assert.ok(
        filesBody.items.some(
          (f) => f.path === "schemas/billing-core/schema.sql" && f.format === "sql",
        ),
      );
      // manifest.json / metadata.json must be excluded from schema file picker
      assert.equal(
        filesBody.items.some((f) => f.path.endsWith("manifest.json")),
        false,
      );

      // 8. Create a brand-new empty diagram, link & pull lossless .drawdb.json -> preserves exact coords, colors, areas, notes!
      const diag2Res = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workspaceId: wsId,
          name: "Cloned From GitHub JSON",
          database: "postgresql",
        }),
      });
      const diag2 = (await diag2Res.json()) as { diagramId: string };

      await fetch(`${baseUrl}/api/v1/diagrams/${diag2.diagramId}/github`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          repoOwner: "org",
          repoName: "schemas",
          branch: "main",
          filePath: "schemas/billing-core/schema.drawdb.json",
          formats: ["json", "sql"],
        }),
      });

      const pull2Res = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag2.diagramId}/github/pull`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ mode: "replace" }),
        },
      );
      assert.equal(pull2Res.status, 200);
      const pull2 = (await pull2Res.json()) as { format: string; tableCount: number };
      assert.equal(pull2.format, "json");
      assert.equal(pull2.tableCount, 2);

      const loaded2 = (await (
        await fetch(`${baseUrl}/api/v1/diagrams/${diag2.diagramId}`, {
          headers: { Cookie: cookie },
        })
      ).json()) as {
        tables: Array<{ name: string; x: number; y: number; color: string }>;
        areas: Array<{ name: string }>;
        notes: Array<{ title: string }>;
      };
      const acc = loaded2.tables.find((t) => t.name === "accounts");
      assert.equal(acc?.x, 120);
      assert.equal(acc?.y, 240);
      assert.equal(acc?.color, "#0f766e");
      assert.equal(loaded2.areas[0]?.name, "Billing Domain");
      assert.equal(loaded2.notes[0]?.title, "PCI Scope");

      // 9. Verify REST POST /diagrams/:id/import works for SQL
      const importSqlRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag2.diagramId}/import`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({
            format: "sql",
            sourceCode:
              "CREATE TABLE audit_logs (id SERIAL PRIMARY KEY, action VARCHAR(100) NOT NULL);",
            mode: "replace",
          }),
        },
      );
      assert.equal(importSqlRes.status, 200);
      const importedDiag = (await importSqlRes.json()) as {
        tables: Array<{ name: string }>;
      };
      assert.equal(importedDiag.tables.length, 1);
      assert.equal(importedDiag.tables[0]?.name, "audit_logs");
    } finally {
      await server.close();
      await mockGh.close();
    }
  });
});
