import { createHash } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "@/lib/env";

/**
 * Deterministic offline stand-ins for model calls. Used when MOCK_AI=1 or no
 * API key is set, so the app is fully demoable with no network and no cost.
 */

/** Stable pseudo-embedding derived from the text's hash. Same text -> same
 *  vector, similar text -> unrelated vector (good enough to exercise the
 *  query path, not to produce meaningful rankings). */
export function mockEmbedding(text: string): number[] {
  const seedBytes = createHash("sha256").update(text).digest();
  const out = new Array<number>(EMBEDDING_DIMENSIONS);
  let state = seedBytes.readUInt32BE(0) || 1;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    // xorshift32 — cheap, deterministic, no dependencies
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = state / 0xffffffff - 0.5;
  }
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0)) || 1;
  return out.map((v) => v / norm);
}

export function mockChat(prompt: string): string {
  return `[MOCK_AI] No model was called. Prompt began: ${prompt.slice(0, 120)}`;
}

/**
 * Fills a JSON-schema-shaped object with plausible placeholder data so
 * `structured()` keeps its contract in mock mode.
 */
export function mockStructured<T>(hint: MockHint): T {
  return hint() as T;
}

export type MockHint = () => unknown;
