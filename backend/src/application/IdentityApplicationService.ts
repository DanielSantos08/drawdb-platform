import { nanoid } from "nanoid";
import type {
  ApiKeyMeta,
  ApiKeyScope,
  AuthSession,
  AuthenticatedPrincipal,
  User,
  UserPreferences,
} from "../domain/entities/security.js";
import {
  ConflictResourceError,
  DiagramNotFoundError,
  InvalidCredentialsError,
  SchemaValidationError,
} from "../domain/errors.js";
import type { IIdentityRepository } from "../domain/ports/securityPorts.js";
import { PasswordHasher } from "../infrastructure/security/PasswordHasher.js";
import {
  generatePersonalApiKey,
  generateSessionSecret,
  sha256Hex,
} from "../infrastructure/security/TokenHasher.js";

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const AVATAR_PALETTE = [
  "#2563eb",
  "#0d9488",
  "#d97706",
  "#e11d48",
  "#7c3aed",
  "#059669",
];

export class IdentityApplicationService {
  private readonly passwordHasher = new PasswordHasher();
  private onUserRegisteredHooks: Array<(user: User) => void> = [];

  constructor(private readonly identityRepo: IIdentityRepository) {}

  onUserRegistered(hook: (user: User) => void): void {
    this.onUserRegisteredHooks.push(hook);
  }

  hasAnyUser(): boolean {
    return this.identityRepo.countUsers() > 0;
  }

  listSessions(userId: string): AuthSession[] {
    return this.identityRepo.listSessionsByUser(
      userId,
      new Date().toISOString(),
    );
  }

  revokeSessionById(userId: string, sessionId: string): void {
    const deleted = this.identityRepo.deleteSessionById(userId, sessionId);
    if (!deleted) {
      throw new DiagramNotFoundError(sessionId);
    }
  }

  updatePreferences(userId: string, preferences: UserPreferences): User {
    const updated = this.identityRepo.updateUserPreferences(userId, preferences);
    if (!updated) {
      throw new InvalidCredentialsError("User not found.");
    }
    return updated;
  }

  register(params: {
    email: string;
    username: string;
    password: string;
    displayName?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): { user: User; sessionToken: string; expiresAt: string } {
    const email = params.email.trim().toLowerCase();
    const username = params.username.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new SchemaValidationError("Invalid email address.");
    }
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
      throw new SchemaValidationError(
        "Username must be 3-32 characters (letters, numbers, _, ., -).",
      );
    }
    if (params.password.length < 8) {
      throw new SchemaValidationError(
        "Password must be at least 8 characters long.",
      );
    }

    const conflict = this.identityRepo.findUserByEmailOrUsername(email, username);
    if (conflict) {
      throw new ConflictResourceError(
        "A user with that email or username already exists.",
      );
    }

    const isFirstUser = this.identityRepo.countUsers() === 0;
    const id = nanoid(12);
    const avatarColor =
      AVATAR_PALETTE[Math.abs(id.charCodeAt(0)) % AVATAR_PALETTE.length]!;

    const user = this.identityRepo.createUser({
      id,
      email,
      username,
      displayName: params.displayName?.trim() || username,
      avatarColor,
      passwordHash: this.passwordHasher.hash(params.password),
      instanceRole: isFirstUser ? "instance_owner" : "member",
    });

    for (const hook of this.onUserRegisteredHooks) {
      hook(user);
    }

