import type { Parser, ParsedBlock } from "../types";

/** Plain text and Markdown. Headings become heading blocks; see parseTextBlocks. */
export const textParser: Parser = {
  key: "text",
  supports(mimeType, fileName) {
    const name = fileName.toLowerCase();
    return (
      mimeType.startsWith("text/") ||
      mimeType === "application/octet-stream" ||
      name.endsWith(".txt") ||
      name.endsWith(".md") ||
      name.endsWith(".markdown")
    );
  },
  async parse(bytes) {
    return { blocks: parseTextBlocks(bytes.toString("utf8")) };
  },
};

/** `## Title`, with optional closing hashes (`## Title ##`). Needs the space. */
const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
/** A line of `===` or `---` underlining the paragraph above it. */
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
/** `---`, `***` or `___` on its own: a divider, not text. */
const THEMATIC_BREAK = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
/** Opening or closing ``` / ~~~ fence. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Splits Markdown (or plain text) into heading and paragraph blocks.
 *
 * Works line by line, not paragraph by paragraph. Teachers often write a
 * heading directly above its text with no blank line ("# Title\nFirst line"),
 * and splitting on blank lines first would glue that heading into the
 * paragraph below — losing it from the chunk's heading trail and leaving a
 * literal "#" in the text.
 *
 * Fenced code blocks are kept verbatim (line breaks included), so a
 * `# comment` inside code is never mistaken for a heading.
 */
export function parseTextBlocks(text: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let paragraph: string[] = [];
  let fence: { char: string; length: number; lines: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      // soft-wrapped lines belong to one paragraph
      blocks.push({ level: 0, text: paragraph.join(" ") });
      paragraph = [];
    }
  };

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      const close = FENCE.exec(line);
      const closesFence =
        close !== null &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length &&
        line.trim() === close[1];
      if (closesFence) {
        if (fence.lines.length > 0) blocks.push({ level: 0, text: fence.lines.join("\n") });
        fence = null;
      } else {
        fence.lines.push(line);
      }
      continue;
    }

    const open = FENCE.exec(line);
    if (open) {
      flushParagraph();
      fence = { char: open[1][0], length: open[1].length, lines: [] };
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      continue;
    }

    const atx = ATX_HEADING.exec(line);
    if (atx) {
      flushParagraph();
      blocks.push({ level: atx[1].length, text: atx[2].trim() });
      continue;
    }

    // "Title\n=====" or "Title\n-----" — the underline turns the paragraph
    // above into a heading. Checked before the divider rule on purpose: in
    // Markdown, "---" straight under text is a heading, not a divider.
    const setext = SETEXT_UNDERLINE.exec(line);
    if (setext && paragraph.length > 0) {
      const headingText = paragraph.join(" ");
      paragraph = [];
      blocks.push({ level: setext[1].startsWith("=") ? 1 : 2, text: headingText });
      continue;
    }

    if (THEMATIC_BREAK.test(line)) {
      flushParagraph();
      continue;
    }

    paragraph.push(line.trim());
  }

  // an unclosed fence still holds real content
  if (fence && fence.lines.length > 0) {
    blocks.push({ level: 0, text: fence.lines.join("\n") });
  }
  flushParagraph();
  return blocks;
}
