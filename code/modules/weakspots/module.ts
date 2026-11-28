import { defineModule } from "@/lib/modules/types";
import { flashcardsModule } from "@/modules/flashcards/module";
import { quizModule } from "@/modules/quiz/module";
import { generateWeakspots } from "./generate";
import { WeakspotsRenderer } from "./Renderer";
import {
  FRESH_QUIZ_PROGRESS,
  asFlashcardsProgress,
  asQuizProgress,
  weakspotsConfigSchema,
  weakspotsPayloadSchema,
  weakspotsProgressSchema,
  type WeakspotsClientPayload,
  type WeakspotsConfig,
  type WeakspotsPayload,
  type WeakspotsProgress,
} from "./schema";

export const weakspotsModule = defineModule<
  WeakspotsConfig,
  WeakspotsPayload,
  WeakspotsProgress,
  WeakspotsClientPayload
>({
  key: "weakspots",
  name: "Weak spots",
  description:
    "Your weakest topics with mastery bars, and practice generated just for them.",
  icon: "Target",
  // built from the creator's own mastery: a teacher's class copy would show
  // every student the teacher's (empty) weak spots
  personal: true,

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

  // valid under the progress union: matches the flashcards shape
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

  // A quiz practice keeps its answer key on the server until submitted,
  // exactly like the quiz module itself.
  clientPayload(payload, progress, viewer) {
    if (!("questions" in payload.practice)) return payload;
    return {
      topics: payload.topics,
      practice: quizModule.clientPayload!(
        payload.practice,
        asQuizProgress(progress) ?? FRESH_QUIZ_PROGRESS,
        viewer,
      ),
    };
  },

  // Practising here counts like practising in the real modules (same XP and
  // the same mastery evidence: per card, and per tagged quiz question). A quiz
  // whose questions carry no concept tags still says something: its score is
  // evidence about all the weak topics it was built from.
  events({ previous, next, payload }) {
    const practice = payload.practice;
    if ("cards" in practice) {
      const nextCards = asFlashcardsProgress(next);
      if (!nextCards) return [];
      return flashcardsModule.events!({
        previous: asFlashcardsProgress(previous),
        next: nextCards,
        payload: practice,
      });
    }
    const nextQuiz = asQuizProgress(next);
    if (!nextQuiz) return [];
    return quizModule.events!({
      previous: asQuizProgress(previous),
      next: nextQuiz,
      payload: practice,
    }).map((event) =>
      event.type === "quiz_submitted" && !event.evidence?.length
        ? {
            ...event,
            evidence: [{ conceptIds: payload.topics.map((t) => t.conceptId), score: event.score }],
          }
        : event,
    );
  },
});