import {
  calculateJwkThumbprint,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  importPKCS8,
  type JWK,
} from "jose";
import { decryptSecret, encryptSecret } from "@/lib/ai/secret";

/**
 * Creating, storing and loading the tool's RSA signing key. Nothing here
 * touches the database; keys.ts does the persistence.
 *
 * The private half is encrypted with the same AES-256-GCM scheme, keyed from
 * AUTH_SECRET, that protects the stored AI key. Rotating AUTH_SECRET therefore
 * makes it unreadable, which keys.ts handles by issuing a new key.
 */

export interface StoredKey {
  kid: string;
  publicJwk: JWK;
  privateKeyCipher: string;
}

export interface LoadedKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JWK;
}

export async function generateKeyMaterial(): Promise<StoredKey> {
  const { publicKey, privateKey } = await generateKeyPair("RS256", {
    extractable: true,
    modulusLength: 2048,
  });
  const jwk = await exportJWK(publicKey);
  // the thumbprint is a stable id derived from the key itself
  const kid = await calculateJwkThumbprint(jwk);
  return {
    kid,
    publicJwk: { ...jwk, kid, alg: "RS256", use: "sig" },
    privateKeyCipher: encryptSecret(await exportPKCS8(privateKey)),
  };
}

export async function loadKey(stored: StoredKey): Promise<LoadedKey> {
  const pem = decryptSecret(stored.privateKeyCipher);
  return {
    kid: stored.kid,
    privateKey: await importPKCS8(pem, "RS256"),
    publicJwk: stored.publicJwk,
  };
}
