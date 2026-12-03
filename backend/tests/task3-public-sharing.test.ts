import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

function waitWsMsg(
  ws: WebSocket,
  predicate: (m: Record<string, unknown>) => boolean,
  timeoutMs = 3000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error("WS wait timeout"));
    }, timeoutMs);
    const handler = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(msg);
      }
    };
    ws.on("message", handler);
  });
}

describe("Task 3 Validation Gate: Granular Public Sharing (Disabled / View-Only / Public-Edit, Token Rotation & Expiry)", () => {
  it("enforces share link permissions across REST and WebSocket, including rotation, revocation, and expiration", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // Register Owner & Outsider
      const ownerReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "owner@share.io",
          username: "share_owner",
          password: "SuperSecretPassword!1",
          displayName: "Owner",
        }),
      });
      const ownerCookie = ownerReg.headers.get("set-cookie")!.split(";")[0]!;

      const outsiderReg = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "guest@other.io",
          username: "other_user",
          password: "SuperSecretPassword!2",
          displayName: "Logged Outsider",
        }),
      });
      const outsiderCookie = outsiderReg.headers.get("set-cookie")!.split(";")[0]!;

      // Create private diagram
      const diagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ name: "Public Demo ERD", database: "postgresql" }),
      });
      const diag = (await diagRes.json()) as { diagramId: string };

      // 1. Default disabled: anonymous & outsider denied (401 / 403)
      const anonDenied = await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}`);
      assert.equal(anonDenied.status, 401);

      const outsiderDenied = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}`,
        { headers: { Cookie: outsiderCookie } },
      );
      assert.equal(outsiderDenied.status, 403);

      // 2. Enable public_view link
      const enableViewRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ visibility: "public_view" }),
        },
      );
      assert.equal(enableViewRes.status, 200);
      const viewShare = (await enableViewRes.json()) as {
        enabled: boolean;
        visibility: string;
        shareToken: string;
      };
      assert.equal(viewShare.enabled, true);
      assert.equal(viewShare.visibility, "public_view");
      assert.ok(viewShare.shareToken.startsWith("ddb_shr_"));

      // Verify raw shareToken is NOT stored in plaintext in SQLite
      const rawRow = server.sqlite
        .prepare(`SELECT token_hash, token_encrypted FROM diagram_share_links WHERE diagram_id = ?`)
        .get(diag.diagramId) as { token_hash: string; token_encrypted: string };
      assert.equal(rawRow.token_hash.includes(viewShare.shareToken), false);
      assert.equal(rawRow.token_encrypted.includes(viewShare.shareToken), false);

      // Anonymous visitor with valid shareToken -> 200 OK with canWrite: false
      const anonViewGet = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${viewShare.shareToken}`,
      );
      assert.equal(anonViewGet.status, 200);
      const anonViewBody = (await anonViewGet.json()) as {
        canWrite: boolean;
        canDelete: boolean;
        myRole: string;
      };
      assert.equal(anonViewBody.canWrite, false);
      assert.equal(anonViewBody.canDelete, false);
      assert.equal(anonViewBody.myRole, "public_viewer");

      // Logged-in outsider ALSO works via shareToken (view-only)!
      const outsiderViewGet = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${viewShare.shareToken}`,
        { headers: { Cookie: outsiderCookie } },
      );
      assert.equal(outsiderViewGet.status, 200);

      // Anonymous public_view attempting PUT or WS delta -> 403 FORBIDDEN
      const anonViewPut = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${viewShare.shareToken}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Vandalized", tables: [] }),
        },
      );
      assert.equal(anonViewPut.status, 403);

      const anonWs = new WebSocket(`${wsUrl}?shareToken=${viewShare.shareToken}`);
      await new Promise<void>((r) => anonWs.once("open", () => r()));
      const welcomeP = waitWsMsg(anonWs, (m) => m.type === "room.welcome");
      anonWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId: diag.diagramId,
          clientId: "anon-viewer",
          name: "Visitor",
        }),
      );
      const welcome = await welcomeP;
      assert.equal(welcome.canWrite, false);

      const errP = waitWsMsg(anonWs, (m) => m.type === "collab.error");
      anonWs.send(
        JSON.stringify({
          type: "collab.delta",
          delta: {
            target: "sqlHeader",
            action: "update",
            entityId: "sqlHeader",
            data: ["-- nope"],
          },
        }),
      );
      assert.equal((await errP).code, "FORBIDDEN");
      anonWs.close();

      // 3. Upgrade link to public_edit -> anonymous can edit via PUT & WS, CANNOT DELETE diagram or manage share!
      const enableEditRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ visibility: "public_edit" }),
        },
      );
      const editShare = (await enableEditRes.json()) as { shareToken: string };
      // Same token preserved unless rotateToken: true
      assert.equal(editShare.shareToken, viewShare.shareToken);

      const anonEditPut = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${editShare.shareToken}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Public Demo ERD Edited",
            database: "postgresql",
            tables: [],
          }),
        },
      );
      assert.equal(anonEditPut.status, 200);

      // Even public_edit CANNOT delete the diagram!
      const anonDeleteAttempt = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${editShare.shareToken}`,
        { method: "DELETE" },
      );
      assert.equal(anonDeleteAttempt.status, 403);

      // 4. Token rotation immediately invalidates old token while new token succeeds
      const rotateRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: ownerCookie },
          body: JSON.stringify({ visibility: "public_view", rotateToken: true }),
        },
      );
      const rotated = (await rotateRes.json()) as { shareToken: string };
      assert.notEqual(rotated.shareToken, editShare.shareToken);

      const oldTokenAccess = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${editShare.shareToken}`,
      );
      assert.equal(oldTokenAccess.status, 401);

      const newTokenAccess = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${rotated.shareToken}`,
      );
      assert.equal(newTokenAccess.status, 200);

      // 5. Expired share link is automatically denied
      const pastIso = new Date(Date.now() - 60_000).toISOString();
      await fetch(`${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({
          visibility: "public_view",
          expiresAt: pastIso,
        }),
      });
      const expiredAccess = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}?shareToken=${rotated.shareToken}`,
      );
      assert.equal(expiredAccess.status, 401);

      // 6. Revoke share cleanly
      const revokeRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diag.diagramId}/share`,
        { method: "DELETE", headers: { Cookie: ownerCookie } },
      );
      assert.equal(revokeRes.status, 204);
    } finally {
      await server.close();
    }
  });
});
