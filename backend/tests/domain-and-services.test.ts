import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DiagramApplicationService } from "../src/application/DiagramApplicationService.js";
import { SchemaMutationService } from "../src/application/SchemaMutationService.js";
import { applyDeltaToDocument } from "../src/domain/commands/deltaReducer.js";
import { createEmptyDiagramDocument } from "../src/domain/entities/diagram.js";
import { OptimisticConcurrencyError } from "../src/domain/errors.js";
import type { DomainEvent } from "../src/domain/events/domainEvents.js";
import { SqlDbmlCodec } from "../src/infrastructure/codecs/SqlDbmlCodec.js";
import { SqliteDiagramRepository } from "../src/infrastructure/persistence/SqliteDiagramRepository.js";
import { SqliteRevisionRepository } from "../src/infrastructure/persistence/SqliteRevisionRepository.js";
import { openSqliteConnection } from "../src/infrastructure/persistence/sqliteDatabase.js";
import { InMemoryDomainEventBus } from "../src/infrastructure/pubsub/InMemoryDomainEventBus.js";
import { createDrawDbMcpServer } from "../src/interfaces/mcp/mcpServerFactory.js";

function setupTestContext() {
  const sqlite = openSqliteConnection({ databasePath: ":memory:" });
  const eventBus = new InMemoryDomainEventBus();
  const diagramRepo = new SqliteDiagramRepository(sqlite);
  const revisionRepo = new SqliteRevisionRepository(sqlite);
  const codec = new SqlDbmlCodec();
  const diagramService = new DiagramApplicationService(
    diagramRepo,
    revisionRepo,
    eventBus,
  );
  const schemaMutationService = new SchemaMutationService(
    diagramService,
    codec,
    eventBus,
  );
  return {
    sqlite,
    eventBus,
    codec,
    diagramService,
    schemaMutationService,
  };
}

describe("Domain Delta Reducer & Referential Integrity", () => {
  it("handles both 2-arg table updates and 3-arg field updates without corrupting table state", () => {
    const base = createEmptyDiagramDocument("postgresql");
    const step1 = applyDeltaToDocument(base, {
      target: "table",
      action: "create",
      entityId: "tbl_users",
      data: [
        {
          id: "tbl_users",
          name: "users",
          x: 100,
          y: 120,
          locked: false,
          color: "#175e7a",
          comment: "",
          indices: [],
          fields: [
            {
              id: "fld_id",
              name: "id",
              type: "UUID",
              default: "",
              check: "",
              primary: true,
              unique: true,
              notNull: true,
              increment: false,
              comment: "",
            },
            {
              id: "fld_email",
              name: "email",
              type: "VARCHAR",
              size: 120,
              default: "",
              check: "",
              primary: false,
              unique: true,
              notNull: true,
              increment: false,
              comment: "",
            },
          ],
        },
      ],
    });

    assert.equal(step1.document.tables.length, 1);
    assert.equal(step1.document.tables[0]?.name, "users");

    // 2-arg table update (e.g. moving table on canvas)
    const step2 = applyDeltaToDocument(step1.document, {
      target: "table",
      action: "update",
      entityId: "tbl_users",
      data: ["tbl_users", { x: 340, y: 260 }],
    });
    assert.equal(step2.document.tables[0]?.x, 340);
    assert.equal(step2.document.tables[0]?.fields[1]?.size, 120);

    // 3-arg field update emitted by upstream DiagramContext.updateField(tid, fid, patch)
    const step3 = applyDeltaToDocument(step2.document, {
      target: "table",
      action: "update",
      entityId: "tbl_users",
      data: ["tbl_users", "fld_email", { size: 255, comment: "Primary login" }],
    });

    const updatedTable = step3.document.tables[0]!;
    assert.equal(updatedTable.name, "users");
    assert.equal(updatedTable.fields[1]?.size, 255);
    assert.equal(updatedTable.fields[1]?.comment, "Primary login");
    // Ensure field ID characters were never spread onto table root
    assert.equal("0" in (updatedTable as unknown as Record<string, unknown>), false);
  });

  it("cascades foreign-key deletion when a referenced table is deleted", () => {
    const { diagramService, schemaMutationService, sqlite } = setupTestContext();
    try {
      const diagram = diagramService.createDiagram({
        name: "Commerce",
        database: "postgresql",
      });

      schemaMutationService.createTable({
        diagramId: diagram.id,
        name: "customers",
        columns: [{ name: "id", type: "UUID", primary: true, notNull: true }],
      });
      schemaMutationService.createTable({
        diagramId: diagram.id,
        name: "orders",
        columns: [
          { name: "id", type: "UUID", primary: true, notNull: true },
          { name: "customer_id", type: "UUID", notNull: true },
        ],
      });
      schemaMutationService.createRelationship({
        diagramId: diagram.id,
        fromTable: "orders",
        fromColumn: "customer_id",
        toTable: "customers",
        toColumn: "id",
        cardinality: "many_to_one",
        onDelete: "Cascade",
      });

      const afterDelete = schemaMutationService.deleteTable({
        diagramId: diagram.id,
        table: "customers",
      });

      assert.equal(afterDelete.document.tables.length, 1);
      assert.equal(afterDelete.document.references.length, 0);
    } finally {
      sqlite.close();
    }
  });
});

