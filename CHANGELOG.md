# Changelog

All notable changes to **drawDB Platform** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.0] - 2026-12-07

### Added

- **Real-Time SSE Streaming for AI Architect (`POST /api/v1/diagrams/:id/ai/chat/stream`)**:
  - Streams live text deltas token-by-token alongside real-time per-tool execution lifecycle badges (`tool_start` / `tool_done`), with a **Stop generating** (`AbortController`) button in the chat composer.
- **Graph-RAG Schema Context, Dynamic Tool Routing & Rolling Context Compaction**:
  - Automatically switches large schemas (`>14` tables, or `>8` for local models) to a compact global table index + 1-hop FK subgraph retrieved via `dynamicGraphSearch` (with on-demand `describe_table`).
  - Routes focused tool subsets by prompt intent and local vs. cloud model profile, compacts older conversation turns into a structured summary, and safely truncates oversized tool outputs.
- **AI Provider Diagnostics (`Test Connection` & `Detect Models`)**:
  - Added `POST /workspaces/:id/ai-config/test` and `POST /workspaces/:id/ai-config/models` with inline latency diagnostics and one-click local Ollama model discovery (`/api/tags`).
- **Expanded CI Verification (`build.yml`)**:
  - Added live **MySQL 8.4** container DDL & composite FK verification alongside **PostgreSQL 17** and **MariaDB 11.7**.
  - Added `verify-orm-outputs` CI job validating exported schemas against official compilers: **`prisma validate`** (Prisma), **`tsc --noEmit`** (Drizzle TypeScript), **`SQLAlchemy 2.0`** creating tables on live SQLite, and **`python3 -m py_compile`** (Django Models).

### Fixed

- **Multi-Provider LLM Resilience (`LlmProviderAdapter.ts`)**:
  - Added explicit `max_tokens` caps (`32` for connection tests, `2048` for chat) and automatic HTTP 402 credit-limit `max_tokens` capping for OpenRouter.
  - Fixed Google Gemini tool schemas (recursive JSON Schema union type sanitization) and multi-turn `functionCall` / `functionResponse` parts.
  - Fixed Anthropic Claude parallel tool calling by merging consecutive `tool_result` blocks into a single `user` turn.
  - Added automatic fallback without `tools` for Ollama/custom models returning HTTP 400 (`does not support tools`), omitted `temperature` for reasoning models (`o1`/`o3`/`o4`/`gpt-5`/`deepseek-r1`), extended local timeouts to 180s, added exponential backoff retries on `429`/`503`/`504`, and fixed workspace config sync + clearing stale API keys when switching to local Ollama.

## [1.4.0] - 2026-12-07

### Added

- **Rich Multi-Page PDF Report (`exportRichPdf.js`)**:
  - Generates a landscape cover page with diagram metadata and an auto-focused high-resolution diagram snapshot, followed by portrait pages detailing every table, column, constraint (`PK`/`FK`/`NOT NULL`/`UNIQUE`/`AUTO_INC`/`DEFAULT`), index, relationship, view, enum, and custom type.
- **Auto-Focused Visual Exports (`PNG`, `JPEG`, `SVG`, `PDF`, Clipboard)**:
  - Temporarily frames all visible diagram objects (respecting hidden tables/areas) before capture and restores the user's pan/zoom immediately afterward, preventing viewport-clipped exports.
  - Added immediate loading Toasts, button `<Spin>` indicators, and `aria-busy` accessibility states across all async ERD and Graph exports.
- **1-Click Focus / Fullscreen Canvas Mode**:
  - Added Expand/Compress controls in the top header, ERD bottom toolbar, and Graph Workspace bar to hide side panels and work across 100% of the viewport.
- **Multi-Table JOIN Path Builder (`findMultiTableJoinPath`)**:
  - Chain 2 to 8 tables (`+ Table`) in the Graph Inspector **JOIN Path** tab to compute the shortest FK path across consecutive tables and generate one deduplicated `SELECT ... FROM ... JOIN ...` SQL query.
