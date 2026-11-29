"use client";

import { useState, type KeyboardEvent } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Lightbulb,
  Loader2,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import type { z } from "zod";
import { Mascot } from "@/components/brand";
import type { CodeRunView, TestResult } from "@/lib/code/types";
import { MAX_CODE_LENGTH } from "@/lib/code/types";
import type { RendererProps } from "@/lib/modules/types";
import type { ThreadItem } from "@/lib/questions/types";
import { cn } from "@/lib/utils";
import { helpText } from "./judge";
import {
  codingInitialDataSchema,
  helpResultSchema,
  runResultSchema,
  type CodingClientPayload,
  type CodingProgress,
} from "./schema";

type Props = RendererProps<CodingClientPayload, CodingProgress>;

const panel = "rounded-3xl border border-brand-100 bg-white p-5 sm:p-6";
const primaryButton =
  "inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50";

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Got an unexpected reply from the server. Please reload the page.");
  }
  return parsed.data;
}

/**
 * The exercise, an editor, and the test results. Tests run on the server;
 * a failing test offers "Help me", which asks the Socratic tutor for a hint.
 * Teachers also see the expected outputs and the reference solution.
 */
export function CodingRenderer({
  payload,
  progress,
  onProgress,
  runAction,
  initialData,
  viewer,
  readOnly,
}: Props) {
  const initial = codingInitialDataSchema.safeParse(initialData).data;
  const [code, setCode] = useState(
    () => progress.lastCode || initial?.latestRun?.code || payload.starterCode,
  );
  const [run, setRun] = useState<CodeRunView | null>(initial?.latestRun ?? null);
  const [hints, setHints] = useState<ThreadItem[]>(initial?.hints ?? []);
  const [running, setRunning] = useState(false);
  const [helpingWith, setHelpingWith] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isTeacher = viewer?.canTeach === true;

  const call = (name: string, input: unknown) => {
    if (!runAction) throw new Error("Running code isn't available here.");
    return runAction(name, input);
  };

  async function runTests() {
    if (running || readOnly) return;
    setError(null);
    setRunning(true);
    try {
      const { run: next } = parseOrThrow(runResultSchema, await call("run", { code }));
      setRun(next);
      onProgress({
        lastCode: code,
        passed: next.passed,
        total: next.total,
        attempts: progress.attempts + 1,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setRunning(false);
    }
  }

  async function askForHelp(testName: string) {
    if (helpingWith || readOnly) return;
    setError(null);
    setHelpingWith(testName);
    try {
      const { hint } = parseOrThrow(helpResultSchema, await call("help", { testName }));
      setHints((current) => [...current, hint]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setHelpingWith(null);
    }
  }

  // Tab indents instead of leaving the editor — Python needs it
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void runTests();
      return;
    }
    if (event.key !== "Tab" || event.shiftKey) return;
    event.preventDefault();
    const el = event.currentTarget;
    const { selectionStart, selectionEnd } = el;
    const next = `${code.slice(0, selectionStart)}    ${code.slice(selectionEnd)}`;
    setCode(next);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = selectionStart + 4;
    });
  }

  const allPassed = run !== null && run.total > 0 && run.passed === run.total;
  const codeChanged = run !== null && run.code !== code;

  return (
    <div className="space-y-6">
      <section className={panel}>
        <h2 className="text-xl font-semibold text-ink">{payload.title}</h2>
        <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink">
          {payload.instructions.split(/\n{2,}/).map((p, i) => (
            <p key={i} className="whitespace-pre-wrap">
              {p}
            </p>
          ))}
        </div>
        <p className="mt-4 text-xs font-semibold tracking-wide text-muted uppercase">
          Tests ({payload.tests.length})
        </p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {payload.tests.map((t) => (
            <li
              key={t.name}
              className="rounded-full bg-brand-50 px-3 py-1 text-xs text-ink"
              title={t.input === "" ? "Input: (empty)" : `Input: ${t.input}`}
            >
              {t.name}
            </li>
          ))}
        </ul>
      </section>

      {isTeacher && <TeacherPanel payload={payload} />}

      <section className={panel}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="coding-editor" className="font-display text-base font-semibold text-ink">
            Your code <span className="text-sm font-normal text-muted">(Python)</span>
          </label>
          {!readOnly && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
              onClick={() => {
                if (code === payload.starterCode || window.confirm("Start over from the starter code? Your changes will be lost.")) {
                  setCode(payload.starterCode);
                }
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Starter code
            </button>
          )}
        </div>
        <textarea
          id="coding-editor"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={onKeyDown}
          readOnly={readOnly}
          maxLength={MAX_CODE_LENGTH}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={Math.min(24, Math.max(12, code.split("\n").length + 1))}
          className="w-full resize-y rounded-2xl border border-brand-100 bg-[#0f2a44] p-4 font-mono text-[13px] leading-relaxed text-[#e8f4fd] focus:border-brand-400 focus:outline-none"
        />
        {!readOnly && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className={primaryButton} onClick={() => void runTests()} disabled={running || !code.trim()}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {running ? "Running the tests…" : "Run tests"}
            </button>
            <span className="text-xs text-muted">Ctrl+Enter runs them too.</span>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </section>

      {run && (
        <section className={panel} aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-ink">
              {run.passed}/{run.total} tests pass
            </h3>
            {codeChanged && (
              <span className="text-xs text-muted">You changed the code since — run the tests again.</span>
            )}
          </div>

          {allPassed && (
            <div className="mt-4 flex items-center gap-4 rounded-2xl bg-emerald-50 p-4">
              <Mascot mood="happy" className="h-14 w-14 shrink-0" />
              <p className="text-sm font-semibold text-emerald-900">
                All tests pass — and you wrote every line yourself. Nicely done!
              </p>
            </div>
          )}

          <ul className="mt-4 space-y-3">
            {run.results.map((result) => (
              <TestRow
                key={result.name}
                result={result}
                canHelp={!readOnly && !codeChanged}
                helping={helpingWith === result.name}
                onHelp={() => void askForHelp(result.name)}
                hints={hints.filter((h) => h.text === helpText(result.name))}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function TestRow({
  result,
  canHelp,
  helping,
  onHelp,
  hints,
}: {
  result: TestResult;
  canHelp: boolean;
  helping: boolean;
  onHelp(): void;
  hints: ThreadItem[];
}) {
  const lastLevel = hints.at(-1)?.hintLevel ?? 0;
  return (
    <li
      className={cn(
        "rounded-2xl border p-4",
        result.passed ? "border-emerald-200 bg-emerald-50/60" : "border-red-200 bg-red-50/60",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {result.passed ? (
          <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden />
        ) : (
          <XCircle className="h-5 w-5 text-red-600" aria-hidden />
        )}
        <span className="font-semibold text-ink">{result.name}</span>
        <span className="text-xs text-muted">
          {result.passed ? "passed" : result.error === "timeout" ? "ran out of time" : result.error === "crashed" ? "crashed" : "wrong output"}
        </span>
        {!result.passed && canHelp && lastLevel < 3 && (
          <button
            type="button"
            onClick={onHelp}
            disabled={helping}
            className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {helping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lightbulb className="h-3.5 w-3.5" />}
            {helping ? "Thinking…" : hints.length ? "Another hint" : "Help me (no solution)"}
          </button>
        )}
      </div>

      {!result.passed && (
        <div className="mt-2 space-y-1 text-xs">
          <p className="text-muted">
            Input: <code className="rounded bg-white px-1.5 py-0.5 font-mono text-ink">{result.input === "" ? "(empty)" : result.input}</code>
          </p>
          {result.error === "timeout" ? (
            <p className="text-red-800">Your program didn&apos;t finish in time — is there a loop that never ends?</p>
          ) : (
            <pre className="max-h-48 overflow-auto rounded-xl bg-white p-3 font-mono text-[12px] whitespace-pre-wrap text-ink">
              {result.output || "(printed nothing)"}
            </pre>
          )}
        </div>
      )}

      {hints.length > 0 && !result.passed && (
        <ol className="mt-3 space-y-2">
          {hints.map((hint) => (
            <li key={hint.id} className="flex items-start gap-3 rounded-2xl bg-brand-100 p-3">
              <Mascot mood="idea" className="hidden h-10 w-10 shrink-0 sm:block" />
              <div className="min-w-0 text-sm">
                <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className="inline-flex items-center gap-1 rounded-full bg-hint/30 px-2 py-0.5 text-ink">
                    <Lightbulb className="h-3 w-3" aria-hidden /> Hint {hint.hintLevel}/3
                  </span>
                  {hint.concept && <span className="text-brand-700">{hint.concept}</span>}
                </p>
                <p className="leading-relaxed whitespace-pre-wrap text-ink">{hint.aiAnswer}</p>
              </div>
            </li>
          ))}
          {lastLevel >= 3 && (
            <li className="text-xs text-muted">That was the last hint for this test — you&apos;ve got this.</li>
          )}
        </ol>
      )}
    </li>
  );
}

/** What only teachers see: the expected outputs and the reference solution. */
function TeacherPanel({ payload }: { payload: CodingClientPayload }) {
  return (
    <section className={panel}>
      <h3 className="font-display text-base font-semibold text-ink">For teachers: the tests</h3>
      <p className="mt-1 text-sm text-muted">
        Students see the test names and inputs, never the expected output or the solution.
        The tests were checked by running the reference solution.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted uppercase">
            <tr>
              <th className="py-1 pr-4">Test</th>
              <th className="py-1 pr-4">Input</th>
              <th className="py-1">Expected output</th>
            </tr>
          </thead>
          <tbody>
            {payload.tests.map((t) => (
              <tr key={t.name} className="border-t border-brand-100 align-top">
                <td className="py-2 pr-4 font-semibold text-ink">{t.name}</td>
                <td className="py-2 pr-4 font-mono text-xs">{t.input === "" ? "(empty)" : t.input}</td>
                <td className="py-2 font-mono text-xs whitespace-pre-wrap">{t.expected}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payload.referenceSolution && (
        <details className="mt-3">
          <summary className="flex cursor-pointer items-center gap-1 text-sm font-semibold text-brand-700">
            <ChevronDown className="h-4 w-4" /> Reference solution
          </summary>
          <pre className="mt-2 overflow-auto rounded-2xl bg-[#0f2a44] p-4 font-mono text-[12px] text-[#e8f4fd]">
            {payload.referenceSolution}
          </pre>
        </details>
      )}
    </section>
  );
}
