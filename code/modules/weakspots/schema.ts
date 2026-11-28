import { z } from "zod";
import {
  flashcardsPayloadSchema,
  flashcardsProgressSchema,
  type FlashcardsPayload,
  type FlashcardsProgress,
} from "@/modules/flashcards/schema";
import {
  quizPayloadSchema,
  quizProgressSchema,
  type QuizClientPayload,
  type QuizProgress,
} from "@/modules/quiz/schema";

export const weakspotsConfigSchema = z.object({
  // courseId lives on the module instance, never in the config
  maxTopics: z.coerce.number().int().min(1).max(20).default(5),
  practiceType: z.enum(["flashcards", "quiz"]).default("flashcards"),
});

const weakspotSchema = z.object({
  conceptId: z.string(),
  name: z.string(),
  mastery: z.number().min(0).max(1),
});

export const weakspotsPayloadSchema = z.object({
  topics: z.array(weakspotSchema).min(1),
  // whichever practice type was chosen; discriminated by shape ("cards" vs
  // "questions") because both modules already validate their own payloads
  practice: z.union([flashcardsPayloadSchema, quizPayloadSchema]),
});

// progress is delegated too: whatever the sub-module's renderer wrote comes
// back through the one onProgress channel, so accept either shape
export const weakspotsProgressSchema = z.union([
  flashcardsProgressSchema,
  quizProgressSchema,
]);

export type WeakspotsConfig = z.infer<typeof weakspotsConfigSchema>;
export type WeakspotsPayload = z.infer<typeof weakspotsPayloadSchema>;
export type WeakspotsProgress = z.infer<typeof weakspotsProgressSchema>;

/**
 * What the browser receives: the same, except that a quiz practice arrives
 * without its answer key until it is submitted (see quizModule.clientPayload).
 */
export interface WeakspotsClientPayload {
  topics: WeakspotsPayload["topics"];
  practice: FlashcardsPayload | QuizClientPayload;
}

/**
 * The progress stored for a weak-spots module is whichever shape its practice
 * writes, but the module's initial progress has to pick one (flashcards). These
 * read it as the shape the practice actually needs, and fall back to a fresh
 * start when it is the other one — handing a flashcards-shaped progress to the
 * quiz used to crash it ("Cannot convert undefined or null to object").
 */
export function asFlashcardsProgress(progress: unknown): FlashcardsProgress | null {
  return flashcardsProgressSchema.safeParse(progress).data ?? null;
}

export function asQuizProgress(progress: unknown): QuizProgress | null {
  return quizProgressSchema.safeParse(progress).data ?? null;
}

export const FRESH_FLASHCARDS_PROGRESS: FlashcardsProgress = { lastIndex: 0, known: [], unknown: [] };
export const FRESH_QUIZ_PROGRESS: QuizProgress = { answers: {}, submitted: false };