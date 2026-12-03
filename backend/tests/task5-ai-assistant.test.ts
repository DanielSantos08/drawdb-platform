import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

function startMockOpenAiServer() {
  let receivedToolsByCall: number[] = [];

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: Array<{ role: string; content: string }>;
      tools?: unknown[];
    };

    if (req.headers.authorization !== "Bearer sk-mock-secret-llm-key-7777") {
      res.writeHead(401);
      res.end("Unauthorized");
      return;
    }

    receivedToolsByCall.push(body.tools?.length ?? 0);

    const lastMsg = body.messages[body.messages.length - 1]!;
    const systemMsg = body.messages[0]?.content ?? "";

    res.writeHead(200, { "Content-Type": "application/json" });

    // 1. importSqlWithAi path (DBML generation)
    if (systemMsg.includes("valid, clean DBML syntax only")) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  "```dbml\nTable invoices {\n  id uuid [pk]\n  amount integer [not null]\n}\n```",
              },
            },
          ],
        }),
      );
      return;
    }

    // 2. Second round after tool results -> final human-readable summary
    if (lastMsg.role === "tool") {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  "Created `categories` and `products` with a foreign key and auto-arranged the layout.",
              },
            },
          ],
        }),
      );
      return;
    }

    // 3. Read-only test: even if a rogue LLM tries to emit a tool call, backend RBAC must block it!
    if (lastMsg.content.includes("TRY_MUTATE_AS_VIEWER")) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: "",
                tool_calls: [
                  {
                    id: "rogue_call_1",
                    type: "function",
                    function: {
                      name: "create_table",
                      arguments: JSON.stringify({ name: "hacked_by_viewer" }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    // 4. First round for Owner/Editor: emit create_table x2 + create_relationship + auto_layout
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: {
                    name: "create_table",
                    arguments: JSON.stringify({
                      name: "categories",
                      columns: [
                        { name: "id", type: "UUID", primary: true, notNull: true },
                        { name: "name", type: "VARCHAR", size: 100, notNull: true },
                      ],
                    }),
                  },
                },
                {
                  id: "call_2",
                  type: "function",
                  function: {
                    name: "create_table",
                    arguments: JSON.stringify({
                      name: "products",
                      columns: [
                        { name: "id", type: "UUID", primary: true, notNull: true },
                        { name: "category_id", type: "UUID", notNull: true },
                        { name: "price_cents", type: "INTEGER", notNull: true },
                      ],
                    }),
                  },
                },
                {
                  id: "call_3",
                  type: "function",
                  function: {
                    name: "create_relationship",
                    arguments: {
                      fromTable: "products",
                      fromColumn: "category_id",
                      toTable: "categories",
                      toColumn: "id",
                      cardinality: "many_to_one",
                      onDelete: "Cascade",
                    }
                      ? JSON.stringify({
                          fromTable: "products",
                          fromColumn: "category_id",
                          toTable: "categories",
                          toColumn: "id",
                          cardinality: "many_to_one",
                          onDelete: "Cascade",
                        })
                      : "{}",
                  },
                },
                {
                  id: "call_4",
                  type: "function",
                  function: { name: "auto_layout", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
    );
  });

  return new Promise<{
    baseUrl: string;
    receivedToolsByCall: number[];
    close: () => Promise<void>;
  }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        receivedToolsByCall,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe("Task 5 Validation Gate: Embedded AI Architect (Encrypted Key, Tool-Calling Loop, Live WS Broadcast, RBAC & importSqlWithAi)", () => {
  it("encrypts LLM key, applies AI tool calls live to WebSocket peers, enforces viewer read-only guard, and supports importSqlWithAi", async () => {
    const mockLlm = await startMockOpenAiServer();
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      const ownerReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "ai_owner@acme.io",
          username: "ai_owner",
          password: "StrongPassword!11",
          displayName: "AI Owner",
        }),
      });
      const ownerCookie = ownerReg.headers.get("set-cookie")!.split(";")[0]!;

      const viewerReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "ai_viewer@acme.io",
          username: "ai_viewer",
          password: "StrongPassword!22",
          displayName: "AI Viewer",
        }),
      });
      const viewerCookie = viewerReg.headers.get("set-cookie")!.split(";")[0]!;

      const teamRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ name: "AI Squad" }),
      });
      const teamWs = (
        (await teamRes.json()) as { workspace: { id: string } }
      ).workspace;

      await fetch(`${baseUrl}/api/v1/workspaces/${teamWs.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ identifier: "ai_viewer", role: "viewer" }),
      });

      // 1. Configure AI provider as Owner -> verify AES-256-GCM encryption & no leak
      const rawKey = "sk-mock-secret-llm-key-7777";
      const cfgRes = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/ai-config`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({
            provider: "openai_compatible",
            baseUrl: mockLlm.baseUrl,
            model: "gpt-4o-mini",
            apiKey: rawKey,
          }),
        },
      );
      assert.equal(cfgRes.status, 200);
      const cfgView = (await cfgRes.json()) as {
        configured: boolean;
        keyHint: string;
      };
      assert.equal(cfgView.configured, true);
      assert.equal(cfgView.keyHint, "...7777");
      assert.equal(JSON.stringify(cfgView).includes(rawKey), false);

      const dbRow = server.sqlite
        .prepare(
          `SELECT api_key_encrypted FROM workspace_ai_configs WHERE workspace_id = ?`,
        )
        .get(teamWs.id) as { api_key_encrypted: string };
      assert.ok(dbRow.api_key_encrypted.startsWith("v1:"));
      assert.equal(dbRow.api_key_encrypted.includes(rawKey), false);

      // Viewer cannot alter workspace AI config (403)
      const viewerCfgAttempt = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/ai-config`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: viewerCookie },
          body: JSON.stringify({
            provider: "openai_compatible",
            model: "evil-model",
          }),
        },
      );
      assert.equal(viewerCfgAttempt.status, 403);

      // 2. Create diagram & subscribe WebSocket watcher
      const diagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({
          workspaceId: teamWs.id,
          name: "Catalog ERD",
          database: "postgresql",
        }),
      });
      const diag = (await diagRes.json()) as { diagramId: string };

      const ws = new WebSocket(wsUrl, { headers: { Cookie: viewerCookie } });
      await new Promise<void>((r) => ws.once("open", () => r()));
      ws.send(
        JSON.stringify({
          type: "room.join",
          diagramId: diag.diagramId,
          clientId: "viewer-watch",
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

      const receivedSnapshots: number[] = [];
      ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString("utf8"));
        if (m.type === "diagram.snapshot") {
          receivedSnapshots.push(m.document.tables.length);
        }
      });

      // 3. Owner chats with AI Architect -> triggers 4 tool calls & live WS updates!
      const chatRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/ai/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({
            message: "Create categories and products tables with a foreign key.",
          }),
        },
      );
      assert.equal(chatRes.status, 200);
      const chatData = (await chatRes.json()) as {
        readOnlyMode: boolean;
        assistantMessage: {
          content: string;
          toolCalls: Array<{ name: string; ok: boolean }>;
        };
      };
      assert.equal(chatData.readOnlyMode, false);
      assert.equal(chatData.assistantMessage.toolCalls.length, 4);
      assert.ok(chatData.assistantMessage.toolCalls.every((t) => t.ok));

      const afterDiag = await (
        await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}`, {
          headers: { Cookie: ownerCookie },
        })
      ).json();
      assert.equal(afterDiag.tables.length, 2);
      assert.equal(afterDiag.references.length, 1);
      assert.ok(receivedSnapshots.includes(2));

      // 4. Viewer chats with AI -> receives 0 write tools AND even rogue LLM tool call is blocked!
      const viewerChatRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/ai/chat`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: viewerCookie },
          body: JSON.stringify({ message: "TRY_MUTATE_AS_VIEWER" }),
        },
      );
      assert.equal(viewerChatRes.status, 200);
      const viewerChat = (await viewerChatRes.json()) as {
        readOnlyMode: boolean;
        assistantMessage: { toolCalls: Array<{ ok: boolean }> };
      };
      assert.equal(viewerChat.readOnlyMode, true);
      assert.equal(viewerChat.assistantMessage.toolCalls[0]?.ok, false);

      // Confirm table count remained strictly 2 (no rogue table added!)
      const checkAfterViewer = await (
        await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}`, {
          headers: { Cookie: ownerCookie },
        })
      ).json();
      assert.equal(checkAfterViewer.tables.length, 2);

      // 5. importSqlWithAi endpoint converts natural language / SQL to drawDB diagram payload
      const aiImportRes = await fetch(`${baseUrl}/api/v1/ai/import-sql`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({
          workspaceId: teamWs.id,
          input: "I need an invoices table with uuid id and integer amount",
          dialect: "postgresql",
        }),
      });
      assert.equal(aiImportRes.status, 200);
      const imported = (await aiImportRes.json()) as {
        tables: Array<{ name: string }>;
      };
      assert.equal(imported.tables[0]?.name, "invoices");

      ws.close();
    } finally {
      await server.close();
      await mockLlm.close();
    }
  });
});
