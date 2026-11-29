import type { JWK } from "jose";
import { prisma } from "@/lib/db";
import { SecretDecryptError } from "@/lib/ai/secret";
import { generateKeyMaterial, loadKey, type LoadedKey, type StoredKey } from "./key-material";

/**
 * The tool's signing key, created on first use and kept in the database so it
 * survives restarts and is shared by every instance. The public half is served
 * at /api/lti/jwks for the platform to fetch.
 *
 * The database is always the source of truth. Two requests racing to create the
 * first key would otherwise each keep their own, and one would then sign with a
 * key that is not the one published.
 */
let cached: LoadedKey | null = null;

const toStored = (row: {
  kid: string;
  publicJwk: unknown;
  privateKeyCipher: string;
}): StoredKey => ({
  kid: row.kid,
  publicJwk: row.publicJwk as JWK,
  privateKeyCipher: row.privateKeyCipher,
});

export async function getToolKey(): Promise<LoadedKey> {
  if (cached) return cached;

  let row = await prisma.lmsKey.findUnique({ where: { id: "current" } });

  if (row) {
    try {
      cached = await loadKey(toStored(row));
      return cached;
    } catch (err) {
      if (!(err instanceof SecretDecryptError)) throw err;
      // AUTH_SECRET changed since the key was stored, so the private half can no
      // longer be read. Issue a new key; platforms re-fetch the key set by URL.
      console.warn("[lms] stored signing key is unreadable (AUTH_SECRET changed); issuing a new one");
      const material = await generateKeyMaterial();
      // compare-and-swap on the old ciphertext: if another instance already
      // replaced it, this is a no-op and we simply read theirs
      await prisma.lmsKey.updateMany({
        where: { id: "current", privateKeyCipher: row.privateKeyCipher },
        data: { ...material, publicJwk: material.publicJwk as object },
      });
    }
  } else {
    const material = await generateKeyMaterial();
    // first writer wins; a concurrent creator's insert is skipped, not overwritten
    await prisma.lmsKey.createMany({
      data: [{ id: "current", ...material, publicJwk: material.publicJwk as object }],
      skipDuplicates: true,
    });
  }

  row = await prisma.lmsKey.findUniqueOrThrow({ where: { id: "current" } });
  cached = await loadKey(toStored(row));
  return cached;
}

/** The key set to publish: public keys only. */
export async function getPublicJwks(): Promise<{ keys: JWK[] }> {
  const key = await getToolKey();
  return { keys: [key.publicJwk] };
}
