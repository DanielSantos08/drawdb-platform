<div align="center">
  <img width="68" alt="drawDB Platform logo" src="./src/assets/icon-dark.png" />
  <h1>drawDB Platform</h1>
  <p><strong>Self-Hosted Collaborative SQL Modeling Platform — Real-Time Teams, Unified 6-Dialect Engine (MariaDB, PostgreSQL, MySQL, SQLite, MSSQL, Oracle), Interactive Graph Explorer, ORM Codecs, GitHub GitOps, Embedded AI Architect, and a 50-Tool Native MCP Server.</strong></p>

  <p>
    <a href="https://github.com/DanielSantos08/drawdb-platform/releases"><img src="https://img.shields.io/github/v/release/DanielSantos08/drawdb-platform?display_name=tag&color=2563eb&label=Release" alt="Latest Release" /></a>
    <a href="https://github.com/DanielSantos08/drawdb-platform/actions/workflows/build.yml"><img src="https://github.com/DanielSantos08/drawdb-platform/actions/workflows/build.yml/badge.svg" alt="CI Build & Tests" /></a>
    <a href="https://github.com/DanielSantos08/drawdb-platform/pkgs/container/drawdb-platform"><img src="https://img.shields.io/badge/Docker-GHCR%20Multi--Arch-0ea5e9?logo=docker&logoColor=white" alt="GHCR Container Image" /></a>
    <a href="#connecting-mcp-clients-50-tools"><img src="https://img.shields.io/badge/MCP%20Server-50%20Tools-7c3aed" alt="50 MCP Tools" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-16a34a" alt="AGPL-3.0 License" /></a>
    <a href="https://github.com/drawdb-io/drawdb"><img src="https://img.shields.io/badge/Based%20on-drawdb--io%2Fdrawdb-4b5563?logo=github" alt="Official drawDB" /></a>
  </p>

  <p>
    <a href="#quick-start-docker">Quick Start</a> ·
    <a href="#why-drawdb-platform">Why This Platform</a> ·
    <a href="#feature-showcase">Feature Showcase</a> ·
    <a href="#connecting-mcp-clients-50-tools">MCP Server (50 Tools)</a> ·
    <a href="#architecture-overview">Architecture</a> ·
    <a href="./CHANGELOG.md">Changelog</a>
  </p>
</div>

<br />

<div align="center">
  <img width="940" alt="drawDB Platform Real-Time Collaborative ERD Editor" src="./docs/screenshots/03-editor-workspace.png" />
</div>

---

## Quick Start (Docker)

Run the entire stack — React SPA, REST API, WebSocket collaboration engine, 50-tool Streamable HTTP MCP server, and SQLite WAL database — in a single container on port `3000`:

### Option A — Pull Pre-Built Image from GHCR

```bash
docker run -d \
  --name drawdb-platform \
  -p 3000:3000 \
  -v drawdb_data:/app/data \
  ghcr.io/danielsantos08/drawdb-platform:latest
```

### Option B — Build & Run with Docker Compose

```bash
git clone https://github.com/DanielSantos08/drawdb-platform.git
cd drawdb-platform
cp .env.sample .env
docker compose up --build -d
```

Once running, open `http://localhost:3000`:

| Endpoint                             | URL                                   |
| ------------------------------------ | ------------------------------------- |
| **Web Portal & Workspace Dashboard** | `http://localhost:3000`               |
| **Built-In Documentation Portal**    | `http://localhost:3000/docs`          |
| **REST API Health Check**            | `http://localhost:3000/api/v1/health` |
| **Real-Time WebSocket Rooms**        | `ws://localhost:3000/ws`              |
| **Streamable HTTP MCP Server**       | `http://localhost:3000/mcp`           |

---

## Built on Official drawDB

