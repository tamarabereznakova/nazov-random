import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { env } from "@/lib/env";

/**
 * Encryption for the provider API key at rest.
 *
 * The key is a credential the admin pastes in, so it must not sit in the
 * database in the clear: anyone with a read replica, a backup or a stray SQL
 * console would otherwise walk away with a billable secret. AES-256-GCM gives
 * confidentiality plus tamper detection, and the key is derived from
 * AUTH_SECRET so there is no second secret to manage.
 *
 * The consequence to understand: rotating AUTH_SECRET makes a stored key
 * undecryptable. That is handled as an expected state — the admin page reports
 * it and asks for the key again — rather than as a crash.
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

export class SecretDecryptError extends Error {
  constructor() {
    super(
      "The stored API key could not be decrypted. This normally means AUTH_SECRET changed since it was saved; re-enter the key.",
    );
    this.name = "SecretDecryptError";
  }
}

function derive(salt: Buffer): Buffer {
  // scrypt rather than a bare hash: AUTH_SECRET is operator-chosen and may be
  // low entropy, and this is a one-off cost per encrypt/decrypt.
  return scryptSync(env.AUTH_SECRET, salt, KEY_BYTES);
}

/** Returns `salt.iv.tag.ciphertext`, all base64url. */
export function encryptSecret(plain: string): string {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, derive(salt), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [salt, iv, tag, ciphertext].map((b) => b.toString("base64url")).join(".");
}

export function decryptSecret(stored: string): string {
  const parts = stored.split(".");
  if (parts.length !== 4) throw new SecretDecryptError();

  try {
    const [salt, iv, tag, ciphertext] = parts.map((p) => Buffer.from(p, "base64url"));
    const decipher = createDecipheriv(ALGORITHM, derive(salt), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    // never leak the underlying crypto error — it can hint at key material
    throw new SecretDecryptError();
  }
}

/** Last 4 characters, for showing which key is configured without revealing it. */
export function keyHint(plain: string): string {
  return plain.length <= 4 ? "****" : plain.slice(-4);
}

/** Constant-time compare, for checking a submitted key against the stored one. */
export function secretsEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
