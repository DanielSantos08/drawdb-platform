import { createPlatformServer } from "./appServer.js";

async function bootstrap() {
  const server = await createPlatformServer();
  console.log(
    `[drawDB Platform] Unified Server listening on http://0.0.0.0:${server.port}`,
  );
  console.log(`  ├── REST API:        http://localhost:${server.port}/api/v1`);
  console.log(`  ├── Collaboration:   ws://localhost:${server.port}/ws`);
  console.log(`  └── MCP (HTTP):      http://localhost:${server.port}/mcp`);

  let shuttingDown = false;
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`\n[drawDB Platform] Received ${sig}, shutting down gracefully...`);
      server
        .close()
        .then(() => process.exit(0))
        .catch((err) => {
          console.error("[drawDB Platform] Shutdown error:", err);
          process.exit(1);
        });
    });
  }
}

bootstrap().catch((err) => {
  console.error("[drawDB Platform] Fatal startup error:", err);
  process.exit(1);
});
