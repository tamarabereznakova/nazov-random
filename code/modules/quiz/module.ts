import { defineModule } from "@/lib/modules/types";
import { generateQuiz } from "./generate";
import { QuizRenderer } from "./Renderer";
import {
  quizConfigSchema,
  quizPayloadSchema,
  quizProgressSchema,
  type QuizConfig,
  type QuizPayload,
  type QuizProgress,
} from "./schema";

export const quizModule = defineModule<QuizConfig, QuizPayload, QuizProgress>({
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

  // mastery accrues only on a submitted attempt: a wrong answer seen
  // mid-thought is not evidence of a weak topic, a submitted one is
  masteryFromProgress(progress, payload) {
    if (!progress.submitted) return new Map();

    const scores = new Map<string, number>();
    for (const [i, q] of payload.questions.entries()) {
      if (!q.conceptName) continue;
      const answeredCorrectly = progress.answers[String(i)] === q.correctIndex;
      const previous = scores.get(q.conceptName);
      // multiple questions per topic: any wrong answer marks it unmastered
      scores.set(
        q.conceptName,
        previous === 0 || !answeredCorrectly ? 0 : 1,
      );
    }
    return scores;
  },
});
