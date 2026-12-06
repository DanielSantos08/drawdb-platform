import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { getRelationshipFieldPairs } from "../src/domain/entities/diagram.js";
import { SqlDbmlCodec } from "../src/infrastructure/codecs/SqlDbmlCodec.js";
import { defaultSqlDialectRegistry } from "../src/infrastructure/dialects/SqlDialectRegistry.js";

describe("Unified 6-Dialect SQL Adapters & Real-Dump Round-Trip Matrix", () => {
  const codec = new SqlDbmlCodec();

  it("registers dedicated adapters for all 6 SQL dialects", () => {
    const dialects = defaultSqlDialectRegistry.listDialects();
    assert.deepEqual(
      new Set(dialects),
      new Set([
        "postgresql",
        "mariadb",
        "mysql",
        "sqlite",
        "transactsql",
        "oraclesql",
      ]),
    );
  });

  it("MariaDB: round-trips native UUID, VECTOR(1536), INET4/INET6, WITH SYSTEM VERSIONING, CHECK, and composite FKs", () => {
    const mariaDump = `
      SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";

      CREATE OR REPLACE TABLE \`app\`.\`documents\` (
        \`tenant_id\` INT UNSIGNED NOT NULL,
        \`doc_id\` UUID NOT NULL DEFAULT UUID(),
        \`title\` VARCHAR(255) NOT NULL,
        \`body\` LONGTEXT,
        \`embedding\` VECTOR(1536) NOT NULL,
        \`source_ip4\` INET4,
        \`source_ip6\` INET6,
        \`word_count\` INT NOT NULL CHECK (word_count >= 0),
        \`title_upper\` VARCHAR(255) GENERATED ALWAYS AS (UPPER(title)) STORED,
        PRIMARY KEY (\`tenant_id\`, \`doc_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 WITH SYSTEM VERSIONING COMMENT='Versioned documents';

      CREATE OR REPLACE TABLE \`app\`.\`document_chunks\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`tenant_id\` INT UNSIGNED NOT NULL,
        \`doc_id\` UUID NOT NULL,
        \`chunk_vec\` VECTOR(768) NOT NULL,
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`fk_chunks_doc\`
          FOREIGN KEY (\`tenant_id\`, \`doc_id\`)
          REFERENCES \`app\`.\`documents\` (\`tenant_id\`, \`doc_id\`)
          ON DELETE CASCADE
      ) ENGINE=InnoDB;
    `;

    const imported = codec.importSql(mariaDump, "mariadb");
    assert.equal(imported.tables.length, 2);

    const docs = imported.tables.find((t) => t.name === "documents");
    const chunks = imported.tables.find((t) => t.name === "document_chunks");
    assert.ok(docs && chunks);

    assert.equal(docs.schema, "app");
    assert.equal(docs.options?.systemVersioning, true);
    assert.equal(docs.options?.engine, "InnoDB");
    assert.equal(docs.options?.charset, "utf8mb4");

    const docId = docs.fields.find((f) => f.name === "doc_id");
    const embedding = docs.fields.find((f) => f.name === "embedding");
    const ip4 = docs.fields.find((f) => f.name === "source_ip4");
    const ip6 = docs.fields.find((f) => f.name === "source_ip6");
    const wordCount = docs.fields.find((f) => f.name === "word_count");
    const titleUpper = docs.fields.find((f) => f.name === "title_upper");

    assert.equal(docId?.type, "UUID");
    assert.equal(docId?.default, "UUID()");
    assert.equal(embedding?.type, "VECTOR");
    assert.equal(embedding?.size, 1536);
    assert.equal(ip4?.type, "INET4");
    assert.equal(ip6?.type, "INET6");
    assert.equal(wordCount?.check, "word_count >= 0");
    assert.deepEqual(titleUpper?.generated, {
      expression: "UPPER(title)",
      stored: true,
    });

    // Composite FK survives as ONE constraint
    assert.equal(imported.references.length, 1);
    assert.equal(getRelationshipFieldPairs(imported.references[0]!).length, 2);

    // Export native MariaDB DDL
    const exported = codec.exportSql(imported, "mariadb");
    assert.match(exported, /CREATE OR REPLACE TABLE `app`\.`documents`/);
    assert.match(exported, /`doc_id` UUID NOT NULL DEFAULT UUID\(\)/);
    assert.match(exported, /`embedding` VECTOR\(1536\) NOT NULL/);
    assert.match(exported, /`source_ip4` INET4/);
    assert.match(exported, /`source_ip6` INET6/);
    assert.match(exported, /`body` LONGTEXT(?!\()/);
    assert.match(exported, /WITH SYSTEM VERSIONING/);
    assert.match(exported, /CHECK \(word_count >= 0\)/);
    assert.match(
      exported,
      /GENERATED ALWAYS AS \(UPPER\(title\)\) STORED/,
    );
    assert.match(
      exported,
      /FOREIGN KEY \(`tenant_id`, `doc_id`\)\s+REFERENCES `app`\.`documents` \(`tenant_id`, `doc_id`\)/,
    );

    // Second full round-trip preserves everything
    const reimported = codec.importSql(exported, "mariadb");
    const docs2 = reimported.tables.find((t) => t.name === "documents");
    assert.equal(docs2?.options?.systemVersioning, true);
    assert.equal(
      docs2?.fields.find((f) => f.name === "embedding")?.type,
      "VECTOR",
    );
    assert.equal(reimported.references.length, 1);
  });

  it("PostgreSQL: imports real pg_dump with SET, CREATE FUNCTION ($$), TIMESTAMPTZ, VECTOR, GEOGRAPHY, LTREE, ULID, schema.table, and expression indexes", () => {
    const pgDump = `
      SET statement_timeout = 0;
      SELECT pg_catalog.set_config('search_path', '', false);
      CREATE EXTENSION IF NOT EXISTS "vector";
      CREATE EXTENSION IF NOT EXISTS "postgis";

      CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger AS $$
      BEGIN
        NEW.updated_at := NOW();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TYPE "user_role" AS ENUM ('owner', 'editor', 'viewer');

      CREATE TABLE "auth"."accounts" (
        "id" ULID PRIMARY KEY,
        "email" VARCHAR(255) NOT NULL,
        "role" user_role NOT NULL DEFAULT 'viewer',
        "tags" TEXT[],
        "location" GEOGRAPHY(Point,4326),
        "tree_path" LTREE,
        "bio_vec" VECTOR(1536),
        "age" INT CHECK (age >= 18),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );

      ALTER TABLE ONLY "auth"."accounts" OWNER TO postgres;

      CREATE INDEX "idx_accounts_lower_email" ON "auth"."accounts" USING btree (lower(email));
      CREATE INDEX "idx_accounts_vec" ON "auth"."accounts" USING hnsw ("bio_vec") WHERE age >= 18;
    `;

    const imported = codec.importSql(pgDump, "postgresql");
    assert.deepEqual(imported.extensions, ["vector", "postgis"]);
    assert.equal(imported.enums.length, 1);
    assert.equal(imported.enums[0]!.name, "user_role");

    const accounts = imported.tables.find((t) => t.name === "accounts");
    assert.ok(accounts);
    assert.equal(accounts.schema, "auth");

    assert.equal(accounts.fields.find((f) => f.name === "id")?.type, "ULID");
    assert.equal(accounts.fields.find((f) => f.name === "tags")?.isArray, true);
    assert.equal(
      accounts.fields.find((f) => f.name === "location")?.type,
      "GEOGRAPHY",
    );
    assert.equal(
      accounts.fields.find((f) => f.name === "location")?.size,
      "Point,4326",
    );
    assert.equal(
      accounts.fields.find((f) => f.name === "tree_path")?.type,
      "LTREE",
    );
    assert.equal(
      accounts.fields.find((f) => f.name === "bio_vec")?.type,
      "VECTOR",
    );
    assert.equal(accounts.fields.find((f) => f.name === "bio_vec")?.size, 1536);
    assert.equal(
      accounts.fields.find((f) => f.name === "created_at")?.type,
      "TIMESTAMPTZ",
    );
    assert.equal(
      accounts.fields.find((f) => f.name === "age")?.check,
      "age >= 18",
    );

    const vecIdx = accounts.indices.find((i) => i.name === "idx_accounts_vec");
    assert.ok(vecIdx);
    assert.equal(vecIdx.method, "HNSW");
    assert.equal(vecIdx.where, "age >= 18");

    const exported = codec.exportSql(imported, "postgresql");
    assert.match(exported, /CREATE SCHEMA IF NOT EXISTS "auth";/);
    assert.match(exported, /CREATE EXTENSION IF NOT EXISTS "vector";/);
    assert.match(exported, /CREATE TABLE IF NOT EXISTS "auth"\."accounts"/);
    assert.match(exported, /"created_at" TIMESTAMPTZ NOT NULL/);
    assert.match(exported, /"bio_vec" VECTOR\(1536\)/);
    assert.match(exported, /"tags" TEXT\[\]/);
    assert.match(exported, /CHECK \(age >= 18\)/);
    assert.match(exported, /USING HNSW \("bio_vec"\) WHERE age >= 18;/);
  });

  it("MySQL: strips mysqldump noise, omits invalid sizes on TEXT variants, and preserves UNSIGNED + VECTOR + GENERATED", () => {
    const mysqlDump = `
      /*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
      LOCK TABLES \`items\` WRITE;
      CREATE TABLE \`items\` (
        \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`summary\` TINYTEXT,
        \`content\` LONGTEXT,
        \`vec\` VECTOR(512),
        \`price_cents\` INT UNSIGNED NOT NULL CHECK (price_cents > 0),
        \`price_dollars\` DECIMAL(10,2) GENERATED ALWAYS AS (price_cents / 100.0) VIRTUAL,
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      UNLOCK TABLES;
    `;

    const imported = codec.importSql(mysqlDump, "mysql");
    const items = imported.tables.find((t) => t.name === "items");
    assert.ok(items);
    assert.equal(items.fields.find((f) => f.name === "vec")?.type, "VECTOR");
    assert.equal(items.fields.find((f) => f.name === "vec")?.size, 512);
    assert.equal(
      items.fields.find((f) => f.name === "price_cents")?.unsigned,
      true,
    );

    // Even if a legacy diagram carried size=65535 on LONGTEXT, export omits it
    const contentField = items.fields.find((f) => f.name === "content")!;
    contentField.size = 65535;
    const exported = codec.exportSql(imported, "mysql");
    assert.match(exported, /`content` LONGTEXT(?!\()/);
    assert.match(exported, /`summary` TINYTEXT(?!\()/);
    assert.match(exported, /`vec` VECTOR\(512\)/);
    assert.match(exported, /GENERATED ALWAYS AS \(price_cents \/ 100\.0\) VIRTUAL/);
  });

  it("SQLite: round-trips STRICT, WITHOUT ROWID, AUTOINCREMENT, CHECK and runs cleanly in fresh node:sqlite", () => {
    const sqliteSql = `
      CREATE TABLE "kv_store" (
        "k" TEXT PRIMARY KEY,
        "v" TEXT NOT NULL CHECK (length(v) > 0)
      ) WITHOUT ROWID, STRICT;

      CREATE TABLE "events" (
        "id" INTEGER PRIMARY KEY AUTOINCREMENT,
        "k" TEXT NOT NULL,
        FOREIGN KEY ("k") REFERENCES "kv_store" ("k") ON DELETE CASCADE
      ) STRICT;
    `;

    const imported = codec.importSql(sqliteSql, "sqlite");
    const kv = imported.tables.find((t) => t.name === "kv_store");
    assert.equal(kv?.options?.strict, true);
    assert.equal(kv?.options?.withoutRowId, true);

    const exported = codec.exportSql(imported, "sqlite");
    assert.match(exported, /WITHOUT ROWID, STRICT;/);
    assert.match(exported, /"id" INTEGER PRIMARY KEY AUTOINCREMENT/);

    const db = new DatabaseSync(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec(exported);
      db.exec(`INSERT INTO "kv_store" ("k", "v") VALUES ('a', 'hello');`);
      db.exec(`INSERT INTO "events" ("k") VALUES ('a');`);
      assert.throws(
        () => db.exec(`INSERT INTO "kv_store" ("k", "v") VALUES ('b', '');`),
        /CHECK constraint failed/i,
      );
      assert.throws(
        () => db.exec(`INSERT INTO "events" ("k") VALUES ('missing');`),
        /FOREIGN KEY constraint failed/i,
      );
    } finally {
      db.close();
    }
  });

  it("MSSQL: handles GO batches, [dbo] schemas, NVARCHAR(MAX), DATETIMEOFFSET, UNIQUEIDENTIFIER, and sp_addextendedproperty", () => {
    const mssqlScript = `
      CREATE TABLE [sales].[Orders] (
        [Id] UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
        [Notes] NVARCHAR(MAX) NULL,
        [CreatedAt] DATETIMEOFFSET(7) NOT NULL,
        [Total] INT NOT NULL CHECK (Total >= 0)
      ) ON [PRIMARY]
      GO
    `;

    const imported = codec.importSql(mssqlScript, "transactsql");
    const orders = imported.tables.find((t) => t.name === "Orders");
    assert.ok(orders);
    assert.equal(orders.schema, "sales");
    orders.comment = "Customer sales orders";

    assert.equal(
      orders.fields.find((f) => f.name === "Id")?.type,
      "UNIQUEIDENTIFIER",
    );
    assert.equal(
      orders.fields.find((f) => f.name === "Notes")?.type,
      "NVARCHAR",
    );
    assert.equal(orders.fields.find((f) => f.name === "Notes")?.size, "MAX");
    assert.equal(
      orders.fields.find((f) => f.name === "CreatedAt")?.type,
      "DATETIMEOFFSET",
    );

    const exported = codec.exportSql(imported, "transactsql");
    assert.match(exported, /CREATE TABLE \[sales\]\.\[Orders\]/);
    assert.match(exported, /\[Notes\] NVARCHAR\(MAX\)/);
    assert.match(exported, /\[CreatedAt\] DATETIMEOFFSET NOT NULL/);
    assert.match(exported, /EXEC sys\.sp_addextendedproperty/);
  });

  it("Oracle: handles VARCHAR2(n CHAR), GENERATED BY DEFAULT ON NULL AS IDENTITY, TABLESPACE, and omits invalid ON UPDATE on FKs", () => {
    const oracleScript = `
      CREATE TABLE "HR"."DEPARTMENTS" (
        "DEPT_ID" NUMBER(10) GENERATED BY DEFAULT ON NULL AS IDENTITY PRIMARY KEY,
        "NAME" VARCHAR2(120 CHAR) NOT NULL,
        "EMBED" VECTOR(256)
      ) TABLESPACE USERS;

      CREATE TABLE "HR"."EMPLOYEES" (
        "EMP_ID" NUMBER(10) PRIMARY KEY,
        "DEPT_ID" NUMBER(10) NOT NULL,
        CONSTRAINT "FK_EMP_DEPT" FOREIGN KEY ("DEPT_ID")
          REFERENCES "HR"."DEPARTMENTS" ("DEPT_ID")
          ON DELETE CASCADE ENABLE NOVALIDATE
      ) TABLESPACE USERS;
    `;

    const imported = codec.importSql(oracleScript, "oraclesql");
    const depts = imported.tables.find((t) => t.name === "DEPARTMENTS");
    assert.ok(depts);
    assert.equal(depts.schema, "HR");
    assert.equal(
      depts.fields.find((f) => f.name === "NAME")?.type,
      "VARCHAR2",
    );
    assert.equal(depts.fields.find((f) => f.name === "NAME")?.size, 120);
    assert.equal(
      depts.fields.find((f) => f.name === "EMBED")?.type,
      "VECTOR",
    );
    assert.equal(depts.fields.find((f) => f.name === "EMBED")?.size, 256);

    // Even if user sets ON UPDATE Cascade in UI, Oracle export must omit ON UPDATE
    imported.references[0]!.updateConstraint = "Cascade";
    const exported = codec.exportSql(imported, "oraclesql");
    assert.match(exported, /CREATE TABLE "HR"\."DEPARTMENTS"/);
    assert.match(exported, /"NAME" VARCHAR2\(120\) NOT NULL/);
    assert.match(exported, /"EMBED" VECTOR\(256\)/);
    assert.match(exported, /ON DELETE CASCADE;/);
    assert.doesNotMatch(exported, /ON UPDATE/i);
  });
});
