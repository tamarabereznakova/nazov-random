import { z } from "zod";

export const summaryConfigSchema = z.object({
  length: z.enum(["short", "full"]).default("full"),
  format: z.enum(["bullets", "outline"]).default("outline"),
});

export const summarySectionSchema = z.object({
  heading: z.string().min(1).describe("Section heading from the material"),
  points: z.array(z.string().min(1)).min(1).describe("Bullet points under the heading"),
});

export const glossaryEntrySchema = z.object({
  term: z.string().min(1),
  definition: z.string().min(1).describe("One-sentence definition grounded in the material"),
});

export const summaryPayloadSchema = z.object({
  title: z.string().min(1),
  keyPoints: z.array(z.string().min(1)).min(1),
  outline: z.array(summarySectionSchema).default([]),
  glossary: z.array(glossaryEntrySchema).default([]),
  // shared convention: every payload records where its content came from
  sourceChunkIds: z.array(z.string()).default([]),
});

// strict: unknown keys mean the client sent something this module did not
// write, so reject it rather than silently wiping a learner's state
export const summaryProgressSchema = z
  .object({
    viewed: z.boolean().default(false),
  })
  .strict();

export type SummaryConfig = z.infer<typeof summaryConfigSchema>;
export type SummarySection = z.infer<typeof summarySectionSchema>;
export type GlossaryEntry = z.infer<typeof glossaryEntrySchema>;
export type SummaryPayload = z.infer<typeof summaryPayloadSchema>;
export type SummaryProgress = z.infer<typeof summaryProgressSchema>;
