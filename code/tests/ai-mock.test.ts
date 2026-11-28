import { describe, expect, it } from "vitest";
import { mockEmbedding } from "@/lib/ai/mock";

/**
 * Mock vectors must match whatever width the database column has, since the
 * width now comes from the database rather than a constant. If this drifted,
 * mock-mode ingestion would fail on insert instead of working offline.
 */
describe("mockEmbedding", () => {
  it.each([384, 1024, 1536])("returns exactly the requested width (%i)", (width) => {
    expect(mockEmbedding("hello", width)).toHaveLength(width);
  });

  it("is deterministic: the same text gives the same vector", () => {
    expect(mockEmbedding("photosynthesis", 1024)).toEqual(mockEmbedding("photosynthesis", 1024));
  });

  it("gives different text a different vector", () => {
    expect(mockEmbedding("calvin cycle", 1024)).not.toEqual(mockEmbedding("limiting factors", 1024));
  });

  it("is unit length, so cosine distance behaves", () => {
    const v = mockEmbedding("anything", 1024);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 6);
  });
});