**drawDB Platform** is a self-hosted team platform forked from the official [**drawDB**](https://github.com/drawdb-io/drawdb) project ([drawdb.app](https://drawdb.app/) · [drawdb-server](https://github.com/drawdb-io/drawdb-server) · [Discord](https://discord.gg/BrjZgNrmR6) · [X @drawDB\_](https://x.com/drawDB_)). All credit for the core ERD canvas, SQL/DBML codecs, starter templates, and dialect engine belongs to the official drawDB maintainers.

All platform extensions are cleanly isolated in `src/platform/` and `backend/` (modifying only 3 upstream files: `src/App.jsx`, `src/pages/Editor.jsx`, and `src/components/EditorCanvas/Relationship.jsx`) so upstream updates merge cleanly.

---

## Why drawDB Platform?

| Capability                      | Official drawDB            | drawDB Platform                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Multi-User Auth & Security**  | Local browser storage      | **scrypt** passwords, **HttpOnly** sessions, device inventory, synced preferences, **AES-256-GCM** `SecretVault` persisted in volume, CSRF Origin checks, invite-only mode (`ALLOW_PUBLIC_SIGNUP=false`)                                                                                                                                                |
| **Workspaces & RBAC**           | Single-user browser        | Personal + unlimited **Team Workspaces**, one-time **Invite Links** (`ddb_inv_...`), and unified RBAC (`owner`, `admin`, `editor`, `viewer`) enforced across REST, WebSocket, AI, and MCP                                                                                                                                                               |
| **Real-Time Collaboration**     | Static share snapshots     | Live **WebSocket rooms** with granular delta sync, presence avatars, zoom-aware cursors, and granular public links (**Restricted**, **View-Only**, **Collaborative Edit**) with token rotation & expiry                                                                                                                                                 |
| **Relationship Routing**        | Automatic orthogonal lines | **Interactive Line Edit Mode** — double-click any FK line to drag orthogonal segments (`ns-resize` / `ew-resize`), persisted waypoints, Undo/Redo, and Reset route                                                                                                                                                                                      |
| **Versioning & History**        | Browser-local undo stack   | **Manual Versions** (`v1`, `v2`, ...) synced to the header live pill and linked to GitHub PRs/commits, separated from the automatic server **Changes** sidesheet                                                                                                                                                                                        |
| **Native 6-Dialect Engine**     | Basic dialect templates    | Dedicated `SqlDialectRegistry` adapters for **MariaDB** (native `UUID`, `VECTOR(N)`, `INET4/INET6`, `WITH SYSTEM VERSIONING`), **PostgreSQL** (`pg_dump` sanitizer, `TIMESTAMPTZ`, `JSONB`, `VECTOR`, `LTREE`, partial/method indexes), **MySQL**, **SQLite**, **MSSQL**, and **Oracle** — verified in CI against live **PostgreSQL 17 & MariaDB 11.7** |
| **ORM & Graph Codecs**          | SQL / DBML only            | **Bidirectional** Import & Export for **Prisma**, **Drizzle TS**, **SQLAlchemy 2.0**, and **Django Models**, plus **GraphML 1.0 XML** (Gephi/Cytoscape), **GraphQL SDL**, **ISO SQL:2023 SQL/PGQ** (`CREATE PROPERTY GRAPH`), and incremental **SQL Migration Diff** (`diff_revisions`)                                                                 |
| **Full-Canvas Graph Workspace** | Static table list          | Dedicated **Graph Mode** (Nodes & clickable Table-Cards), 4 layouts + non-overlapping cluster grouping, **bidirectional PK ↔ FK Trace**, 1-hop / 2-hop / Component isolation, **multi-table JOIN pathfinder** (up to 8 tables), **Blast Radius** (`ON DELETE CASCADE`), standalone SVG/PNG graph exports, and synced left-panel visibility             |
| **Rich PDF & Visual Exports**   | Viewport-clipped export    | **Auto-focused visual exports** (PNG, JPEG, SVG, clipboard) that frame all visible objects before capture, **rich multi-page PDF reports** (cover + diagram + full tables/columns/indexes/relationships/views/enums), and **1-click Focus / Fullscreen mode**                                                                                           |
| **In-App Docs & Headless CLI**  | External docs only         | Built-in **multi-page bilingual Documentation Portal (`/docs`)** with nested topic/subtopic navigation, screenshots, and native Shortcuts modal, plus **headless `drawdb-cli`** for CI/CD schema audits, exports, and migration diffs                                                                                                                   |
| **GitHub GitOps Sync**          | Manual file export         | **11-format bidirectional GitHub sync** (`SQL DDL`, `DBML`, lossless `drawDB JSON`, `Mermaid ERD`, `Prisma`, `Drizzle`, `SQLAlchemy`, `Django`, `GraphML`, `GraphQL SDL`, `SQL/PGQ`) with `manifest.json`, immutable `versions/vN/` release archives, Pull Requests, repo file browser, and **Direct Import from GitHub**                               |
| **Embedded AI Architect**       | Not included               | Multi-provider chat (**OpenAI, OpenRouter, Groq, Anthropic, Gemini, local Ollama**) with dialect-aware system prompts, live tool execution covering **all 8 native DER tabs**, graph analytics, migration diffs, deterministic schema quality auditor, and safe Markdown rendering                                                                      |
| **Native MCP Server**           | Not included               | **50-tool Streamable HTTP (`/mcp`) & `stdio` MCP Server** with scoped personal API keys (`ddb_live_...`), graph topology/blast-radius tools, dialect capabilities, ORM/Graph exports, schema auditing, native Views/Types, versioning, and GitHub GitOps                                                                                                |
| **Packaging & Persistence**     | Static frontend container  | **Single multi-arch Docker image** (`linux/amd64`, `linux/arm64`) with embedded **SQLite WAL** (`node:sqlite`, zero external DB required)                                                                                                                                                                                                               |

---

## Feature Showcase

### 1. Full-Canvas Graph Workspace, PK ↔ FK Trace & Topology Inspector

Switch seamlessly between **Diagram (ERD)** and **Graph Mode** on the full canvas: inspect 50+ table schemas in **Nodes** or **Table-Cards** view, group nodes into non-overlapping clusters (Area, Schema, Role, Component), click any **PK or FK** to trace all correspondences bidirectionally, chain up to 8 tables in the **Multi-Table JOIN Path** builder, analyze **Blast Radius** (`ON DELETE CASCADE`), and export unclipped standalone **SVG**, **PNG**, **GraphML**, **GraphQL SDL**, or **SQL/PGQ**.

<div align="center">
  <img width="900" alt="Full-Canvas Graph Workspace and Topology Inspector" src="./docs/screenshots/10-graph-workspace.jpg" />
</div>

### 2. Interactive Relationship Line Edit Mode & 1-Click Focus Mode

Double-click any relationship line to enter dedicated **Line Edit Mode**: drag horizontal (`ns-resize`) or vertical (`ew-resize`) segments freely while preserving strict orthogonality, re-anchoring automatically when tables move, with full Undo/Redo and one-click **Reset route**.

<div align="center">
  <img width="900" alt="Interactive Relationship Line Edit Mode" src="./docs/screenshots/05-line-edit-mode.png" />
</div>

### 3. Embedded AI Architect with Full 8-Tab DER Parity

Bring your own API key (OpenAI, OpenRouter, Groq, Claude, Gemini) or connect a local **Ollama** instance. The embedded architect understands and directly manipulates **all 8 native drawDB DER tabs** — creating real native **Views** (with base table, auto-inferred `JOIN ON`, aliased output columns, and `WHERE` clauses), **Custom Types**, **Enums**, **Indexes**, **Subject Areas**, **Notes**, and **SQL Headers** — alongside a deterministic `analyze_schema_quality` linter (`0–100` score + actionable findings), instant optimistic messaging, an accessible dynamic loader, and safe Markdown rendering.

<div align="center">
  <img width="900" alt="Embedded AI Architect and Native Views Tab" src="./docs/screenshots/06-ai-assistant.png" />
</div>

### 4. Multi-Format GitHub GitOps & Structured Version Archives

Push schemas via **Pull Request** or **Direct Commit** in one or more formats simultaneously (**SQL DDL**, **DBML**, lossless **drawDB JSON** preserving coordinates/colors/waypoints/views/notes, and **Mermaid ERD** for READMEs), with a live Git tree preview and lossless `.drawdb.json` / `.sql` / `.dbml` Pull back into the canvas.

```text
schemas/core-ecommerce/
├── manifest.json            # Diagram metadata, dialect, version pointer & file index
├── schema.sql               # Executable SQL DDL (tables, types, views & SQL header)
├── schema.dbml              # Human-readable DBML for PR reviews
├── schema.drawdb.json       # Lossless full canvas snapshot (layout, colors, waypoints, notes)
├── schema.mmd               # Mermaid erDiagram ready for docs/wikis
└── versions/
    ├── v1/
    │   ├── metadata.json    # Version summary, author, timestamp & metrics
    │   └── schema.{sql,dbml,drawdb.json,mmd}
    └── v2/
        └── ...
```

<div align="center">
  <img width="900" alt="Multi-Format GitHub GitOps Sync Modal" src="./docs/screenshots/08-github-multiformat.png" />
</div>

### 5. Manual Versions Integrated with GitHub & Separate Changes Log

Create deliberate numbered **Versions** (`v1`, `v2`, ...) directly from the Editor, AI Assistant, or MCP — with optional automatic push to GitHub on save, per-version GitHub push/PR tracking badges, one-click restore, and a separate **Changes** sidesheet for automatic activity logs.

<div align="center">
  <img width="900" alt="Manual Versions Panel Integrated with GitHub" src="./docs/screenshots/07-versions-github-sync.png" />
</div>

### 6. Unified Integrations Hub & 50-Tool MCP Server (`/dashboard/integrations`)

Centralizes workspace-scoped integrations (**AI Assistant** & **GitHub** with a guided 3-step Fine-grained PAT wizard) alongside personal **MCP API Keys (`ddb_live_...`)**, copy-ready universal **Streamable HTTP** config, and the live catalog of all **50 MCP tools** inheriting your workspace RBAC permissions.

<div align="center">
  <img width="900" alt="Unified Integrations Hub and 50 Available MCP Tools" src="./docs/screenshots/09-integrations-mcp.png" />
</div>

### 7. 3-Step New Diagram Wizard with Inline GitHub & ORM Import

Start cleanly with **Details** (Name, Description, Target Workspace) → **Visual Database Engine Picker** (`PostgreSQL`, `MySQL`, `SQLite`, `MariaDB`, `MSSQL`, `Oracle SQL`, `Generic`) → **Start Source** (`Blank canvas`, `Import from database`, `SQL`, `DBML`, `JSON`, or **`Import from GitHub`** with inline PAT connection and repository/branch/file browser).

<div align="center">
  <img width="900" alt="3-Step New Diagram Wizard with GitHub Import" src="./docs/screenshots/04-new-diagram-wizard.png" />
</div>

### 8. Workspace Dashboard & Multi-Tenant Team Hub (`/dashboard`)

Manage personal and team diagrams with `Ctrl+K` instant search, SQL dialect filtering, per-user starring, Grid/List views, duplicate/rename/move across workspaces, Starter Templates, and team RBAC with single-use invite links.

<div align="center">
  <img width="900" alt="Workspace Dashboard" src="./docs/screenshots/02-dashboard.png" />
</div>

### 9. Built-In Multi-Page Documentation Portal (`/docs`, `/docs/:topic/:subtopic`)

Bilingual (`EN` / `PT-BR`) interactive documentation built right into the platform with a 3-column layout (full topic/subtopic tree sidebar, detailed guides with zoomable real screenshots and copyable SQL/ORM/MCP snippets, and per-page table of contents), instant full-text search, and a native Keyboard Shortcuts modal in the editor.

<div align="center">
  <img width="900" alt="Built-In Multi-Page Documentation Portal" src="./docs/screenshots/11-docs-portal.png" />
</div>

### 10. Self-Hosted Authentication & Invite Portal (`/login`, `/invite/:token`)

Clean split-screen portal supporting cookie-only `HttpOnly` sessions, password strength validation, invite link acceptance, anti-open-redirect hardening, and bilingual `EN` / `PT-BR` Light & Dark themes.

<div align="center">
  <img width="900" alt="Authentication Portal" src="./docs/screenshots/01-auth-portal.png" />
</div>

---

## Connecting MCP Clients (50 Tools)

Generate a personal API key (`ddb_live_...`) under **Dashboard → Integrations → MCP & API Keys** and connect Cursor, Claude Desktop, Windsurf, Codex, or any Streamable HTTP MCP client:

```json
{
  "mcpServers": {
    "drawdb-selfhosted": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer ddb_live_YOUR_API_KEY"
      }
    }
  }
}
```

- **Read (`schema:read`, 15 tools):** `list_diagrams`, `get_diagram_overview`, `describe_table`, `search_schema`, `export_schema` (`sql`/`dbml`/`mermaid`/`json`/`prisma`/`drizzle`/`sqlalchemy`/`django`/`graphml`/`graphql`/`pgq`), `diff_revisions`, `list_revisions`, `list_versions`, `analyze_schema_quality`, `analyze_graph_topology`, `find_table_path`, `analyze_blast_radius`, `dynamic_graph_search`, `get_dialect_capabilities`, `get_github_status`.
- **Write, DER Modeling, Versioning & GitOps (`schema:write`, 35 tools):** `create_diagram`, `delete_diagram`, `update_diagram_metadata`, `import_schema` (`sql`/`dbml`/`json`/`graphml`), `auto_layout_diagram`, `create_version`, `restore_revision`, `create_table`, `update_table`, `delete_table`, `add_column`, `update_column`, `delete_column`, `create_relationship`, `update_relationship`, `delete_relationship`, `create_view`, `update_view`, `delete_view`, `add_index`, `delete_index`, `upsert_enum`, `delete_enum`, `upsert_custom_type`, `delete_custom_type`, `add_diagram_note`, `update_diagram_note`, `delete_diagram_note`, `create_subject_area`, `update_subject_area`, `delete_subject_area`, `set_sql_header`, `link_github_repository`, `push_to_github`, `pull_from_github`.

Every mutating MCP call writes to SQLite WAL, logs a readable entry in **Changes**, and broadcasts live updates over WebSockets to all connected browser sessions.

---

## Architecture Overview

The backend follows **Hexagonal / Clean Architecture** in strict TypeScript (`tsc --strict`) using Node.js 22's built-in `node:sqlite`, while all platform frontend code is isolated inside `src/platform/`. For full SQLite schemas, security invariants, and RBAC tables, see [PLATFORM_ARCHITECTURE.md](./PLATFORM_ARCHITECTURE.md).

```mermaid
flowchart LR
  subgraph Client["Browser SPA (React + Vite + Semi UI)"]
    Auth["Auth & Invite Portal\n(/login, /invite/:token)"]
    Dash["Workspace Dashboard\n(/dashboard/*)"]
    Editor["drawDB ERD Editor\n(/editor/diagrams/:id)"]
    Session["PlatformSessionContext\n+ RealtimeCollabClient"]
  end

  subgraph External["External Integrations"]
    MCPClient["MCP Clients\n(Cursor, Claude, Windsurf, CLI)"]
    GHRemote["GitHub / Enterprise API"]
    LLMRemote["LLM APIs / Local Ollama"]
  end

  subgraph Server["Unified Node.js 22 Server (:3000)"]
    HTTP["Express REST API\n(/api/v1/* + CSRF + RateLimit)"]
    WS["WebSocket Gateway\n(/ws Rooms & Presence)"]
    MCP["Streamable HTTP MCP\n(/mcp · 50 Tools)"]

    subgraph App["Application Services & Unified RBAC"]
      IAM["Identity & Workspace\nServices"]
      RBAC["AuthorizationService\n(owner/admin/editor/viewer)"]
      DiagSvc["Diagram & SchemaMutation\nServices + SchemaAuditor"]
      AISvc["AiArchitectService\n& GitHubSyncService"]
    end

    Bus["InMemoryDomainEventBus"]
    Vault["SecretVault\n(AES-256-GCM · /app/data)"]
    DB[("SQLite WAL\n14 Normalized Tables")]
  end

  Auth --> HTTP
  Dash --> HTTP
  Editor --> Session
  Session --> HTTP
  Session <--> WS
  MCPClient --> MCP

  HTTP --> IAM
  HTTP --> RBAC
  HTTP --> DiagSvc
  HTTP --> AISvc
  WS --> RBAC
  WS --> DiagSvc
  MCP --> RBAC
  MCP --> DiagSvc
  MCP --> AISvc

  DiagSvc --> Bus
  Bus --> WS
  AISvc --> Vault
  AISvc --> GHRemote
  AISvc --> LLMRemote
  IAM --> DB
  DiagSvc --> DB
  Vault --> DB
```

### Real-Time Sync, Versioning & GitOps Sequence

```mermaid
sequenceDiagram
  participant User as Browser Editor
  participant WS as WebSocket Gateway
  participant Svc as Diagram & SchemaMutation Services
  participant GH as GitHubSyncService
  participant MCP as MCP / AI Agent
  participant DB as SQLite WAL

  User->>WS: collab.delta (table/view/relationship/waypoints)
  WS->>Svc: applyDelta (RBAC write check)
  Svc->>DB: Persist document + debounced Change log
  Svc-->>WS: Broadcast delta to room peers

  User->>Svc: POST /api/v1/diagrams/:id/versions
  Svc->>DB: Snapshot manual Version (latest_version + 1)
  Svc-->>WS: diagram.version_created (Live · vX badge)

  MCP->>Svc: create_view / add_index / create_version (ddb_live_...)
  Svc->>DB: Persist schema & version + Change log
  Svc-->>WS: diagram.snapshot_replaced (live canvas update)

  MCP->>GH: push_to_github (sql, dbml, json, mermaid + versions/vN/)
  GH->>DB: Attach PR/commit metadata onto Version
```

---

## Local Development

Requires **Node.js >= 22.5**:

```bash
npm install
npm --prefix backend install

# Terminal 1 — Unified Backend (REST + WebSocket + MCP on :3000)
npm run dev:server

# Terminal 2 — Vite Frontend Dev Server with proxy (:5173)
npm run dev
```

### Verification Commands

```bash
npm run lint:all       # Frontend ESLint (--max-warnings 0) + Backend strict TypeScript check
npm run build:all      # Production Vite build + Backend strict TypeScript build
npm run test:frontend  # Frontend core unit suite (PK/FK trace, graph layouts & PT-BR/EN i18n parity)
npm run test:backend   # 23 backend unit, integration, security & E2E suites (53 tests)
```

---

## Contributing & Forking

Contributions, bug reports, security improvements, and derivative forks are welcome!

1. **Fork** [DanielSantos08/drawdb-platform](https://github.com/DanielSantos08/drawdb-platform) and create a branch (`git checkout -b feat/your-feature`).
2. **Keep upstream isolation intact:** place platform changes in `backend/` or `src/platform/` to keep merges from `drawdb-io/drawdb` clean.
3. **Use [Conventional Commits](https://www.conventionalcommits.org/)** in English (`feat(...)`, `fix(...)`, `docs(...)`, `refactor(...)`, `test(...)`, `chore(...)`).
4. **Verify before opening a PR:** run `npm run lint`, `npm run build:all`, and `npm run test:backend`.

> For core upstream ERD editor improvements, please also consider contributing upstream at [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb) following [CONTRIBUTING.md](./CONTRIBUTING.md).

You are free to **fork this fork** for your own team or open-source project under **AGPL-3.0**. To track both this repository and official upstream simultaneously:

```bash
git remote add upstream https://github.com/drawdb-io/drawdb.git
git fetch upstream
git merge upstream/main
```

---

## License

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**, inherited from [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb). See [LICENSE](./LICENSE) for full details.
