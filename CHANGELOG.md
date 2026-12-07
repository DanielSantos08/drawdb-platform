# Changelog

All notable changes to **drawDB Platform** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
