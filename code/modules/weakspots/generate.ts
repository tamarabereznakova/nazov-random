import type { GenerateContext } from "@/lib/modules/types";
import { generateFlashcards } from "@/modules/flashcards/generate";
import { generateQuiz } from "@/modules/quiz/generate";
import type { WeakspotsConfig, WeakspotsPayload } from "./schema";

/**
 * Weakspots is per-student (the module is `personal`): it reads the owning
 * student's mastery, narrows the generate context to their weakest topics and
 * delegates the material to the flashcards or quiz generator. It makes no AI
 * calls of its own.
 *
 * Mastery comes from ctx.mastery() — the module's owner's, never whoever is
 * signed in — so regenerating it (even as an admin) keeps it the student's,
 * and the module stays inside the sandbox: no database, no session.
 */
export async function generateWeakspots(
  ctx: GenerateContext,
  config: WeakspotsConfig,
): Promise<WeakspotsPayload> {
  const concepts = await ctx.concepts();
  if (concepts.length === 0) {
    throw new Error(
      "No topics extracted for the selected documents yet. Process the material first.",
    );
  }

  // A concept without a mastery row was never practised: mastery 0.
  const scores = await ctx.mastery(concepts.map((c) => c.id));

  const weakest = concepts
    .map((concept) => ({ ...concept, mastery: scores[concept.id] ?? 0 }))
    .sort((a, b) => a.mastery - b.mastery)
    .slice(0, config.maxTopics);

  // ChunkHits carry no conceptId, so each weak topic is normally grounded by
  // searching for it by name; the merged hits are the practice material.
  let searched = await Promise.all(
    weakest.map((topic) => ctx.search(topic.name, 4)),
  );
  if (searched.every((hits) => hits.length === 0)) {
    // Vector search returns nothing when chunks have no embeddings yet (for
    // example right after a re-embedding migration). Spread across the
    // documents instead of failing, like the explainer does.
    searched = [await ctx.sample(weakest.length * 4)];
  }
  const seenIds = new Set<string>();
  const chunks = searched.flat().filter((chunk) => {
    if (seenIds.has(chunk.id)) return false;
    seenIds.add(chunk.id);
    return true;
  });

  // The narrowed context hands the delegated generator only the weak topics
  // and their material, so the practice is about exactly what is shown above.
  // The search override keeps flashcards' focus-driven retrieval on the
  // pre-grounded chunks instead of a raw vector search that would bypass the
  // weak-topic grounding (and return nothing when embeddings are missing).
  const focusHint = weakest
    .map((topic) => topic.name)
    .join(", ")
    .slice(0, 300)
    .trim();

  const topicCtx: GenerateContext = {
    ...ctx,
    concepts: async () => weakest,
    search: async (_query, limit) => chunks.slice(0, limit ?? chunks.length),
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
          focus: focusHint,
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