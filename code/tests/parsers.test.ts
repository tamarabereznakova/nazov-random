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

describe("text parser — Markdown as people actually write it", () => {
  const parse = async (md: string) => (await textParser.parse(Buffer.from(md, "utf8"))).blocks;

  it("keeps a heading that has text right under it, with no blank line", async () => {
    expect(await parse("# Cell biology\nCells are the unit of life.\n\n## Mitochondria\nThey make ATP.")).toEqual([
      { level: 1, text: "Cell biology" },
      { level: 0, text: "Cells are the unit of life." },
      { level: 2, text: "Mitochondria" },
      { level: 0, text: "They make ATP." },
    ]);
  });

  it("reads underlined (setext) headings", async () => {
    expect(await parse("Biology\n=======\n\nIntro text.\n\nCells\n-----\nBody.")).toEqual([
      { level: 1, text: "Biology" },
      { level: 0, text: "Intro text." },
      { level: 2, text: "Cells" },
      { level: 0, text: "Body." },
    ]);
  });

  it("strips closing hashes but keeps hashes inside the title", async () => {
    expect(await parse("## Summary ##\n\n## C# basics")).toEqual([
      { level: 2, text: "Summary" },
      { level: 2, text: "C# basics" },
    ]);
  });

  it("never takes a # comment inside a code block for a heading", async () => {
    const blocks = await parse("## Script\n\n```bash\n# install deps\nnpm ci\n```\nAfter the code.");
    expect(blocks).toEqual([
      { level: 2, text: "Script" },
      { level: 0, text: "# install deps\nnpm ci" },
      { level: 0, text: "After the code." },
    ]);
  });

  it("drops divider lines and needs a space after #", async () => {
    expect(await parse("Intro.\n\n***\n\n#hashtag is text")).toEqual([
      { level: 0, text: "Intro." },
      { level: 0, text: "#hashtag is text" },
    ]);
  });

  it("handles Windows line endings", async () => {
    expect(await parse("# Title\r\nBody line one\r\nline two")).toEqual([
      { level: 1, text: "Title" },
      { level: 0, text: "Body line one line two" },
    ]);
  });
});
