import { z } from "zod";

/**
 * Shapes for coding exercises that are safe to import from client
 * components: zod and plain types only, no Prisma.
 */

/** Longest program a learner may run. */
export const MAX_CODE_LENGTH = 20_000;
/** Each test may run this long before it counts as failed. */
export const RUN_TIMEOUT_MS = 5_000;
/** Runs per learner, per module, per day — each one runs every test. */
export const MAX_RUNS_PER_DAY = 200;

/** How one test went, as the learner may see it: their output, never the expected one. */
export const testResultSchema = z.object({
  name: z.string(),
  /** What the program was given on standard input. */
  input: z.string(),
  passed: z.boolean(),
  /** What the program printed (or its error), cut short. Empty when it passed. */
  output: z.string(),
  /** Why it failed, when it was not simply a wrong answer. */
  error: z.enum(["timeout", "crashed"]).nullable(),
});
export type TestResult = z.infer<typeof testResultSchema>;

export const codeRunViewSchema = z.object({
  id: z.string(),
  code: z.string(),
  passed: z.number().int(),
  total: z.number().int(),
  results: z.array(testResultSchema),
  /** ISO timestamp — crosses the server/client boundary. */
  createdAt: z.string(),
});
export type CodeRunView = z.infer<typeof codeRunViewSchema>;

/**
 * The slice of the run log a coding module's action may use, already scoped
 * to one learner and one module.
 */
export interface CodeRuns {
  /** The learner's latest run on this module, or null. */
  latest(): Promise<CodeRunView | null>;
  /** How many times the learner ran their code here today. */
  countToday(): Promise<number>;
  /** Stores a run. Write actions only. */
  record(run: { code: string; results: TestResult[] }): Promise<CodeRunView>;
}
