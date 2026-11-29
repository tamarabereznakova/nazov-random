import { describe, expect, it } from "vitest";
import { listModules } from "@/lib/modules/registry";
import { evenSumExercise } from "@/modules/coding/generate";
import {
  helpText,
  judge,
  nextTestHintLevel,
  normalizeOutput,
  scoreOf,
} from "@/modules/coding/judge";
import { codingModule } from "@/modules/coding/module";
import { codingPayloadSchema, codingProgressSchema } from "@/modules/coding/schema";
import { failingTests, hintGroups, hintShareByTopic, weakestConcepts } from "@/lib/insights/aggregate";

const ok = (stdout: string, extra: Partial<{ stderr: string; exitCode: number | null; timedOut: boolean }> = {}) => ({
  ok: true as const,
  stdout,
  stderr: "",
  exitCode: 0,
  timedOut: false,
  ...extra,
});
const test = { name: "Empty list", input: "", expected: "0", concept: "empty list" };

describe("coding: judging a run", () => {
  it("compares output ignoring trailing spaces, CRLF and final newlines", () => {
    expect(normalizeOutput("6 \r\n\n")).toBe("6");
    expect(judge(test, ok("0\n")).passed).toBe(true);
    expect(judge(test, ok("None\n")).passed).toBe(false);
  });

  it("shows the learner their own output — never the expected one", () => {
    const result = judge(test, ok("None\n"));
    expect(result).toEqual({ name: "Empty list", input: "", passed: false, output: "None", error: null });
    expect(JSON.stringify(result)).not.toContain('"0"');
  });

  it("reports crashes with the end of the traceback, and timeouts", () => {
    const crashed = judge(test, ok("", { exitCode: 1, stderr: "Traceback…\nIndexError: list index out of range" }));
    expect(crashed).toMatchObject({ passed: false, error: "crashed" });
    expect(crashed.output).toMatch(/IndexError/);
    // printing the right answer and then crashing is still a failure
    expect(judge(test, ok("0", { exitCode: 1, stderr: "boom" })).passed).toBe(false);
    expect(judge(test, ok("", { timedOut: true, exitCode: null }))).toMatchObject({
      passed: false,
      error: "timeout",
      output: "",
    });
  });

  it("scores the share of passing tests", () => {
    expect(scoreOf([{ passed: true }, { passed: false }, { passed: true }])).toBe(67);
    expect(scoreOf([])).toBe(0);
  });

  it("climbs the hint ladder per test, up to 3", () => {
    const text = helpText("Empty list");
    expect(nextTestHintLevel([], text)).toBe(1);
    expect(nextTestHintLevel([{ text, hintLevel: 1 }, { text: helpText("Other"), hintLevel: 3 }], text)).toBe(2);
    expect(nextTestHintLevel([{ text, hintLevel: 3 }], text)).toBe(3);
  });
});

describe("coding module", () => {
  const payload = codingPayloadSchema.parse({ language: "python", ...evenSumExercise(true) });

  it("is registered, and set by teachers only", () => {
    expect(listModules().map((m) => m.key)).toContain("coding");
    expect(codingModule.forTeachers).toBe(true);
  });

  it("never sends expected outputs or the solution to a learner", () => {
    const forLearner = codingModule.clientPayload!(payload, codingModule.initialProgress, { canTeach: false });
    expect(forLearner.referenceSolution).toBeUndefined();
    expect(forLearner.tests.every((t) => t.expected === undefined)).toBe(true);
    expect(forLearner.tests.map((t) => t.name)).toEqual(payload.tests.map((t) => t.name));

    const forTeacher = codingModule.clientPayload!(payload, codingModule.initialProgress, { canTeach: true });
    expect(forTeacher.tests[0].expected).toBe(payload.tests[0].expected);
  });

  it("keeps progress to display data, and rejects anything else", () => {
    expect(codingProgressSchema.safeParse({ lastCode: "x", passed: 1, total: 3, attempts: 2 }).success).toBe(true);
    expect(codingProgressSchema.safeParse({ passed: 3, xp: 1000 }).success).toBe(false);
    expect(codingModule.summarizeProgress({ lastCode: "", passed: 2, total: 3, attempts: 1 }, payload)).toEqual({
      label: "2/3 tests pass",
      percent: 67,
    });
  });

  it("only lets write actions run code or ask for hints", () => {
    expect(codingModule.actions!.run.access).toBe("write");
    expect(codingModule.actions!.help.access).toBe("write");
  });

  it("ships an offline exercise whose tests include the empty list", () => {
    expect(payload.tests).toHaveLength(3);
    expect(payload.tests.some((t) => t.input === "")).toBe(true);
    expect(payload.starterCode).toMatch(/TODO/);
  });
});

describe("where the class gets stuck", () => {
  it("ranks the weakest concepts, counting a concept from two documents once", () => {
    const weak = weakestConcepts([
      { name: "Rekurzia", scores: [{ userId: "a", score: 0.2 }, { userId: "b", score: 0.6 }] },
      { name: "rekurzia", scores: [{ userId: "a", score: 0.4 }] },
      { name: "cyklus for", scores: [{ userId: "a", score: 0.9 }] },
      { name: "nikto", scores: [] },
    ]);
    expect(weak.map((w) => w.name)).toEqual(["Rekurzia", "cyklus for"]);
    expect(weak[0]).toEqual({ name: "Rekurzia", average: 40, students: 2, struggling: 1 });
  });

  it("groups hints and counts who needed the last one", () => {
    const groups = hintGroups([
      { userId: "a", level: 1, label: "rekurzia" },
      { userId: "a", level: 2, label: "rekurzia" },
      { userId: "a", level: 3, label: "Rekurzia" },
      { userId: "b", level: 1, label: "rekurzia" },
      { userId: "b", level: 1, label: "zoznam" },
    ]);
    expect(groups[0]).toEqual({ label: "rekurzia", hints: 4, students: 2, reachedLast: 1 });
  });

  it("finds the tests that trip the most students, and who is still stuck", () => {
    const at = (h: number) => new Date(2026, 10, 29, h);
    const tests = failingTests([
      { userId: "a", module: "Sum", createdAt: at(9), results: [{ name: "Empty", passed: false }] },
      { userId: "a", module: "Sum", createdAt: at(10), results: [{ name: "Empty", passed: true }] },
      { userId: "b", module: "Sum", createdAt: at(9), results: [{ name: "Empty", passed: false }, { name: "Odd", passed: false }] },
    ]);
    expect(tests[0]).toEqual({ module: "Sum", test: "Empty", failures: 2, students: 2, stillFailing: 1 });
    expect(tests[1]).toMatchObject({ test: "Odd", students: 1, stillFailing: 1 });
  });
});

describe("difficult parts at a glance", () => {
  it("shows the share of the whole class who needed hint 3, hardest first", () => {
    const share = hintShareByTopic(
      [
        { userId: "a", level: 3, label: "Rekurzia" },
        { userId: "b", level: 3, label: "rekurzia" },
        { userId: "c", level: 1, label: "rekurzia" },
        { userId: "a", level: 2, label: "cyklus for" },
        { userId: "d", level: 1, label: "zoznam" },
      ],
      10,
    );
    expect(share[0]).toEqual({ topic: "Rekurzia", neededLast: 20, askedAny: 30, students: 3 });
    expect(share.map((s) => s.topic)).toEqual(["Rekurzia", "cyklus for", "zoznam"]);
  });

  it("returns nothing for a class with no students", () => {
    expect(hintShareByTopic([{ userId: "a", level: 3, label: "x" }], 0)).toEqual([]);
  });
});
