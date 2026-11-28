import type { ParsedBlock } from "./types";

export interface Chunk {
  ordinal: number;
  content: string;
  tokenCount: number;
  /** Heading trail above this chunk, e.g. ["Chapter 2", "Photosynthesis"]. */
  headingPath: string[];
}

export interface ChunkOptions {
  /** Target chunk size in approximate tokens. */
  targetTokens?: number;
  /** Tokens of trailing context repeated into the next chunk. */
  overlapTokens?: number;
}

/** ~4 characters per token is close enough for sizing decisions, and avoids
 *  shipping a tokenizer to the server. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Splits parsed blocks into embeddable chunks.
 *
 * Two rules drive this: never merge text across a heading boundary (it makes
 * retrieval return passages about two unrelated topics), and carry overlap so
 * a sentence split across the boundary is still retrievable from both sides.
 */
export function chunkBlocks(blocks: ParsedBlock[], options: ChunkOptions = {}): Chunk[] {
  const targetTokens = options.targetTokens ?? 800;
  const overlapTokens = options.overlapTokens ?? 100;

  const chunks: Chunk[] = [];
  let headingPath: string[] = [];
  let buffer: string[] = [];
  let bufferTokens = 0;

  const flush = (path: string[]) => {
    if (buffer.length === 0) return;
    const content = buffer.join("\n\n").trim();
    if (!content) {
      buffer = [];
      bufferTokens = 0;
      return;
    }
    chunks.push({
      ordinal: chunks.length,
      content,
      tokenCount: estimateTokens(content),
      headingPath: [...path],
    });

    // seed the next chunk with the tail of this one
    const tail: string[] = [];
    let tailTokens = 0;
    for (let i = buffer.length - 1; i >= 0 && tailTokens < overlapTokens; i--) {
      tail.unshift(buffer[i]);
      tailTokens += estimateTokens(buffer[i]);
    }
    buffer = overlapTokens > 0 ? tail : [];
    bufferTokens = buffer.reduce((s, p) => s + estimateTokens(p), 0);
  };

  for (const block of blocks) {
    if (block.level > 0) {
      // heading: close the current chunk, then descend/ascend the trail
      flush(headingPath);
      buffer = [];
      bufferTokens = 0;
      headingPath = [...headingPath.slice(0, block.level - 1)];
      headingPath[block.level - 1] = block.text;
      headingPath = headingPath.filter((h) => h !== undefined);
      continue;
    }

    for (const piece of splitOversizedParagraph(block.text, targetTokens)) {
      const pieceTokens = estimateTokens(piece);
      if (bufferTokens + pieceTokens > targetTokens && bufferTokens > 0) {
        flush(headingPath);
      }
      buffer.push(piece);
      bufferTokens += pieceTokens;
    }
  }

  flush(headingPath);

  // overlap seeding can leave a final chunk that only repeats the previous one
  return chunks.filter(
    (c, i) => i === 0 || c.content !== chunks[i - 1].content,
  ).map((c, i) => ({ ...c, ordinal: i }));
}

/** A single paragraph larger than the target is split on sentence boundaries. */
function splitOversizedParagraph(text: string, targetTokens: number): string[] {
  if (estimateTokens(text) <= targetTokens) return [text];

  const sentences = text.match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (estimateTokens(current + sentence) > targetTokens && current) {
      out.push(current.trim());
      current = "";
    }
    current += sentence;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
