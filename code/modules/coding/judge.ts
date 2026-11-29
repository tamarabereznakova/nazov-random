import type { ProgramResult } from "@/lib/code/runner";
import type { TestResult } from "@/lib/code/types";
import type { CodeTest } from "./schema";

/** How much of a failing program's output the learner sees. */
const SHOWN_OUTPUT = 600;

/**
 * Output is compared line by line, ignoring trailing spaces, Windows line
 * endings and blank lines at the end — a stray newline is not a wrong answer.
 */
export function normalizeOutput(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

/** What a failing program showed: the end of its error, or what it printed. */
function shownOutput(result: Extract<ProgramResult, { ok: true }>): string {
  if (result.timedOut) return "";
  const text = result.exitCode !== 0 && result.stderr.trim() ? result.stderr : result.stdout;
  const trimmed = text.trim();
  return trimmed.length > SHOWN_OUTPUT ? `…${trimmed.slice(-SHOWN_OUTPUT)}` : trimmed;
}

/** Pure: one test, one program run → how it went, without the expected output. */
export function judge(test: CodeTest, result: Extract<ProgramResult, { ok: true }>): TestResult {
  const crashed = !result.timedOut && result.exitCode !== 0;
  const passed =
    !result.timedOut && !crashed && normalizeOutput(result.stdout) === normalizeOutput(test.expected);
  return {
    name: test.name,
    input: test.input,
    passed,
    output: passed ? "" : shownOutput(result),
    error: result.timedOut ? "timeout" : crashed ? "crashed" : null,
  };
}

/** 0–100: the share of tests that pass. */
export function scoreOf(results: readonly { passed: boolean }[]): number {
  if (results.length === 0) return 0;
  return Math.round((100 * results.filter((r) => r.passed).length) / results.length);
}

/**
 * Hint level for a failing test: one above the hints already given on that
 * same test, at most 3. Pure.
 */
export function nextTestHintLevel(
  history: readonly { text: string; hintLevel: number | null }[],
  hintText: string,
): 1 | 2 | 3 {
  const reached = history.reduce(
    (max, item) => (item.text === hintText && item.hintLevel ? Math.max(max, item.hintLevel) : max),
    0,
  );
  return Math.min(3, reached + 1) as 1 | 2 | 3;
}

/** What the learner's request for help on a test is recorded as. */
export function helpText(testName: string): string {
  return `Help with the failing test "${testName}"`;
}
