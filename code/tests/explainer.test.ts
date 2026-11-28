import { describe, expect, it, vi } from "vitest";
import { explainerModule } from "@/modules/explainer/module";
import { generateExplainer, stripCitationMarkers } from "@/modules/explainer/generate";
import {
  explainerConfigSchema,
  explainerPayloadSchema,
  explainerProgressSchema,
  type ExplainerConfig,
} from "@/modules/explainer/schema";
import {
  markdownToPlainText,
  parseInline,
  parseMarkdown,
} from "@/modules/explainer/parse-markdown";
import type { GenerateContext } from "@/lib/modules/types";

// ---------------------------------------------------------------- fixtures

const CONCEPTS = [
  { id: "con-stomata", name: "Stomata", definition: "Pores for gas exchange.", importance: 1 },
  { id: "con-photo", name: "Photosynthesis", definition: "Converts light into glucose.", importance: 5 },
  { id: "con-rubisco", name: "RuBisCO", definition: "The enzyme that fixes carbon dioxide.", importance: 3 },
  { id: "con-calvin", name: "Calvin cycle", definition: "Fixes carbon dioxide into glucose.", importance: 4 },
];
// deliberately unsorted above: the generator must order by importance itself

type Hit = Awaited<ReturnType<GenerateContext["search"]>>[number];
const chunk = (id: string, content: string): Hit => ({
  id,
  documentId: "doc-1",
  documentTitle: "Biology",
  ordinal: 0,
  content,
  headingPath: ["Plants"],
  distance: 0.2,
});

const CH = {
  photo: chunk("ch-photo", "Photosynthesis converts light energy into chemical energy."),
  calvin: chunk("ch-calvin", "The Calvin cycle uses the enzyme RuBisCO to fix carbon dioxide."),
  rubisco: chunk("ch-rubisco", "RuBisCO is the most abundant enzyme on Earth."),
  stomata: chunk("ch-stomata", "Stomata are pores that let gases move in and out of a leaf."),
};

/** Retrieval stub: the passage whose subject the query starts with. */
function defaultSearch(query: string): Hit[] {
  if (query.startsWith("Photosynthesis")) return [CH.photo];
  if (query.startsWith("Calvin")) return [CH.calvin];
  if (query.startsWith("RuBisCO")) return [CH.rubisco];
  if (query.startsWith("Stomata")) return [CH.stomata];
  return [];
}

interface StubOptions {
  concepts?: typeof CONCEPTS;
  search?: (query: string) => Hit[];
  sample?: () => Hit[];
  /** Replace what the model "returns"; default behaves like mock mode. */
  structured?: (opts: { messages: { content: string }[] }) => unknown;
}

function makeCtx(options: StubOptions = {}) {
  const search = vi.fn(async (q: string) => (options.search ?? defaultSearch)(q));
  const sample = vi.fn(async () => (options.sample ?? (() => [CH.photo, CH.calvin]))());
  const prompts: string[] = [];

  const ctx = {
    documentIds: ["doc-1"],
    courseId: "course-1",
    search,
    sample,
    concepts: async () => options.concepts ?? CONCEPTS,
    documents: async () => [{ id: "doc-1", title: "Biology", summary: "" }],
    ai: {
      mocked: async () => false,
      chat: async () => "",
      structured: async (opts: {
        messages: { content: string }[];
        schema: { parse(v: unknown): unknown };
        mock?: () => unknown;
      }) => {
        prompts.push(opts.messages.map((m) => m.content).join("\n"));
        if (options.structured) return options.structured(opts);
        // the same path mock mode takes: the fixture must satisfy the real schema
        return opts.schema.parse(opts.mock!());
      },
    },
  } as unknown as GenerateContext;

  return { ctx, search, sample, prompts };
}

const config = (over: Partial<ExplainerConfig> = {}): ExplainerConfig =>
  explainerConfigSchema.parse(over);

const section = (over: Record<string, unknown> = {}) => ({
  conceptRef: "C1",
  title: "A title",
  body: "A body.",
  examples: [] as string[],
  sources: ["S1"],
  ...over,
});

// ---------------------------------------------------------------- generator

