import { defineModule } from "@/lib/modules/types";
import { generateWeakspots } from "./generate";
import { WeakspotsRenderer } from "./Renderer";
import {
  weakspotsConfigSchema,
  weakspotsPayloadSchema,
  weakspotsProgressSchema,
  type WeakspotsConfig,
  type WeakspotsPayload,
  type WeakspotsProgress,
} from "./schema";

export const weakspotsModule = defineModule<
  WeakspotsConfig,
  WeakspotsPayload,
  WeakspotsProgress
>({
  key: "weakspots",
  name: "Weak spots",
  description:
    "Your weakest topics with mastery bars, and practice generated just for them.",
  icon: "Target",

  configSchema: weakspotsConfigSchema,
  payloadSchema: weakspotsPayloadSchema,
  progressSchema: weakspotsProgressSchema,

  configFields: [
    {
      name: "maxTopics",
      label: "Maximum topics",
      type: "number",
      defaultValue: 5,
      min: 1,
      max: 20,
    },
    {
      name: "practiceType",
      label: "Practice type",
      type: "select",
      defaultValue: "flashcards",
      options: [
        { value: "flashcards", label: "Flashcards" },
        { value: "quiz", label: "Quiz" },
      ],
    },
  ],

  // flashcards-shaped: valid under the progress union, and the right default
  // when practiceType is flashcards. For quiz practice the host page replaces
  // it — see moduleInitialProgress below.
  initialProgress: { lastIndex: 0, known: [], unknown: [] },

  generate: generateWeakspots,
  Renderer: WeakspotsRenderer,

  // delegates to whichever practice the payload actually contains
  summarizeProgress(progress, payload) {
    if ("cards" in payload.practice && "known" in progress) {
      const total = payload.practice.cards.length || 1;
      return {
        label: `${progress.known.length}/${total} known`,
        percent: Math.round((progress.known.length / total) * 100),
      };
    }
    if ("questions" in payload.practice && "submitted" in progress) {
      const questions = payload.practice.questions;
      const total = questions.length || 1;
      if (!progress.submitted) {
        const answered = Object.keys(progress.answers).length;
        return {
          label: `${answered}/${total} answered`,
          percent: Math.round((answered / total) * 100),
        };
      }
      const correct = questions.filter(
        (q, i) => progress.answers[String(i)] === q.correctIndex,
      ).length;
      return {
        label: `Scored ${correct}/${total}`,
        percent: Math.round((correct / total) * 100),
      };
    }
    return { label: "Not started", percent: 0 };
  },
});