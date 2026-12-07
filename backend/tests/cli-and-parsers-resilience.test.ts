import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli } from "../src/cli/drawdb-cli.js";
import { defaultGraphMlCodec } from "../src/infrastructure/graphs/GraphMlCodec.js";
import { defaultOrmCodecRegistry } from "../src/infrastructure/orms/OrmCodecRegistry.js";

describe("Headless drawdb-cli & Hardened Parsers (Happy & Sad Paths)", () => {
  it("runs drawdb-cli audit, export, graph, diff and fails gates cleanly on sad paths", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "drawdb-cli-"));
    try {
      const v1Path = path.join(tmpDir, "v1.sql");
      const v2Path = path.join(tmpDir, "v2.sql");
      const badSchemaPath = path.join(tmpDir, "bad.sql");

      fs.writeFileSync(
        v1Path,
        `
        CREATE TABLE "users" (
          "id" INT PRIMARY KEY,
          "email" VARCHAR(255) NOT NULL UNIQUE,
          "created_at" TIMESTAMPTZ NOT NULL
        );
        `,
      );
      fs.writeFileSync(
        v2Path,
        `
        CREATE TABLE "users" (
          "id" INT PRIMARY KEY,
          "email" VARCHAR(255) NOT NULL UNIQUE,
          "display_name" VARCHAR(120) NOT NULL,
          "created_at" TIMESTAMPTZ NOT NULL
        );
        `,
      );
      fs.writeFileSync(
        badSchemaPath,
        `CREATE TABLE "broken_no_pk" ("note" TEXT);`,
      );

      // Happy path: audit passes
      const auditOk = runCli(["audit", v1Path, "--dialect", "postgresql", "--min-score", "60"]);
      assert.equal(auditOk.exitCode, 0);
      assert.match(auditOk.stdout, /"score":/);

      // Sad path: audit gate fails when score < min-score or missing PK error
      const auditFail = runCli(["audit", badSchemaPath, "--dialect", "postgresql", "--min-score", "95"]);
      assert.equal(auditFail.exitCode, 1);
      assert.match(auditFail.stderr, /Audit gate failed/);

      // Happy path: export to prisma & graphml
      const expPrisma = runCli(["export", v2Path, "--to", "prisma", "--dialect", "postgresql"]);
      assert.equal(expPrisma.exitCode, 0);
      assert.match(expPrisma.stdout, /model Users/);

      // Happy path: graph topology
      const graphRes = runCli(["graph", v2Path, "--dialect", "postgresql"]);
      assert.equal(graphRes.exitCode, 0);
      assert.match(graphRes.stdout, /"nodeCount": 1/);

      // Happy path: migration diff
      const diffRes = runCli(["diff", v1Path, v2Path, "--dialect", "postgresql"]);
      assert.equal(diffRes.exitCode, 0);
      assert.match(diffRes.stdout, /ADD COLUMN "display_name"/);

      // Sad paths: missing file, invalid dialect, unknown command
      assert.equal(runCli(["audit", path.join(tmpDir, "nope.sql")]).exitCode, 1);
      assert.equal(runCli(["audit", v1Path, "--dialect", "foobar"]).exitCode, 1);
      assert.equal(runCli(["unknown-cmd"]).exitCode, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles XML comments and CDATA in GraphMlCodec and rejects malformed XML", () => {
    const xmlWithCommentsAndCdata = `<?xml version="1.0" encoding="UTF-8"?>
      <!-- comment containing fake </data> tag -->
      <graphml xmlns="http://graphml.graphdrawing.org/xmlns">
        <key id="n_label" for="node" attr.name="label" attr.type="string"/>
        <graph id="G" edgedefault="directed">
          <node id="n1">
            <data key="n_label"><![CDATA[users]]></data>
          </node>
        </graph>
      </graphml>`;

    const doc = defaultGraphMlCodec.importGraphMl(xmlWithCommentsAndCdata, "postgresql");
    assert.equal(doc.tables.length, 1);
    assert.equal(doc.tables[0]!.name, "users");

    // Sad path: missing <graphml> root
    assert.throws(
      () => defaultGraphMlCodec.importGraphMl("<not-graphml />", "postgresql"),
      /missing <graphml>/i,
    );
  });

  it("handles multi-line SQLAlchemy mapped_column and Prisma block comments, and rejects empty ORM input", () => {
    const multilineSa = `
      class User(Base):
        __tablename__ = "users"
        id: Mapped[int] = mapped_column(
          Integer,
          primary_key=True,
          autoincrement=True
        )
        email: Mapped[str] = mapped_column(
          String(255),
          unique=True,
          nullable=False
        )
    `;
    const saDoc = defaultOrmCodecRegistry.importOrm("sqlalchemy", multilineSa, "postgresql");
    assert.equal(saDoc.tables.length, 1);
    assert.equal(saDoc.tables[0]!.fields.length, 2);

    const commentedPrisma = `
      /* Multi-line header comment
         model FakeCommented { id Int @id }
      */
      model Account {
        id Int @id
        @@map("accounts")
      }
    `;
    const prismaDoc = defaultOrmCodecRegistry.importOrm("prisma", commentedPrisma, "postgresql");
    assert.equal(prismaDoc.tables.length, 1);
    assert.equal(prismaDoc.tables[0]!.name, "accounts");

    // Sad path: empty ORM code
    assert.throws(
      () => defaultOrmCodecRegistry.importOrm("prisma", "/* nothing */", "postgresql"),
      /No Prisma models found/i,
    );
  });
});
