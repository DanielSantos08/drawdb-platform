import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DomainError } from "../../domain/errors.js";

const ALGO = "aes-256-gcm";
const IV_BYTES = 12;

export class SecretVault {
  private readonly key: Buffer;

  constructor(options: { masterKey?: string; keyFilePath?: string } = {}) {
    const rawMaster = this.resolveMasterSecret(options);
    const derived = hkdfSync(
      "sha256",
      Buffer.from(rawMaster, "utf8"),
      Buffer.from("drawdb-platform-vault-salt-v1", "utf8"),
      Buffer.from("aes-256-gcm-encryption-key", "utf8"),
      32,
    );
    this.key = Buffer.from(derived);
  }

  private resolveMasterSecret(options: {
    masterKey?: string;
    keyFilePath?: string;
  }): string {
    const envKey = options.masterKey?.trim() || process.env.MASTER_KEY?.trim();
    if (envKey) return envKey;

    if (options.keyFilePath) {
      const resolved = path.resolve(options.keyFilePath);
      if (fs.existsSync(resolved)) {
        return fs.readFileSync(resolved, "utf8").trim();
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const generated = randomBytes(32).toString("hex");
      fs.writeFileSync(resolved, generated, { mode: 0o600 });
      return generated;
    }

    // Ephemeral secret for in-memory test instances
    return randomBytes(32).toString("hex");
  }

  encrypt(plainText: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGO, this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plainText, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
  }

  decrypt(payload: string): string {
    const parts = payload.split(":");
    if (parts.length !== 4 || parts[0] !== "v1") {
      throw new DomainError(
        "Malformed encrypted secret payload.",
        "VAULT_DECRYPT_ERROR",
        500,
      );
    }

    try {
      const iv = Buffer.from(parts[1]!, "base64");
      const authTag = Buffer.from(parts[2]!, "base64");
      const ciphertext = Buffer.from(parts[3]!, "base64");

      const decipher = createDecipheriv(ALGO, this.key, iv);
      decipher.setAuthTag(authTag);
      const plain = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return plain.toString("utf8");
    } catch {
      throw new DomainError(
        "Encrypted secret authentication failed or was tampered with.",
        "VAULT_TAMPERED",
        500,
      );
    }
  }
}
