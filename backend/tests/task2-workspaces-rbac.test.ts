import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";

async function registerUser(
  baseUrl: string,
  username: string,
  displayName: string,
) {
  const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: `${username}@acme.io`,
      username,
      password: `StrongPass_${username}_99!`,
      displayName,
    }),
  });
  assert.equal(res.status, 201);
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  const body = (await res.json()) as {
    user: { id: string; username: string; displayName: string };
  };
  return { cookie, user: body.user };
}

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

describe("Task 2 Validation Gate: Workspaces, Teams, Multi-Tenant Isolation & Unified RBAC (REST + WS + MCP)", () => {
  it("enforces strict tenant isolation and Owner / Admin / Editor / Viewer rules across HTTP, WebSockets, and MCP", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    try {
      // 1. Register 5 actors: Owner, Admin, Editor, Viewer, and Outsider
      const owner = await registerUser(baseUrl, "alice_owner", "Alice Owner");
      const admin = await registerUser(baseUrl, "bob_admin", "Bob Admin");
      const editor = await registerUser(baseUrl, "carol_editor", "Carol Editor");
      const viewer = await registerUser(baseUrl, "dave_viewer", "Dave Viewer");
      const outsider = await registerUser(baseUrl, "eve_outsider", "Eve Outsider");

      // Every user automatically gets a Personal Workspace
      const ownerWsRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        headers: { Cookie: owner.cookie },
      });
      const ownerWsList = (await ownerWsRes.json()) as {
        items: Array<{ id: string; kind: string; myRole: string }>;
      };
      assert.equal(ownerWsList.items.length, 1);
      assert.equal(ownerWsList.items[0]?.kind, "personal");

      // 2. Owner creates a private diagram in Personal Workspace -> Outsider cannot see or read it!
      const privateDiagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({ name: "Alice Secret ERD", database: "postgresql" }),
      });
      assert.equal(privateDiagRes.status, 201);
      const privateDiag = (await privateDiagRes.json()) as { diagramId: string };

      const outsiderListRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        headers: { Cookie: outsider.cookie },
      });
      const outsiderList = (await outsiderListRes.json()) as { items: unknown[] };
      assert.equal(outsiderList.items.length, 0);

      const outsiderReadPrivate = await fetch(
        `${baseUrl}/api/v1/diagrams/${privateDiag.diagramId}`,
        { headers: { Cookie: outsider.cookie } },
      );
      assert.equal(outsiderReadPrivate.status, 403);

      // 3. Owner creates a Team Workspace and invites Admin, Editor, and Viewer
      const createTeamRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({ name: "Platform Engineering" }),
      });
      assert.equal(createTeamRes.status, 201);
      const teamWs = (
        (await createTeamRes.json()) as { workspace: { id: string } }
      ).workspace;

      for (const [member, role] of [
        [admin, "admin"],
        [editor, "editor"],
        [viewer, "viewer"],
      ] as const) {
        const invRes = await fetch(
          `${baseUrl}/api/v1/workspaces/${teamWs.id}/members`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: owner.cookie },
            body: JSON.stringify({ identifier: member.user.username, role }),
          },
        );
        assert.equal(invRes.status, 201);
      }

      // Admin cannot escalate themselves or others to 'owner'
      const illegalEscalation = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/members`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: admin.cookie },
          body: JSON.stringify({ identifier: editor.user.username, role: "owner" }),
        },
      );
      assert.equal(illegalEscalation.status, 403);

      // 4. Owner creates a Team Diagram -> check RBAC matrix across all roles!
      const teamDiagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: owner.cookie },
        body: JSON.stringify({
          workspaceId: teamWs.id,
          name: "Payments Schema",
          database: "postgresql",
        }),
      });
      assert.equal(teamDiagRes.status, 201);
      const teamDiag = (await teamDiagRes.json()) as { diagramId: string };

      // Viewer GET -> receives canWrite: false!
      const viewerGet = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}`,
        { headers: { Cookie: viewer.cookie } },
      );
      assert.equal(viewerGet.status, 200);
      const viewerPayload = (await viewerGet.json()) as {
        canWrite: boolean;
        canDelete: boolean;
        myRole: string;
      };
      assert.equal(viewerPayload.canWrite, false);
      assert.equal(viewerPayload.canDelete, false);
      assert.equal(viewerPayload.myRole, "viewer");

      // Viewer PUT -> 403 Forbidden!
      const viewerPut = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json", Cookie: viewer.cookie },
          body: JSON.stringify({ name: "Viewer Hacked Name", tables: [] }),
        },
      );
      assert.equal(viewerPut.status, 403);

      // Editor PUT -> 200 OK (and revision history records Carol Editor, NOT spoofed header!)
      const editorPut = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Cookie: editor.cookie,
            "X-Client-Name": "FakeSpoofedAuthor",
          },
          body: JSON.stringify({
            name: "Payments Schema v2",
            database: "postgresql",
            tables: [],
            summary: "Updated by Carol",
          }),
        },
      );
      assert.equal(editorPut.status, 200);

      const revsRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}/revisions`,
        { headers: { Cookie: viewer.cookie } },
      );
      const revs = (await revsRes.json()) as {
        items: Array<{ actor: { name: string } }>;
      };
      assert.equal(revs.items[0]?.actor.name, "Carol Editor");

      // Editor DELETE on Owner's diagram -> 403 Forbidden!
      const editorDeleteOwnerDiag = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}`,
        {
          method: "DELETE",
          headers: { Cookie: editor.cookie },
        },
      );
      assert.equal(editorDeleteOwnerDiag.status, 403);

      // 5. WebSocket RBAC enforcement: Viewer can watch, CANNOT send collab.delta; Outsider rejected!
      const viewerWs = new WebSocket(wsUrl, {
        headers: { Cookie: viewer.cookie },
      });
      const editorWs = new WebSocket(wsUrl, {
        headers: { Cookie: editor.cookie },
      });
      const outsiderWs = new WebSocket(wsUrl, {
        headers: { Cookie: outsider.cookie },
      });

      await Promise.all([
        new Promise<void>((r) => viewerWs.once("open", () => r())),
        new Promise<void>((r) => editorWs.once("open", () => r())),
        new Promise<void>((r) => outsiderWs.once("open", () => r())),
      ]);

      // Outsider trying to join team diagram -> FORBIDDEN error
      const outsiderErrP = waitWsMsg(outsiderWs, (m) => m.type === "collab.error");
      outsiderWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId: teamDiag.diagramId,
          clientId: "eve",
          name: "Eve",
        }),
      );
      const outsiderErr = await outsiderErrP;
      assert.equal(outsiderErr.code, "FORBIDDEN");

      // Viewer joins -> gets welcome with canWrite: false
      const viewerWelcomeP = waitWsMsg(viewerWs, (m) => m.type === "room.welcome");
      viewerWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId: teamDiag.diagramId,
          clientId: "dave",
          name: "Dave",
        }),
      );
      const viewerWelcome = await viewerWelcomeP;
      assert.equal(viewerWelcome.canWrite, false);

      // Viewer tries collab.delta -> rejected with FORBIDDEN!
      const viewerDeltaErrP = waitWsMsg(
        viewerWs,
        (m) => m.type === "collab.error",
      );
      viewerWs.send(
        JSON.stringify({
          type: "collab.delta",
          delta: {
            target: "sqlHeader",
            action: "update",
            entityId: "sqlHeader",
            data: ["-- unauthorized"],
          },
        }),
      );
      const viewerDeltaErr = await viewerDeltaErrP;
      assert.equal(viewerDeltaErr.code, "FORBIDDEN");

      // Editor joins -> sends collab.delta -> Viewer receives real-time diagram.delta!
      const editorWelcomeP = waitWsMsg(editorWs, (m) => m.type === "room.welcome");
      editorWs.send(
        JSON.stringify({
          type: "room.join",
          diagramId: teamDiag.diagramId,
          clientId: "carol",
          name: "Carol",
        }),
      );
      await editorWelcomeP;

      const viewerLiveDeltaP = waitWsMsg(
        viewerWs,
        (m) => m.type === "diagram.delta",
      );
      editorWs.send(
        JSON.stringify({
          type: "collab.delta",
          delta: {
            target: "sqlHeader",
            action: "update",
            entityId: "sqlHeader",
            data: ["-- authorized team header"],
          },
        }),
      );
      const viewerLiveDelta = await viewerLiveDeltaP;
      assert.equal(
        (viewerLiveDelta.actor as { name: string }).name,
        "Carol Editor",
      );

      viewerWs.close();
      editorWs.close();
      outsiderWs.close();

      // 6. MCP RBAC enforcement: Viewer's API key (even with schema:write scope!) can READ team diagram, CANNOT mutate it, and CANNOT read Alice's private diagram!
      const viewerKeyRes = await fetch(`${baseUrl}/api/v1/api-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: viewer.cookie },
        body: JSON.stringify({
          name: "Dave Full Key",
          scopes: ["schema:read", "schema:write"],
        }),
      });
      const viewerKey = ((await viewerKeyRes.json()) as { key: string }).key;

      const mcpTransport = new StreamableHTTPClientTransport(
        new URL(`${baseUrl}/mcp`),
        {
          requestInit: {
            headers: { Authorization: `Bearer ${viewerKey}` },
          },
        },
      );
      const mcpClient = new Client({ name: "dave-mcp", version: "1.0.0" });
      await mcpClient.connect(mcpTransport);

      const daveVisibleList = await mcpClient.callTool({
        name: "list_diagrams",
        arguments: {},
      });
      const daveDiagrams = JSON.parse(
        (daveVisibleList.content as Array<{ text: string }>)[0]!.text,
      ) as { count: number; diagrams: Array<{ diagramId: string }> };
      // Dave sees ONLY the 1 team diagram (NOT Alice's private personal diagram!)
      assert.equal(daveDiagrams.count, 1);
      assert.equal(daveDiagrams.diagrams[0]?.diagramId, teamDiag.diagramId);

      // Dave cannot inspect Alice's private diagram via MCP
      const daveSpyAttempt = await mcpClient.callTool({
        name: "get_diagram_overview",
        arguments: { diagramId: privateDiag.diagramId },
      });
      assert.equal(daveSpyAttempt.isError, true);

      // Dave CAN inspect the team diagram via MCP
      const daveReadTeam = await mcpClient.callTool({
        name: "get_diagram_overview",
        arguments: { diagramId: teamDiag.diagramId },
      });
      assert.equal(Boolean(daveReadTeam.isError), false);

      // Dave CANNOT create a table on the team diagram via MCP because his workspace role is 'viewer'!
      const daveWriteTeam = await mcpClient.callTool({
        name: "create_table",
        arguments: { diagramId: teamDiag.diagramId, name: "forbidden_tbl" },
      });
      assert.equal(daveWriteTeam.isError, true);
      await mcpClient.close();

      // 7. Admin CAN delete Owner's diagram inside the Team Workspace!
      const adminDelete = await fetch(
        `${baseUrl}/api/v1/diagrams/${teamDiag.diagramId}`,
        {
          method: "DELETE",
          headers: { Cookie: admin.cookie },
        },
      );
      assert.equal(adminDelete.status, 204);
    } finally {
      await server.close();
    }
  });
});
