import { defineModule } from "@/lib/modules/types";
import type { LearningEventDraft } from "@/lib/events/types";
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

  events({ previous, next, payload }) {
    const total = payload.cards.length;
    const events: LearningEventDraft[] = [];

    // A card was just reviewed when the one the learner stopped on is now
    // marked, either way. "Known" and "review again" count the same, so the
    // deck never rewards claiming to know a card. "Start over" clears both
    // lists and so never counts. Daily: revisiting a card tomorrow is the
    // spaced repetition we want to encourage.
    const card = next.lastIndex;
    const marked = next.known.includes(card) || next.unknown.includes(card);
    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    if (marked && changed && card < total) {
      const concept = payload.cards[card].conceptName;
      events.push({
        type: "card_reviewed",
        key: `card-${card}`,
        repeat: "daily",
        // evidence for topic mastery (weak spots): which concept the card
        // drills, and whether the learner knew it. XP ignores it.
        evidence: concept
          ? [{ conceptNames: [concept], correct: next.known.includes(card) }]
          : undefined,
      });
    }

    const knowsAll = (p: FlashcardsProgress | null) =>
      p !== null && new Set(p.known.filter((i) => i >= 0 && i < total)).size >= total;
    if (knowsAll(next) && !knowsAll(previous)) {
      events.push({ type: "deck_completed", key: "deck" });
    }

    return events;
  },
});
