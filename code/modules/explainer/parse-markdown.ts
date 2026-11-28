/**
 * A deliberately small markdown reader for model-written explanations.
 *
 * It supports exactly what an explanation needs — paragraphs, headings, bullet
 * and numbered lists, **bold**, *italic* and `code` — and turns it into plain
 * data, never HTML. The renderer builds React elements from these blocks, and
 * React escapes text, so nothing the model writes can inject markup. A library
 * would also work, but would add a dependency tree for a handful of rules, and
 * links and raw HTML are precisely what should NOT be supported here.
 *
 * Pure (no React, no DOM) so it is unit-tested directly.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string };

export type Block =
  | { type: "paragraph"; inline: Inline[] }
  | { type: "heading"; inline: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] };

// Underscore emphasis is not supported on purpose: snake_case_terms are common
// in technical material and would be mangled into italics.
const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|`[^`\n]+`)/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE_RE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > last) out.push({ type: "text", text: source.slice(last, start) });
    if (token.startsWith("**")) out.push({ type: "bold", text: token.slice(2, -2) });
    else if (token.startsWith("`")) out.push({ type: "code", text: token.slice(1, -1) });
    else out.push({ type: "italic", text: token.slice(1, -1) });
    last = start + token.length;
  }
  if (last < source.length) out.push({ type: "text", text: source.slice(last) });
  return out;
}

const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*)$/;
const BULLET_RE = /^\s*[-*+]\s+(.*)$/;
const NUMBERED_RE = /^\s*\d+[.)]\s+(.*)$/;

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: Inline[][] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", inline: parseInline(paragraph.join(" ")) });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ type: "list", ordered: list.ordered, items: list.items });
      list = null;
    }
  };

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();

    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", inline: parseInline(heading[1].trim()) });
      continue;
    }

    const bullet = BULLET_RE.exec(line);
    const numbered = bullet ? null : NUMBERED_RE.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      flushParagraph();
      const ordered = Boolean(numbered);
      // a switch between bullet and numbered starts a new list
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(parseInline(item[1].trim()));
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }

  flushParagraph();
  flushList();
  return blocks;
}

/** The text with all markdown markers removed, for reading aloud. */
export function markdownToPlainText(source: string): string {
  const flat = (inline: Inline[]) => inline.map((i) => i.text).join("");
  return parseMarkdown(source)
    .map((block) =>
      block.type === "list"
        ? block.items.map(flat).join(". ")
        : flat(block.inline),
    )
    .join("\n\n");
}