describe("generateExplainer", () => {
  it("writes one section per concept, most important first", async () => {
    const { ctx } = makeCtx();
    const payload = await generateExplainer(ctx, config());

    expect(payload.sections.map((s) => s.title)).toEqual([
      "Photosynthesis",
      "Calvin cycle",
      "RuBisCO",
      "Stomata",
    ]);
    expect(payload.sections[0].conceptId).toBe("con-photo");
  });

  it("produces output the real payload schema accepts", async () => {
    const { ctx } = makeCtx();
    const payload = await generateExplainer(ctx, config());
    expect(explainerPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it("respects maxSections, and only puts those concepts in the prompt", async () => {
    const { ctx, prompts } = makeCtx();
    const payload = await generateExplainer(ctx, config({ maxSections: 2 }));

    expect(payload.sections).toHaveLength(2);
    expect(prompts[0]).toContain("Photosynthesis");
    expect(prompts[0]).toContain("Calvin cycle");
    expect(prompts[0]).not.toContain("Stomata");
  });

  it("retrieves passages for each concept separately, in order", async () => {
    const { ctx, search } = makeCtx();
    await generateExplainer(ctx, config());

    const queries = search.mock.calls.map((c) => c[0]);
    expect(queries).toHaveLength(4);
    expect(queries[0]).toContain("Photosynthesis");
    expect(queries[1]).toContain("Calvin cycle");
  });

  it("maps source labels back to real chunk ids", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: [
          section({ conceptRef: "C1", sources: ["S1"] }),
          section({ conceptRef: "C2", title: "Second", sources: ["S2"] }),
        ],
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 2 }));

    expect(payload.sections[0].sourceChunkIds).toEqual(["ch-photo"]);
    expect(payload.sections[1].sourceChunkIds).toEqual(["ch-calvin"]);
  });

  it("drops citations the model invented but keeps the valid ones", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: [section({ sources: ["S1", "S99", "nonsense", " s1 "] })],
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 1 }));

    // S99 and "nonsense" are discarded; " s1 " is the same source as S1
    expect(payload.sections[0].sourceChunkIds).toEqual(["ch-photo"]);
  });

  it("falls back to the concept's own passages when every citation is invented", async () => {
    const { ctx } = makeCtx({
      structured: () => ({ sections: [section({ sources: ["S42", "S43"] })] }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 1 }));

    // citations are required, so a section is never left without any
    expect(payload.sections[0].sourceChunkIds).toEqual(["ch-photo"]);
  });

  it("keeps a section for an unknown concept label, without a conceptId", async () => {
    const { ctx } = makeCtx({
      structured: () => ({ sections: [section({ conceptRef: "C9", sources: [] })] }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 1 }));

    expect(payload.sections[0].conceptId).toBeUndefined();
    expect(payload.sections[0].sourceChunkIds.length).toBeGreaterThan(0);
  });

  it("keeps the first section when the model repeats a concept", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: [
          section({ conceptRef: "C1", title: "First" }),
          section({ conceptRef: "C1", title: "Duplicate" }),
          section({ conceptRef: "C2", title: "Other" }),
        ],
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 2 }));

    expect(payload.sections.map((s) => s.title)).toEqual(["First", "Other"]);
  });

  it("never returns more sections than concepts were requested", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: ["C1", "C2", "C3", "C4"].map((ref) => section({ conceptRef: ref, title: ref })),
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 2 }));
    expect(payload.sections).toHaveLength(2);
  });

  it("strips examples when they are switched off, even if the model returns them", async () => {
    const { ctx, prompts } = makeCtx({
      structured: () => ({ sections: [section({ examples: ["An example."] })] }),
    });
    const payload = await generateExplainer(
      ctx,
      config({ maxSections: 1, includeExamples: false }),
    );

    expect(payload.sections[0].examples).toEqual([]);
    expect(prompts[0]).toMatch(/do not include examples/i);
  });

  it("caps examples at three and trims blanks", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: [section({ examples: ["a", "  ", "b", "c", "d", "e"] })],
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 1 }));
    expect(payload.sections[0].examples).toEqual(["a", "b", "c"]);
  });

  it("uses sampled passages when vector search finds nothing", async () => {
    // e.g. right after a re-embedding migration, when chunks have no vectors
    const { ctx, sample } = makeCtx({ search: () => [] });
    const payload = await generateExplainer(ctx, config({ maxSections: 2 }));

    expect(sample).toHaveBeenCalledTimes(1); // sampled once, shared by every concept
    expect(payload.sections).toHaveLength(2);
    for (const s of payload.sections) {
      expect(["ch-photo", "ch-calvin"]).toEqual(expect.arrayContaining(s.sourceChunkIds));
    }
  });

  it("narrows to the concepts a focus actually mentions", async () => {
    const { ctx, search } = makeCtx({
      search: (q) => (q === "Calvin cycle" ? [CH.calvin] : defaultSearch(q)),
    });
    const payload = await generateExplainer(
      ctx,
      config({ focus: "Calvin cycle", maxSections: 5 }),
    );

    // the focus names the Calvin cycle, and its passage mentions RuBisCO
    expect(payload.sections.map((s) => s.title)).toEqual(["Calvin cycle", "RuBisCO"]);
    expect(search.mock.calls[0][0]).toBe("Calvin cycle");
  });

  it("falls back to the most important concepts when the focus matches none", async () => {
    const { ctx } = makeCtx();
    const payload = await generateExplainer(
      ctx,
      config({ focus: "quantum computing", maxSections: 2 }),
    );
    expect(payload.sections.map((s) => s.title)).toEqual(["Photosynthesis", "Calvin cycle"]);
  });

  it("explains that ingestion is needed when there are no concepts", async () => {
    const { ctx } = makeCtx({ concepts: [] });
    await expect(generateExplainer(ctx, config())).rejects.toThrow(/no extracted concepts/i);
  });

  it("explains that ingestion is needed when there are no passages at all", async () => {
    const { ctx } = makeCtx({ search: () => [], sample: () => [] });
    await expect(generateExplainer(ctx, config())).rejects.toThrow(/no indexed content/i);
  });

  it("fails clearly when the model returns nothing usable", async () => {
    const { ctx } = makeCtx({
      structured: () => ({ sections: [section({ body: "   " })] }),
    });
    await expect(generateExplainer(ctx, config({ maxSections: 1 }))).rejects.toThrow(
      /no usable explanation sections/i,
    );
  });
});

