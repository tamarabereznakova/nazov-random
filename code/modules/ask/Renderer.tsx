"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowUp,
  BookOpen,
  Hand,
  Lightbulb,
  Loader2,
  MessageCircleQuestion,
  UserRound,
} from "lucide-react";
import type { z } from "zod";
import { Mascot } from "@/components/brand";
import type { RendererProps } from "@/lib/modules/types";
import type { ThreadItem } from "@/lib/questions/types";
import {
  MAX_QUESTION_LENGTH,
  askInitialDataSchema,
  itemResultSchema,
  type AskPayload,
  type AskProgress,
} from "./schema";

/** Validates what came back from the server, with a message fit to show. */
function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Got an unexpected reply from the server. Please reload the page.");
  }
  return parsed.data;
}

/**
 * A chat about the course material. The conversation is stored on the server
 * (see askProgressSchema): it arrives with the page as `initialData` (see
 * askModule.loadInitialData), and grows through runAction("ask"). The
 * component never calls onProgress.
 */
export function AskRenderer({
  payload,
  runAction,
  initialData,
  viewer,
  readOnly,
}: RendererProps<AskPayload, AskProgress>) {
  const initial = askInitialDataSchema.safeParse(initialData).data;
  const [items, setItems] = useState<ThreadItem[]>(() => initial?.items ?? []);

  /** runAction, or a clear error when rendered somewhere that cannot reach
   *  the server (e.g. embedded in another module without it). */
  const call = (name: string, input: unknown) => {
    if (!runAction) throw new Error("Asking isn't available here.");
    return runAction(name, input);
  };
  // A teacher can try a class Ask module, but has no teacher to escalate to:
  // they get a teacher's wording and no "Ask my teacher" button.
  const isTeacher = viewer?.canTeach === true;
  const [draft, setDraft] = useState("");
  /** the question currently being answered, shown while we wait */
  const [pending, setPending] = useState<string | null>(null);
  const [escalatingId, setEscalatingId] = useState<string | null>(null);
  const [hintingId, setHintingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || pending || readOnly) return;

    setError(null);
    setPending(text);
    setDraft("");
    try {
      const { item } = parseOrThrow(itemResultSchema, await call("ask", { question: text }));
      setItems((current) => [...current, item]);
    } catch (err) {
      setDraft(text); // hand the question back so it is not lost
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setPending(null);
    }
  }

  async function escalate(questionId: string) {
    setError(null);
    setEscalatingId(questionId);
    try {
      const { item } = parseOrThrow(itemResultSchema, await call("escalate", { questionId }));
      setItems((current) => current.map((q) => (q.id === item.id ? item : q)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setEscalatingId(null);
    }
  }

  async function askForNextHint(questionId: string) {
    if (pending || readOnly) return;
    setError(null);
    setHintingId(questionId);
    setPending("Give me the next hint, please.");
    try {
      const { item } = parseOrThrow(itemResultSchema, await call("nextHint", { questionId }));
      setItems((current) => [...current, item]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setHintingId(null);
      setPending(null);
    }
  }

  /** The newest tutored item for each concept: only it offers the next hint. */
  const latestForConcept = new Map<string, string>();
  for (const item of items) {
    if (item.concept && item.hintLevel) latestForConcept.set(item.concept, item.id);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void ask(draft);
  }

  // Enter sends, Shift+Enter starts a new line — like every chat app
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(draft);
    }
  }

  const empty = items.length === 0 && !pending;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-900/60 dark:bg-blue-950/30">
        <p className="flex items-start gap-2 font-medium text-blue-950 dark:text-blue-100">
          <MessageCircleQuestion className="mt-0.5 h-5 w-5 shrink-0" />
          {payload.intro}
        </p>
        {payload.socratic && (
          <p className="mt-2 flex items-start gap-2 text-sm font-semibold text-brand-700">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-hint" />
            This tutor won&apos;t give you the answer — it helps you find it, one hint at a
            time. Each hint goes a little further, up to three.
          </p>
        )}
        {isTeacher ? (
          <p className="mt-2 text-sm text-blue-900 dark:text-blue-200">
            You&apos;re seeing this as a teacher. Try questions here the way your students
            would — answers come only from the course material. Questions students send to
            you arrive on the{" "}
            {initial?.questionsHref ? (
              <a href={initial.questionsHref} className="font-medium underline">
                Questions page
              </a>
            ) : (
              "Questions page"
            )}
            .
          </p>
        ) : (
          <p className="mt-2 text-sm text-blue-900 dark:text-blue-200">
            Answers come only from your course material, and show where they come from.
            {payload.allowEscalation &&
              " If something isn't covered, you can pass the question to your teacher."}{" "}
            Your teacher can see the questions asked here.
          </p>
        )}
      </div>

      {empty &&
        (readOnly ? (
          <p className="text-sm text-neutral-700 dark:text-neutral-300">
            No questions have been asked here yet.
          </p>
        ) : (
          payload.starterQuestions.length > 0 && (
            <div>
              <p className="mb-2 text-sm text-neutral-700 dark:text-neutral-300">
                Not sure where to start? Try one of these:
              </p>
              <div className="flex flex-wrap gap-2">
                {payload.starterQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void ask(q)}
                    className="rounded-full border border-neutral-300 bg-white px-3.5 py-1.5 text-left text-sm text-neutral-800 transition hover:border-blue-400 hover:bg-blue-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:border-blue-700 dark:hover:bg-blue-950/40"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )
        ))}

      {items.length > 0 && (
        <ol className="space-y-6" aria-label="Your questions and answers">
          {items.map((item) => (
            <Exchange
              key={item.id}
              item={item}
              canEscalate={payload.allowEscalation && !readOnly && !isTeacher}
              teacherView={isTeacher}
              escalating={escalatingId === item.id}
              onEscalate={() => void escalate(item.id)}
              canHint={
                !readOnly &&
                pending === null &&
                item.concept !== null &&
                latestForConcept.get(item.concept) === item.id
              }
              hinting={hintingId === item.id}
              onNextHint={() => void askForNextHint(item.id)}
            />
          ))}
        </ol>
      )}

      {pending && (
        <div className="space-y-3" aria-live="polite">
          <QuestionBubble text={pending} />
          <p className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-neutral-200 bg-white p-4 text-sm text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
            <Loader2 className="h-4 w-4 animate-spin" /> Looking through your course material…
          </p>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200"
        >
          {error}
        </p>
      )}

      {!readOnly && (
        <form
          onSubmit={onSubmit}
          className="flex items-end gap-2 rounded-2xl border border-neutral-300 bg-white p-2 shadow-sm focus-within:border-blue-400 dark:border-neutral-700 dark:bg-neutral-900 dark:focus-within:border-blue-700"
        >
          <label htmlFor="ask-question" className="sr-only">
            Your question
          </label>
          <textarea
            id="ask-question"
            rows={2}
            maxLength={MAX_QUESTION_LENGTH}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about anything in the material…"
            className="min-h-11 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-500 focus:outline-none dark:text-neutral-100 dark:placeholder:text-neutral-400"
          />
          <button
            type="submit"
            disabled={!draft.trim() || pending !== null}
            aria-label="Ask"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition hover:bg-blue-700 disabled:opacity-40"
          >
            <ArrowUp className="h-5 w-5" />
          </button>
        </form>
      )}
    </div>
  );
}

function QuestionBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-blue-600 px-4 py-2.5 text-sm whitespace-pre-wrap text-white">
        {text}
      </p>
    </div>
  );
}

function Exchange({
  item,
  canEscalate,
  teacherView,
  escalating,
  onEscalate,
  canHint,
  hinting,
  onNextHint,
}: {
  item: ThreadItem;
  canEscalate: boolean;
  /** Worded for a teacher: no "your teacher", and a hint about gaps instead. */
  teacherView: boolean;
  escalating: boolean;
  onEscalate(): void;
  /** This is the newest hint on its concept, so it can go one rung further. */
  canHint: boolean;
  hinting: boolean;
  onNextHint(): void;
}) {
  const sourcesId = `${item.id}-sources`;

  return (
    <li className="space-y-3">
      <QuestionBubble text={item.text} />

      <div className="flex items-start gap-3">
        <Mascot mood={item.answerable ? "idea" : "curious"} className="mt-1 hidden h-12 w-12 sm:block" />
        <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md bg-brand-100 p-4">
        {item.hintLevel !== null && (
          <p className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="inline-flex items-center gap-1 rounded-full bg-hint/30 px-2.5 py-1 text-ink">
              <Lightbulb className="h-3.5 w-3.5" aria-hidden /> Hint {item.hintLevel}/3
            </span>
            {item.concept && (
              <span className="rounded-full bg-white px-2.5 py-1 text-brand-700">{item.concept}</span>
            )}
          </p>
        )}
        <AnswerText text={item.aiAnswer} sourcesId={sourcesId} />

        {item.citations.length > 0 && (
          <details id={sourcesId} className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white">
              From your material:{" "}
              {item.citations
                .map((c, i) => `${i + 1} · ${c.headingPath.at(-1) ?? c.documentTitle}`)
                .join("  ")}
            </summary>
            <ol className="mt-2 space-y-2">
              {item.citations.map((c, i) => (
                <li
                  key={`${c.chunkId}-${i}`}
                  className="rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-800/70"
                >
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    <BookOpen className="h-3.5 w-3.5" />
                    {i + 1} · {[c.documentTitle, ...c.headingPath].join(" › ")}
                  </p>
                  <p className="mt-1 text-neutral-800 dark:text-neutral-200">{c.excerpt}</p>
                </li>
              ))}
            </ol>
          </details>
        )}

        {canHint && item.hintLevel !== null && item.hintLevel < 3 && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={onNextHint}
              disabled={hinting}
              className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
            >
              <Lightbulb className="h-4 w-4" />
              {hinting ? "Thinking…" : "Give me the next hint"}
            </button>
          </div>
        )}
        {canHint && item.hintLevel === 3 && (
          <p className="mt-3 text-sm text-muted">
            That was the last hint on this — give it a go yourself now.
            {canEscalate && " Still stuck? Ask your teacher."}
          </p>
        )}

        {canEscalate && item.status === "AI_ANSWERED" && (
          <div
            className={
              item.answerable
                ? "mt-3 flex justify-end"
                : "mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/40"
            }
          >
            {!item.answerable && (
              <p className="text-sm text-amber-900 dark:text-amber-200">
                Your material doesn&apos;t seem to cover this. Your teacher can help.
              </p>
            )}
            <button
              type="button"
              onClick={onEscalate}
              disabled={escalating}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
            >
              <Hand className="h-4 w-4" />
              {escalating ? "Sending…" : "Ask my teacher"}
            </button>
          </div>
        )}

        {teacherView && item.status === "AI_ANSWERED" && !item.answerable && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            The course material doesn&apos;t seem to cover this — worth adding if students
            ask it too.
          </p>
        )}

        {item.status === "ESCALATED" && (
          <p className="mt-3 flex items-center gap-1.5 text-sm text-amber-800 dark:text-amber-300">
            <Hand className="h-4 w-4" />
            {teacherView
              ? "Sent to the teacher — answer it on the Questions page."
              : "Sent to your teacher — their answer will appear here."}
          </p>
        )}
        </div>
      </div>

      {item.status === "TEACHER_ANSWERED" && item.teacherAnswer && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/40">
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-emerald-800 uppercase dark:text-emerald-300">
            <UserRound className="h-4 w-4" /> {teacherView ? "Teacher's answer" : "Your teacher answered"}
          </p>
          <p className="mt-1.5 text-sm whitespace-pre-wrap text-emerald-950 dark:text-emerald-50">
            {item.teacherAnswer}
          </p>
        </div>
      )}
    </li>
  );
}

/** The answer, with its [1] [2] markers drawn as small source chips. */
function AnswerText({ text, sourcesId }: { text: string; sourcesId: string }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <p className="text-sm leading-relaxed whitespace-pre-wrap text-neutral-900 dark:text-neutral-100">
      {parts.map((part, i) => {
        const marker = /^\[(\d+)\]$/.exec(part);
        if (!marker) return part;
        return (
          <a
            key={i}
            href={`#${sourcesId}`}
            title={`Source ${marker[1]}`}
            className="mx-0.5 inline-block rounded bg-blue-100 px-1.5 align-baseline text-xs font-semibold text-blue-800 no-underline dark:bg-blue-900/60 dark:text-blue-200"
          >
            {marker[1]}
          </a>
        );
      })}
    </p>
  );
}
