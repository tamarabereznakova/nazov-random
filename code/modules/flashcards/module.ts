import { defineModule } from "@/lib/modules/types";
import { generateFlashcards } from "./generate";
import { FlashcardsRenderer } from "./Renderer";
import {
  flashcardsConfigSchema,
  flashcardsPayloadSchema,
  flashcardsProgressSchema,
  type FlashcardsConfig,
  type FlashcardsPayload,
  type FlashcardsProgress,
} from "./schema";

export const flashcardsModule = defineModule<
  FlashcardsConfig,
  FlashcardsPayload,
  FlashcardsProgress
>({
  key: "flashcards",
  name: "Flashcards",
  description:
    "A flip-card deck generated from the course material, with known/review tracking.",
  icon: "Layers",

  configSchema: flashcardsConfigSchema,
  payloadSchema: flashcardsPayloadSchema,
  progressSchema: flashcardsProgressSchema,

  configFields: [
    {
      name: "count",
      label: "Number of cards",
      type: "number",
      defaultValue: 12,
      min: 3,
      max: 60,
    },
    {
      name: "difficulty",
      label: "Card style",
      type: "select",
      defaultValue: "mixed",
      options: [
        { value: "recall", label: "Direct recall" },
        { value: "mixed", label: "Mixed" },
        { value: "applied", label: "Applied reasoning" },
      ],
    },
    {
      name: "focus",
      label: "Focus (optional)",
      type: "text",
      help: "Narrow the deck to one topic, e.g. \"cell division\".",
    },
  ],

  initialProgress: { lastIndex: 0, known: [], unknown: [] },

  generate: generateFlashcards,
  Renderer: FlashcardsRenderer,

  summarizeProgress(progress, payload) {
    const total = payload.cards.length || 1;
    return {
      label: `${progress.known.length}/${total} known`,
      percent: Math.round((progress.known.length / total) * 100),
    };
  },

  // known = mastered, unknown = not; unseen cards contribute nothing
  masteryFromProgress(progress, payload) {
    const scores = new Map<string, number>();
    for (const [i, card] of payload.cards.entries()) {
      if (!card.conceptName) continue;
      if (progress.known.includes(i)) {
        scores.set(card.conceptName, 1);
      } else if (progress.unknown.includes(i)) {
        scores.set(card.conceptName, 0);
      }
    }
    return scores;
  },
});
