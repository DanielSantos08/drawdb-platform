#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DiagramApplicationService } from "./application/DiagramApplicationService.js";
import { SchemaMutationService } from "./application/SchemaMutationService.js";
import { SqlDbmlCodec } from "./infrastructure/codecs/SqlDbmlCodec.js";
import { SqliteDiagramRepository } from "./infrastructure/persistence/SqliteDiagramRepository.js";
import { SqliteRevisionRepository } from "./infrastructure/persistence/SqliteRevisionRepository.js";
import { openSqliteConnection } from "./infrastructure/persistence/sqliteDatabase.js";
import { InMemoryDomainEventBus } from "./infrastructure/pubsub/InMemoryDomainEventBus.js";
import { createDrawDbMcpServer } from "./interfaces/mcp/mcpServerFactory.js";

async function main() {
  const sqlite = openSqliteConnection({
    databasePath: process.env.DATABASE_PATH,
  });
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

  const serverBaseUrl = (
    process.env.DRAWDB_SERVER_URL || "http://localhost:3000"
  ).replace(/\/+$/, "");

  const mcpServer = createDrawDbMcpServer({
    diagramService,
    schemaMutationService,
    publicBaseUrl: serverBaseUrl,
    agentName: process.env.MCP_AGENT_NAME || "AI Architect (MCP Stdio)",
    onAfterMutation: async (diagramId) => {
      // Best-effort live notification to running HTTP/WS server if online
      try {
        await fetch(
          `${serverBaseUrl}/api/v1/internal/broadcast/${encodeURIComponent(diagramId)}`,
          { method: "POST", signal: AbortSignal.timeout(800) },
        );
      } catch {
        // Offline / standalone stdio usage is completely fine
      }
    },
  });

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

main().catch((err) => {
  console.error("[drawdb-mcp-stdio] Fatal error:", err);
  process.exit(1);
});