    const issued = this.issueSession(user.id, params.ipAddress, params.userAgent);
    return {
      user,
      sessionToken: issued.rawToken,
      expiresAt: issued.expiresAt,
    };
  }

  login(params: {
    identifier: string;
    password: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): { user: User; sessionToken: string; expiresAt: string } {
    const candidate = this.identityRepo.findUserWithHashByIdentifier(
      params.identifier,
    );

    if (!candidate) {
      this.passwordHasher.verifyDummy(params.password);
      throw new InvalidCredentialsError("Invalid email/username or password.");
    }

    const valid = this.passwordHasher.verify(
      params.password,
      candidate.passwordHash,
    );
    if (!valid) {
      throw new InvalidCredentialsError("Invalid email/username or password.");
    }

    const { passwordHash: _omitted, ...user } = candidate;
    void _omitted;

    const issued = this.issueSession(user.id, params.ipAddress, params.userAgent);
    return {
      user,
      sessionToken: issued.rawToken,
      expiresAt: issued.expiresAt,
    };
  }

  private issueSession(
    userId: string,
    ipAddress?: string | null,
    userAgent?: string | null,
  ): { rawToken: string; expiresAt: string } {
    const { rawToken, tokenHash } = generateSessionSecret();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    this.identityRepo.createSession({
      id: nanoid(14),
      userId,
      tokenHash,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
      expiresAt,
    });
    return { rawToken, expiresAt };
  }

  authenticateSessionToken(rawToken: string): AuthenticatedPrincipal | null {
    if (!rawToken || !rawToken.startsWith("ddb_sess_")) return null;
    const now = new Date();
    const nowIso = now.toISOString();
    const tokenHash = sha256Hex(rawToken);
    const found = this.identityRepo.findValidSessionByHash(tokenHash, nowIso);
    if (!found) return null;

    // Sliding expiration when past half lifetime
    const remainingMs = new Date(found.session.expiresAt).getTime() - now.getTime();
    const newExpiresAt =
      remainingMs < SESSION_TTL_MS / 2
        ? new Date(now.getTime() + SESSION_TTL_MS).toISOString()
        : undefined;

    this.identityRepo.touchSession(found.session.id, nowIso, newExpiresAt);

    return {
      kind: "session",
      user: found.user,
      sessionId: found.session.id,
      scopes: ["schema:read", "schema:write"],
    };
  }

  authenticateApiKey(rawKey: string): AuthenticatedPrincipal | null {
    if (!rawKey || !rawKey.startsWith("ddb_live_")) return null;
    const nowIso = new Date().toISOString();
    const keyHash = sha256Hex(rawKey);
    const found = this.identityRepo.findActiveApiKeyByHash(keyHash, nowIso);
    if (!found) return null;

    this.identityRepo.touchApiKeyLastUsed(found.apiKey.id, nowIso);

    return {
      kind: "api-key",
      user: found.user,
      apiKeyId: found.apiKey.id,
      scopes: found.apiKey.scopes,
    };
  }

  logoutSession(rawToken: string): boolean {
    if (!rawToken) return false;
    return this.identityRepo.deleteSessionByHash(sha256Hex(rawToken));
  }

  logoutAllSessions(userId: string): number {
    return this.identityRepo.deleteAllUserSessions(userId);
  }

  updateProfile(
    userId: string,
    params: {
      displayName?: string;
      avatarColor?: string;
      currentPassword?: string;
      newPassword?: string;
      currentSessionId?: string;
    },
  ): User {
    let nextPasswordHash: string | undefined;
    if (params.newPassword) {
      if (params.newPassword.length < 8) {
        throw new SchemaValidationError(
          "New password must be at least 8 characters long.",
        );
      }
      const existingUser = this.identityRepo.findUserById(userId);
      if (!existingUser) {
        throw new InvalidCredentialsError("User not found.");
      }
      const withHash = this.identityRepo.findUserWithHashByIdentifier(
        existingUser.email,
      );
      if (
        !params.currentPassword ||
        !withHash ||
        !this.passwordHasher.verify(params.currentPassword, withHash.passwordHash)
      ) {
        throw new InvalidCredentialsError("Current password is incorrect.");
      }
      nextPasswordHash = this.passwordHasher.hash(params.newPassword);
    }

    const updated = this.identityRepo.updateUserProfile(userId, {
      displayName: params.displayName,
      avatarColor: params.avatarColor,
      passwordHash: nextPasswordHash,
    });
    if (!updated) {
      throw new InvalidCredentialsError("User not found.");
    }
    // Security best practice: revoking other devices when password changes
    if (nextPasswordHash && params.currentSessionId) {
      this.identityRepo.deleteOtherUserSessions(userId, params.currentSessionId);
    }
    return updated;
  }

  createApiKey(
    userId: string,
    params: {
      name: string;
      scopes: ApiKeyScope[];
      expiresInDays?: number | null;
    },
  ): { rawKey: string; apiKey: ApiKeyMeta } {
    if (!params.name.trim()) {
      throw new SchemaValidationError("API key name cannot be empty.");
    }
    if (!params.scopes.length) {
      throw new SchemaValidationError("At least one scope is required.");
    }

    const { rawKey, keyPrefix, keyHash } = generatePersonalApiKey();
    const expiresAt =
      params.expiresInDays && params.expiresInDays > 0
        ? new Date(
            Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000,
          ).toISOString()
        : null;

    const apiKey = this.identityRepo.createApiKey({
      id: nanoid(12),
      userId,
      name: params.name.trim(),
      keyPrefix,
      keyHash,
      scopes: [...new Set(params.scopes)],
      expiresAt,
    });

    return { rawKey, apiKey };
  }

  listApiKeys(userId: string): ApiKeyMeta[] {
    return this.identityRepo.listApiKeysByUser(userId);
  }

  revokeApiKey(userId: string, apiKeyId: string): void {
    const revoked = this.identityRepo.revokeApiKey(
      userId,
      apiKeyId,
      new Date().toISOString(),
    );
    if (!revoked) {
      throw new DiagramNotFoundError(apiKeyId);
    }
  }
}
