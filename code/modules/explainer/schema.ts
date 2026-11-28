import { z } from "zod";

export const explainerConfigSchema = z.object({
  level: z.enum(["simple", "standard", "deep"]).default("standard"),
  /** How many concepts get a section. Chosen by importance, or narrowed by focus. */
  maxSections: z.coerce.number().int().min(1).max(10).default(5),
  includeExamples: z.coerce.boolean().default(true),
  focus: z.string().trim().max(300).optional(),
});

export const explainerSectionSchema = z.object({
  /** The extracted concept this section explains, when it maps to one. */
  conceptId: z.string().optional(),
  title: z.string().min(1),
  /** Markdown. Rendered by a small safe parser, never as raw HTML. */
  body: z.string().min(1),
  examples: z.array(z.string().min(1)).default([]),
  // Citations are required, not optional: every explanation must trace back to
  // passages of the course material (shared convention across modules).
  sourceChunkIds: z.array(z.string()).min(1),
});

export const explainerPayloadSchema = z.object({
  sections: z.array(explainerSectionSchema).min(1),
});

// strict: unknown keys mean the client sent something this module did not
// write, so reject it rather than silently wiping a learner's state
export const explainerProgressSchema = z
  .object({
    /** Indexes of the sections the learner has opened. */
    sectionsRead: z.array(z.number().int().min(0)).max(100).default([]),
    lastSection: z.number().int().min(0).default(0),
  })
  .strict();

export type ExplainerConfig = z.infer<typeof explainerConfigSchema>;
export type ExplainerSection = z.infer<typeof explainerSectionSchema>;
export type ExplainerPayload = z.infer<typeof explainerPayloadSchema>;
export type ExplainerProgress = z.infer<typeof explainerProgressSchema>;
