import type {
  ApiKeyMeta,
  ApiKeyScope,
  AuthSession,
  InstanceRole,
  User,
  UserPreferences,
  UserWithPasswordHash,
} from "../entities/security.js";

export interface CreateUserParams {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarColor: string;
  passwordHash: string;
  instanceRole: InstanceRole;
}

export interface CreateSessionParams {
  id: string;
  userId: string;
  tokenHash: string;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: string;
}

export interface CreateApiKeyParams {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: ApiKeyScope[];
  expiresAt: string | null;
}

export interface IIdentityRepository {
  countUsers(): number;
  createUser(params: CreateUserParams): User;
  findUserById(id: string): User | null;
  findUserWithHashByIdentifier(identifier: string): UserWithPasswordHash | null;
  findUserByEmailOrUsername(email: string, username: string): User | null;
  updateUserProfile(
    userId: string,
    patch: {
      displayName?: string;
      avatarColor?: string;
      passwordHash?: string;
    },
  ): User | null;
  updateUserPreferences(
    userId: string,
    preferences: UserPreferences,
  ): User | null;

  createSession(params: CreateSessionParams): AuthSession;
  listSessionsByUser(userId: string, nowIso: string): AuthSession[];
  findValidSessionByHash(
    tokenHash: string,
    nowIso: string,
  ): { session: AuthSession; user: User } | null;
  touchSession(sessionId: string, nowIso: string, newExpiresAt?: string): void;
  deleteSessionById(userId: string, sessionId: string): boolean;
  deleteSessionByHash(tokenHash: string): boolean;
  deleteOtherUserSessions(userId: string, keepSessionId: string): number;
  deleteAllUserSessions(userId: string): number;
  purgeExpiredSessions(nowIso: string): number;

  createApiKey(params: CreateApiKeyParams): ApiKeyMeta;
  listApiKeysByUser(userId: string): ApiKeyMeta[];
  findActiveApiKeyByHash(
    keyHash: string,
    nowIso: string,
  ): { apiKey: ApiKeyMeta; user: User } | null;
  touchApiKeyLastUsed(apiKeyId: string, nowIso: string): void;
  revokeApiKey(userId: string, apiKeyId: string, nowIso: string): boolean;
}
