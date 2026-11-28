import { describe, expect, it } from "vitest";
import { chunkBlocks, estimateTokens } from "@/lib/ingest/chunker";
import type { ParsedBlock } from "@/lib/ingest/types";

const para = (text: string): ParsedBlock => ({ level: 0, text });
const heading = (level: number, text: string): ParsedBlock => ({ level, text });

describe("chunkBlocks", () => {
  it("keeps a short document in a single chunk", () => {
    const chunks = chunkBlocks([para("Short body text.")]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].content).toBe("Short body text.");
    expect(chunks[0].headingPath).toEqual([]);
  });

  it("never merges text across a heading boundary", () => {
    const chunks = chunkBlocks([
      heading(1, "Chapter One"),
      para("Body of chapter one."),
      heading(1, "Chapter Two"),
      para("Body of chapter two."),
    ]);

    expect(chunks).toHaveLength(2);
    expect(chunks[0].headingPath).toEqual(["Chapter One"]);
    expect(chunks[1].headingPath).toEqual(["Chapter Two"]);
    expect(chunks[0].content).not.toContain("chapter two");
  });

  it("builds a nested heading trail", () => {
    const chunks = chunkBlocks([
      heading(1, "Biology"),
      heading(2, "Photosynthesis"),
      para("Light is absorbed by chlorophyll."),
    ]);

    expect(chunks[0].headingPath).toEqual(["Biology", "Photosynthesis"]);
  });

  it("pops back up the trail when a higher-level heading follows", () => {
    const chunks = chunkBlocks([
      heading(1, "Biology"),
      heading(2, "Photosynthesis"),
      para("Chloroplast detail."),
      heading(1, "Chemistry"),
      para("Unrelated content."),
    ]);

    expect(chunks[0].headingPath).toEqual(["Biology", "Photosynthesis"]);
    expect(chunks[1].headingPath).toEqual(["Chemistry"]);
  });

  it("splits past the target size and carries overlap forward", () => {
    const blocks = Array.from({ length: 12 }, (_, i) =>
      para(`Paragraph ${i}. ` + "word ".repeat(60)),
    );
    const chunks = chunkBlocks(blocks, { targetTokens: 200, overlapTokens: 60 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // overlap can push a chunk slightly past target; it must stay bounded
      expect(chunk.tokenCount).toBeLessThan(400);
    }
    // the tail of chunk 0 reappears at the head of chunk 1
    const tail = chunks[0].content.split("\n\n").at(-1)!;
    expect(chunks[1].content.startsWith(tail)).toBe(true);
  });

  it("splits a single oversized paragraph on sentence boundaries", () => {
    const giant = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} here.`).join(" ");
    const chunks = chunkBlocks([para(giant)], { targetTokens: 80, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.content.trim().length > 0)).toBe(true);
  });

  it("numbers chunks contiguously from zero", () => {
    const blocks = Array.from({ length: 20 }, (_, i) => para(`Para ${i}. ` + "x ".repeat(80)));
    const chunks = chunkBlocks(blocks, { targetTokens: 150 });

    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it("ignores empty input", () => {
    expect(chunkBlocks([])).toEqual([]);
  });
});

describe("estimateTokens", () => {
  it("scales with length and never returns zero", () => {
    expect(estimateTokens("")).toBe(1);
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });
});
