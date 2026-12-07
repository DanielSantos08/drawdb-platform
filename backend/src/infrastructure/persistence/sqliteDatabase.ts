import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface SqliteConnectionOptions {
  databasePath?: string;
}

function ensureColumnExists(
  db: DatabaseSync,
  tableName: string,
  columnName: string,
  columnDefinition: string,
): void {
  const cols = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition}`,
    );
  }
}

export function openSqliteConnection(
  options: SqliteConnectionOptions = {},
): DatabaseSync {
  const rawPath =
    options.databasePath ??
    process.env.DATABASE_PATH ??
    path.resolve(process.cwd(), "data/drawdb-platform.sqlite");

  const targetPath =
    rawPath === ":memory:" ? ":memory:" : path.resolve(rawPath);

  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
    PRAGMA wal_autocheckpoint = 1000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#2563eb',
      password_hash TEXT NOT NULL,
      instance_role TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
      ON auth_sessions(user_id);

    CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
      ON auth_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes_json TEXT NOT NULL,
      expires_at TEXT,
      last_used_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_api_keys_user
      ON api_keys(user_id);

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
      kind TEXT NOT NULL DEFAULT 'team',
      created_by_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, user_id),
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_workspace_members_user
      ON workspace_members(user_id);

    CREATE TABLE IF NOT EXISTS diagrams (
      id TEXT PRIMARY KEY,
      workspace_id TEXT,
      owner_user_id TEXT,
      name TEXT NOT NULL,
      database_dialect TEXT NOT NULL DEFAULT 'generic',
      document_json TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      table_count INTEGER NOT NULL DEFAULT 0,
      relationship_count INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      owner_json TEXT,
      updated_by_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_diagrams_updated_at
      ON diagrams(updated_at DESC);

    CREATE TABLE IF NOT EXISTS diagram_revisions (
      revision_id TEXT PRIMARY KEY,
      diagram_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      summary TEXT NOT NULL,
      source TEXT NOT NULL,
      actor_json TEXT,
      document_json TEXT NOT NULL,
      table_count INTEGER NOT NULL DEFAULT 0,
      relationship_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_revisions_diagram_rev
      ON diagram_revisions(diagram_id, revision DESC);

    CREATE TABLE IF NOT EXISTS diagram_share_links (
      id TEXT PRIMARY KEY,
      diagram_id TEXT NOT NULL UNIQUE,
      visibility TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_encrypted TEXT NOT NULL,
      expires_at TEXT,
      created_by_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_share_links_diagram
      ON diagram_share_links(diagram_id);

    CREATE TABLE IF NOT EXISTS workspace_github_connections (
      workspace_id TEXT PRIMARY KEY,
      api_base_url TEXT NOT NULL DEFAULT 'https://api.github.com',
      token_encrypted TEXT NOT NULL,
      token_hint TEXT NOT NULL,
      connected_by_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (connected_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS diagram_github_links (
      diagram_id TEXT PRIMARY KEY,
      repo_owner TEXT NOT NULL,
      repo_name TEXT NOT NULL,
      branch TEXT NOT NULL DEFAULT 'main',
      file_path TEXT NOT NULL DEFAULT 'schema/schema.sql',
      format TEXT NOT NULL DEFAULT 'sql',
      last_commit_sha TEXT,
      last_synced_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS workspace_ai_configs (
      workspace_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'openai_compatible',
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      api_key_encrypted TEXT,
      key_hint TEXT,
      updated_by_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS diagram_ai_messages (
      id TEXT PRIMARY KEY,
      diagram_id TEXT NOT NULL,
      user_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_messages_diagram
      ON diagram_ai_messages(diagram_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS user_diagram_stars (
      user_id TEXT NOT NULL,
      diagram_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, diagram_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (diagram_id) REFERENCES diagrams(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_diagram_stars_user
      ON user_diagram_stars(user_id);

    CREATE TABLE IF NOT EXISTS workspace_invites (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      invited_by_user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (invited_by_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws
      ON workspace_invites(workspace_id);
  `);

  // Safe schema evolution for pre-existing database files
  ensureColumnExists(db, "users", "preferences_json", "TEXT");
  ensureColumnExists(db, "diagrams", "workspace_id", "TEXT");
  ensureColumnExists(db, "diagrams", "owner_user_id", "TEXT");
  ensureColumnExists(db, "diagrams", "description", "TEXT NOT NULL DEFAULT ''");
  ensureColumnExists(db, "diagrams", "latest_version", "INTEGER NOT NULL DEFAULT 0");
  ensureColumnExists(db, "diagram_revisions", "kind", "TEXT NOT NULL DEFAULT 'change'");
  ensureColumnExists(db, "diagram_revisions", "version_number", "INTEGER");
  ensureColumnExists(db, "diagram_revisions", "metadata_json", "TEXT");
  ensureColumnExists(db, "diagram_github_links", "formats_json", "TEXT");
  ensureColumnExists(
    db,
    "diagram_github_links",
    "include_version_snapshots",
    "INTEGER NOT NULL DEFAULT 1",
  );
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_diagrams_workspace
      ON diagrams(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_revisions_diagram_kind
      ON diagram_revisions(diagram_id, kind, created_at DESC);
  `);

  return db;
}

const txDepthByDb = new WeakMap<DatabaseSync, number>();

/**
 * Executes a synchronous callback inside an ACID BEGIN IMMEDIATE transaction.
 * Supports safe nesting via SQLite SAVEPOINTs so composed services never fail
 * with "cannot start a transaction within a transaction".
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepthByDb.get(db) ?? 0;
  const savepointName = `sp_tx_${depth}`;

  if (depth === 0) {
    db.exec("BEGIN IMMEDIATE");
  } else {
    db.exec(`SAVEPOINT ${savepointName}`);
  }
  txDepthByDb.set(db, depth + 1);

  try {
    const result = fn();
    if (depth === 0) {
      db.exec("COMMIT");
    } else {
      db.exec(`RELEASE SAVEPOINT ${savepointName}`);
    }
    return result;
  } catch (err) {
    try {
      if (depth === 0) {
        db.exec("ROLLBACK");
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        db.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  } finally {
    if (depth === 0) {
      txDepthByDb.delete(db);
    } else {
      txDepthByDb.set(db, depth);
    }
  }
}
