import { z } from "zod";
import { threadItemSchema } from "@/lib/questions/types";

export const MAX_QUESTION_LENGTH = 500;
/** Per learner, per Ask module, per day. Every question is a paid AI call. */
export const MAX_QUESTIONS_PER_DAY = 25;

export const askConfigSchema = z.object({
  allowEscalation: z.boolean().default(true),
  /** "socratic": the tutor guides with hints and never gives the answer. */
  answerStyle: z.enum(["short", "detailed", "socratic"]).default("short"),
});

export const askPayloadSchema = z.object({
  /** One friendly line about what this module covers. */
  intro: z.string().min(1),
  /** Suggestions shown before the first question. */
  starterQuestions: z.array(z.string().min(1)).max(6),
  /** Copied from the config at generation: the Renderer only sees the payload. */
  allowEscalation: z.boolean(),
  /** Socratic tutoring: hints instead of answers. Older payloads lack it. */
  socratic: z.boolean().default(false),
});

/**
 * Ask keeps no progress in the browser. The conversation lives in the Question
 * table on the server, so neither the AI's answer nor the teacher's reply can
 * be rewritten by the client. Strict, so anything sent here is rejected.
 */
export const askProgressSchema = z.object({}).strict();

// ---------------------------------------------------------------- actions

export const askInputSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Type a question first.")
    .max(MAX_QUESTION_LENGTH, `Please keep it under ${MAX_QUESTION_LENGTH} characters.`),
});

export const escalateInputSchema = z.object({ questionId: z.string().min(1) });
/** "Give me the next hint" on one of the learner's own tutored questions. */
export const nextHintInputSchema = z.object({ questionId: z.string().min(1) });

export const threadResultSchema = z.object({ items: z.array(threadItemSchema) });
export const itemResultSchema = z.object({ item: threadItemSchema });

/** What loadInitialData hands the Renderer: the thread, plus — for a
 *  teacher — where students' escalated questions can be answered. */
export const askInitialDataSchema = threadResultSchema.extend({
  questionsHref: z.string().optional(),
});

export type AskConfig = z.infer<typeof askConfigSchema>;
export type AskPayload = z.infer<typeof askPayloadSchema>;
export type AskProgress = z.infer<typeof askProgressSchema>;
