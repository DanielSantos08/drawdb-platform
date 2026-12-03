<div align="center">
  <img width="64" alt="drawDB logo" src="./src/assets/icon-dark.png" />
  <h1>drawDB Platform</h1>
  <p><strong>Self-Hosted Collaborative SQL Modeling Platform with Workspaces, RBAC, Real-Time Sync, GitHub Versioning, Embedded AI Architect, and Native MCP Server.</strong></p>
</div>

<div align="center">
  <a href="https://github.com/drawdb-io/drawdb"><img src="https://img.shields.io/badge/Upstream-drawdb--io%2Fdrawdb-1f6feb?logo=github" alt="Upstream drawDB" /></a>
  <a href="https://drawdb.app/"><img src="https://img.shields.io/badge/Official%20App-drawdb.app-4b5563" alt="Official drawDB" /></a>
  <a href="https://discord.gg/BrjZgNrmR6"><img src="https://img.shields.io/discord/1196658537208758412.svg?label=Official%20Discord&logo=discord" alt="Official drawDB Discord" /></a>
  <a href="https://x.com/drawDB_"><img src="https://img.shields.io/badge/Official%20X-@drawDB__-000000?logo=x" alt="Official drawDB on X" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-green" alt="AGPL-3.0 License" /></a>
</div>

<br />

<div align="center">
  <img width="920" alt="drawDB Platform Dashboard" src="./docs/screenshots/02-dashboard.png" />
</div>

---

## About This Fork & Official Project Attribution

