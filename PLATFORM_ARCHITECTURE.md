# drawDB Platform — Technical Architecture Reference

This document details the internal architecture, security design, SQLite data model, RBAC authorization matrix, and integration interfaces of **drawDB Platform** (`DanielSantos08/drawdb-platform`), built on top of the official [**drawDB**](https://github.com/drawdb-io/drawdb) core editor (AGPL-3.0).

---

## 1. Architectural Principles

1. **Minimal Upstream Footprint:** Only 3 upstream files inside `src/` are modified (`src/App.jsx`, `src/pages/Editor.jsx`, `src/components/EditorCanvas/Relationship.jsx`). All platform frontend code lives in `src/platform/` and all backend code lives in `backend/`.
2. **Hexagonal / Clean Backend Architecture:** Strict TypeScript (`tsc --strict`) separated into four layers:
   - `backend/src/domain/`: Pure Zod schemas, domain entities, typed error hierarchy (`DomainError`), repository ports, `deltaReducer`, and `autoLayout`.
   - `backend/src/application/`: Use-case services (`IdentityApplicationService`, `WorkspaceApplicationService`, `AuthorizationService`, `DiagramApplicationService`, `SchemaMutationService`, `CollaborationRoomService`, `PublicShareApplicationService`, `GitHubSyncApplicationService`, `AiArchitectService`).
   - `backend/src/infrastructure/`: Native `node:sqlite` WAL repositories, `SecretVault` (`AES-256-GCM`), `PasswordHasher` (`scrypt`), `TokenHasher` (`SHA-256`), `InMemoryRateLimiter`, `SqlDbmlCodec`, `GitHubRestClient`, `LlmProviderAdapter`, and `InMemoryDomainEventBus`.
   - `backend/src/interfaces/`: Express REST routers, `WebSocketGateway`, and Streamable HTTP + `stdio` MCP server.
3. **Single Unified Enforcement Engine:** `AuthorizationService` evaluates user/workspace/share permissions identically for REST requests, WebSocket room joins & deltas, embedded AI tool calls, and MCP invocations.

---

## 2. Security Architecture

| Layer                         | Mechanism                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Passwords**                 | `crypto.scryptSync` with per-user random 16-byte salt + `crypto.timingSafeEqual` verification and dummy verification against timing user-enumeration.                                                                                                                                     |
| **Interactive Sessions**      | `ddb_sess_...` opaque 256-bit tokens stored strictly as SHA-256 hashes in `auth_sessions`, delivered via `HttpOnly; SameSite=Lax` cookie (`Secure` auto-detected via TLS / `X-Forwarded-Proto`). Browser UI requests (`X-Requested-With: drawdb-ui`) omit raw tokens from JSON responses. |
| **CSRF & CORS**               | Credentialed CORS restricted to explicit `CORS_ALLOWED_ORIGINS` (or loopback by default). State-changing cookie-authenticated `/api/*` requests enforce `Origin === Host` (`403 CSRF_ORIGIN_MISMATCH`).                                                                                   |
| **Session Hygiene**           | Active device inventory (`GET /api/v1/auth/sessions`), per-session revocation, global sign-out, automatic revocation of all other devices on password change, and periodic background purging of expired sessions.                                                                        |
| **API Keys (`ddb_live_...`)** | Stored as SHA-256 hashes with prefix hint, optional expiration (`expiresInDays`), granular scopes (`schema:read`, `schema:write`), and instant revocation.                                                                                                                                |
| **Secrets at Rest**           | `SecretVault` encrypts GitHub tokens, workspace AI provider keys, and public share tokens using authenticated **AES-256-GCM** with key derived from `MASTER_KEY` (or auto-provisioned `0600` `.platform-master.key` stored alongside `DATABASE_PATH` inside `/app/data`).                 |
| **HTTP Hardening**            | `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy`, and `Cache-Control: no-store` on `/api/*` and `/mcp`.                                                                  |

---

## 3. SQLite WAL Data Model

Runtime pragmas enabled on startup: `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 5000`. Multi-step mutations run inside `BEGIN IMMEDIATE` ACID transactions.

| Table                          | Purpose                                                                                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                        | Accounts, scrypt hashes, instance role (`instance_owner` / `member`), synced `preferences_json`                                                                            |
| `auth_sessions`                | SHA-256 hashed sessions, IP, user-agent, sliding expiration, last-seen timestamp                                                                                           |
| `api_keys`                     | SHA-256 hashed personal MCP keys (`ddb_live_...`), scopes, expiration, revocation                                                                                          |
| `workspaces`                   | Personal and Team workspaces (`kind = 'personal' \| 'team'`)                                                                                                               |
| `workspace_members`            | Composite `(workspace_id, user_id)` RBAC memberships (`owner`, `admin`, `editor`, `viewer`)                                                                                |
| `workspace_invites`            | SHA-256 hashed one-time invite tokens (`ddb_inv_...`), optional email lock, role, expiration                                                                               |
| `diagrams`                     | Diagram metadata (`description`, `latest_version`, `revision`, counts) and canonical JSON document                                                                         |
| `diagram_revisions`            | Unified snapshot store distinguishing manual `kind = 'version'` (`version_number`, `metadata_json` with GitHub PR/commit sync links) from automatic `kind = 'change'` logs |
| `user_diagram_stars`           | Per-user favorite diagrams `(user_id, diagram_id)`                                                                                                                         |
| `diagram_share_links`          | Granular public visibility (`disabled`, `public_view`, `public_edit`), hashed + encrypted share token, expiration                                                          |
| `workspace_github_connections` | Encrypted GitHub PAT & API base URL per workspace                                                                                                                          |
| `diagram_github_links`         | Per-diagram repo owner/name/branch/filePath, multi-format `formats_json` (`sql`/`dbml`/`json`/`mermaid`), and `include_version_snapshots` flag                             |
| `workspace_ai_configs`         | Per-workspace LLM provider, base URL, model, and encrypted API key                                                                                                         |
| `diagram_ai_messages`          | Per-diagram AI Architect chat history and recorded tool call outcomes                                                                                                      |

---

## 4. Unified RBAC Matrix

| Capability                                       | `owner` |       `admin`       |  `editor`  |  `viewer`  | Public View (`shareToken`) | Public Edit (`shareToken`) |
| ------------------------------------------------ | :-----: | :-----------------: | :--------: | :--------: | :------------------------: | :------------------------: |
| View diagrams, revisions & export SQL/DBML       |   Yes   |         Yes         |    Yes     |    Yes     |            Yes             |            Yes             |
| Edit schema (REST, WS deltas, AI, MCP write)     |   Yes   |         Yes         |    Yes     | No (`403`) |         No (`403`)         |            Yes             |
| Create manual Versions & restore revisions       |   Yes   |         Yes         |    Yes     | No (`403`) |         No (`403`)         |            Yes             |
| Manage public share link settings                |   Yes   |         Yes         |   Own/WS   | No (`403`) |         No (`403`)         |         No (`403`)         |
| Delete any workspace diagram                     |   Yes   |         Yes         |  Own only  | No (`403`) |         No (`403`)         |         No (`403`)         |
| Manage members, invites, GitHub & AI credentials |   Yes   | Yes (editor/viewer) | No (`403`) | No (`403`) |         No (`403`)         |         No (`403`)         |
| Delete Team workspace                            |   Yes   |     No (`403`)      | No (`403`) | No (`403`) |         No (`403`)         |         No (`403`)         |

---

## 5. MCP Server Tools (50 Total) & Full 8-Tab DER Parity

Exposed at `POST /mcp` (Streamable HTTP) and `backend/src/mcp-stdio.ts` (`stdio`), sharing the same domain mutations and RBAC guards as the embedded AI Architect:

- **Read (`schema:read`, 15 tools):** `list_diagrams`, `get_diagram_overview`, `describe_table`, `search_schema`, `export_schema` (`sql`/`dbml`/`mermaid`/`json`/`prisma`/`drizzle`/`sqlalchemy`/`django`/`graphml`/`graphql`/`pgq`), `diff_revisions`, `list_revisions`, `list_versions`, `analyze_schema_quality`, `analyze_graph_topology`, `find_table_path`, `analyze_blast_radius`, `dynamic_graph_search`, `get_dialect_capabilities`, `get_github_status`.
- **Write, DER Modeling, Versioning & GitOps (`schema:write`, 35 tools):**
  - _Lifecycle & Layout:_ `create_diagram`, `delete_diagram`, `update_diagram_metadata`, `import_schema` (`sql`/`dbml`/`json`/`graphml`), `auto_layout_diagram`, `create_version`, `restore_revision`.
  - _Tables, Columns & Indexes:_ `create_table`, `update_table`, `delete_table`, `add_column`, `update_column`, `delete_column`, `add_index`, `delete_index`.
  - _Native Views:_ `create_view`, `update_view`, `delete_view` (auto-resolves `baseTable`, FK `JOIN ON` clauses, aliased output columns, and `WHERE` conditions).
  - _Relationships, Areas, Notes, Types, Enums & SQL Header:_ `create_relationship`, `update_relationship`, `delete_relationship`, `create_subject_area`, `update_subject_area`, `delete_subject_area`, `add_diagram_note`, `update_diagram_note`, `delete_diagram_note`, `upsert_custom_type`, `delete_custom_type`, `upsert_enum`, `delete_enum`, `set_sql_header`.
  - _GitHub GitOps:_ `link_github_repository`, `push_to_github` (multi-format + `versions/vN/` archives), `pull_from_github` (`sql`/`dbml`/`json`).

Every mutating MCP tool persists to SQLite WAL, records a human-readable `change` entry, and publishes a domain event so connected WebSocket editors update live without refresh.

---

## 6. Upstream Maintenance Strategy

Because platform code is isolated in `src/platform/` and `backend/`, keeping pace with [drawdb-io/drawdb](https://github.com/drawdb-io/drawdb) stays predictable:

```bash
git fetch upstream
git merge upstream/main
npm run lint && npm run build:all && npm run test:backend
```