describe("citation markers in model text", () => {
  it("removes labels the model wrote into the body", () => {
    expect(stripCitationMarkers("Text (S1, S2) more [S3].")).toBe("Text more.");
    expect(stripCitationMarkers("Ends with a label. (S5, S3, S2)")).toBe("Ends with a label.");
    expect(stripCitationMarkers("One (s4); two [S1; S2].")).toBe("One; two.");
  });

  it("leaves ordinary parentheses and similar-looking text alone", () => {
    for (const text of ["(see the Calvin cycle)", "during (S phase) of mitosis", "Section S1 of the notes", "a [note]"]) {
      expect(stripCitationMarkers(text)).toBe(text);
    }
  });

  it("is applied to sections and their examples", async () => {
    const { ctx } = makeCtx({
      structured: () => ({
        sections: [
          section({ body: "Light becomes sugar. (S1, S2)", examples: ["A leaf in the sun [S1]."] }),
        ],
      }),
    });
    const payload = await generateExplainer(ctx, config({ maxSections: 1 }));

    expect(payload.sections[0].body).toBe("Light becomes sugar.");
    expect(payload.sections[0].examples).toEqual(["A leaf in the sun."]);
    // the labels are still honoured as citations, just not shown as text
    expect(payload.sections[0].sourceChunkIds).toEqual(["ch-photo"]);
  });
});

// ---------------------------------------------------------------- schemas

describe("explainer schemas", () => {
  it("fills every config default from an empty form", () => {
    expect(explainerConfigSchema.parse({})).toEqual({
      level: "standard",
      maxSections: 5,
      includeExamples: true,
    });
  });

  it("coerces form strings and enforces the section range", () => {
    expect(explainerConfigSchema.parse({ maxSections: "7" }).maxSections).toBe(7);
    expect(explainerConfigSchema.safeParse({ maxSections: 0 }).success).toBe(false);
    expect(explainerConfigSchema.safeParse({ maxSections: 11 }).success).toBe(false);
    expect(explainerConfigSchema.safeParse({ level: "expert" }).success).toBe(false);
  });

  it("requires every section to carry at least one citation", () => {
    const base = { title: "T", body: "B" };
    expect(
      explainerPayloadSchema.safeParse({ sections: [{ ...base, sourceChunkIds: [] }] }).success,
    ).toBe(false);
    expect(
      explainerPayloadSchema.safeParse({ sections: [{ ...base, sourceChunkIds: ["c1"] }] }).success,
    ).toBe(true);
    expect(explainerPayloadSchema.safeParse({ sections: [] }).success).toBe(false);
  });

  it("rejects malformed progress", () => {
    expect(explainerProgressSchema.safeParse({ sectionsRead: [-1] }).success).toBe(false);
    expect(explainerProgressSchema.safeParse({ nonsense: true }).success).toBe(false);
    expect(explainerProgressSchema.safeParse({ sectionsRead: [0, 2], lastSection: 2 }).success).toBe(true);
  });
});

