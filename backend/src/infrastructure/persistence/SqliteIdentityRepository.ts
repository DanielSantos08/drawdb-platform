import type { DatabaseSync } from "node:sqlite";
import type {
  ApiKeyMeta,
  ApiKeyScope,
  AuthSession,
  InstanceRole,
  User,
  UserPreferences,
  UserWithPasswordHash,
} from "../../domain/entities/security.js";
import type {
  CreateApiKeyParams,
  CreateSessionParams,
  CreateUserParams,
  IIdentityRepository,
} from "../../domain/ports/securityPorts.js";
import { runInTransaction } from "./sqliteDatabase.js";

interface UserRow {
  id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_color: string;
  password_hash: string;
  instance_role: InstanceRole;
  preferences_json: string | null;
  created_at: string;
  updated_at: string;
}

interface SessionJoinRow extends UserRow {
  session_id: string;
  session_user_id: string;
  ip_address: string | null;
  user_agent: string | null;
  expires_at: string;
  last_seen_at: string;
  session_created_at: string;
}

interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes_json: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface ApiKeyJoinRow extends UserRow {
  ak_id: string;
  ak_user_id: string;
  ak_name: string;
  ak_prefix: string;
  ak_scopes_json: string;
  ak_expires_at: string | null;
  ak_last_used_at: string | null;
  ak_revoked_at: string | null;
  ak_created_at: string;
}

