import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import { quizPayloadSchema, type QuizConfig, type QuizPayload } from "./schema";

const SYSTEM = `You write multiple-choice questions to test understanding of source material.

Rules:
- Exactly one option is correct, and it must be supported by the material.
- Distractors must be plausible and of similar length to the correct answer.
- Never use "all of the above", "none of the above" or negated questions.
- correctIndex is zero-based and must point at the correct option.`;

const modelOutputSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).min(2).max(5),
        correctIndex: z.number().int().min(0),
        explanation: z.string().optional(),
        conceptName: z.string().optional(),
      }),
    )
    .min(1),
});

export async function generateQuiz(
  ctx: GenerateContext,
  config: QuizConfig,
): Promise<QuizPayload> {
  const [documents, chunks, concepts] = await Promise.all([
    ctx.documents(),
    ctx.sample(20),
    ctx.concepts(),
  ]);

  if (chunks.length === 0) {
    throw new Error(
      "The selected documents have no indexed content yet. Run ingestion first.",
    );
  }

  const material = chunks
    .map((c) => `--- ${c.documentTitle}\n${c.content}`)
    .join("\n\n");

  const conceptList = concepts
    .slice(0, 30)
    .map((c) => `- ${c.name}: ${c.definition}`)
    .join("\n");

  const result = await ctx.ai.structured({
    schemaName: "quiz",
    schema: modelOutputSchema,
    temperature: 0.4,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          `Documents: ${documents.map((d) => d.title).join(", ") || "(untitled)"}`,
          `Write exactly ${config.questionCount} questions with ${config.optionCount} options each.`,
          config.explanations
            ? "Include a one-sentence explanation for each answer."
            : "Omit explanations.",
          conceptList
            ? `\nKey concepts already extracted (tag each question with the conceptName it tests, using one of these names):\n${conceptList}`
            : "",
          `\nMaterial:\n"""\n${material.slice(0, 28_000)}\n"""`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
    mock: () => ({
      questions: Array.from({ length: config.questionCount }, (_, i) => {
        const chunk = chunks[i % chunks.length];
        return {
          question: `[MOCK_AI] Which statement reflects ${chunk.documentTitle} (point ${i + 1})?`,
          options: Array.from({ length: config.optionCount }, (_, o) =>
            o === 0
              ? chunk.content.slice(0, 90)
              : `[MOCK_AI] Plausible distractor ${o}`,
          ),
          correctIndex: 0,
          explanation: config.explanations
            ? "[MOCK_AI] Placeholder explanation."
            : undefined,
          conceptName: concepts[i % Math.max(concepts.length, 1)]?.name,
        };
      }),
    }),
  });

  const chunkIds = chunks.map((c) => c.id);

  return quizPayloadSchema.parse({
    questions: result.questions.slice(0, config.questionCount).map((q) => ({
      ...q,
      // guard against a model returning an out-of-range index
      correctIndex: Math.min(q.correctIndex, q.options.length - 1),
      sourceChunkIds: chunkIds.slice(0, 3),
    })),
  });
}
