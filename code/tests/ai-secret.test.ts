import { beforeAll, describe, expect, it } from "vitest";

// lib/env validates at import time, so the environment must exist first.
beforeAll(() => {
  process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
  process.env.AUTH_SECRET ??= "test-secret-for-unit-tests";
});

const load = async () => import("@/lib/ai/secret");

describe("API key encryption", () => {
  it("round-trips a secret", async () => {
    const { encryptSecret, decryptSecret } = await load();
    const plain = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789";
    expect(decryptSecret(encryptSecret(plain))).toBe(plain);
  });

  it("never stores the plaintext", async () => {
    const { encryptSecret } = await load();
    const plain = "sk-proj-SENSITIVEVALUE";
    const cipher = encryptSecret(plain);
    expect(cipher).not.toContain(plain);
    expect(cipher).not.toContain("SENSITIVE");
  });

  it("produces a different ciphertext each time", async () => {
    const { encryptSecret, decryptSecret } = await load();
    const plain = "sk-same-input";
    const a = encryptSecret(plain);
    const b = encryptSecret(plain);
    // fresh salt and IV per call, so identical input must not be recognisable
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe(plain);
    expect(decryptSecret(b)).toBe(plain);
  });

  it("rejects tampered ciphertext rather than returning garbage", async () => {
    const { encryptSecret, decryptSecret, SecretDecryptError } = await load();
    const cipher = encryptSecret("sk-original");
    const parts = cipher.split(".");
    // flip a byte in the ciphertext segment
    const body = Buffer.from(parts[3], "base64url");
    body[0] ^= 0xff;
    parts[3] = body.toString("base64url");

    expect(() => decryptSecret(parts.join("."))).toThrow(SecretDecryptError);
  });

  it("rejects a malformed value", async () => {
    const { decryptSecret, SecretDecryptError } = await load();
    expect(() => decryptSecret("not-a-cipher")).toThrow(SecretDecryptError);
    expect(() => decryptSecret("")).toThrow(SecretDecryptError);
  });

  it("hints at only the last four characters", async () => {
    const { keyHint } = await load();
    expect(keyHint("sk-proj-abcd1234WXYZ")).toBe("WXYZ");
    expect(keyHint("ab")).toBe("****");
  });

  it("compares secrets without leaking length mismatches as throws", async () => {
    const { secretsEqual } = await load();
    expect(secretsEqual("abc", "abc")).toBe(true);
    expect(secretsEqual("abc", "abd")).toBe(false);
    expect(secretsEqual("abc", "abcd")).toBe(false);
  });
});