describe("Persistence, Optimistic Concurrency & Revision History", () => {
  it("enforces expectedRevision and restores historical revisions cleanly", () => {
    const { diagramService, schemaMutationService, sqlite } = setupTestContext();
    try {
      const created = diagramService.createDiagram({
        name: "Billing Schema",
        database: "postgresql",
      });
      assert.equal(created.revision, 1);

      const { record: v2 } = schemaMutationService.createTable({
        diagramId: created.id,
        name: "invoices",
      });
      assert.equal(v2.revision, 2);

      // Stale client attempting to save against revision 1 must fail with 409
      assert.throws(() => {
        diagramService.saveSnapshot({
          id: created.id,
          name: "Billing Schema",
          document: created.document,
          expectedRevision: 1,
        });
      }, OptimisticConcurrencyError);

      const revisions = diagramService.listRevisions(created.id);
      assert.equal(revisions.length, 2);
      const initialRev = revisions.find((r) => r.revision === 1)!;

      const restored = diagramService.restoreRevision({
        diagramId: created.id,
        revisionId: initialRev.revisionId,
      });
      assert.equal(restored.revision, 3);
      assert.equal(restored.document.tables.length, 0);
    } finally {
      sqlite.close();
    }
  });
});

describe("MCP Server Read/Write Protocol + Real-Time Domain Event Broadcast", () => {
  it("executes full schema modeling workflow over MCP protocol and emits real-time events", async () => {
    const { diagramService, schemaMutationService, eventBus, sqlite } =
      setupTestContext();

    const capturedEvents: DomainEvent[] = [];
    const unsub = eventBus.subscribe((ev) => capturedEvents.push(ev));

    const mcpServer = createDrawDbMcpServer({
      diagramService,
      schemaMutationService,
      publicBaseUrl: "http://localhost:3000",
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({
      name: "test-ai-agent",
      version: "1.0.0",
    });

    await mcpServer.connect(serverTransport);
    await mcpClient.connect(clientTransport);

    try {
      const toolsList = await mcpClient.listTools();
      assert.ok(
        toolsList.tools.length >= 18,
        `Expected >= 18 MCP tools, got ${toolsList.tools.length}`,
      );

      // 1. Create diagram via MCP
      const createRes = await mcpClient.callTool({
        name: "create_diagram",
        arguments: { name: "SaaS Multi-Tenant", database: "postgresql" },
      });
      const createdPayload = JSON.parse(
        (createRes.content as Array<{ text: string }>)[0]!.text,
      );
      const diagramId: string = createdPayload.diagramId;
      assert.ok(diagramId);

      // 2. Create two tables via MCP
      await mcpClient.callTool({
        name: "create_table",
        arguments: {
          diagramId,
          name: "tenants",
          columns: [
            { name: "id", type: "UUID", primary: true, notNull: true },
            { name: "slug", type: "VARCHAR", size: 80, unique: true, notNull: true },
          ],
        },
      });

      await mcpClient.callTool({
        name: "create_table",
        arguments: {
          diagramId,
          name: "memberships",
          columns: [
            { name: "id", type: "UUID", primary: true, notNull: true },
            { name: "tenant_id", type: "UUID", notNull: true },
            { name: "role", type: "VARCHAR", size: 40, notNull: true },
          ],
        },
      });

      // 3. Link foreign key by table & column names via MCP
      await mcpClient.callTool({
        name: "create_relationship",
        arguments: {
          diagramId,
          fromTable: "memberships",
          fromColumn: "tenant_id",
          toTable: "tenants",
          toColumn: "id",
          cardinality: "many_to_one",
          onDelete: "Cascade",
        },
      });

      // 4. Export executable PostgreSQL DDL via MCP
      const exportRes = await mcpClient.callTool({
        name: "export_schema",
        arguments: { diagramId, format: "sql", dialect: "postgresql" },
      });
      const ddl = (exportRes.content as Array<{ text: string }>)[0]!.text;
      assert.match(ddl, /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"?tenants"?/i);
      assert.match(ddl, /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"?memberships"?/i);
      assert.match(ddl, /FOREIGN KEY/i);

      // 5. Verify live broadcast events were emitted for WebSocket subscribers
      const aiEvents = capturedEvents.filter((e) => e.type === "diagram.ai_status");
      const snapshotEvents = capturedEvents.filter(
        (e) => e.type === "diagram.snapshot_replaced",
      );
      assert.ok(aiEvents.length >= 6);
      assert.equal(snapshotEvents.length, 4);
    } finally {
      unsub();
      await mcpClient.close();
      await mcpServer.close();
      sqlite.close();
    }
  });
});
