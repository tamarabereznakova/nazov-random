import type { Parser, ParsedBlock } from "../types";

/**
 * .docx via mammoth. We convert to HTML rather than raw text specifically to
 * keep heading levels — the chunker uses them to avoid splitting mid-topic.
 */
export const docxParser: Parser = {
  key: "docx",
  supports(mimeType, fileName) {
    return (
      mimeType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      fileName.toLowerCase().endsWith(".docx")
    );
  },
  async parse(bytes) {
    const mammoth = await import("mammoth");
    const { value: html } = await mammoth.convertToHtml({ buffer: bytes });
    return { blocks: htmlToBlocks(html) };
  },
};

/** Minimal tag-walk — enough for mammoth's narrow output vocabulary, and
 *  avoids pulling a DOM parser into the server bundle. */
function htmlToBlocks(html: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const tagRe = /<(h[1-6]|p|li)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const text = decodeEntities(match[2].replace(/<[^>]+>/g, " ")).trim();
    if (!text) continue;
    const level = tag.startsWith("h") ? Number(tag[1]) : 0;
    blocks.push({ level, text });
  }
  return blocks;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ");
}
