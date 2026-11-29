import { z } from "zod";
import { codeRunViewSchema, MAX_CODE_LENGTH } from "@/lib/code/types";
import { threadItemSchema } from "@/lib/questions/types";

export const codingConfigSchema = z.object({
  language: z.enum(["python"]).default("python"),
  /** What the teacher wants practised; the AI drafts the exercise and its tests. */
  brief: z.string().trim().max(600).optional(),
});

/** One automated test: the program gets `input` on stdin and must print `expected`. */
export const codeTestSchema = z.object({
  name: z.string().min(1).max(80).describe("Short name shown to students, e.g. 'Empty list'"),
  input: z.string().max(2000).describe("Exactly what the program reads on standard input"),
  expected: z.string().max(2000).describe("Exactly what the program must print"),
  /** The concept the test checks, for weak spots and the teacher's insights. */
  concept: z.string().max(80).default(""),
});
export type CodeTest = z.infer<typeof codeTestSchema>;

export const codingPayloadSchema = z.object({
  language: z.literal("python").default("python"),
  title: z.string().min(1),
  /** Plain text; paragraphs separated by blank lines. */
  instructions: z.string().min(1),
  starterCode: z.string().default(""),
  tests: z.array(codeTestSchema).min(1).max(10),
  /** A working solution the tests were checked against. Never sent to learners. */
  referenceSolution: z.string().default(""),
  // shared convention: every payload records where its content came from
  sourceChunkIds: z.array(z.string()).default([]),
});
export type CodingPayload = z.infer<typeof codingPayloadSchema>;

/**
 * What the browser gets. Learners never see expected outputs or the
 * reference solution — those stay on the server and are only used to judge.
 */
export type CodingClientPayload = Omit<CodingPayload, "tests" | "referenceSolution"> & {
  tests: { name: string; input: string; expected?: string }[];
  referenceSolution?: string;
};

// Strict, and display only: the browser saves the code being written and the
// latest score so the course page can show progress. Whether tests passed is
// decided and recorded on the server (CodeRun); XP comes from there, never
// from here.
export const codingProgressSchema = z
  .object({
    lastCode: z.string().max(MAX_CODE_LENGTH).default(""),
    passed: z.number().int().min(0).default(0),
    total: z.number().int().min(0).default(0),
    attempts: z.number().int().min(0).default(0),
  })
  .strict();
export type CodingProgress = z.infer<typeof codingProgressSchema>;
export type CodingConfig = z.infer<typeof codingConfigSchema>;

export const runInputSchema = z.object({
  code: z
    .string()
    .min(1, "Write some code first.")
    .max(MAX_CODE_LENGTH, `Programs can be at most ${MAX_CODE_LENGTH} characters.`),
});
export const helpInputSchema = z.object({ testName: z.string().min(1).max(80) });

export const runResultSchema = z.object({ run: codeRunViewSchema });
export const helpResultSchema = z.object({ hint: threadItemSchema });

export const codingInitialDataSchema = z.object({
  latestRun: codeRunViewSchema.nullable(),
  hints: z.array(threadItemSchema),
});
export type CodingInitialData = z.infer<typeof codingInitialDataSchema>;
