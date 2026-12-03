import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPlatformServer } from "../src/appServer.js";

function extractCookie(res: Response): string {
  const raw = res.headers.get("set-cookie");
  assert.ok(raw, "Expected Set-Cookie header");
  return raw.split(";")[0]!;
}

describe("Gate 3.1 Validation: Security Hardening, Sessions, Preferences, Stars, Move & Invites", () => {
  it("enforces ALLOW_PUBLIC_SIGNUP=false, CSRF Origin checks, browser cookie-only mode, session revocation on password change, preferences, stars, duplicate/move, and workspace invites", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
      allowPublicSignup: false,
    });

    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      // 1. /auth/config before bootstrap
      const cfgBefore = (await (
        await fetch(`${baseUrl}/api/v1/auth/config`)
      ).json()) as {
        authRequired: boolean;
        allowPublicSignup: boolean;
        hasAnyUser: boolean;
      };
      assert.equal(cfgBefore.authRequired, true);
      assert.equal(cfgBefore.allowPublicSignup, false);
      assert.equal(cfgBefore.hasAnyUser, false);

      // 2. First bootstrap user can still register even with ALLOW_PUBLIC_SIGNUP=false.
      // With X-Requested-With: drawdb-ui, sessionToken MUST NOT leak into JSON!
      const ownerRegRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "drawdb-ui",
          "User-Agent": "DeviceA-Browser",
        },
        body: JSON.stringify({
          email: "owner@corp.local",
          username: "corp_owner",
          password: "StrongPassword1!",
          displayName: "Corp Owner",
        }),
      });
      assert.equal(ownerRegRes.status, 201);
      const ownerCookie1 = extractCookie(ownerRegRes);
      const ownerRegBody = (await ownerRegRes.json()) as Record<string, unknown>;
      assert.equal("sessionToken" in ownerRegBody, false);

      // 3. Second uninvited signup MUST be blocked with 403
      const blockedSignup = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "stranger@evil.com",
          username: "stranger",
          password: "StrongPassword1!",
        }),
      });
      assert.equal(blockedSignup.status, 403);

      // 4. CSRF Origin check MUST reject mismatched Origin when using session cookie
      const csrfBlocked = await fetch(`${baseUrl}/api/v1/workspaces`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: ownerCookie1,
          Origin: "https://evil-attacker.example",
        },
        body: JSON.stringify({ name: "Hijacked Team" }),
      });
      assert.equal(csrfBlocked.status, 403);
      const csrfBody = (await csrfBlocked.json()) as { code: string };
      assert.equal(csrfBody.code, "CSRF_ORIGIN_MISMATCH");

      // 5. Same-origin mutation succeeds & second login creates 2nd active session
      const login2Res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "drawdb-ui",
          "User-Agent": "DeviceB-Mobile",
        },
        body: JSON.stringify({
          identifier: "corp_owner",
          password: "StrongPassword1!",
        }),
      });
      assert.equal(login2Res.status, 200);
      const ownerCookie2 = extractCookie(login2Res);
      const login2Body = (await login2Res.json()) as Record<string, unknown>;
      assert.equal("sessionToken" in login2Body, false);

      const sessionsRes = await fetch(`${baseUrl}/api/v1/auth/sessions`, {
        headers: { Cookie: ownerCookie1 },
      });
      assert.equal(sessionsRes.status, 200);
      const sessionsData = (await sessionsRes.json()) as {
        items: Array<{ id: string; userAgent: string; isCurrent: boolean }>;
      };
      assert.equal(sessionsData.items.length, 2);
      assert.equal(sessionsData.items.filter((s) => s.isCurrent).length, 1);

      // 6. Password change automatically revokes OTHER devices while keeping current session alive!
      const pwRes = await fetch(`${baseUrl}/api/v1/auth/profile`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: ownerCookie1,
        },
        body: JSON.stringify({
          currentPassword: "StrongPassword1!",
          newPassword: "NewStrongPassword2!",
        }),
      });
      assert.equal(pwRes.status, 200);

      // DeviceB session (ownerCookie2) must now be rejected (unauthenticated)
      const me2 = (await (
        await fetch(`${baseUrl}/api/v1/auth/me`, {
          headers: { Cookie: ownerCookie2 },
        })
      ).json()) as { authenticated: boolean };
      assert.equal(me2.authenticated, false);

      // DeviceA session (ownerCookie1) remains authenticated!
      const me1 = (await (
        await fetch(`${baseUrl}/api/v1/auth/me`, {
          headers: { Cookie: ownerCookie1 },
        })
      ).json()) as { authenticated: boolean };
      assert.equal(me1.authenticated, true);

      // 7. Synced user preferences merge & persist cleanly
      const prefRes = await fetch(`${baseUrl}/api/v1/auth/preferences`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: ownerCookie1,
        },
        body: JSON.stringify({
          theme: "dark",
          language: "pt-BR",
          defaultDatabase: "postgresql",
          editor: { snapToGrid: true },
        }),
      });
      assert.equal(prefRes.status, 200);
      const prefBody = (await prefRes.json()) as {
        preferences: {
          theme: string;
          language: string;
          defaultDatabase: string;
          editor: { snapToGrid: boolean };
        };
      };
      assert.equal(prefBody.preferences.theme, "dark");
      assert.equal(prefBody.preferences.editor.snapToGrid, true);

      // 8. Create team workspace + invite link -> invited user can register even with ALLOW_PUBLIC_SIGNUP=false!
      const teamRes = await fetch(`${baseUrl}/api/v1/workspaces`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: ownerCookie1,
        },
        body: JSON.stringify({ name: "Core Platform" }),
      });
      assert.equal(teamRes.status, 201);
      const { workspace: teamWs } = (await teamRes.json()) as {
        workspace: { id: string; name: string };
      };

      const invRes = await fetch(
        `${baseUrl}/api/v1/workspaces/${teamWs.id}/invites`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: ownerCookie1,
          },
          body: JSON.stringify({ email: "dev@corp.local", role: "editor" }),
        },
      );
      assert.equal(invRes.status, 201);
      const { token: invToken } = (await invRes.json()) as { token: string };
      assert.ok(invToken.startsWith("ddb_inv_"));

      // Public preview of invite token
      const previewRes = await fetch(`${baseUrl}/api/v1/invites/${invToken}`);
      assert.equal(previewRes.status, 200);
      const preview = (await previewRes.json()) as {
        invite: { workspaceName: string; role: string };
      };
      assert.equal(preview.invite.workspaceName, "Core Platform");
      assert.equal(preview.invite.role, "editor");

      // Register invited user -> succeeds and joins Core Platform as editor
      const devRegRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "drawdb-ui",
        },
        body: JSON.stringify({
          email: "dev@corp.local",
          username: "dev_member",
          password: "DevPassword123!",
          displayName: "Dev Member",
          inviteToken: invToken,
        }),
      });
      assert.equal(devRegRes.status, 201);
      const devCookie = extractCookie(devRegRes);

      // Re-using the same one-time invite MUST fail
      const reuseRes = await fetch(`${baseUrl}/api/v1/invites/${invToken}`);
      assert.equal(reuseRes.status, 409);

      // 9. Create diagram with description -> Star (per-user) -> Duplicate -> Move to team workspace -> Filter
      const dRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: ownerCookie1,
        },
        body: JSON.stringify({
          name: "Billing Schema",
          description: "Invoices and payments tables",
          database: "postgresql",
        }),
      });
      assert.equal(dRes.status, 201);
      const d1 = (await dRes.json()) as {
        diagramId: string;
        description: string;
        latestVersion: number;
      };
      assert.equal(d1.description, "Invoices and payments tables");
      assert.equal(d1.latestVersion, 0);

      // Star diagram as Owner
      const starRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${d1.diagramId}/star`,
        { method: "PUT", headers: { Cookie: ownerCookie1 } },
      );
      assert.equal(starRes.status, 204);

      // Move diagram to Core Platform team workspace
      const moveRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${d1.diagramId}/meta`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Cookie: ownerCookie1,
          },
          body: JSON.stringify({
            name: "Billing Core",
            description: "Moved to team",
            workspaceId: teamWs.id,
          }),
        },
      );
      assert.equal(moveRes.status, 200);

      // Owner sees isStarred=true; Dev sees the team diagram with isStarred=false!
      const ownerStarredList = (await (
        await fetch(
          `${baseUrl}/api/v1/diagrams?workspaceId=${teamWs.id}&starred=true&search=billing`,
          { headers: { Cookie: ownerCookie1 } },
        )
      ).json()) as { items: Array<{ diagramId: string; isStarred: boolean }> };
      assert.equal(ownerStarredList.items.length, 1);
      assert.equal(ownerStarredList.items[0]!.isStarred, true);

      const devList = (await (
        await fetch(`${baseUrl}/api/v1/diagrams?workspaceId=${teamWs.id}`, {
          headers: { Cookie: devCookie },
        })
      ).json()) as { items: Array<{ diagramId: string; isStarred: boolean }> };
      assert.equal(devList.items.length, 1);
      assert.equal(devList.items[0]!.isStarred, false);

      // Duplicate diagram as Dev inside team workspace
      const dupRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${d1.diagramId}/duplicate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: devCookie,
          },
          body: JSON.stringify({ name: "Billing Sandbox" }),
        },
      );
      assert.equal(dupRes.status, 201);
      const dup = (await dupRes.json()) as {
        diagramId: string;
        name: string;
        workspaceId: string;
      };
      assert.notEqual(dup.diagramId, d1.diagramId);
      assert.equal(dup.name, "Billing Sandbox");
      assert.equal(dup.workspaceId, teamWs.id);

      // 8. Invalid invite token returns semantic NOT_FOUND (never DIAGRAM_NOT_FOUND)
      const invalidInvRes = await fetch(
        `${baseUrl}/api/v1/invites/ddb_inv_nonexistent_token_123`,
      );
      assert.equal(invalidInvRes.status, 404);
      const invalidInvBody = (await invalidInvRes.json()) as {
        code: string;
        error: string;
      };
      assert.equal(invalidInvBody.code, "NOT_FOUND");
      assert.match(invalidInvBody.error, /invite link/i);
    } finally {
      await server.close();
    }
  });
});
