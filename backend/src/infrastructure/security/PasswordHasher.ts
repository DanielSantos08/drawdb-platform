import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_BYTES = 16;

// Precomputed dummy hash to prevent user-enumeration timing side-channels
const DUMMY_SALT = Buffer.alloc(SALT_BYTES, 7);
const DUMMY_KEY = scryptSync("dummy-password-guard", DUMMY_SALT, KEY_LEN, {
  N: SCRYPT_N,
  r: SCRYPT_R,
  p: SCRYPT_P,
});

export class PasswordHasher {
  hash(plainPassword: string): string {
    const salt = randomBytes(SALT_BYTES);
    const derived = scryptSync(plainPassword, salt, KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derived.toString("hex")}`;
  }

  verify(plainPassword: string, storedHash: string): boolean {
    const parts = storedHash.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") {
      return false;
    }

    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4]!, "hex");
    const expected = Buffer.from(parts[5]!, "hex");

    if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) {
      return false;
    }

    const actual = scryptSync(plainPassword, salt, expected.length, {
      N: n,
      r,
      p,
    });

    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  }

  verifyDummy(plainPassword: string): void {
    const derived = scryptSync(plainPassword, DUMMY_SALT, KEY_LEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    timingSafeEqual(derived, DUMMY_KEY);
  }
}
