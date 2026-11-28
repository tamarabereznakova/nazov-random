import { describe, expect, it } from "vitest";
import { isSupportedUpload, parserFor } from "@/lib/ingest/parsers";
import { textParser } from "@/lib/ingest/parsers/text";

describe("parser selection", () => {
  it("routes .docx to the docx parser", () => {
    expect(parserFor("application/octet-stream", "notes.docx")?.key).toBe("docx");
  });

  it("routes markdown and plain text to the text parser", () => {
    expect(parserFor("text/markdown", "notes.md")?.key).toBe("text");
    expect(parserFor("text/plain", "notes.txt")?.key).toBe("text");
  });

  it("rejects unsupported types", () => {
    expect(parserFor("image/png", "diagram.png")).toBeNull();
    expect(isSupportedUpload("image/png", "diagram.png")).toBe(false);
  });
});

describe("text parser", () => {
  it("turns ATX headings into heading blocks and keeps paragraphs", async () => {
    const md = "# Title\n\nFirst paragraph.\n\n## Section\n\nSecond paragraph.";
    const { blocks } = await textParser.parse(Buffer.from(md, "utf8"));

    expect(blocks).toEqual([
      { level: 1, text: "Title" },
      { level: 0, text: "First paragraph." },
      { level: 2, text: "Section" },
      { level: 0, text: "Second paragraph." },
    ]);
  });

  it("joins soft-wrapped lines within a paragraph", async () => {
    const { blocks } = await textParser.parse(
      Buffer.from("one\ntwo\nthree", "utf8"),
    );
    expect(blocks).toEqual([{ level: 0, text: "one two three" }]);
  });
});
