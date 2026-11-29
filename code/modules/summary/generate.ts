import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import {
  glossaryEntrySchema,
  summaryPayloadSchema,
  summarySectionSchema,
  type SummaryConfig,
  type SummaryPayload,
} from "./schema";

const SYSTEM = `You condense study material into a structured revision summary.

Rules:
- Ground every statement in the supplied material; never invent facts.
- Headings must follow the structure of the material.
- Bullet points are complete, self-contained sentences a student can revise from.
- The glossary defines only terms that actually appear in the material.`;

const modelOutputSchema = z.object({
  title: z.string().min(1),
  keyPoints: z.array(z.string().min(1)).min(1),
  outline: z.array(summarySectionSchema).default([]),
  glossary: z.array(glossaryEntrySchema).default([]),
});

const MOCK = {
  keyPoints: [
    "[MOCK_AI] Key point distilled from the material.",
    "[MOCK_AI] A second revision point.",
    "[MOCK_AI] A third revision point.",
  ],
  outline: [
    {
      heading: "[MOCK_AI] First section",
      points: ["[MOCK_AI] A revision point under this heading."],
    },
  ],
  glossary: [
    { term: "[MOCK_AI] Term", definition: "[MOCK_AI] Placeholder definition." },
  ],
};

export async function generateSummary(
  ctx: GenerateContext,
  config: SummaryConfig,
): Promise<SummaryPayload> {
  const [documents, chunks] = await Promise.all([ctx.documents(), ctx.sample(24)]);

  if (chunks.length === 0) {
    throw new Error(
      "The selected documents have no indexed content yet. Run ingestion first.",
    );
  }

  const material = chunks
    .map((c) => `--- ${c.documentTitle}\n${c.content}`)
    .join("\n\n");

  const result = await ctx.ai.structured({
    schemaName: "summary",
    schema: modelOutputSchema,
    temperature: 0.2,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          `Documents: ${documents.map((d) => d.title).join(", ") || "(untitled)"}`,
          config.length === "short"
            ? "Produce a compact summary: 3-5 key points, a brief outline and at most 5 glossary entries."
            : "Produce a full summary: comprehensive key points, a complete outline of every section, and glossary entries for all important terms.",
          config.format === "bullets"
            ? "Prefer flat bullet points; keep the outline minimal."
            : "Prefer a structured outline grouped by headings.",
          `\nMaterial:\n"""\n${material.slice(0, 28_000)}\n"""`,
        ].join("\n"),
      },
    ],
    mock: () => ({
      title: "[MOCK_AI] Summary",
      ...MOCK,
    }),
    // A real, grounded summary is the whole point of this module: when a
    // provider is configured, use it even if MOCK_AI is set in the environment
    // (mock mode switched on by an admin still wins).
    preferReal: true,
  });

  return summaryPayloadSchema.parse({
    title: result.title,
    keyPoints: result.keyPoints,
    outline: config.format === "bullets" ? [] : result.outline,
    glossary: result.glossary,
    sourceChunkIds: chunks.slice(0, 3).map((c) => c.id),
  });
}