- **Built-In Multi-Page Bilingual Documentation Portal (`/docs`, `/docs/:topicId`, `/docs/:topicId/:subtopicId`)**:
  - 3-column layout with full topic/subtopic navigation sidebar, real platform screenshots with zoom lightbox, copyable SQL/ORM/MCP/CLI examples, full-text search, `PT-BR` / `EN` switcher, and a native **Keyboard Shortcuts** modal in the editor Help menu.

### Changed & Fixed

- **Graph Workspace & Export Fixes**:
  - Fixed Graph SVG export (`buildStandaloneGraphSvg`) to compute exact bounding-box `viewBox`, reset screen pan/zoom transform, inject theme background, and inline-resolve all `var(--semi-color-*)` tokens; added standalone **Graph PNG** export.
  - Made `computeGraphLayout` cluster-aware when `groupBy` is active so grouped nodes render in distinct non-overlapping regions.
  - Synced left `SidePanel` visibility toggles (`table.hidden`, `area.hidden`) and table selection directly into Graph Mode, plus full-bleed SVG height and auto-fit on load.
  - Fixed Toolbar Export dropdown click handling (`ControlPanel.jsx`), legacy template numeric-index FK resolution (`BaseSqlDialectAdapter.ts`), and dot-path `sendFile` serving (`appServer.ts`).
- **Self-Hosted Cleanup**:
  - Removed Vercel analytics (`@vercel/analytics`), `vercel.json`, upstream `MigrationBanner`, broken `/bug-report` emailer (`LexicalEditor`), upstream Discord/X/Sponsor links, and `drawdb-io` star counter calls.

## [1.3.0] - 2026-12-07

### Added

- **Visual Schema Diff & Migration Studio (`SchemaDiffModal.jsx`)**:
  - Compare any saved Version (`v1`, `v2`, ...) against another Version or the live diagram inside the Versions sidesheet, with color-coded `ADD`/`ALTER`/`DROP` operation summaries, SQL migration preview, copy, and `.sql` download.
- **Headless CI/CD CLI (`drawdb-cli`)**:
  - Run `audit <file> --min-score <N>`, `export <file> --to <format>`, `graph <file>`, and `diff <v1> <v2>` directly in CI/CD pipelines across SQL, DBML, JSON, GraphML, Prisma, Drizzle, SQLAlchemy, and Django inputs.
- **Unified Format Catalog & Frontend Unit Test Suite**:
  - Single-source-of-truth `toolCatalog.ts` shared across REST API, AI Architect, and MCP Server.
  - Added `npm run lint:all` (Frontend ESLint + Backend strict TypeScript unused checks) and `npm run test:frontend` (PK/FK trace, Graph layouts, 100% PT/EN i18n parity) wired into GitHub Actions CI.

### Changed & Fixed

- Modularized `GraphWorkspaceCanvas.jsx` into dedicated `graphLayouts.js` and `GraphInspectorPanel.jsx` modules with semantic Design System classes and `aria-live="polite"` regions.
- Hardened `GraphMlCodec` (XML comments, CDATA support, typed validation errors) and `ormImporters` (multi-line Python `mapped_column`/`ForeignKey` statements and Prisma block comments).
- Fixed upstream frontend bugs: PostgreSQL unbounded `VARCHAR` / empty `''` default false positives (`#1144`), explicit `NULL` marked as `NOT NULL` (`#1124`), cast defaults (`'{}'::jsonb`, `#158`), quoted Enum/Type names (`#1207`), `Backspace` canvas hotkey (`#717`), and Inkscape-safe SVG export background (`#612`).

## [1.2.0] - 2026-12-07

### Added

