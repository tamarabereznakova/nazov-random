import { defineModule } from "@/lib/modules/types";
import type { LearningEventDraft } from "@/lib/events/types";
import { generateQuiz } from "./generate";
import { QuizRenderer } from "./Renderer";
import {
  quizConfigSchema,
  quizPayloadSchema,
  quizProgressSchema,
  type QuizClientPayload,
  type QuizConfig,
  type QuizPayload,
  type QuizProgress,
} from "./schema";

/** Correct answers in a submitted attempt, as a 0–100 score. */
function scoreOf(progress: QuizProgress, payload: QuizPayload): number {
  const total = payload.questions.length || 1;
  const correct = payload.questions.filter(
    (q, i) => progress.answers[String(i)] === q.correctIndex,
  ).length;
  return Math.round((correct / total) * 100);
}

export const quizModule = defineModule<QuizConfig, QuizPayload, QuizProgress, QuizClientPayload>({
  key: "quiz",
  name: "Quiz",
  description:
    "Multiple-choice questions generated from the course material, scored on submit.",
  icon: "ListChecks",

  configSchema: quizConfigSchema,
  payloadSchema: quizPayloadSchema,
  progressSchema: quizProgressSchema,

  configFields: [
    {
      name: "questionCount",
      label: "Number of questions",
      type: "number",
      defaultValue: 8,
      min: 3,
      max: 30,
    },
    {
      name: "optionCount",
      label: "Options per question",
      type: "number",
      defaultValue: 4,
      min: 2,
      max: 5,
    },
    {
      name: "explanations",
      label: "Show explanations after submitting",
      type: "checkbox",
      defaultValue: true,
    },
  ],

  initialProgress: { answers: {}, submitted: false },

  generate: generateQuiz,
  Renderer: QuizRenderer,

  summarizeProgress(progress, payload) {
    const total = payload.questions.length || 1;
    if (!progress.submitted) {
      const answered = Object.keys(progress.answers).length;
      return {
        label: `${answered}/${total} answered`,
        percent: Math.round((answered / total) * 100),
      };
    }
    const correct = payload.questions.filter(
      (q, i) => progress.answers[String(i)] === q.correctIndex,
    ).length;
    return {
      label: `Scored ${correct}/${total}`,
      percent: Math.round((correct / total) * 100),
    };
  },

  // The answer key stays on the server until the learner submits. Fields are
  // copied one by one on purpose: a field added to the payload later stays
  // private unless someone decides to send it. Teachers always get the key.
  clientPayload(payload, progress, viewer) {
    if (viewer.canTeach || progress.submitted) return payload;
    return {
      questions: payload.questions.map((q) => ({
        question: q.question,
        options: q.options,
        sourceChunkIds: q.sourceChunkIds,
      })),
    };
  },

  // Only the moment of submitting counts — not every answer click. XP is paid
  // for the first submission only (the keys are once-only).
  //
  // Each question tagged with the concept it tests is a piece of mastery
  // evidence, right or wrong. Only a submitted attempt counts: an answer
  // changed mid-thought says nothing yet.
  events({ previous, next, payload }) {
    if (!next.submitted || previous?.submitted) return [];
    const score = scoreOf(next, payload);
    const evidence = payload.questions.flatMap((q, i) =>
      q.conceptName
        ? [{ conceptNames: [q.conceptName], correct: next.answers[String(i)] === q.correctIndex }]
        : [],
    );
    const events: LearningEventDraft[] = [
      {
        type: "quiz_submitted",
        key: "submitted",
        score,
        evidence: evidence.length > 0 ? evidence : undefined,
      },
    ];
    if (score >= 90) events.push({ type: "quiz_mastered", key: "mastered", score });
    return events;
  },
});
