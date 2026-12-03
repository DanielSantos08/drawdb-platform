import { z } from "zod";
import { DatabaseDialectSchema } from "./diagram.js";

export const InstanceRoleSchema = z.enum(["instance_owner", "member"]);
export type InstanceRole = z.infer<typeof InstanceRoleSchema>;

export const ApiKeyScopeSchema = z.enum(["schema:read", "schema:write"]);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

export const UserEditorPreferencesSchema = z.object({
  showGrid: z.boolean().optional(),
  snapToGrid: z.boolean().optional(),
  showDataTypes: z.boolean().optional(),
  showCardinality: z.boolean().optional(),
  showRelationshipLabels: z.boolean().optional(),
  showComments: z.boolean().optional(),
  autosave: z.boolean().optional(),
});

export const UserPreferencesSchema = z.object({
  theme: z.enum(["light", "dark"]).optional(),
  language: z.string().min(2).max(16).optional(),
  defaultDatabase: DatabaseDialectSchema.optional(),
  editor: UserEditorPreferencesSchema.optional(),
});

export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export interface User {
  id: string;
  email: string;
  username: string;
  displayName: string;
  avatarColor: string;
  instanceRole: InstanceRole;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface UserWithPasswordHash extends User {
  passwordHash: string;
}

export interface AuthSession {
  id: string;
  userId: string;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface ApiKeyMeta {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export type AuthenticatedPrincipal =
  | {
      kind: "session";
      user: User;
      sessionId: string;
      scopes: ApiKeyScope[];
    }
  | {
      kind: "api-key";
      user: User;
      apiKeyId: string;
      scopes: ApiKeyScope[];
    }
  | {
      kind: "anonymous";
      shareToken?: string;
    };

export function hasScope(
  principal: AuthenticatedPrincipal,
  requiredScope: ApiKeyScope,
): boolean {
  if (principal.kind === "anonymous") return false;
  if (principal.scopes.includes("schema:write")) return true;
  return principal.scopes.includes(requiredScope);
}
