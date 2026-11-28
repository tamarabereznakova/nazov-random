

import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/guards";
import type { GenerateContext } from "@/lib/modules/types";
import { generateFlashcards } from "@/modules/flashcards/generate";
import { generateQuiz } from "@/modules/quiz/generate";
import type { WeakspotsConfig, WeakspotsPayload } from "./schema";

/**
 * Weakspots is per-student, so generation runs on demand for the learner who
 * opened the module: it reads that student's mastery, narrows the generate
 * context to their weakest topics and delegates the material to the flashcards
 * or quiz generator. It makes no AI calls of its own.
 */
export async function generateWeakspots(
  ctx: GenerateContext,
  config: WeakspotsConfig,
): Promise<WeakspotsPayload> {
  const user = await requireUser();

  const concepts = await ctx.concepts();
  if (concepts.length === 0) {
    throw new Error(
      "No topics extracted for the selected documents yet. Process the material first.",
    );
  }

  // A concept without a mastery row was never practised: mastery 0.
  const scores = new Map<string, number>();
  const masteryRows = await prisma.topicMastery.findMany({
    where: { userId: user.id, conceptId: { in: concepts.map((c) => c.id) } },
    select: { conceptId: true, score: true },
  });
  for (const row of masteryRows) scores.set(row.conceptId, row.score);

  const weakest = concepts
    .map((concept) => ({ ...concept, mastery: scores.get(concept.id) ?? 0 }))
    .sort((a, b) => a.mastery - b.mastery)
    .slice(0, config.maxTopics);

  // ChunkHits carry no conceptId, so each weak topic is grounded by searching
  // for it by name; the merged hits are the practice material.
  const searched = await Promise.all(
    weakest.map((topic) => ctx.search(topic.name, 4)),
  );
  const seenIds = new Set<string>();
  const chunks = searched.flat().filter((chunk) => {
    if (seenIds.has(chunk.id)) return false;
    seenIds.add(chunk.id);
    return true;
  });

  // The narrowed context hands the delegated generator only the weak topics
  // and their material, so the practice is about exactly what is shown above.
  const topicCtx: GenerateContext = {
    ...ctx,
    concepts: async () => weakest,
    sample: async (maxChunks?: number) =>
      maxChunks === undefined ? chunks : chunks.slice(0, maxChunks),
  };

  // Deck/quiz size follows the topic count; the delegated generators parse
  // their own payloads, so no re-validation happens here.
  const practice =
    config.practiceType === "quiz"
      ? await generateQuiz(topicCtx, {
          questionCount: clamp(weakest.length * 3, 3, 30),
          optionCount: 4,
          explanations: true,
        })
      : await generateFlashcards(topicCtx, {
          count: clamp(weakest.length * 4, 3, 60),
          difficulty: "mixed",
        });

  return {
    topics: weakest.map((topic) => ({
      conceptId: topic.id,
      name: topic.name,
      mastery: topic.mastery,
    })),
    practice,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}