import { z } from "zod";
import { ai } from "@/lib/ai/client";

export const documentInsightSchema = z.object({
  title: z.string().min(1).describe("A concise, descriptive title for the document"),
  summary: z.string().min(1).describe("A 2-4 sentence summary of the whole document"),
  language: z.string().describe("ISO 639-1 code of the document's main language"),
  concepts: z
    .array(
      z.object({
        name: z.string().min(1).describe("Short name of the concept or term"),
        definition: z
          .string()
          .min(1)
          .describe("A one or two sentence explanation grounded in the document"),
        importance: z
          .number()
          .int()
          .min(1)
          .max(5)
          .describe("1 = incidental, 5 = central to the document"),
      }),
    )
    .min(1)
    .max(40),
});

export type DocumentInsight = z.infer<typeof documentInsightSchema>;

const SYSTEM = `You analyse study material and extract its structure.
Work only from the text provided. Never invent facts, names or figures that are
not present. If the material is too thin to support a concept, return fewer
concepts rather than padding the list.`;

/**
 * One structured call that produces the document's title, summary and concept
 * list. Concepts are the primary input for module generation, so they matter
 * more than the prose summary.
 */
export async function extractDocumentInsight(opts: {
  fileName: string;
  excerpt: string;
}): Promise<DocumentInsight> {
  return ai.structured({
    schemaName: "document_insight",
    schema: documentInsightSchema,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `File name: ${opts.fileName}\n\nMaterial:\n"""\n${opts.excerpt}\n"""\n\nExtract the title, a summary, the main language, and the key concepts.`,
      },
    ],
    mock: () => ({
      title: opts.fileName.replace(/\.[^.]+$/, ""),
      summary:
        "[MOCK_AI] Offline fixture summary. Enable a real OPENAI_API_KEY and set MOCK_AI=0 to generate this from the document.",
      language: "en",
      concepts: mockConcepts(opts.excerpt),
    }),
  });
}

/** Mock concepts are derived from the actual text so the demo still looks
 *  related to the uploaded document. */
function mockConcepts(excerpt: string) {
  const candidates = Array.from(
    new Set(
      (excerpt.match(/\b[A-Z][a-z]{4,}\b/g) ?? []).filter(
        (w) => !["There", "These", "Their", "Which", "Where", "About"].includes(w),
      ),
    ),
  ).slice(0, 8);

  const names = candidates.length > 0 ? candidates : ["Main topic"];
  return names.map((name, i) => ({
    name,
    definition: `[MOCK_AI] Placeholder definition for "${name}".`,
    importance: Math.max(1, 5 - Math.floor(i / 2)),
  }));
}
