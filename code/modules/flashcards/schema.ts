import { z } from "zod";

export const flashcardsConfigSchema = z.object({
  count: z.coerce.number().int().min(3).max(60).default(12),
  difficulty: z.enum(["recall", "mixed", "applied"]).default("mixed"),
  focus: z.string().trim().max(300).optional(),
});

export const flashcardSchema = z.object({
  front: z.string().min(1).describe("The prompt side: a question or term"),
  back: z.string().min(1).describe("The answer side, grounded in the material"),
  conceptName: z.string().optional().describe("Concept this card drills"),
  sourceChunkIds: z.array(z.string()).default([]),
});

export const flashcardsPayloadSchema = z.object({
  cards: z.array(flashcardSchema).min(1),
});

// strict: see the note in modules/quiz/schema.ts — unknown keys mean the
// client sent something this module did not write, so reject it
export const flashcardsProgressSchema = z
  .object({
    lastIndex: z.number().int().min(0).default(0),
    known: z.array(z.number().int()).default([]),
    unknown: z.array(z.number().int()).default([]),
  })
  .strict();

export type FlashcardsConfig = z.infer<typeof flashcardsConfigSchema>;
export type FlashcardsPayload = z.infer<typeof flashcardsPayloadSchema>;
export type FlashcardsProgress = z.infer<typeof flashcardsProgressSchema>;
