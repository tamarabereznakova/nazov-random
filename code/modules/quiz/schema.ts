import { z } from "zod";

export const quizConfigSchema = z.object({
  questionCount: z.coerce.number().int().min(3).max(30).default(8),
  optionCount: z.coerce.number().int().min(2).max(5).default(4),
  explanations: z.coerce.boolean().default(true),
});

export const quizQuestionSchema = z.object({
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).max(5),
  correctIndex: z.number().int().min(0),
  explanation: z.string().optional(),
  conceptName: z.string().optional().describe("Concept this question tests"),
  sourceChunkIds: z.array(z.string()).default([]),
});

export const quizPayloadSchema = z.object({
  questions: z.array(quizQuestionSchema).min(1),
});

// strict: a malformed payload must fail loudly rather than silently parse to
// an empty attempt, which would wipe the learner's answers
export const quizProgressSchema = z
  .object({
    answers: z.record(z.string(), z.number().int()).default({}),
    submitted: z.boolean().default(false),
  })
  .strict();

export type QuizConfig = z.infer<typeof quizConfigSchema>;
export type QuizPayload = z.infer<typeof quizPayloadSchema>;
export type QuizProgress = z.infer<typeof quizProgressSchema>;

/**
 * The quiz as the browser receives it. Until the learner submits, the answer
 * key (correctIndex) and the explanations stay on the server — otherwise
 * view-source would be a cheat sheet. See quizModule.clientPayload.
 */
export interface QuizClientPayload {
  questions: {
    question: string;
    options: string[];
    sourceChunkIds: string[];
    correctIndex?: number;
    explanation?: string;
  }[];
}