- **Full-Canvas Interactive Graph Workspace (`GraphWorkspaceCanvas`)**:
  - Replaces the old modal with a full-viewport Graph Workspace rendered in the exact same canvas container as the ERD, with an instant **Diagram | Graph** segmented switcher in the header.
  - Supports smooth **node drag & drop**, pan & zoom, **Fit to View**, 4 automatic layouts (**Radial Hubs**, **Hierarchical DAG**, **Circular**, **Grid**), visual **clustering/grouping** (**Subject Areas**, **Schema**, **Role**, **Connected Component**), and **Subgraph Isolation** (**1-hop**, **2-hop**, **Component**) with one-click exit.
  - **Table-Cards Graph Mode**: switch between compact degree-weighted graph nodes and full interactive table cards directly inside the graph view.
  - **Graph-Exclusive Export Menu**: export **GraphML 1.0**, **GraphQL SDL**, **ISO SQL:2023 SQL/PGQ**, and **Graph SVG** directly from the Graph Workspace bar.
- **Bidirectional PK/FK Correspondence Highlighting**:
  - Clicking any PK or FK column in either the **ERD Canvas** or **Graph Table-Cards Mode** highlights all matching PK/FK columns across related tables (including composite foreign keys) and lights up connecting relationship edges.
- **Unified Toolbar Export Menu & Premium Code Export Modal**:
  - Dedicated **Export** button in the floating editor toolbar next to Save, Versions, and Theme: dialect-native **SQL DDL** (`SqlDialectRegistry`), hover/click expandable **ORM submenu** (**Prisma**, **Drizzle TS**, **SQLAlchemy 2.0**, **Django**), DBML, Mermaid, JSON, Markdown, and Image exports.
- **Bidirectional ORM Importers (Prisma, Drizzle, SQLAlchemy, Django)**:
  - Import schemas directly from ORM code via **New Diagram Wizard Step 2** (with automatic database provider detection and 1-click dialect alignment), REST `POST /api/v1/diagrams/:id/import`, embedded AI Architect, and MCP `import_schema`.
- **Unified Platform Design System (`platformDesignSystem.css`)**:
  - Consistent glass surfaces, segmented controls, code preview containers, and WCAG-accessible focus states across Light & Dark themes.

### Security & Hardening

