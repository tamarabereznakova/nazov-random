import {
  hintEvidence,
  mockCodeHint,
  socraticCodePrompt,
  socraticOutputSchema,
  withoutSolutionCode,
} from "@/lib/ai/socratic";
import { runProgram } from "@/lib/code/runner";
import { MAX_RUNS_PER_DAY, RUN_TIMEOUT_MS, type TestResult } from "@/lib/code/types";
import type { ChunkHit } from "@/lib/knowledge";
import {
  actionsFor,
  defineModule,
  ModuleActionError,
  type ActionContext,
} from "@/lib/modules/types";
import { citedPassages, excerptOf, renumberMarkers } from "@/modules/ask/citations";
import { generateCoding } from "./generate";
import { helpText, judge, nextTestHintLevel, scoreOf } from "./judge";
import { CodingRenderer } from "./Renderer";
import {
  codingConfigSchema,
  codingPayloadSchema,
  codingProgressSchema,
  helpInputSchema,
  runInputSchema,
  type CodeTest,
  type CodingClientPayload,
  type CodingConfig,
  type CodingInitialData,
  type CodingPayload,
  type CodingProgress,
} from "./schema";

/** Tutor hints per learner, per module, per day — each is an AI call. */
const MAX_HINTS_PER_DAY = 25;

/**
 * Coding: one programming exercise with automated tests. The learner writes
 * code in the browser, the server runs it against the tests in a sandbox
 * (lib/code/runner.ts), and a failing test comes with "Help me": the Socratic
 * tutor (lib/ai/socratic.ts) hints at the bug without writing the fix.
 *
 * Expected outputs and the reference solution never reach a learner's
 * browser, and whether the tests passed is recorded by the server — the
 * browser only saves the code being written.
 */
const action = actionsFor<CodingConfig, CodingPayload>();

export const codingModule = defineModule<
  CodingConfig,
  CodingPayload,
  CodingProgress,
  CodingClientPayload
>({
  key: "coding",
  name: "Coding exercise",
  description:
    "A programming exercise with automated tests. Students run their code, see which tests fail, and get hints from a tutor that never writes the solution.",
  icon: "SquareCode",
  forTeachers: true,

  configSchema: codingConfigSchema,
  payloadSchema: codingPayloadSchema,
  progressSchema: codingProgressSchema,

  configFields: [
    {
      name: "brief",
      label: "What should students practise?",
      type: "text",
      help: "For example: sum of the even numbers in a list. The AI drafts the exercise, starter code and tests; you check them before students do.",
    },
    {
      name: "language",
      label: "Language",
      type: "select",
      defaultValue: "python",
      options: [{ value: "python", label: "Python" }],
    },
  ],

  initialProgress: { lastCode: "", passed: 0, total: 0, attempts: 0 },

  generate: generateCoding,
  Renderer: CodingRenderer,

  summarizeProgress: (progress) =>
    progress.total === 0
      ? { label: "Not run yet", percent: 0 }
      : {
          label: `${progress.passed}/${progress.total} tests pass`,
          percent: Math.round((100 * Math.min(progress.passed, progress.total)) / progress.total),
        },

  clientPayload(payload, _progress, viewer) {
    if (viewer.canTeach) return payload;
    return {
      ...payload,
      referenceSolution: undefined,
      tests: payload.tests.map((t) => ({ name: t.name, input: t.input })),
    };
  },

  loadInitialData: async (ctx): Promise<CodingInitialData> => ({
    latestRun: await ctx.code.latest(),
    hints: (await ctx.questions.thread()).filter((q) => q.hintLevel !== null),
  }),

  actions: {
    /** Runs the learner's code against every test, on the server. */
    run: action({
      access: "write",
      input: runInputSchema,
      run: async (ctx, { code }) => {
        const payload = requirePayload(ctx);
        if ((await ctx.code.countToday()) >= MAX_RUNS_PER_DAY) {
          throw new ModuleActionError(
            `You've run your code ${MAX_RUNS_PER_DAY} times here today — that's the daily limit.`,
          );
        }

        const results = await runTests(payload.tests, code);
        const run = await ctx.code.record({ code, results });

        ctx.emit({
          type: "code_run",
          key: run.id,
          score: scoreOf(results),
          evidence: evidenceFor(payload.tests, results),
        });
        if (run.total > 0 && run.passed === run.total) {
          // once per exercise: re-running green code earns nothing more
          ctx.emit({ type: "code_passed", key: "all-tests" });
        }
        return { run };
      },
    }),

    /** "Help me": a Socratic hint on one failing test of the latest run. */
    help: action({
      access: "write",
      input: helpInputSchema,
      run: async (ctx, { testName }) => ({ hint: await hintFor(ctx, testName) }),
    }),
  },
});

