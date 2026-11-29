import { describe, expect, it } from "vitest";
import { mockEmbedding } from "@/lib/ai/mock";
import { canBypassMock } from "@/lib/ai/client";
import type { ResolvedAiSettings } from "@/lib/ai/settings";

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

/**
 * A module's `preferReal` may override MOCK_AI from the environment, but mock
 * mode switched on in the admin settings promises "no provider calls".
 */
describe("canBypassMock", () => {
  const settings = (
    over: Partial<ResolvedAiSettings> & { mockSource?: "db" | "env" },
  ): ResolvedAiSettings => ({
    baseUrl: null,
    apiKey: "sk-test",
    chatModel: "m",
    embeddingModel: "e",
    mocked: true,
    source: {
      baseUrl: "default",
      apiKey: "env",
      chatModel: "env",
      embeddingModel: "env",
      mockMode: over.mockSource ?? "env",
    },
    ...over,
  });

  it("lets a module bypass MOCK_AI set in the environment", () => {
    expect(canBypassMock(settings({ mockSource: "env" }))).toBe(true);
  });

  it("never bypasses mock mode an admin switched on", () => {
    expect(canBypassMock(settings({ mockSource: "db" }))).toBe(false);
  });

  it("cannot bypass without an API key", () => {
    expect(canBypassMock(settings({ mockSource: "env", apiKey: "" }))).toBe(false);
  });
});