function parsePreferences(raw: string | null | undefined): UserPreferences {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as UserPreferences)
      : {};
  } catch {
    return {};
  }
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    instanceRole: row.instance_role,
    preferences: parsePreferences(row.preferences_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapApiKey(row: ApiKeyRow): ApiKeyMeta {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: JSON.parse(row.scopes_json) as ApiKeyScope[],
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export class SqliteIdentityRepository implements IIdentityRepository {
  constructor(private readonly db: DatabaseSync) {}

  countUsers(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM users`)
      .get() as { cnt: number };
    return Number(row.cnt);
  }

  createUser(params: CreateUserParams): User {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (
          id, email, username, display_name, avatar_color,
          password_hash, instance_role, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.email.trim().toLowerCase(),
        params.username.trim(),
        params.displayName.trim(),
        params.avatarColor,
        params.passwordHash,
        params.instanceRole,
        now,
        now,
      );
    return this.findUserById(params.id)!;
  }

  findUserById(id: string): User | null {
    const row = this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(id) as unknown as UserRow | undefined;
    return row ? mapUser(row) : null;
  }

  findUserWithHashByIdentifier(identifier: string): UserWithPasswordHash | null {
    const clean = identifier.trim();
    const row = this.db
      .prepare(
        `SELECT * FROM users
         WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
         LIMIT 1`,
      )
      .get(clean, clean) as unknown as UserRow | undefined;
    if (!row) return null;
    return {
      ...mapUser(row),
      passwordHash: row.password_hash,
    };
  }

  findUserByEmailOrUsername(email: string, username: string): User | null {
    const row = this.db
      .prepare(
        `SELECT * FROM users
         WHERE email = ? COLLATE NOCASE OR username = ? COLLATE NOCASE
         LIMIT 1`,
      )
      .get(email.trim(), username.trim()) as unknown as UserRow | undefined;
    return row ? mapUser(row) : null;
  }

  updateUserProfile(
    userId: string,
    patch: {
      displayName?: string;
      avatarColor?: string;
      passwordHash?: string;
    },
  ): User | null {
    return runInTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT * FROM users WHERE id = ?`)
        .get(userId) as unknown as UserRow | undefined;
      if (!existing) return null;

      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE users
           SET display_name = ?,
               avatar_color = ?,
               password_hash = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.displayName?.trim() || existing.display_name,
          patch.avatarColor || existing.avatar_color,
          patch.passwordHash || existing.password_hash,
          now,
          userId,
        );

      return this.findUserById(userId);
    });
  }

  updateUserPreferences(
    userId: string,
    preferences: UserPreferences,
  ): User | null {
    return runInTransaction(this.db, () => {
      const existing = this.db
        .prepare(`SELECT * FROM users WHERE id = ?`)
        .get(userId) as unknown as UserRow | undefined;
      if (!existing) return null;

      const current = parsePreferences(existing.preferences_json);
      const merged: UserPreferences = {
        ...current,
        ...preferences,
        ...(current.editor || preferences.editor
          ? { editor: { ...current.editor, ...preferences.editor } }
          : {}),
      };
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE users
           SET preferences_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(merged), now, userId);

      return this.findUserById(userId);
    });
  }

  listSessionsByUser(userId: string, nowIso: string): AuthSession[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, ip_address, user_agent, expires_at, last_seen_at, created_at
         FROM auth_sessions
         WHERE user_id = ? AND expires_at > ?
         ORDER BY last_seen_at DESC`,
      )
      .all(userId, nowIso) as unknown as Array<{
      id: string;
      user_id: string;
      ip_address: string | null;
      user_agent: string | null;
      expires_at: string;
      last_seen_at: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      expiresAt: r.expires_at,
      lastSeenAt: r.last_seen_at,
      createdAt: r.created_at,
    }));
  }

  deleteSessionById(userId: string, sessionId: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE id = ? AND user_id = ?`)
      .run(sessionId, userId);
    return Number(res.changes) > 0;
  }

  deleteOtherUserSessions(userId: string, keepSessionId: string): number {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE user_id = ? AND id != ?`)
      .run(userId, keepSessionId);
    return Number(res.changes);
  }

  createSession(params: CreateSessionParams): AuthSession {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO auth_sessions (
          id, user_id, token_hash, ip_address, user_agent,
          expires_at, last_seen_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.userId,
        params.tokenHash,
        params.ipAddress,
        params.userAgent,
        params.expiresAt,
        now,
        now,
      );

    return {
      id: params.id,
      userId: params.userId,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      expiresAt: params.expiresAt,
      lastSeenAt: now,
      createdAt: now,
    };
  }

  findValidSessionByHash(
    tokenHash: string,
    nowIso: string,
  ): { session: AuthSession; user: User } | null {
    const row = this.db
      .prepare(
        `SELECT u.*,
                s.id AS session_id,
                s.user_id AS session_user_id,
                s.ip_address,
                s.user_agent,
                s.expires_at,
                s.last_seen_at,
                s.created_at AS session_created_at
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, nowIso) as unknown as SessionJoinRow | undefined;

    if (!row) return null;

    return {
      user: mapUser(row),
      session: {
        id: row.session_id,
        userId: row.session_user_id,
        ipAddress: row.ip_address,
        userAgent: row.user_agent,
        expiresAt: row.expires_at,
        lastSeenAt: row.last_seen_at,
        createdAt: row.session_created_at,
      },
    };
  }

  touchSession(sessionId: string, nowIso: string, newExpiresAt?: string): void {
    if (newExpiresAt) {
      this.db
        .prepare(
          `UPDATE auth_sessions
           SET last_seen_at = ?, expires_at = ?
           WHERE id = ?`,
        )
        .run(nowIso, newExpiresAt, sessionId);
    } else {
      this.db
        .prepare(`UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?`)
        .run(nowIso, sessionId);
    }
  }

  deleteSessionByHash(tokenHash: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`)
      .run(tokenHash);
    return Number(res.changes) > 0;
  }

  deleteAllUserSessions(userId: string): number {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE user_id = ?`)
      .run(userId);
    return Number(res.changes);
  }

  purgeExpiredSessions(nowIso: string): number {
    const res = this.db
      .prepare(`DELETE FROM auth_sessions WHERE expires_at <= ?`)
      .run(nowIso);
    return Number(res.changes);
  }

  createApiKey(params: CreateApiKeyParams): ApiKeyMeta {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO api_keys (
          id, user_id, name, key_prefix, key_hash,
          scopes_json, expires_at, last_used_at, revoked_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      )
      .run(
        params.id,
        params.userId,
        params.name.trim(),
        params.keyPrefix,
        params.keyHash,
        JSON.stringify(params.scopes),
        params.expiresAt,
        now,
      );

    const row = this.db
      .prepare(`SELECT * FROM api_keys WHERE id = ?`)
      .get(params.id) as unknown as ApiKeyRow;
    return mapApiKey(row);
  }

  listApiKeysByUser(userId: string): ApiKeyMeta[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM api_keys
         WHERE user_id = ?
         ORDER BY created_at DESC`,
      )
      .all(userId) as unknown as ApiKeyRow[];
    return rows.map(mapApiKey);
  }

  findActiveApiKeyByHash(
    keyHash: string,
    nowIso: string,
  ): { apiKey: ApiKeyMeta; user: User } | null {
    const row = this.db
      .prepare(
        `SELECT u.*,
                k.id AS ak_id,
                k.user_id AS ak_user_id,
                k.name AS ak_name,
                k.key_prefix AS ak_prefix,
                k.scopes_json AS ak_scopes_json,
                k.expires_at AS ak_expires_at,
                k.last_used_at AS ak_last_used_at,
                k.revoked_at AS ak_revoked_at,
                k.created_at AS ak_created_at
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         WHERE k.key_hash = ?
           AND k.revoked_at IS NULL
           AND (k.expires_at IS NULL OR k.expires_at > ?)`,
      )
      .get(keyHash, nowIso) as unknown as ApiKeyJoinRow | undefined;

    if (!row) return null;

    return {
      user: mapUser(row),
      apiKey: {
        id: row.ak_id,
        userId: row.ak_user_id,
        name: row.ak_name,
        keyPrefix: row.ak_prefix,
        scopes: JSON.parse(row.ak_scopes_json) as ApiKeyScope[],
        expiresAt: row.ak_expires_at,
        lastUsedAt: row.ak_last_used_at,
        revokedAt: row.ak_revoked_at,
        createdAt: row.ak_created_at,
      },
    };
  }

  touchApiKeyLastUsed(apiKeyId: string, nowIso: string): void {
    this.db
      .prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`)
      .run(nowIso, apiKeyId);
  }

  revokeApiKey(userId: string, apiKeyId: string, nowIso: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE api_keys
         SET revoked_at = ?
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
      )
      .run(nowIso, apiKeyId, userId);
    return Number(res.changes) > 0;
  }
}
