import { createHash, randomBytes } from "node:crypto";

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function generateSessionSecret(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = `ddb_sess_${randomBytes(32).toString("base64url")}`;
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
  };
}

export function generatePersonalApiKey(): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const secretPart = randomBytes(28).toString("base64url");
  const rawKey = `ddb_live_${secretPart}`;
  const keyPrefix = rawKey.slice(0, 15);
  return {
    rawKey,
    keyPrefix,
    keyHash: sha256Hex(rawKey),
  };
}
