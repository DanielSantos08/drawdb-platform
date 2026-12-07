import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPlatformServer } from "../src/appServer.js";

describe("Graph Engine, ORM Codecs, Dialect Capabilities & 50-Tool MCP E2E", () => {
  it("exposes Graph/ORM/Diff/Dialect HTTP endpoints and all 50 MCP tools end-to-end", async () => {
    const server = await createPlatformServer({
      port: 0,
      host: "127.0.0.1",
      databasePath: ":memory:",
      authRequired: false,
    });

    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      // 1. Create a MariaDB diagram
      const createRes = await fetch(`${baseUrl}/api/v1/diagrams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Id": "e2e-user",
          "X-Client-Name": "E2E Tester",
        },
        body: JSON.stringify({
          name: "MariaDB Graph & ORM E2E",
          database: "mariadb",
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { diagramId: string };
      const diagramId = created.diagramId;

      // 2. Import native MariaDB DDL (UUID + VECTOR + FK)
      const mariaSql = `
        CREATE TABLE accounts (
          id UUID PRIMARY KEY,
          email VARCHAR(255) NOT NULL UNIQUE
        ) WITH SYSTEM VERSIONING;

        CREATE TABLE documents (
          id UUID PRIMARY KEY,
          account_id UUID NOT NULL,
          title VARCHAR(200) NOT NULL,
          embedding VECTOR(1536),
          CONSTRAINT fk_docs_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        );
      `;
      const importRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/import`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            format: "sql",
            dialect: "mariadb",
            sourceCode: mariaSql,
          }),
        },
      );
      assert.equal(importRes.status, 200);

      // 3. Test HTTP Graph Analytics, Shortest Path, Blast Radius, Dynamic Search & Dialect Capabilities
      const graphRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/graph/analyze`,
      );
      assert.equal(graphRes.status, 200);
      const graph = (await graphRes.json()) as {
        nodeCount: number;
        edgeCount: number;
      };
      assert.equal(graph.nodeCount, 2);
      assert.equal(graph.edgeCount, 1);

      const pathRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/graph/path?from=documents&to=accounts`,
      );
      assert.equal(pathRes.status, 200);
      const path = (await pathRes.json()) as {
        found: boolean;
        hops: number;
        suggestedJoinSql: string;
      };
      assert.equal(path.found, true);
      assert.equal(path.hops, 1);
      assert.match(path.suggestedJoinSql, /JOIN/i);

      const blastRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/graph/blast-radius?table=accounts`,
      );
      assert.equal(blastRes.status, 200);
      const blast = (await blastRes.json()) as {
        totalImpactedTables: number;
        cascadeImpactedTables: number;
      };
      assert.equal(blast.totalImpactedTables, 1);
      assert.equal(blast.cascadeImpactedTables, 1);

      const searchRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/graph/search?q=embedding`,
      );
      assert.equal(searchRes.status, 200);
      const search = (await searchRes.json()) as {
        matchCount: number;
        matchedTableIds: string[];
      };
      assert.ok(search.matchCount >= 1);
      assert.equal(search.matchedTableIds.length, 1);

      const capsRes = await fetch(
        `${baseUrl}/api/v1/diagrams/${diagramId}/dialect-capabilities`,
      );
      assert.equal(capsRes.status, 200);
      const caps = (await capsRes.json()) as {
        dialect: string;
        nativeSpecialTypes: string[];
      };
      assert.equal(caps.dialect, "mariadb");
      assert.ok(caps.nativeSpecialTypes.some((t) => t.includes("VECTOR")));

      // 4. Test all new Export Formats via HTTP (GraphML, GraphQL SDL, SQL/PGQ, Prisma, Drizzle, SQLAlchemy, Django)
      for (const fmt of [
        "graphml",
        "graphql",
        "pgq",
        "prisma",
        "drizzle",
        "sqlalchemy",
        "django",
      ]) {
        const expRes = await fetch(
          `${baseUrl}/api/v1/diagrams/${diagramId}/export?format=${fmt}`,
        );
        assert.equal(expRes.status, 200, `Export format ${fmt} should succeed`);
        const expBody = (await expRes.json()) as { output: string };
        assert.ok(
          expBody.output.length > 20,
          `Export format ${fmt} output should be non-empty`,
        );
      }

      // 5. Test Streamable HTTP MCP Server — verify exact 50 tools and invoke new Graph/Dialect/Export tools
      const transport = new StreamableHTTPClientTransport(
        new URL(`${baseUrl}/mcp`),
      );
      const mcpClient = new Client(
        { name: "graph-orm-e2e-client", version: "1.1.0" },
        { capabilities: {} },
      );
      await mcpClient.connect(transport);

      try {
        const { tools } = await mcpClient.listTools();
        assert.equal(
          tools.length,
          50,
          `Expected 50 MCP tools, got ${tools.length}`,
        );

        const toolNames = new Set(tools.map((t) => t.name));
        for (const expected of [
          "analyze_graph_topology",
          "find_table_path",
          "analyze_blast_radius",
          "dynamic_graph_search",
          "get_dialect_capabilities",
          "diff_revisions",
          "export_schema",
        ]) {
          assert.ok(
            toolNames.has(expected),
            `MCP tool "${expected}" must be registered`,
          );
        }

        const topoCall = await mcpClient.callTool({
          name: "analyze_graph_topology",
          arguments: { diagramId },
        });
        assert.equal(topoCall.isError, undefined);

        const graphqlCall = await mcpClient.callTool({
          name: "export_schema",
          arguments: { diagramId, format: "graphql" },
        });
        assert.equal(graphqlCall.isError, undefined);
        const graphqlText = (
          graphqlCall.content as Array<{ type: string; text: string }>
        )[0]!.text;
        assert.match(graphqlText, /type Accounts \{/);
        assert.match(graphqlText, /type Documents \{/);

        const diffCall = await mcpClient.callTool({
          name: "diff_revisions",
          arguments: { diagramId, fromRevision: 1 },
        });
        assert.equal(diffCall.isError, undefined);

        // 6. Test bidirectional ORM import via REST API (Prisma -> Diagram)
        const ormImportRes = await fetch(
          `${baseUrl}/api/v1/diagrams/${diagramId}/import`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              format: "prisma",
              dialect: "postgresql",
              sourceCode: `
                model Account {
                  id Int @id @default(autoincrement())
                  email String @unique
                  @@map("accounts")
                }
                model Invoice {
                  id Int @id @default(autoincrement())
                  account_id Int
                  account Account @relation(fields: [account_id], references: [id], onDelete: Cascade)
                  @@map("invoices")
                }
              `,
            }),
          },
        );
        assert.equal(ormImportRes.status, 200);
        const ormPayload = (await ormImportRes.json()) as {
          tables?: unknown[];
          references?: unknown[];
          relationships?: unknown[];
        };
        assert.equal((ormPayload.tables ?? []).length, 2);
        assert.equal(
          (ormPayload.references ?? ormPayload.relationships ?? []).length,
          1,
        );
      } finally {
        await mcpClient.close();
      }
    } finally {
      await server.close();
    }
  });
});
