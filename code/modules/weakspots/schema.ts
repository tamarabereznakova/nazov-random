import { z } from "zod";
import {
  flashcardsPayloadSchema,
  flashcardsProgressSchema,
} from "@/modules/flashcards/schema";
import { quizPayloadSchema, quizProgressSchema } from "@/modules/quiz/schema";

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