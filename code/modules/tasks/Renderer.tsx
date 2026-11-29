"use client";

import { useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui";
import type { RendererProps } from "@/lib/modules/types";
import {
  MAX_ANSWER_LENGTH,
  handInRefusal,
  type AiReview,
  type SubmissionView,
} from "@/lib/tasks/types";
import { cn, formatDate } from "@/lib/utils";
import { dueLabel, formatDueDate, isLate } from "./due";
import type { TasksInitialData, TasksPayload, TasksProgress } from "./schema";

type Props = RendererProps<TasksPayload, TasksProgress>;

const panel =
  "rounded-xl border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900";
const body = "text-sm leading-relaxed text-neutral-800 dark:text-neutral-200";
const muted = "text-xs text-neutral-700 dark:text-neutral-300";
const field =
  "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm leading-relaxed focus:border-neutral-500 focus:outline-none disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-950";
const primaryButton =
  "inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200";

/**
 * A learner sees the task, writes and hands in an answer, then gets the AI's
 * first look and later the teacher's grade. The course's teachers see the
 * task and grade every hand-in instead — they never answer it themselves.
 */
export function TasksRenderer(props: Props) {
  const data = props.initialData as TasksInitialData | undefined;
  if (data?.view === "teacher" || (!data && props.viewer?.canTeach)) {
    return <TeacherView {...props} submissions={data?.view === "teacher" ? data.submissions : []} />;
  }
  return <LearnerView {...props} mine={data?.view === "learner" ? data.mine : null} />;
}

// ------------------------------------------------------------- the task

function TaskBrief({ task }: { task: TasksPayload }) {
  const paragraphs = task.instructions
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <section className={cn(panel, "space-y-5")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-semibold">{task.title}</h2>
        {task.dueDate && <DueBadge dueDate={task.dueDate} />}
      </div>

      <div className={cn(body, "space-y-3")}>
        {paragraphs.map((p, i) => (
          <p key={i} className="whitespace-pre-line">
            {p}
          </p>
        ))}
      </div>

      {task.deliverables.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium">What to hand in</h3>
          <ul className={cn(body, "space-y-1.5")}>
            {task.deliverables.map((d, i) => (
              <li key={i} className="flex gap-2">
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden
                />
                {d}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-2 text-sm font-medium">How it is graded</h3>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-neutral-700 dark:text-neutral-300">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Criterion</th>
              <th className="py-1.5 pr-3 font-medium">Full marks</th>
              <th className="py-1.5 text-right font-medium">Points</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {task.rubric.map((c, i) => (
              <tr key={i}>
                <td className="py-2 pr-3 align-top font-medium">{c.criterion}</td>
                <td className="py-2 pr-3 align-top text-neutral-800 dark:text-neutral-200">
                  {c.description}
                </td>
                <td className="py-2 text-right align-top tabular-nums">{c.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DueBadge({ dueDate }: { dueDate: string }) {
  const now = new Date();
  return (
    <span
      // "Due in 3 days" can tick over between the server render and hydration
      suppressHydrationWarning
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        isLate(dueDate, now)
          ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"
          : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
      )}
    >
      <CalendarClock className="h-3.5 w-3.5" aria-hidden />
      {formatDueDate(dueDate)} · {dueLabel(dueDate, now)}
    </span>
  );
}

function AiReviewCard({ review, forTeacher }: { review: AiReview; forTeacher: boolean }) {
  return (
    <section className="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-900 dark:bg-blue-950/40">
      <p className="flex items-center gap-2 text-sm font-medium text-blue-900 dark:text-blue-200">
        <Sparkles className="h-4 w-4" aria-hidden />
        {forTeacher
          ? `AI first look · suggests ${review.suggestedScore}/100`
          : "AI first look — a hint, not your grade"}
      </p>
      <p className={cn(body, "mt-2")}>{review.summary}</p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {review.strengths.length > 0 && (
          <div>
            <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200">Strengths</p>
            <ul className={cn(body, "mt-1 list-disc space-y-1 pl-5")}>
              {review.strengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        )}
        {review.improvements.length > 0 && (
          <div>
            <p className="text-xs font-medium text-neutral-800 dark:text-neutral-200">To improve</p>
            <ul className={cn(body, "mt-1 list-disc space-y-1 pl-5")}>
              {review.improvements.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------- learner

function LearnerView({
  payload: task,
  progress,
  onProgress,
  runAction,
  readOnly,
  mine: initialMine,
}: Props & { mine: SubmissionView | null }) {
  const [mine, setMine] = useState(initialMine);
  const [text, setText] = useState(progress.draft || initialMine?.text || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refusal = handInRefusal(mine);
  const graded = mine !== null && mine.grade !== null;
  const handedIn = progress.handedIn || mine !== null;
  const editable = !readOnly && !refusal && !busy && Boolean(runAction);
  // handing in the same text again would only spend an attempt
  const unchanged = mine !== null && text.trim() === mine.text.trim();

  // the draft is saved a second after the learner stops typing
  useEffect(() => {
    if (readOnly || text === progress.draft) return;
    const timer = setTimeout(() => onProgress({ draft: text, handedIn }), 1000);
    return () => clearTimeout(timer);
  }, [text, progress.draft, handedIn, onProgress, readOnly]);

  async function handIn() {
    if (!runAction || !editable || !text.trim() || unchanged) return;
    setBusy(true);
    setError(null);
    try {
      const result = (await runAction("submit", { text })) as { submission: SubmissionView };
      setMine(result.submission);
      onProgress({ draft: text, handedIn: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not hand this in. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const hint =
    refusal ??
    (unchanged
      ? "Change your answer to hand it in again."
      : task.dueDate && isLate(task.dueDate, new Date())
        ? "The due date has passed. You can still hand in; it is marked late."
        : task.aiFeedback
          ? "When you hand in, the AI gives you a first look. Your teacher gives the grade."
          : "Your teacher grades what you hand in.");

  return (
    <div className="space-y-6">
      <TaskBrief task={task} />

      <section className={cn(panel, "space-y-3")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-medium">Your answer</h3>
          {mine && (
            <span className={muted}>
              Handed in {formatDate(mine.submittedAt)}
              {mine.late ? " · late" : ""}
              {graded
                ? ""
                : ` · ${mine.attemptsLeft} more ${mine.attemptsLeft === 1 ? "hand-in" : "hand-ins"} allowed`}
            </span>
          )}
        </div>

        {graded ? (
          <p className="rounded-lg bg-neutral-50 p-4 text-sm leading-relaxed whitespace-pre-wrap dark:bg-neutral-800/60">
            {mine.text}
          </p>
        ) : (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={!editable}
              maxLength={MAX_ANSWER_LENGTH}
              rows={10}
              aria-label="Your answer"
              placeholder="Write your answer here. It is saved as a draft while you type."
              className={field}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className={muted}>{hint}</p>
              <button
                type="button"
                onClick={handIn}
                disabled={!editable || !text.trim() || unchanged}
                className={primaryButton}
              >
                <Send className="h-4 w-4" aria-hidden />
                {busy
                  ? task.aiFeedback
                    ? "Handing in… the AI is reading it"
                    : "Handing in…"
                  : mine
                    ? "Hand in again"
                    : "Hand in"}
              </button>
            </div>
          </>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </p>
        )}
      </section>

      {graded ? (
        <section className="rounded-xl border border-emerald-300 bg-emerald-50 p-6 dark:border-emerald-900 dark:bg-emerald-950/30">
          <p className="text-sm font-medium text-emerald-900 dark:text-emerald-200">Your grade</p>
          <p className="mt-1 text-3xl font-semibold text-emerald-950 dark:text-emerald-100">
            {mine.grade}
            <span className="text-lg font-normal">/100</span>
          </p>
          {mine.feedback && (
            <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-emerald-950 dark:text-emerald-100">
              {mine.feedback}
            </p>
          )}
          {mine.gradedAt && (
            <p className="mt-3 text-xs text-emerald-800 dark:text-emerald-300">
              Graded {formatDate(mine.gradedAt)}
            </p>
          )}
        </section>
      ) : (
        mine && <p className={cn(body, "px-1")}>Your teacher has not graded this yet.</p>
      )}

      {mine?.aiReview && <AiReviewCard review={mine.aiReview} forTeacher={false} />}
    </div>
  );
}

// ------------------------------------------------------------- teacher

function TeacherView({
  payload: task,
  runAction,
  readOnly,
  submissions: initial,
}: Props & { submissions: SubmissionView[] }) {
  const [submissions, setSubmissions] = useState(initial);
  const graded = submissions.filter((s) => s.grade !== null);
  const average =
    graded.length > 0
      ? Math.round(graded.reduce((sum, s) => sum + (s.grade ?? 0), 0) / graded.length)
      : null;

  return (
    <div className="space-y-6">
      <TaskBrief task={task} />

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-medium">Hand-ins</h3>
          <p className="text-sm text-neutral-800 dark:text-neutral-200">
            {submissions.length} handed in · {graded.length} graded
            {average !== null ? ` · average ${average}/100` : ""}
          </p>
        </div>

        {submissions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-800 dark:border-neutral-700 dark:text-neutral-200">
            No one has handed this in yet. Students find the task on the course page.
          </p>
        ) : (
          <ul className="space-y-4">
            {submissions.map((s) => (
              <SubmissionCard
                key={s.id}
                submission={s}
                runAction={readOnly ? undefined : runAction}
                onSaved={(updated) =>
                  setSubmissions((list) => list.map((x) => (x.id === updated.id ? updated : x)))
                }
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SubmissionCard({
  submission: s,
  runAction,
  onSaved,
}: {
  submission: SubmissionView;
  /** Undefined when the teacher may only read (a student's private module). */
  runAction?: Props["runAction"];
  onSaved(updated: SubmissionView): void;
}) {
  const [grade, setGrade] = useState(s.grade === null ? "" : String(s.grade));
  const [feedback, setFeedback] = useState(s.feedback ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    if (!runAction || grade.trim() === "") return;
    setBusy(true);
    setMessage(null);
    try {
      const result = (await runAction("grade", {
        submissionId: s.id,
        grade: Number(grade),
        feedback,
      })) as { submission: SubmissionView };
      onSaved(result.submission);
      setMessage({ ok: true, text: "Saved. The student can see it now." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Could not save the grade." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={cn(panel, "space-y-4 p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{s.learner?.name ?? "Student"}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className={muted}>
            Handed in {formatDate(s.submittedAt)}
            {s.attempts > 1 ? ` · ${s.attempts} hand-ins` : ""}
          </span>
          {s.late && <Badge tone="red">Late</Badge>}
          {s.grade !== null ? (
            <Badge tone="green">{s.grade}/100</Badge>
          ) : (
            <Badge tone="amber">To grade</Badge>
          )}
        </div>
      </div>

      <p className="max-h-72 overflow-y-auto rounded-lg bg-neutral-50 p-4 text-sm leading-relaxed whitespace-pre-wrap dark:bg-neutral-800/60">
        {s.text}
      </p>

      {s.aiReview && <AiReviewCard review={s.aiReview} forTeacher />}

      {runAction && (
        <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
          <label className="text-sm">
            <span className="mb-1 block font-medium">Grade (0–100)</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              placeholder={s.aiReview ? `AI: ${s.aiReview.suggestedScore}` : ""}
              className={field}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">Feedback for the student</span>
            <textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={3}
              maxLength={5000}
              className={field}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <button
              type="button"
              onClick={save}
              disabled={busy || grade.trim() === ""}
              className={primaryButton}
            >
              {busy ? "Saving…" : s.grade === null ? "Save grade" : "Update grade"}
            </button>
            {s.aiReview && grade.trim() === "" && (
              <button
                type="button"
                onClick={() => setGrade(String(s.aiReview!.suggestedScore))}
                className="text-sm font-medium text-blue-800 underline-offset-2 hover:underline dark:text-blue-300"
              >
                Start from the AI&apos;s {s.aiReview.suggestedScore}
              </button>
            )}
            {message && (
              <p
                role={message.ok ? "status" : "alert"}
                className={cn(
                  "text-sm",
                  message.ok
                    ? "text-emerald-800 dark:text-emerald-300"
                    : "text-red-700 dark:text-red-300",
                )}
              >
                {message.text}
              </p>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
