import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getRelationshipFieldPairs } from "../src/domain/entities/diagram.js";
import {
  analyzeBlastRadius,
  analyzeSchemaGraph,
  dynamicGraphSearch,
  findShortestTablePath,
} from "../src/domain/services/schemaGraphEngine.js";
import { SqlDbmlCodec } from "../src/infrastructure/codecs/SqlDbmlCodec.js";
import {
  formatDialectGuidanceForPrompt,
  getDialectGuidance,
} from "../src/infrastructure/dialects/dialectPromptGuide.js";
import { defaultGraphMlCodec } from "../src/infrastructure/graphs/GraphMlCodec.js";
import { defaultGraphQlSdlCodec } from "../src/infrastructure/graphs/GraphQlSdlCodec.js";
import { defaultSqlPgqCodec } from "../src/infrastructure/graphs/SqlPgqCodec.js";

describe("Graph Engine (Topology, Shortest Path, Blast Radius, Search) & GraphML 1.0 Codec", () => {
  const sqlCodec = new SqlDbmlCodec();

  const schemaSql = `
    CREATE TABLE "tenants" (
      "id" INT PRIMARY KEY,
      "name" VARCHAR(120) NOT NULL
    );

    CREATE TABLE "users" (
      "tenant_id" INT NOT NULL,
      "user_id" INT NOT NULL,
      "email" VARCHAR(255) NOT NULL,
      PRIMARY KEY ("tenant_id", "user_id"),
      CONSTRAINT "fk_users_tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenants" ("id") ON DELETE CASCADE
    );

    CREATE TABLE "orders" (
      "id" INT PRIMARY KEY,
      "tenant_id" INT NOT NULL,
      "user_id" INT NOT NULL,
      CONSTRAINT "fk_orders_user" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users" ("tenant_id", "user_id") ON DELETE CASCADE
    );

    CREATE TABLE "order_items" (
      "id" INT PRIMARY KEY,
      "order_id" INT NOT NULL,
      "product_id" INT NOT NULL,
      CONSTRAINT "fk_items_order" FOREIGN KEY ("order_id") REFERENCES "orders" ("id") ON DELETE CASCADE,
      CONSTRAINT "fk_items_product" FOREIGN KEY ("product_id") REFERENCES "products" ("id") ON DELETE RESTRICT
    );

    CREATE TABLE "products" (
      "id" INT PRIMARY KEY,
      "sku" VARCHAR(64) NOT NULL
    );

    CREATE TABLE "audit_orphan" (
      "id" INT PRIMARY KEY,
      "payload" TEXT
    );
  `;

  it("computes graph topology: degrees, hubs, bridge tables, orphans, and connected components", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const report = analyzeSchemaGraph(doc);

    assert.equal(report.nodeCount, 6);
    assert.equal(report.edgeCount, 4);
    assert.equal(report.connectedComponents.length, 2);
    assert.deepEqual(report.orphanTables, ["audit_orphan"]);
    assert.ok(report.bridgeTables.includes("order_items"));
    assert.equal(report.dependencyCycles.length, 0);
  });

  it("finds shortest join path across tables and generates SQL JOIN clauses", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const path = findShortestTablePath(doc, "products", "tenants");

    assert.equal(path.found, true);
    assert.equal(path.hops, 4);
    assert.deepEqual(path.tables, [
      "products",
      "order_items",
      "orders",
      "users",
      "tenants",
    ]);
    assert.match(path.suggestedJoinSql, /FROM "products"/);
    assert.match(
      path.suggestedJoinSql,
      /JOIN "users" ON "orders"\."tenant_id" = "users"\."tenant_id" AND "orders"\."user_id" = "users"\."user_id"/,
    );
  });

  it("computes multi-hop blast radius and CASCADE propagation from tenants", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const blast = analyzeBlastRadius(doc, "tenants", 5);

    assert.equal(blast.sourceTable, "tenants");
    assert.equal(blast.directDependents, 1);
    assert.equal(blast.totalImpactedTables, 3);
    assert.equal(blast.cascadeImpactedTables, 3);
    assert.deepEqual(
      blast.impactedNodes.map((n) => ({ table: n.table, depth: n.depth, cascade: n.isCascadePath })),
      [
        { table: "users", depth: 1, cascade: true },
        { table: "orders", depth: 2, cascade: true },
        { table: "order_items", depth: 3, cascade: true },
      ],
    );
  });

  it("runs dynamic multi-facet search with 1-hop neighbor expansion", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const res = dynamicGraphSearch(doc, "sku");

    assert.ok(res.matchCount >= 1);
    assert.equal(res.matches[0]!.name, "products.sku");
    const productsId = doc.tables.find((t) => t.name === "products")!.id;
    const itemsId = doc.tables.find((t) => t.name === "order_items")!.id;
    assert.ok(res.matchedTableIds.includes(productsId));
    assert.ok(res.neighborTableIds.includes(itemsId));
  });

  it("round-trips GraphML 1.0 XML with Gephi attributes and composite FK metadata", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const xml = defaultGraphMlCodec.exportGraphMl(doc);

    assert.match(xml, /xmlns="http:\/\/graphml\.graphdrawing\.org\/xmlns"/);
    assert.match(xml, /<key id="n_label" for="node" attr\.name="label" attr\.type="string"\/>/);
    assert.match(xml, /<data key="e_fk_cols">tenant_id,user_id<\/data>/);

    const reimported = defaultGraphMlCodec.importGraphMl(xml, "postgresql");
    assert.equal(reimported.tables.length, 6);
    assert.equal(reimported.references.length, 4);
    const ordersUsersFk = reimported.references.find(
      (r) => r.name === "fk_orders_user",
    );
    assert.ok(ordersUsersFk);
    assert.equal(getRelationshipFieldPairs(ordersUsersFk).length, 2);
  });

  it("exports valid GraphQL SDL with types, relations, inputs, and queries/mutations", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const sdl = defaultGraphQlSdlCodec.exportGraphQlSdl(doc);

    assert.match(sdl, /type Tenants \{/);
    assert.match(sdl, /type Orders \{/);
    assert.match(sdl, /input CreateOrdersInput \{/);
    assert.match(sdl, /type Query \{/);
    assert.match(sdl, /type Mutation \{/);
    assert.match(sdl, /users: Users/);
  });

  it("exports ISO SQL:2023 SQL/PGQ CREATE PROPERTY GRAPH with vertex/edge tables and GRAPH_TABLE queries", () => {
    const doc = sqlCodec.importSql(schemaSql, "postgresql");
    const pgq = defaultSqlPgqCodec.exportSqlPgq(doc);

    assert.match(pgq, /CREATE PROPERTY GRAPH/);
    assert.match(pgq, /VERTEX TABLES \(/);
    assert.match(pgq, /EDGE TABLES \(/);
    assert.match(pgq, /SOURCE KEY/);
    assert.match(pgq, /DESTINATION KEY/);
    assert.match(pgq, /GRAPH_TABLE \(/);
  });

  it("provides native dialect guidance for MariaDB and PostgreSQL", () => {
    const maria = getDialectGuidance("mariadb");
    assert.equal(maria.dialect, "mariadb");
    assert.ok(maria.nativeSpecialTypes.some((t) => t.includes("UUID")));
    assert.ok(maria.nativeSpecialTypes.some((t) => t.includes("VECTOR")));
    assert.ok(maria.modelingRules.some((p) => p.includes("WITH SYSTEM VERSIONING")));

    const promptText = formatDialectGuidanceForPrompt("postgresql");
    assert.match(promptText, /postgresql/i);
    assert.match(promptText, /TIMESTAMPTZ/);
  });
});
