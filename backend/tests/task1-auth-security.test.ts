import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPlatformServer } from "../src/appServer.js";
import { SecretVault } from "../src/infrastructure/security/SecretVault.js";

describe("Task 1 Validation Gate: Cryptographic IAM, HttpOnly Sessions, Personal API Keys & SecretVault", () => {
  it("encrypts secrets with AES-256-GCM and detects tampered ciphertexts", () => {
    const vault = new SecretVault({ masterKey: "super-secret-master-key-for-tests" });
    const plain = "ghp_ExampleGitHubFineGrainedPatSecret998877";
    const encrypted = vault.encrypt(plain);

    assert.ok(encrypted.startsWith("v1:"));
    assert.equal(encrypted.includes(plain), false);
    assert.equal(vault.decrypt(encrypted), plain);

    // Flipping a byte in ciphertext must fail GCM authentication tag check
    const parts = encrypted.split(":");
    const corrupted = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA${parts[3]!.slice(4)}`;
    assert.throws(() => vault.decrypt(corrupted));
  });

  it("enforces AUTH_REQUIRED=true, bootstrap instance_owner, HttpOnly cookies, hashed DB storage, and logout invalidation", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: true,
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      // 1. Unauthenticated access to protected endpoints must return 401
      const unauthList = await fetch(`${baseUrl}/api/v1/diagrams`);
      assert.equal(unauthList.status, 401);

      const unauthMcp = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });
      assert.equal(unauthMcp.status, 401);

      // 2. Register first user -> becomes instance_owner & sets HttpOnly cookie
      const rawPassword = "CorrectHorseBatteryStaple!99";
      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "founder@acme.io",
          username: "founder",
          password: rawPassword,
          displayName: "Ada Lovelace",
        }),
      });
      assert.equal(regRes.status, 201);
      const setCookie = regRes.headers.get("set-cookie") ?? "";
      assert.match(setCookie, /ddb_session=ddb_sess_/);
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /SameSite=Lax/);

      const cookiePair = setCookie.split(";")[0]!;
      const regBody = (await regRes.json()) as {
        user: { id: string; instanceRole: string; displayName: string };
        sessionToken: string;
      };
      assert.equal(regBody.user.instanceRole, "instance_owner");

      // Second registered user must be regular 'member'
      const reg2Res = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "dev@acme.io",
          username: "dev2",
          password: "AnotherStrongPassword!22",
        }),
      });
      assert.equal(reg2Res.status, 201);
      const reg2Body = (await reg2Res.json()) as {
        user: { instanceRole: string };
      };
      assert.equal(reg2Body.user.instanceRole, "member");

      // 3. Direct SQLite inspection: verify NO plaintext password or raw session token in DB
      const rawUserRow = server.sqlite
        .prepare(`SELECT password_hash FROM users WHERE id = ?`)
        .get(regBody.user.id) as { password_hash: string };
      assert.ok(rawUserRow.password_hash.startsWith("scrypt$16384$8$1$"));
      assert.equal(rawUserRow.password_hash.includes(rawPassword), false);

      const rawSessionRow = server.sqlite
        .prepare(`SELECT token_hash FROM auth_sessions WHERE user_id = ?`)
        .get(regBody.user.id) as { token_hash: string };
      assert.equal(rawSessionRow.token_hash.includes(regBody.sessionToken), false);
      assert.equal(rawSessionRow.token_hash.length, 64); // SHA-256 hex

      // 4. Cookie-authenticated /auth/me & diagram creation (ignoring spoofed X-Client-Name!)
      const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as {
        authenticated: boolean;
        user: { displayName: string };
      };
      assert.equal(meBody.authenticated, true);
      assert.equal(meBody.user.displayName, "Ada Lovelace");

      const createDiagRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookiePair,
          "X-Client-Name": "EvilSpooferName",
        },
        body: JSON.stringify({ name: "Core Ledger", database: "postgresql" }),
      });
      assert.equal(createDiagRes.status, 201);
      const createdDiag = (await createDiagRes.json()) as {
        diagramId: string;
        owner: { username: string };
      };
      // Must record verified user Ada Lovelace, NOT spoofed header!
      assert.equal(createdDiag.owner.username, "Ada Lovelace");

      // 5. Mint read-only AND read-write personal API keys (ddb_live_...)
      const readKeyRes = await fetch(`${baseUrl}/api/v1/api-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookiePair },
        body: JSON.stringify({
          name: "Read-Only MCP Key",
          scopes: ["schema:read"],
        }),
      });
      assert.equal(readKeyRes.status, 201);
      const readKeyPayload = (await readKeyRes.json()) as {
        key: string;
        apiKey: { id: string; keyPrefix: string };
      };
      assert.ok(readKeyPayload.key.startsWith("ddb_live_"));

      // Verify raw API key is NEVER stored in SQLite
      const storedKeyRow = server.sqlite
        .prepare(`SELECT key_hash FROM api_keys WHERE id = ?`)
        .get(readKeyPayload.apiKey.id) as { key_hash: string };
      assert.equal(storedKeyRow.key_hash.includes(readKeyPayload.key), false);

      // Read-only key succeeds on GET /diagrams, fails with 403 on POST /diagrams
      const apiReadList = await fetch(`${baseUrl}/api/v1/diagrams`, {
        headers: { "X-API-Key": readKeyPayload.key },
      });
      assert.equal(apiReadList.status, 200);

      const apiForbiddenWrite = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": readKeyPayload.key,
        },
        body: JSON.stringify({ name: "Blocked Write" }),
      });
      assert.equal(apiForbiddenWrite.status, 403);

      // Read-only key over real MCP HTTP protocol: list_diagrams works, create_table returns isError=true
      const roMcpTransport = new StreamableHTTPClientTransport(
        new URL(`${baseUrl}/mcp`),
        {
          requestInit: {
            headers: { Authorization: `Bearer ${readKeyPayload.key}` },
          },
        },
      );
      const roMcpClient = new Client({ name: "ro-agent", version: "1.0.0" });
      await roMcpClient.connect(roMcpTransport);

      const mcpList = await roMcpClient.callTool({
        name: "list_diagrams",
        arguments: {},
      });
      assert.equal(Boolean(mcpList.isError), false);

      const mcpDeniedWrite = await roMcpClient.callTool({
        name: "create_table",
        arguments: { diagramId: createdDiag.diagramId, name: "hacked_table" },
      });
      assert.equal(mcpDeniedWrite.isError, true);
      await roMcpClient.close();

      // Revoking the API key immediately blocks subsequent requests (401)
      const revokeRes = await fetch(
        `${baseUrl}/api/v1/api-keys/${readKeyPayload.apiKey.id}`,
        {
          method: "DELETE",
          headers: { Cookie: cookiePair },
        },
      );
      assert.equal(revokeRes.status, 204);

      const afterRevoke = await fetch(`${baseUrl}/api/v1/diagrams`, {
        headers: { "X-API-Key": readKeyPayload.key },
      });
      assert.equal(afterRevoke.status, 401);

      // 6. Logout immediately invalidates session cookie
      const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
        method: "POST",
        headers: { Cookie: cookiePair },
      });
      assert.equal(logoutRes.status, 204);

      const afterLogout = await fetch(`${baseUrl}/api/v1/diagrams`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(afterLogout.status, 401);
    } finally {
      await server.close();
    }
  });
});