describe("explainer progress summary", () => {
  const payload = {
    sections: [0, 1, 2, 3].map((i) => ({
      title: `s${i}`,
      body: "b",
      examples: [],
      sourceChunkIds: ["c"],
    })),
  };

  it("reports sections read as a share of the total", () => {
    expect(
      explainerModule.summarizeProgress({ sectionsRead: [0, 1], lastSection: 1 }, payload),
    ).toEqual({ label: "2/4 sections read", percent: 50 });
  });

  it("counts a section once however often it is recorded", () => {
    const summary = explainerModule.summarizeProgress(
      { sectionsRead: [1, 1, 1], lastSection: 1 },
      payload,
    );
    expect(summary.percent).toBe(25);
  });

  it("ignores indexes beyond the content, which can happen after a regenerate", () => {
    const summary = explainerModule.summarizeProgress(
      { sectionsRead: [0, 1, 2, 3, 9, 12], lastSection: 0 },
      payload,
    );
    expect(summary).toEqual({ label: "4/4 sections read", percent: 100 });
  });

  it("starts at zero", () => {
    expect(
      explainerModule.summarizeProgress(explainerModule.initialProgress, payload).percent,
    ).toBe(0);
  });
});

// ---------------------------------------------------------------- markdown

describe("parseMarkdown", () => {
  it("separates paragraphs on blank lines and joins soft-wrapped lines", () => {
    const blocks = parseMarkdown("First line\ncontinues here.\n\nSecond paragraph.");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({
      type: "paragraph",
      inline: [{ type: "text", text: "First line continues here." }],
    });
  });

  it("reads bullet and numbered lists", () => {
    const blocks = parseMarkdown("- one\n- two\n\n1. first\n2. second");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "list", ordered: false });
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true });
    expect((blocks[0] as { items: unknown[] }).items).toHaveLength(2);
  });

  it("starts a new list when the style changes without a blank line", () => {
    const blocks = parseMarkdown("- a\n1. b");
    expect(blocks.map((b) => (b.type === "list" ? b.ordered : null))).toEqual([false, true]);
  });

  it("reads headings", () => {
    expect(parseMarkdown("### A heading")[0]).toMatchObject({ type: "heading" });
  });

  it("reads bold, italic and code inline", () => {
    expect(parseInline("a **bold** and *italic* and `code` end")).toEqual([
      { type: "text", text: "a " },
      { type: "bold", text: "bold" },
      { type: "text", text: " and " },
      { type: "italic", text: "italic" },
      { type: "text", text: " and " },
      { type: "code", text: "code" },
      { type: "text", text: " end" },
    ]);
  });

  it("leaves snake_case terms and stray asterisks alone", () => {
    expect(parseInline("light_dependent_reactions")).toEqual([
      { type: "text", text: "light_dependent_reactions" },
    ]);
    expect(parseInline("2 * 3 = 6")).toEqual([{ type: "text", text: "2 * 3 = 6" }]);
  });

  it("never turns raw HTML or links into markup", () => {
    // everything stays literal text, which React then escapes
    const html = parseMarkdown('<script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror=1>');
    expect(html).toHaveLength(1);
    expect(html[0]).toMatchObject({ type: "paragraph" });
    const text = (html[0] as { inline: { type: string; text: string }[] }).inline
      .map((i) => i.text)
      .join("");
    expect(text).toContain("<script>alert(1)</script>");
    expect(text).toContain("[x](javascript:alert(1))");
    expect((html[0] as { inline: { type: string }[] }).inline.every((i) => i.type === "text")).toBe(true);
  });

  it("copes with empty input and Windows line endings", () => {
    expect(parseMarkdown("")).toEqual([]);
    expect(parseMarkdown("a\r\n\r\nb")).toHaveLength(2);
  });
});

describe("markdownToPlainText", () => {
  it("strips markup so it can be read aloud", () => {
    const text = markdownToPlainText("### Title\n\nSome **bold** and `code`.\n\n- one\n- two");
    expect(text).toBe("Title\n\nSome bold and code.\n\none. two");
    expect(text).not.toMatch(/[*`#]/);
  });
});
