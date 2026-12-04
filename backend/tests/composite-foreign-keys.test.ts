import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { DiagramApplicationService } from "../src/application/DiagramApplicationService.js";
import { SchemaMutationService } from "../src/application/SchemaMutationService.js";
import { getRelationshipFieldPairs } from "../src/domain/entities/diagram.js";
import { auditSchemaQuality } from "../src/domain/services/schemaQualityAuditor.js";
import { SqlDbmlCodec } from "../src/infrastructure/codecs/SqlDbmlCodec.js";
import { SqliteDiagramRepository } from "../src/infrastructure/persistence/SqliteDiagramRepository.js";
import { SqliteRevisionRepository } from "../src/infrastructure/persistence/SqliteRevisionRepository.js";
import { openSqliteConnection } from "../src/infrastructure/persistence/sqliteDatabase.js";
import { InMemoryDomainEventBus } from "../src/infrastructure/pubsub/InMemoryDomainEventBus.js";

describe("Composite Primary & Foreign Key SQL/DBML Round-Trip", () => {
  it("preserves a two-column (tenant_id, user_id) FK as one constraint across PostgreSQL, DBML, and MySQL", () => {
    const codec = new SqlDbmlCodec();
    const inputSql = `
      CREATE TABLE users (
        tenant_id INT NOT NULL,
        user_id INT NOT NULL,
        email VARCHAR(255) NOT NULL,
        PRIMARY KEY (tenant_id, user_id)
      );

      CREATE TABLE orders (
        id INT PRIMARY KEY,
        tenant_id INT NOT NULL,
        user_id INT NOT NULL,
        total_cents INT NOT NULL,
        CONSTRAINT fk_orders_tenant_user
          FOREIGN KEY (tenant_id, user_id)
          REFERENCES users (tenant_id, user_id)
          ON DELETE CASCADE
          ON UPDATE NO ACTION
      );
    `;

    const imported = codec.importSql(inputSql, "postgresql");
    assert.equal(imported.tables.length, 2);

    const users = imported.tables.find((t) => t.name === "users");
    const orders = imported.tables.find((t) => t.name === "orders");
    assert.ok(users && orders);

    // Composite PK survives on users without duplicating into secondary indices
    const userPks = users.fields.filter((f) => f.primary).map((f) => f.name);
    assert.deepEqual(userPks, ["tenant_id", "user_id"]);
    assert.equal(users.indices.length, 0);

    // Composite FK survives as ONE single relationship pointing orders -> users
    assert.equal(imported.references.length, 1);
    const rel = imported.references[0]!;
    assert.equal(rel.name, "fk_orders_tenant_user");
    assert.equal(rel.startTableId, orders.id);
    assert.equal(rel.endTableId, users.id);
    assert.equal(rel.deleteConstraint, "Cascade");

    const pairs = getRelationshipFieldPairs(rel);
    assert.equal(pairs.length, 2);
    const mappedPairs = pairs.map((p) => ({
      from: orders.fields.find((f) => f.id === p.startFieldId)?.name,
      to: users.fields.find((f) => f.id === p.endFieldId)?.name,
    }));
    assert.deepEqual(mappedPairs, [
      { from: "tenant_id", to: "tenant_id" },
      { from: "user_id", to: "user_id" },
    ]);

    // DBML export emits one composite Ref + composite PK index
    const exportedDbml = codec.exportDbml(imported);
    assert.match(exportedDbml, /\(tenant_id,\s*user_id\)\s*\[pk\]/i);
    assert.match(
      exportedDbml,
      /Ref\s+fk_orders_tenant_user:\s*orders\.\(tenant_id,\s*user_id\)\s*>\s*users\.\(tenant_id,\s*user_id\)/i,
    );

    // Re-importing exported DBML keeps the exact same single composite FK
    const roundTripped = codec.importDbml(exportedDbml, "postgresql");
    assert.equal(roundTripped.references.length, 1);
    assert.equal(getRelationshipFieldPairs(roundTripped.references[0]!).length, 2);

    // PostgreSQL & MySQL exports emit one single composite FK constraint (not two)
    const exportedPg = codec.exportSql(roundTripped, "postgresql");
    const pgFkMatches = exportedPg.match(/FOREIGN KEY/gi) ?? [];
    assert.equal(pgFkMatches.length, 1);
    assert.match(
      exportedPg,
      /FOREIGN KEY\s*\("tenant_id",\s*"user_id"\)\s*REFERENCES\s*"users"\s*\("tenant_id",\s*"user_id"\)/i,
    );
    assert.match(exportedPg, /PRIMARY KEY\s*\("tenant_id",\s*"user_id"\)/i);

    const exportedMySql = codec.exportSql(roundTripped, "mysql");
    const mysqlFkMatches = exportedMySql.match(/FOREIGN KEY/gi) ?? [];
    assert.equal(mysqlFkMatches.length, 1);
    assert.match(
      exportedMySql,
      /FOREIGN KEY\s*\(`tenant_id`,\s*`user_id`\)\s*REFERENCES\s*`users`\s*\(`tenant_id`,\s*`user_id`\)/i,
    );
  });

  it("applies exported SQLite DDL to a fresh database and enforces the composite (tenant_id, user_id) constraint at runtime", () => {
    const codec = new SqlDbmlCodec();
    const inputSqlite = `
      CREATE TABLE "orders" (
        "id" INTEGER PRIMARY KEY AUTOINCREMENT,
        "tenant_id" INTEGER NOT NULL,
        "user_id" INTEGER NOT NULL,
        "amount" INTEGER NOT NULL,
        CONSTRAINT "fk_orders_tenant_user"
          FOREIGN KEY ("tenant_id", "user_id")
          REFERENCES "users" ("tenant_id", "user_id")
          ON DELETE CASCADE
      );

      CREATE TABLE "users" (
        "tenant_id" INTEGER NOT NULL,
        "user_id" INTEGER NOT NULL,
        "email" TEXT NOT NULL,
        PRIMARY KEY ("tenant_id", "user_id")
      );
    `;

    const imported = codec.importSql(inputSqlite, "sqlite");
    assert.equal(imported.references.length, 1);
    assert.equal(getRelationshipFieldPairs(imported.references[0]!).length, 2);

    const exportedSql = codec.exportSql(imported, "sqlite");

    // Apply exported DDL directly to a fresh in-memory SQLite database
    const freshDb = new DatabaseSync(":memory:");
    try {
      freshDb.exec("PRAGMA foreign_keys = ON;");
      freshDb.exec(exportedSql);

      // Verify SQLite metadata shows ONE composite FK (id = 0, seq = 0 & 1), not two independent FKs
      const fkRows = freshDb
        .prepare("PRAGMA foreign_key_list('orders');")
        .all() as Array<{
        id: number;
        seq: number;
        table: string;
        from: string;
        to: string;
        on_delete: string;
      }>;
      assert.equal(fkRows.length, 2);
      assert.deepEqual(
        fkRows.map((r) => ({
          id: r.id,
          seq: r.seq,
          table: r.table,
          from: r.from,
          to: r.to,
          on_delete: r.on_delete,
        })),
        [
          {
            id: 0,
            seq: 0,
            table: "users",
            from: "tenant_id",
            to: "tenant_id",
            on_delete: "CASCADE",
          },
          {
            id: 0,
            seq: 1,
            table: "users",
            from: "user_id",
            to: "user_id",
            on_delete: "CASCADE",
          },
        ],
      );

      // Seed two tenants with distinct user IDs
      const insertUser = freshDb.prepare(
        'INSERT INTO "users" ("tenant_id", "user_id", "email") VALUES (?, ?, ?);',
      );
      insertUser.run(1, 101, "alice@tenant1.example");
      insertUser.run(2, 202, "bob@tenant2.example");

      const insertOrder = freshDb.prepare(
        'INSERT INTO "orders" ("tenant_id", "user_id", "amount") VALUES (?, ?, ?);',
      );

      // Valid matching (tenant_id, user_id) pair succeeds
      insertOrder.run(1, 101, 4900);

      // Cross-tenant mismatched pair (tenant 1 + user 202 from tenant 2) MUST fail:
      // two independent single-column FKs would have illegally accepted this row.
      assert.throws(
        () => insertOrder.run(1, 202, 9900),
        /FOREIGN KEY constraint failed/i,
      );

      // ON DELETE CASCADE deletes child rows matching the composite key
      freshDb
        .prepare('DELETE FROM "users" WHERE "tenant_id" = ? AND "user_id" = ?;')
        .run(1, 101);
      const remainingOrders = freshDb
        .prepare('SELECT COUNT(*) AS cnt FROM "orders";')
        .get() as { cnt: number };
      assert.equal(remainingOrders.cnt, 0);
    } finally {
      freshDb.close();
    }
  });

  it("supports creating composite FKs via SchemaMutationService, audits all FK pairs, and enforces exported SQLite DDL", () => {
    const sqlite = openSqliteConnection({ databasePath: ":memory:" });
    const repo = new SqliteDiagramRepository(sqlite);
    const revisionRepo = new SqliteRevisionRepository(sqlite);
    const bus = new InMemoryDomainEventBus();
    const codec = new SqlDbmlCodec();
    const diagramService = new DiagramApplicationService(
      repo,
      revisionRepo,
      bus,
    );
    const mutation = new SchemaMutationService(diagramService, codec, bus);

    try {
      const created = diagramService.createDiagram({
        name: "Multi-tenant Composite FK",
        database: "sqlite",
      });

      mutation.createTable({
        diagramId: created.id,
        name: "tenant_users",
        columns: [
          { name: "tenant_id", type: "INTEGER", primary: true, notNull: true },
          { name: "user_id", type: "INTEGER", primary: true, notNull: true },
          { name: "email", type: "TEXT", notNull: true },
        ],
      });

      mutation.createTable({
        diagramId: created.id,
        name: "user_sessions",
        columns: [
          { name: "id", type: "INTEGER", primary: true, notNull: true },
          { name: "tenant_id", type: "INTEGER", notNull: true },
          { name: "user_id", type: "TEXT", notNull: true },
        ],
      });

      const relResult = mutation.createRelationship({
        diagramId: created.id,
        name: "fk_sessions_tenant_user",
        fromTable: "user_sessions",
        fromColumns: ["tenant_id", "user_id"],
        toTable: "tenant_users",
        toColumns: ["tenant_id", "user_id"],
        onDelete: "Cascade",
      });

      assert.equal(relResult.relationship.fields?.length, 2);

      // Auditor detects type mismatch on the 2nd composite column + missing composite index
      const auditBefore = auditSchemaQuality(relResult.record.document);
      assert.ok(
        auditBefore.findings.some(
          (f) => f.rule === "FK_TYPE_MISMATCH" && f.column === "user_id",
        ),
      );
      assert.ok(
        auditBefore.findings.some(
          (f) =>
            f.rule === "FK_UNINDEXED" &&
            f.table === "user_sessions" &&
            f.column === "tenant_id, user_id",
        ),
      );

      // Align 2nd column type and add matching composite index
      mutation.updateColumn({
        diagramId: created.id,
        table: "user_sessions",
        column: "user_id",
        patch: { type: "INTEGER" },
      });
      const { record: finalRecord } = mutation.addIndex({
        diagramId: created.id,
        table: "user_sessions",
        name: "idx_sessions_tenant_user",
        columns: ["tenant_id", "user_id"],
      });

      const auditAfter = auditSchemaQuality(finalRecord.document);
      assert.equal(
        auditAfter.findings.some((f) => f.rule === "FK_TYPE_MISMATCH"),
        false,
      );
      assert.equal(
        auditAfter.findings.some((f) => f.rule === "FK_UNINDEXED"),
        false,
      );

      // Execute exported SQLite DDL against a clean database
      const exportedSql = codec.exportSql(finalRecord.document, "sqlite");
      const freshDb = new DatabaseSync(":memory:");
      try {
        freshDb.exec("PRAGMA foreign_keys = ON;");
        freshDb.exec(exportedSql);
        freshDb.exec(
          `INSERT INTO "tenant_users" ("tenant_id", "user_id", "email") VALUES (1, 10, 'a@t1.io'), (2, 20, 'b@t2.io');`,
        );
        freshDb.exec(
          `INSERT INTO "user_sessions" ("id", "tenant_id", "user_id") VALUES (1, 1, 10);`,
        );
        assert.throws(
          () =>
            freshDb.exec(
              `INSERT INTO "user_sessions" ("id", "tenant_id", "user_id") VALUES (2, 1, 20);`,
            ),
          /FOREIGN KEY constraint failed/i,
        );
      } finally {
        freshDb.close();
      }
    } finally {
      sqlite.close();
    }
  });
});
