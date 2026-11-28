import type { Parser, ParsedBlock } from "../types";

/** Plain text and Markdown. ATX headings become heading blocks. */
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
    const text = bytes.toString("utf8");
    const blocks: ParsedBlock[] = [];

    for (const raw of text.split(/\n\s*\n/)) {
      const para = raw.trim();
      if (!para) continue;
      const heading = /^(#{1,6})\s+(.*)$/.exec(para);
      if (heading) {
        blocks.push({ level: heading[1].length, text: heading[2].trim() });
      } else {
        blocks.push({ level: 0, text: para.replace(/\s*\n\s*/g, " ") });
      }
    }
    return { blocks };
  },
};