**drawDB Platform** (`DanielSantos08/drawdb-platform`) is a self-hosted, team-ready platform built as a fork of the official [**drawDB**](https://github.com/drawdb-io/drawdb) project.

All credit for the core ERD canvas, SQL/DBML parser and exporter, starter templates, and database dialect engine belongs to the **drawDB** maintainers and community:

- **Official Web App:** [drawdb.app](https://drawdb.app/)
- **Official Frontend Repository:** [github.com/drawdb-io/drawdb](https://github.com/drawdb-io/drawdb)
- **Official Sharing Server:** [github.com/drawdb-io/drawdb-server](https://github.com/drawdb-io/drawdb-server)
- **Official Community:** [Discord](https://discord.gg/BrjZgNrmR6) · [X (@drawDB\_)](https://x.com/drawDB_)

This fork preserves full compatibility with upstream drawDB by isolating all platform capabilities inside `src/platform/` and `backend/`, touching only **3 upstream source files** (`src/App.jsx`, `src/pages/Editor.jsx`, and `src/components/EditorCanvas/Relationship.jsx`) so upstream improvements can be merged cleanly.

---

## What Differs from Official drawDB

| Area                        | Official drawDB                                            | drawDB Platform (This Fork)                                                                                                                                                                                                                               |
| --------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Entry & Project Hub**     | Marketing landing page at `/` + local IndexedDB modal flow | Dedicated **Auth Portal (`/login`)** → **Dashboard (`/dashboard`)** with instant project open/create, search (`Ctrl+K`), dialect & starred filters, Grid/List views, duplicate/move, and Starter Templates                                                |
| **Storage & Persistence**   | Browser IndexedDB (+ optional external share server)       | Built-in **SQLite WAL** (`node:sqlite`, zero external DB) with ACID transactions, optimistic concurrency, and automatic server persistence                                                                                                                |
| **Identity & Security**     | No built-in multi-user IAM                                 | **scrypt** password hashing, **HttpOnly** cookie sessions, active device management, per-user synced preferences, **AES-256-GCM** `SecretVault`, CSRF Origin checks, invite-only mode (`ALLOW_PUBLIC_SIGNUP=false`), and scoped API Keys (`ddb_live_...`) |
| **Teams & Permissions**     | Single-user browser session                                | Personal + unlimited **Team Workspaces**, one-time **Invite Links** (`ddb_inv_...`), and unified **RBAC** (`owner`, `admin`, `editor`, `viewer`) enforced across REST, WebSocket, and MCP                                                                 |
| **Collaboration & Sharing** | Optional static link sharing                               | **Live WebSocket rooms** with granular delta sync, presence avatars, zoom-aware cursors, and granular public links (**Workspace Restricted**, **Public View-Only**, **Public Collaborative Edit**) with token rotation & expiration                       |
| **Versioning & History**    | Browser-local undo/history                                 | **Manual Versions** (`v1`, `v2`, ...) synced to the header live pill, separated from the automatic server **Changes** sidesheet with one-click rollback                                                                                                   |
| **Relationship Routing**    | Automatic orthogonal routing                               | **Interactive Line Edit Mode**: double-click any relationship line to drag orthogonal segments (`ns-resize` / `ew-resize`), persisted waypoints, Undo/Redo, and Reset route                                                                               |
| **GitHub Integration**      | Manual SQL/DBML export                                     | **Bidirectional GitHub Sync** per workspace & diagram (encrypted PAT, GitHub.com & Enterprise): Push DDL/DBML via **Pull Request** or direct commit, and **Pull** live to all WebSocket collaborators                                                     |
| **AI & MCP Agents**         | Not included                                               | **Embedded Multi-Provider AI Architect** (OpenAI, OpenRouter, Groq, Anthropic, Gemini, local Ollama) with live schema tool calling + **21-Tool MCP Server** (`/mcp` Streamable HTTP & `stdio`)                                                            |
| **Deployment**              | Static frontend container                                  | **Single unified Docker container** serving Frontend SPA, REST API, WebSocket Gateway, MCP Server, and SQLite WAL on port `3000`                                                                                                                          |

### Key Highlights at a Glance

- **Zero-Friction Workflow:** Sign in once at `/` and jump straight into any project or starter template without repetitive setup modals.
- **Strict Tenant & RBAC Enforcement:** `viewer` accounts automatically lock the editor UI into Read-Only mode and are blocked (`403`) across HTTP mutations, WebSocket deltas, version rollbacks, AI tools, and MCP writes.
- **Enterprise-Ready Security Defaults:** `HttpOnly; SameSite=Lax` sessions stored as SHA-256 hashes, `AES-256-GCM` encryption at rest for GitHub/AI/share secrets, automatic revocation of other device sessions on password change, rate limiting on auth endpoints, and `Referrer-Policy: no-referrer` to prevent share-token leakage.
- **Bilingual & Theme-Native UI:** Built with Semi UI design tokens for crisp Light & Dark contrast and complete `en` / `pt-BR` localization synced across devices.

---

## Components & Flows Walkthrough

### 1. Split Authentication & Invite Portal (`/login`, `/invite/:token`)

Handles sign-in, bootstrap instance-admin registration (the first registered account automatically becomes Instance Admin), password strength feedback, invite link inspection/acceptance, and anti-open-redirect protection.

<div align="center">
  <img width="880" alt="Authentication Portal" src="./docs/screenshots/01-auth-portal.png" />
</div>

### 2. Workspace Dashboard & Project Hub (`/dashboard`)

Centralizes all diagrams per workspace with keyboard search (`Ctrl+K`), SQL dialect filtering, per-user starring, version/draft status badges, table/FK counters, Grid/List views, duplicate/rename/move across workspaces, and one-click creation directly into the editor.

<div align="center">
  <img width="880" alt="Workspace Dashboard" src="./docs/screenshots/02-dashboard.png" />
</div>

### 3. Real-Time Collaborative Editor, Versioning & AI Architect (`/editor/diagrams/:id`)

Streams granular schema mutations over WebSockets, keeps the header status badge (`Live · vX`) synchronized with manual **Versions**, exposes the separate **Changes** activity log sidesheet, provides diagram-scoped **GitHub** Push/Pull and **Share** controls, supports double-click interactive relationship line routing, and embeds the floating **AI Architect** side panel.

<div align="center">
  <img width="880" alt="Collaborative Editor and AI Assistant" src="./docs/screenshots/03-editor-workspace.png" />
</div>

### 4. Workspace Integrations — AI Providers & GitHub (`/dashboard/integrations`)

Allows workspace Owners and Admins to configure shared **BYOK / local Ollama** LLM credentials (with one-click presets for OpenAI, OpenRouter, Groq, and Ollama) and **GitHub Personal Access Tokens**, both encrypted at rest with `AES-256-GCM`.

<div align="center">
  <img width="880" alt="Workspace Integrations" src="./docs/screenshots/05-integrations.png" />
</div>

### 5. Personal API Keys & 21-Tool MCP Server (`/dashboard/api-keys`)

Generates scoped, expiring personal keys (`ddb_live_...`, displayed once on creation) with a copy-ready universal **Streamable HTTP** MCP configuration block and a live reference of all **21 MCP tools** (6 read + 15 write/modeling) that inherit the user's workspace RBAC roles.

<div align="center">
  <img width="880" alt="API Keys and MCP Server" src="./docs/screenshots/04-api-keys-mcp.png" />
</div>

---

## Architecture Overview

The backend follows **Hexagonal / Clean Architecture** in strict TypeScript (`tsc --strict`) using Node.js 22's built-in `node:sqlite`, while the frontend isolates all platform modules inside `src/platform/`. For deep schemas, RBAC matrices, and internal contracts, see [PLATFORM_ARCHITECTURE.md](./PLATFORM_ARCHITECTURE.md).

### System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser SPA (React + Vite + Semi UI)"]
    Auth["Auth & Invite Portal\n(/login, /invite/:token)"]
    Dash["Workspace Dashboard\n(/dashboard/*)"]
    Editor["drawDB ERD Editor\n(/editor/diagrams/:id)"]
    Session["PlatformSessionContext\n+ RealtimeCollabClient"]
  end

  subgraph Agents["External Clients"]
    MCPClient["MCP Agents\n(Cursor, Claude, Windsurf, CLI)"]
    GHRemote["GitHub / Enterprise API"]
    LLMRemote["LLM API / Local Ollama"]
  end

  subgraph Server["Unified Node.js 22 Server (:3000)"]
    HTTP["Express REST API\n(/api/v1/* + CSRF + RateLimit)"]
    WS["WebSocket Gateway\n(/ws Rooms & Presence)"]
    MCP["Streamable HTTP MCP\n(/mcp · 21 Tools)"]

    subgraph App["Application Services & Unified RBAC"]
      IAM["Identity & Workspace\nServices"]
      RBAC["AuthorizationService\n(owner/admin/editor/viewer)"]
      DiagSvc["Diagram & SchemaMutation\nServices + DeltaReducer"]
      AISvc["AiArchitectService\n& GitHubSyncService"]
    end

    Bus["InMemoryDomainEventBus"]
    Vault["SecretVault\n(AES-256-GCM)"]
    DB[("SQLite WAL\n13 Normalized Tables")]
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

  DiagSvc --> Bus
  Bus --> WS
  AISvc --> Vault
  AISvc --> GHRemote
  AISvc --> LLMRemote
  IAM --> DB
  DiagSvc --> DB
  Vault --> DB
```

### Real-Time Sync, Versioning & MCP Flow

```mermaid
sequenceDiagram
  participant User as Browser Editor
  participant WS as WebSocket Gateway
  participant Svc as SchemaMutation / DiagramService
  participant MCP as MCP / AI Agent
  participant DB as SQLite WAL

  User->>WS: collab.delta (table/column/relationship update)
  WS->>Svc: applyDelta (RBAC write check)
  Svc->>DB: Save document + debounced Change entry
  Svc-->>WS: Broadcast delta to room peers

  User->>Svc: POST /api/v1/diagrams/:id/versions
  Svc->>DB: Snapshot manual version (latest_version + 1)
  Svc-->>WS: diagram.version_created (updates Live · vX pill)

  MCP->>Svc: create_table / add_column (ddb_live_... + RBAC)
  Svc->>DB: Persist updated schema + Change log
  Svc-->>WS: diagram.snapshot_replaced (live canvas update)
```

### Repository Structure

```text
drawdb-platform/
├── backend/
│   ├── src/
│   │   ├── domain/           # Zod entities, typed errors, ports, deltaReducer, autoLayout
│   │   ├── application/      # IAM, Workspaces, RBAC, Diagrams, Collab, Share, GitHub, AI
│   │   ├── infrastructure/   # SQLite WAL repositories, SecretVault, PasswordHasher, Codecs, LLM & GitHub clients
│   │   ├── interfaces/       # Express REST routers, WebSocketGateway, Streamable HTTP & stdio MCP
│   │   ├── appServer.ts      # Unified HTTP/WS/MCP composition root & security headers
│   │   └── main.ts           # Production entry point
│   └── tests/                # 13 unit, integration, security & E2E test suites (18 tests)
├── src/
│   ├── App.jsx               # Minimal upstream hook: routes & PlatformSessionProvider
│   ├── pages/Editor.jsx      # Minimal upstream hook: PlatformRootProvider & PlatformStateBridge
│   ├── components/EditorCanvas/Relationship.jsx  # Minimal upstream hook: interactive line edit mode
│   └── platform/             # Isolated enterprise frontend layer
│       ├── api/              # Typed REST client with CSRF header & cookie credentials
│       ├── i18n/             # Bilingual en / pt-BR dictionary & error localization
│       ├── pages/            # AuthPortal, Dashboard Shell, Diagrams, Templates, Team, Integrations, API Keys, Settings
│       ├── routes/           # RouteGuards & open-redirect sanitizer
│       ├── routing/          # Pure orthogonal relationship segment dragging engine
│       ├── session/          # Global session, workspace & preference sync provider
│       ├── sync/             # Incoming delta & snapshot state bridge
│       ├── ui/               # HeaderCollabBar, Versions/Changes, AI panel, GitHub modal, Share panel, Cursors
│       └── ws/               # Reconnecting WebSocket client
├── docs/screenshots/         # UI & workflow screenshots
├── Dockerfile                # Multi-stage node:22-alpine runtime (non-root USER node)
├── compose.yml               # Production Docker Compose stack with persistent volume & healthcheck
└── .env.sample               # Documented environment variables
```

---

## Getting Started

### Option 1: Docker Compose (Recommended for Self-Hosting)

```bash
git clone https://github.com/DanielSantos08/drawdb-platform.git
cd drawdb-platform
cp .env.sample .env
docker compose up --build -d
```

Once healthy, access the platform at `http://localhost:3000`:

- **Web Portal & Dashboard:** `http://localhost:3000`
- **REST API Health Check:** `http://localhost:3000/api/v1/health`
- **WebSocket Collaboration:** `ws://localhost:3000/ws`
- **MCP Server (Streamable HTTP):** `http://localhost:3000/mcp`

> **First Run:** The very first account registered automatically becomes the **Instance Admin**. To lock the instance down to invite-only registration afterward, set `ALLOW_PUBLIC_SIGNUP=false` in `.env` and restart the container.

### Option 2: Local Development (Node.js >= 22.5)

```bash
npm install
npm --prefix backend install

# Terminal 1 — Unified Backend (REST + WebSocket + MCP on :3000)
npm run dev:server

# Terminal 2 — Vite Frontend Dev Server with API/WS/MCP proxy (:5173)
npm run dev
```

### Verification Commands

```bash
npm run lint          # ESLint (--max-warnings 0)
npm run build:all     # Production Vite build + Backend strict TypeScript build
npm run test:backend  # All 13 backend unit, integration, security & E2E suites
```

---

## Connecting MCP Clients

Create a personal API key (`ddb_live_...`) under **Dashboard → API Keys & MCP** and add the server to your MCP-compatible client:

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

---

## Syncing with Official Upstream drawDB

To pull upstream editor improvements into your clone or fork:

```bash
git remote add upstream https://github.com/drawdb-io/drawdb.git
git fetch upstream
git merge upstream/main
```

---

## Contributing & Forking This Fork

Contributions, issue reports, security hardening proposals, and derivative forks are all welcome!

### How to Contribute to `DanielSantos08/drawdb-platform`

1. **Fork this repository** on GitHub (`https://github.com/DanielSantos08/drawdb-platform`).
2. **Create a feature or fix branch** from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
3. **Keep upstream isolation intact:** place new platform logic in `backend/` or `src/platform/` and avoid unnecessary edits to upstream drawDB core files.
4. **Follow [Conventional Commits](https://www.conventionalcommits.org/)** in English (`feat(...)`, `fix(...)`, `docs(...)`, `refactor(...)`, `test(...)`, `chore(...)`).
5. **Run all verification checks** before opening your Pull Request:
   ```bash
   npm run lint
   npm run build:all
   npm run test:backend
   ```
6. **Open a Pull Request** describing the motivation, behavior changes, and screenshots for UI updates.

> Want to contribute to the upstream core ERD editor itself? Please follow the official guidelines in [CONTRIBUTING.md](./CONTRIBUTING.md) and open a PR on [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb).

### Forking This Fork

You are free and encouraged to **fork `DanielSantos08/drawdb-platform`** for your own team, organization, or open-source project under the terms of the AGPL-3.0 license. You can track both this repository and the official upstream simultaneously via separate Git remotes (`origin`, `platform`, `upstream`).

---

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**, inherited from the official [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb) repository. See [LICENSE](./LICENSE) for the full text.

In summary:

- You may use, self-host, modify, distribute, and fork this software (including for internal or commercial use).
- You must preserve the original copyright notices and the `LICENSE` file.
- If you run a modified version as a network service accessible to external users, the AGPL-3.0 requires making the corresponding modified source code available to those users under the same license.
