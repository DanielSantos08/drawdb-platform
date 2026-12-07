import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WebSocket } from "ws";
import { createPlatformServer } from "../src/appServer.js";
import { SqliteAiRepository } from "../src/infrastructure/persistence/SqliteAiRepository.js";
import {
  openSqliteConnection,
  runInTransaction,
} from "../src/infrastructure/persistence/sqliteDatabase.js";
import { assertSafeOutboundUrl } from "../src/infrastructure/security/urlSecurity.js";

describe("Security Hardening (CSWSH, SSRF) & SQLite SAVEPOINT / Pruning", () => {
  it("blocks cloud metadata SSRF, non-HTTP protocols, and embedded credentials while allowing Ollama localhost", () => {
    assert.throws(
      () => assertSafeOutboundUrl("http://169.254.169.254/latest/meta-data/"),
      /restricted for security/i,
    );
    assert.throws(
      () => assertSafeOutboundUrl("http://metadata.google.internal/computeMetadata/v1/"),
      /restricted for security/i,
    );
    assert.throws(
      () => assertSafeOutboundUrl("file:///etc/passwd"),
      /only http:\/\/ and https:\/\//i,
    );
    assert.throws(
      () => assertSafeOutboundUrl("https://user:secret@api.github.com"),
      /embedded credentials/i,
    );

    assert.equal(
      assertSafeOutboundUrl("https://api.openai.com/v1/"),
      "https://api.openai.com/v1",
    );
    assert.equal(
      assertSafeOutboundUrl("http://localhost:11434/v1"),
      "http://localhost:11434/v1",
    );
  });

  it("rejects Cross-Site WebSocket Hijacking (CSWSH) with mismatched Origin header and allows same-origin", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: false,
    });

    try {
      const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

      // 1. Evil cross-site Origin must be rejected with HTTP 403
      const rejectedStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(wsUrl, {
          headers: { Origin: "https://evil.attacker.example" },
        });
        ws.once("unexpected-response", (_req, res) => {
          resolve(res.statusCode ?? 0);
          ws.terminate();
        });
        ws.once("open", () => {
          ws.close();
          reject(new Error("Cross-origin WebSocket should have been rejected"));
        });
        ws.once("error", () => {
          // Expected when handshake is rejected
        });
      });
      assert.equal(rejectedStatus, 403);

      // 2. Same-origin WebSocket must connect cleanly
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl, {
          headers: { Origin: `http://127.0.0.1:${server.port}` },
        });
        ws.once("open", () => {
          ws.close();
          resolve();
        });
        ws.once("error", (err) => reject(err));
      });
    } finally {
      await server.close();
    }
  });

  it("supports nested runInTransaction via SQLite SAVEPOINT with partial rollback", () => {
    const db = openSqliteConnection({ databasePath: ":memory:" });
    try {
      db.exec("CREATE TABLE tx_probe (id INTEGER PRIMARY KEY, label TEXT)");

      runInTransaction(db, () => {
        db.prepare("INSERT INTO tx_probe (id, label) VALUES (?, ?)").run(
          1,
          "outer-kept",
        );

        // Inner transaction throws -> must roll back ONLY id=2 via SAVEPOINT
        assert.throws(() => {
          runInTransaction(db, () => {
            db.prepare("INSERT INTO tx_probe (id, label) VALUES (?, ?)").run(
              2,
              "inner-rolled-back",
            );
            throw new Error("Simulated inner failure");
          });
        }, /Simulated inner failure/);

        // Inner transaction succeeds -> kept
        runInTransaction(db, () => {
          db.prepare("INSERT INTO tx_probe (id, label) VALUES (?, ?)").run(
            3,
            "inner-committed",
          );
        });
      });

      const rows = db
        .prepare("SELECT id, label FROM tx_probe ORDER BY id ASC")
        .all() as Array<{ id: number; label: string }>;
      assert.deepEqual(
        rows.map((r) => r.id),
        [1, 3],
      );
    } finally {
      db.close();
    }
  });

  it("prunes AI chat messages to 300 per diagram and returns the most recent N in chronological order", () => {
    const db = openSqliteConnection({ databasePath: ":memory:" });
    try {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO diagrams (id, name, database_dialect, document_json, created_at, updated_at)
         VALUES ('diag-1', 'Test', 'postgresql', '{}', ?, ?)`,
      ).run(now, now);

      const aiRepo = new SqliteAiRepository(db);
      for (let i = 1; i <= 305; i += 1) {
        aiRepo.appendMessage({
          id: `msg-${i}`,
          diagramId: "diag-1",
          userId: null,
          role: i % 2 === 1 ? "user" : "assistant",
          content: `Message #${i}`,
        });
      }

      const countRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM diagram_ai_messages WHERE diagram_id = 'diag-1'")
        .get() as { cnt: number };
      assert.equal(countRow.cnt, 300);

      const recent = aiRepo.listMessages("diag-1", 5);
      assert.equal(recent.length, 5);
      assert.equal(recent[0]!.content, "Message #301");
      assert.equal(recent[4]!.content, "Message #305");
    } finally {
      db.close();
    }
  });
});
