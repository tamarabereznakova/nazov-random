import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import {
  flashcardsPayloadSchema,
  type FlashcardsConfig,
  type FlashcardsPayload,
} from "./schema";

const SYSTEM = `You write flashcards for studying from source material.

Rules:
- Every answer must be supported by the supplied material. Never invent facts.
- One idea per card. Fronts are short and unambiguous; backs are 1-3 sentences.
- No "according to the text" phrasing — write cards that stand alone.
- Do not duplicate cards or restate the same fact from a different angle.`;

const DIFFICULTY_GUIDANCE: Record<FlashcardsConfig["difficulty"], string> = {
  recall: "Favour direct recall of terms, definitions, dates and figures.",
  mixed: "Mix direct recall with a few cards that connect two ideas.",
  applied:
    "Favour cards that require applying a concept or explaining why something follows.",
};

/** Model output omits sourceChunkIds; they are attached afterwards from the
 *  retrieved context so each card stays traceable to the material. */
const modelOutputSchema = z.object({
  cards: z
    .array(
      z.object({
        front: z.string().min(1),
        back: z.string().min(1),
        conceptName: z.string().optional(),
      }),
    )
    .min(1),
});

export async function generateFlashcards(
  ctx: GenerateContext,
  config: FlashcardsConfig,
): Promise<FlashcardsPayload> {
  const [concepts, documents, chunks] = await Promise.all([
    ctx.concepts(),
    ctx.documents(),
    config.focus ? ctx.search(config.focus, 16) : ctx.sample(20),
  ]);

  if (chunks.length === 0) {
    throw new Error(
      "The selected documents have no indexed content yet. Run ingestion first.",
    );
  }

  const material = chunks
    .map((c) => {
      const heading = c.headingPath.length ? ` [${c.headingPath.join(" > ")}]` : "";
      return `--- ${c.documentTitle}${heading}\n${c.content}`;
    })
    .join("\n\n");

  const conceptList = concepts
    .slice(0, 30)
    .map((c) => `- ${c.name}: ${c.definition}`)
    .join("\n");

  const result = await ctx.ai.structured({
    schemaName: "flashcards",
    schema: modelOutputSchema,
    temperature: 0.4,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          `Documents: ${documents.map((d) => d.title).join(", ") || "(untitled)"}`,
          config.focus ? `Focus specifically on: ${config.focus}` : "",
          DIFFICULTY_GUIDANCE[config.difficulty],
          `Write exactly ${config.count} flashcards.`,
          conceptList ? `\nKey concepts already extracted:\n${conceptList}` : "",
          `\nMaterial:\n"""\n${material.slice(0, 28_000)}\n"""`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
    mock: () => ({
      cards: mockCards(concepts, chunks, config.count),
    }),
  });

  const chunkIds = chunks.map((c) => c.id);
  const payload: FlashcardsPayload = {
    cards: result.cards.slice(0, config.count).map((card) => ({
      ...card,
      // attribution for the "where did this come from" affordance
      sourceChunkIds: chunkIds.slice(0, 3),
    })),
  };

  return flashcardsPayloadSchema.parse(payload);
}

function mockCards(
  concepts: { name: string; definition: string }[],
  chunks: { content: string; documentTitle: string }[],
  count: number,
) {
  const fromConcepts = concepts.map((c) => ({
    front: `What is ${c.name}?`,
    back: c.definition,
    conceptName: c.name,
  }));

  const fromChunks = chunks.map((c, i) => ({
    front: `[MOCK_AI] Key point ${i + 1} from ${c.documentTitle}?`,
    back: c.content.slice(0, 220),
    conceptName: undefined,
  }));

  const all = [...fromConcepts, ...fromChunks];
  const cards = [];
  for (let i = 0; i < count; i++) cards.push(all[i % all.length]);
  return cards;
}
