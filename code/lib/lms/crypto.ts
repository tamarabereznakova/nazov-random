import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** An unguessable URL-safe token (32 random bytes by default). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/**
 * SHA-256 hex. State, nonces and login tickets are stored as hashes, so reading
 * the database never reveals a value that could be replayed. These are
 * high-entropy random tokens, so a fast hash is the right tool here (unlike a
 * password).
 */
export function hashToken(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time string comparison; different lengths are simply unequal. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
