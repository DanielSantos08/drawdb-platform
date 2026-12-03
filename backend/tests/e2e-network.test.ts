import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

function waitForWsMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 4000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for matching WS message after ${timeoutMs}ms`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (predicate(parsed)) {
        cleanup();
        resolve(parsed);
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.off("message", onMessage);
    };

    ws.on("message", onMessage);
  });
}

describe("Unified Server E2E: HTTP API + Live Multi-Peer WebSocket + Streamable HTTP MCP", () => {
  it("synchronizes human WebSocket peers and live AI MCP HTTP mutations in real time", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: false,
    });

    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // 1. Health check
      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { status: string };
      assert.equal(health.status, "ok");

      // 2. Create diagram via REST API
      const createRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Id": "alice-id",
          "X-Client-Name": "Alice",
        },
        body: JSON.stringify({
          name: "Realtime Platform E2E",
          database: "postgresql",
        }),
      });
      assert.equal(createRes.status, 201);
      const diagram = (await createRes.json()) as { diagramId: string; revision: number };
      const diagramId = diagram.diagramId;

      // 3. Connect Alice & Bob via WebSocket to the same diagram room
      const aliceWs = new WebSocket(wsUrl);
      const bobWs = new WebSocket(wsUrl);

      await Promise.all([
        new Promise<void>((res) => aliceWs.once("open", () => res())),
        new Promise<void>((res) => bobWs.once("open", () => res())),
      ]);

      const aliceWelcomeP = waitForWsMessage(
        aliceWs,
        (m) => m.type === "room.welcome",
      );
      aliceWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId,
          clientId: "alice-id",
          name: "Alice",
          color: "#2563eb",
          knownRevision: 1,
        }),
      );
      await aliceWelcomeP;

      const bobWelcomeP = waitForWsMessage(bobWs, (m) => m.type === "room.welcome");
      const alicePresenceP = waitForWsMessage(
        aliceWs,
        (m) => m.type === "room.presence",
      );
      bobWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId,
          clientId: "bob-id",
          name: "Bob",
          color: "#059669",
          knownRevision: 0,
        }),
      );
      const [bobWelcome, alicePresence] = await Promise.all([
        bobWelcomeP,
        alicePresenceP,
      ]);

      assert.ok(bobWelcome.document);
      assert.equal((alicePresence.participants as unknown[]).length, 2);

      // 4. Alice moves cursor -> Bob receives peer.awareness
      const bobCursorP = waitForWsMessage(
        bobWs,
        (m) => m.type === "peer.awareness",
      );
      aliceWs.send(
        JSON.stringify({
          type: "collab.awareness",
          cursor: { x: 240, y: 180 },
        }),
      );
      const cursorMsg = await bobCursorP;
      assert.deepEqual(
        (cursorMsg.awareness as { cursor: { x: number; y: number } }).cursor,
        { x: 240, y: 180 },
      );

      // 5. Alice creates a table via fine-grained delta -> Bob receives diagram.delta
      const bobDeltaP = waitForWsMessage(bobWs, (m) => m.type === "diagram.delta");
      aliceWs.send(
        JSON.stringify({
          type: "collab.delta",
          delta: {
            target: "table",
            action: "create",
            entityId: "t_accounts",
            data: [
              {
                id: "t_accounts",
                name: "accounts",
                x: 80,
                y: 80,
                locked: false,
                color: "#175e7a",
                comment: "",
                indices: [],
                fields: [
                  {
                    id: "f_acc_id",
                    name: "id",
                    type: "UUID",
                    default: "",
                    check: "",
                    primary: true,
                    unique: true,
                    notNull: true,
                    increment: false,
                    comment: "",
                  },
                ],
              },
            ],
          },
        }),
      );
      const bobDelta = await bobDeltaP;
      assert.equal(bobDelta.revision, 2);

      // 6. Connect real MCP Client over Streamable HTTP (/mcp) and add a linked table!
      // Both Alice and Bob must receive the live snapshot broadcast over WebSocket!
      const mcpTransport = new StreamableHTTPClientTransport(
        new URL(`${baseUrl}/mcp`),
      );
      const mcpClient = new Client({
        name: "e2e-http-mcp-agent",
        version: "1.0.0",
      });
      await mcpClient.connect(mcpTransport);

      const aliceMcpSnapshotP = waitForWsMessage(
        aliceWs,
        (m) => m.type === "diagram.snapshot" && m.source === "mcp",
      );
      const bobMcpSnapshotP = waitForWsMessage(
        bobWs,
        (m) => m.type === "diagram.snapshot" && m.source === "mcp",
      );

      await mcpClient.callTool({
        name: "create_table",
        arguments: {
          diagramId,
          name: "ledger_entries",
          columns: [
            { name: "id", type: "UUID", primary: true, notNull: true },
            { name: "account_id", type: "UUID", notNull: true },
            { name: "amount_cents", type: "BIGINT", notNull: true },
          ],
        },
      });

      const [aliceSnap, bobSnap] = await Promise.all([
        aliceMcpSnapshotP,
        bobMcpSnapshotP,
      ]);

      assert.equal(
        (aliceSnap.document as { tables: unknown[] }).tables.length,
        2,
      );
      assert.equal(
        (bobSnap.document as { tables: unknown[] }).tables.length,
        2,
      );

      await mcpClient.close();
      aliceWs.close();
      bobWs.close();
    } finally {
      await server.close();
    }
  });
});
