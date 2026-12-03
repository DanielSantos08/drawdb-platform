import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
      reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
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

describe("Manual Versions vs. Automatic Changes Lifecycle", () => {
  it("starts diagrams with latestVersion=0, keeps auto-saves in Changes, bumps latestVersion only on manual versions, broadcasts over WS, and logs human-readable summaries", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: false,
    });

    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // 1. New diagram MUST start with latestVersion === 0
      const createRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Versioning Spec",
          database: "postgresql",
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        diagramId: string;
        latestVersion: number;
      };
      assert.equal(created.latestVersion, 0);

      // Verify Versions list is empty while Changes has the initial creation entry
      const initialVers = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams/${created.diagramId}/revisions?kind=version`,
        )
      ).json()) as { items: unknown[] };
      assert.equal(initialVers.items.length, 0);

      const initialChanges = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams/${created.diagramId}/revisions?kind=change`,
        )
      ).json()) as { items: Array<{ summary: string }> };
      assert.equal(initialChanges.items.length, 1);

      // 2. Auto-save a table and relationship — latestVersion MUST remain 0!
      const saveRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${created.diagramId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Versioning Spec",
            database: "postgresql",
            tables: [
              {
                id: "t_users",
                name: "users",
                x: 100,
                y: 100,
                locked: false,
                color: "#2563eb",
                comment: "",
                indices: [],
                fields: [
                  {
                    id: "f_uid",
                    name: "id",
                    type: "INTEGER",
                    default: "",
                    check: "",
                    primary: true,
                    unique: true,
                    notNull: true,
                    increment: true,
                    comment: "",
                  },
                ],
              },
            ],
            references: [
              {
                id: "r_self",
                name: "fk_users_self",
                startTableId: "t_users",
                startFieldId: "f_uid",
                endTableId: "t_users",
                endFieldId: "f_uid",
                cardinality: "one_to_one",
                updateConstraint: "No action",
                deleteConstraint: "No action",
              },
            ],
          }),
        },
      );
      assert.equal(saveRes.status, 200);
      const saved = (await saveRes.json()) as { latestVersion: number };
      assert.equal(saved.latestVersion, 0);

      // 3. Connect WS peer — welcome reports latestVersion=0
      const ws = new WebSocket(wsUrl);
      await new Promise<void>((resolve) => ws.once("open", () => resolve()));
      const welcomeP = waitForWsMessage(ws, (m) => m.type === "room.welcome");
      ws.send(
        JSON.stringify({
          type: "room.join",
          diagramId: created.diagramId,
          clientId: "peer-1",
          name: "Peer One",
        }),
      );
      const welcome = await welcomeP;
      assert.equal(welcome.latestVersion, 0);

      // 4. Create manual version v1 -> MUST increment latestVersion to 1 & broadcast WS event!
      const versionBroadcastP = waitForWsMessage(
        ws,
        (m) => m.type === "diagram.version_created",
      );
      const v1Res = await fetch(
        `${baseUrl}/api/v1/diagrams/${created.diagramId}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ summary: "Initial Users Release" }),
        },
      );
      assert.equal(v1Res.status, 201);
      const v1Body = (await v1Res.json()) as {
        latestVersion: number;
        version: {
          revisionId: string;
          versionNumber: number;
          kind: string;
          summary: string;
        };
      };
      assert.equal(v1Body.latestVersion, 1);
      assert.equal(v1Body.version.versionNumber, 1);
      assert.equal(v1Body.version.kind, "version");
      assert.equal(v1Body.version.summary, "Initial Users Release");

      const wsVersionEvt = await versionBroadcastP;
      assert.equal(wsVersionEvt.versionNumber, 1);

      // 5. Continuous edits & route adjustments do NOT bump latestVersion and resolve readable names
      const reducedRoute = server.diagramService.applyDelta({
        diagramId: created.diagramId,
        delta: {
          target: "relationship",
          action: "update",
          entityId: "r_self",
          data: ["r_self", { waypoints: [{ x: 200, y: 120 }, { x: 200, y: 200 }] }],
        },
      });
      assert.equal(reducedRoute.latestVersion, 1);

      // Structural change creates a human-readable Change entry, still keeping latestVersion === 1
      server.diagramService.applyDelta({
        diagramId: created.diagramId,
        delta: {
          target: "table",
          action: "create",
          entityId: "t_orders",
          data: [
            {
              id: "t_orders",
              name: "orders",
              x: 400,
              y: 100,
              locked: false,
              color: "#16a34a",
              comment: "",
              indices: [],
              fields: [],
            },
          ],
        },
      });

      const versionsAfterEdits = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams/${created.diagramId}/revisions?kind=version`,
        )
      ).json()) as { items: Array<{ versionNumber: number }> };
      assert.equal(versionsAfterEdits.items.length, 1);
      assert.equal(versionsAfterEdits.items[0]!.versionNumber, 1);

      // 6. Restoring manual v1 restores 1 table without inflating manual version count
      const restoreRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${created.diagramId}/revisions/${v1Body.version.revisionId}/restore`,
        { method: "POST" },
      );
      assert.equal(restoreRes.status, 200);
      const restored = (await restoreRes.json()) as {
        latestVersion: number;
        tables: unknown[];
      };
      assert.equal(restored.latestVersion, 1);
      assert.equal(restored.tables.length, 1);

      // Rollback appears in Changes with clean label
      const changesAfterRestore = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams/${created.diagramId}/revisions?kind=change`,
        )
      ).json()) as { items: Array<{ summary: string; source: string }> };
      assert.equal(changesAfterRestore.items[0]!.source, "restore");
      assert.equal(changesAfterRestore.items[0]!.summary, "Restored version v1");

      ws.close();
    } finally {
      await server.close();
    }
  });
});