function requirePayload(ctx: ActionContext<CodingConfig, CodingPayload>): CodingPayload {
  if (!ctx.payload) throw new ModuleActionError("This exercise isn't ready yet.");
  return ctx.payload;
}

async function runTests(tests: CodeTest[], code: string): Promise<TestResult[]> {
  const runs = await Promise.all(
    tests.map((t) => runProgram({ code, stdin: t.input, timeoutMs: RUN_TIMEOUT_MS })),
  );
  const failed = runs.find((r) => !r.ok);
  if (failed && !failed.ok) {
    throw new ModuleActionError(
      failed.reason === "not-configured"
        ? "Running code isn't set up on this server yet, so the tests can't run. Your teacher or the admin can switch it on (CODE_RUNNER_URL)."
        : "The code runner isn't reachable right now, so your tests couldn't run. Your code is still here — try again in a moment.",
    );
  }
  return tests.map((test, i) => {
    const run = runs[i];
    if (!run.ok) throw new Error("unreachable");
    return judge(test, run);
  });
}

/** Each test with a concept says something about it: passed or not. */
function evidenceFor(tests: CodeTest[], results: TestResult[]) {
  return tests.flatMap((test, i) =>
    test.concept ? [{ conceptNames: [test.concept], correct: results[i].passed }] : [],
  );
}

async function hintFor(ctx: ActionContext<CodingConfig, CodingPayload>, testName: string) {
  const payload = requirePayload(ctx);
  // the latest run as the server recorded it — not code or output the browser sends
  const run = await ctx.code.latest();
  const failing = run?.results.find((r) => r.name === testName && !r.passed);
  if (!run || !failing) {
    throw new ModuleActionError("That test isn't failing in your latest run. Run the tests again first.");
  }

  const thread = await ctx.questions.thread();
  const today = new Date().toDateString();
  if (thread.filter((q) => new Date(q.createdAt).toDateString() === today).length >= MAX_HINTS_PER_DAY) {
    throw new ModuleActionError(`That's ${MAX_HINTS_PER_DAY} hints today — try it on your own for now.`);
  }

  const text = helpText(testName);
  const level = nextTestHintLevel(thread, text);
  const earlier = thread.filter((q) => q.text === text).map((q) => `- (hint ${q.hintLevel}) ${q.aiAnswer}`);
  const test = payload.tests.find((t) => t.name === testName);

  let hits: ChunkHit[] = [];
  try {
    hits = await ctx.search(`${test?.concept ?? ""} ${payload.title}`.trim(), 3);
  } catch {
    hits = []; // the material is a bonus here, never a reason to fail
  }

  const result = await ctx.ai.structured({
    schemaName: "code_hint",
    schema: socraticOutputSchema,
    temperature: 0.3,
    messages: [
      { role: "system", content: socraticCodePrompt() },
      {
        role: "user",
        content: [
          `Exercise: ${payload.title}\n${payload.instructions}`,
          `Student's program:\n\`\`\`python\n${run.code}\n\`\`\``,
          `Failing test: "${failing.name}"\nInput (stdin): ${failing.input === "" ? "(empty)" : failing.input}\n${
            failing.error === "timeout"
              ? "The program ran out of time (an endless loop?)."
              : `What the program printed or raised:\n${failing.output || "(nothing)"}`
          }`,
          earlier.length ? `Hints already given on this test:\n${earlier.join("\n")}` : "",
          `Give hint level ${level}.`,
          hits.length
            ? `Course material:\n${hits.map((h, i) => `[${i + 1}] ${h.content}`).join("\n\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    ],
    mock: () => ({
      hint: mockCodeHint({
        level,
        testName: failing.name,
        input: failing.input,
        output: failing.error === "timeout" ? "(time limit exceeded)" : failing.output,
        instructions: payload.instructions,
      }),
      concept: test?.concept || failing.name,
      hintLevel: level,
      sources: [],
      answerable: true,
    }),
  });

  const cited = citedPassages(result.hint, result.sources, hits.length);
  // One name per test, so the teacher's counts don't split: the test's own
  // concept (the course's vocabulary, which weak spots also uses), else the
  // name the first hint on this test got, else the model's.
  const concept =
    test?.concept ||
    thread.find((q) => q.text === text && q.concept)?.concept ||
    result.concept.trim() ||
    failing.name;
  const item = await ctx.questions.record({
    text,
    aiAnswer: renumberMarkers(withoutSolutionCode(result.hint), cited),
    citations: cited.map((n) => ({
      chunkId: hits[n - 1].id,
      documentTitle: hits[n - 1].documentTitle,
      headingPath: hits[n - 1].headingPath,
      excerpt: excerptOf(hits[n - 1].content),
    })),
    answerable: true,
    hintLevel: level,
    concept,
  });
  ctx.emit({ type: "hint_requested", key: item.id, evidence: hintEvidence(concept, level) });
  return item;
}
