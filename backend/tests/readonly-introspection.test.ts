import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { getRelationshipFieldPairs } from "../src/domain/entities/diagram.js";
import { SqliteReadOnlyIntrospector } from "../src/infrastructure/introspection/SqliteReadOnlyIntrospector.js";

describe("Read-Only Live SQLite Introspector", () => {
  it("introspects composite PKs, composite FKs, STRICT/WITHOUT ROWID options, and indexes from a real SQLite file", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "drawdb-introspect-"));
    const dbPath = path.join(tmpDir, "sample.sqlite");

    const seed = new DatabaseSync(dbPath);
    try {
      seed.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE "tenant_users" (
          "tenant_id" INTEGER NOT NULL,
          "user_id" INTEGER NOT NULL,
          "email" TEXT NOT NULL UNIQUE,
          PRIMARY KEY ("tenant_id", "user_id")
        ) WITHOUT ROWID, STRICT;

        CREATE TABLE "orders" (
          "id" INTEGER PRIMARY KEY AUTOINCREMENT,
          "tenant_id" INTEGER NOT NULL,
          "user_id" INTEGER NOT NULL,
          "amount_cents" INTEGER NOT NULL,
          FOREIGN KEY ("tenant_id", "user_id")
            REFERENCES "tenant_users" ("tenant_id", "user_id")
            ON DELETE CASCADE
        ) STRICT;

        CREATE INDEX "idx_orders_tenant_user" ON "orders" ("tenant_id", "user_id");
      `);
    } finally {
      seed.close();
    }

    try {
      const introspector = new SqliteReadOnlyIntrospector();
      const result = introspector.introspect({ filePath: dbPath });

      assert.equal(result.dialect, "sqlite");
      assert.equal(result.tableCount, 2);
      assert.equal(result.relationshipCount, 1);

      const users = result.document.tables.find((t) => t.name === "tenant_users");
      const orders = result.document.tables.find((t) => t.name === "orders");
      assert.ok(users && orders);

      assert.equal(users.options?.strict, true);
      assert.equal(users.options?.withoutRowId, true);
      assert.deepEqual(
        users.fields.filter((f) => f.primary).map((f) => f.name),
        ["tenant_id", "user_id"],
      );
      assert.equal(users.fields.find((f) => f.name === "email")?.unique, true);

      assert.equal(orders.options?.strict, true);
      assert.equal(orders.fields.find((f) => f.name === "id")?.increment, true);
      assert.ok(
        orders.indices.some((i) => i.name === "idx_orders_tenant_user"),
      );

      // Composite FK survives as ONE single relationship with 2 ordered pairs
      const rel = result.document.references[0]!;
      assert.equal(rel.startTableId, orders.id);
      assert.equal(rel.endTableId, users.id);
      assert.equal(rel.deleteConstraint, "Cascade");
      assert.equal(getRelationshipFieldPairs(rel).length, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