- **Anti-CSWSH WebSocket Origin Guard**: validates `Origin` header on `/ws` upgrade handshakes against `Host` and `CORS_ALLOWED_ORIGINS`, blocking Cross-Site WebSocket Hijacking with HTTP `403`.
- **WebSocket Per-Socket Rate Limiter & Auth Guard**: enforces sliding-window message/join rate limits and prevents unauthenticated diagram auto-creation when `AUTH_REQUIRED=true`.
- **Outbound SSRF Protection (`assertSafeOutboundUrl`)**: blocks cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`), non-HTTP protocols, and embedded credentials on LLM and GitHub API URLs while preserving local Ollama support.
- **SQLite WAL Hardening**: added `SAVEPOINT` support for nested `runInTransaction` calls, tuning PRAGMAs (`temp_store=MEMORY`, `cache_size`, `wal_autocheckpoint`), and bounded AI chat retention (300 messages/diagram with chronological recent-window query fix).
- **Frontend Performance & A11y**: added `React.lazy` route code-splitting in `App.jsx`, keyboard `Escape` shortcut in Graph Workspace, and accessible button semantics.

## [1.1.0] - 2026-12-07

### Added

- **Unified 6-Dialect SQL Engine (`SqlDialectRegistry`)**:
  - First-class **MariaDB** dialect adapter supporting native `UUID`, `VECTOR(N)`, `INET4`, `INET6`, `WITH SYSTEM VERSIONING`, `SEQUENCE`, and `ENGINE/CHARSET` options.
  - **PostgreSQL** `pg_dump` sanitizer, `TIMESTAMPTZ`/`TIMETZ`, `JSONB`, `VECTOR`, `GEOGRAPHY`/`GEOMETRY`, `LTREE`, `ULID`, `GENERATED ... AS IDENTITY`, partial/method indexes (`GIN`/`GiST`/`HNSW`), and non-public schemas.
  - Dedicated adapters for **MySQL**, **SQLite** (with native `AUTOINCREMENT`), **MSSQL**, and **Oracle** (preserving `ON DELETE CASCADE` through round-trips).
- **Composite Primary Keys & Composite Foreign Keys**:
  - Full support for multi-column PKs and multi-column FKs across domain model, SQL/DBML import/export, canvas rendering, auditor, and live SQLite enforcement tests.
- **ORM Codecs & Incremental Migration Diff**:
  - Export schemas directly to **Prisma**, **Drizzle TypeScript**, **SQLAlchemy 2.0**, and **Django Models**.
  - Incremental revision-to-revision SQL migration diff generator (`GET /api/v1/diagrams/:id/diff`, MCP `diff_revisions`).
- **Graph Engine, GraphML 1.0, GraphQL SDL & ISO SQL:2023 SQL/PGQ**:
  - Schema topology analyzer (in/out degrees, hubs, bridge tables, orphans, connected components, FK cycles), shortest JOIN pathfinder with generated SQL `JOIN` clauses, multi-hop Blast Radius analyzer with `ON DELETE CASCADE` tracking, and dynamic multi-facet fuzzy search with 1-hop neighbor expansion.
  - Bidirectional **GraphML 1.0 XML** codec (compatible with Gephi, Cytoscape, yEd, NetworkX), **GraphQL SDL** exporter, and **ISO SQL:2023 SQL/PGQ** (`CREATE PROPERTY GRAPH` + `GRAPH_TABLE`) exporter.
  - Interactive **Graph Explorer & Dynamic Search** modal in the editor header with SVG graph visualization, click-to-inspect Blast Radius, JOIN pathfinder, and quick multi-format export.
- **50-Tool MCP Server & Dialect-Aware AI Architect**:
  - Added 6 new read-only tools (`diff_revisions`, `analyze_graph_topology`, `find_table_path`, `analyze_blast_radius`, `dynamic_graph_search`, `get_dialect_capabilities`) bringing the Streamable HTTP MCP server to **50 tools**.
  - Injected native dialect guidance into the embedded AI Architect system prompt and unlocked all 11 export formats across AI, MCP, HTTP, and GitHub GitOps Sync.
- **Canvas & UX Improvements**:
  - **Crow's Foot** cardinality notation toggle alongside classic notation.
  - `Space + Drag` canvas panning and `Shift + Wheel` horizontal scrolling.
  - Read-only SQLite live database introspector (`SqliteReadOnlyIntrospector`).
  - HTTP LAN clipboard fallback for non-HTTPS self-hosted deployments.
- **CI & Verification**:
  - Live **PostgreSQL 17** and **MariaDB 11.7** DDL execution job in GitHub Actions CI.
  - Full HTTP + Streamable HTTP MCP E2E integration tests covering Graph, ORM, Diff, Dialect Capabilities, and all 50 MCP tools.

### Fixed

- Fixed `CHECK [object Object]` serialization bug in SQL export.
- Fixed invalid size suffixes on MySQL/MariaDB `TINYTEXT`, `MEDIUMTEXT`, and `LONGTEXT`.
- Fixed `one_to_many` foreign key direction resolution via unified `resolveForeignKey`.
- Fixed `manifest.json` generation trigger in GitHub GitOps Sync when exporting extended ORM/Graph formats.
- Deduplicated `:latest` Docker image tag in `.github/workflows/docker.yml`.

## [1.0.0] - 2026-12-03

### Added

- Initial self-hosted enterprise release of **drawDB Platform**:
  - Multi-user authentication (scrypt + HttpOnly sessions), Personal API Keys (`ddb_live_...`), Workspaces, Teams, and RBAC (`owner`, `admin`, `editor`, `viewer`).
  - Real-time collaborative editing via WebSockets with live presence, cursors, and optimistic concurrency.
  - Manual numbered Versions (`v1`, `v2`, ...) and automatic Change history with one-click restore.
  - Bidirectional GitHub GitOps synchronization (Commit & Pull Request workflows).
  - Embedded AI Architect assistant (BYOK OpenAI/Anthropic/Gemini/OpenRouter/Ollama) and 44-tool Streamable HTTP MCP server.
  - Multi-arch Docker image (`linux/amd64`, `linux/arm64`) published to GHCR.
