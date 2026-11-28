"use client";

import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RendererProps } from "@/lib/modules/types";
import type { QuizClientPayload, QuizProgress } from "./schema";

export function QuizRenderer({
  payload,
  progress,
  onProgress,
  readOnly,
}: RendererProps<QuizClientPayload, QuizProgress>) {
  const { questions } = payload;
  const answered = Object.keys(progress.answers).length;
  // The answer key only arrives from the server after submitting, so right
  // after the click there is a moment where it is not here yet.
  const keyKnown = questions.every((q) => q.correctIndex !== undefined);
  const correct = questions.filter(
    (q, i) => progress.answers[String(i)] === q.correctIndex,
  ).length;

  function choose(questionIndex: number, optionIndex: number) {
    if (readOnly || progress.submitted) return;
    onProgress({
      ...progress,
      answers: { ...progress.answers, [String(questionIndex)]: optionIndex },
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between text-sm text-neutral-500">
        <span>
          {answered} of {questions.length} answered
        </span>
        {progress.submitted && (
          <span className="font-medium text-neutral-700 dark:text-neutral-300">
            {keyKnown ? `Score: ${correct}/${questions.length}` : "Checking your answers…"}
          </span>
        )}
      </div>

      {questions.map((q, qi) => {
        const choice = progress.answers[String(qi)];
        return (
          <div
            key={qi}
            className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900"
          >
            <p className="font-medium">
              {qi + 1}. {q.question}
            </p>
            <div className="mt-3 space-y-2">
              {q.options.map((option, oi) => {
                const selected = choice === oi;
                const reveal = progress.submitted && keyKnown;
                const isCorrect = oi === q.correctIndex;
                return (
                  <button
                    key={oi}
                    onClick={() => choose(qi, oi)}
                    disabled={readOnly || progress.submitted}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border px-4 py-2.5 text-left text-sm transition",
                      "border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800",
                      selected && !reveal && "border-neutral-900 bg-neutral-50 dark:border-neutral-100 dark:bg-neutral-800",
                      reveal && isCorrect && "border-emerald-400 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40",
                      reveal && selected && !isCorrect && "border-red-400 bg-red-50 dark:border-red-900 dark:bg-red-950/40",
                    )}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-xs">
                      {reveal && isCorrect ? (
                        <Check className="h-3 w-3" />
                      ) : reveal && selected ? (
                        <X className="h-3 w-3" />
                      ) : (
                        String.fromCharCode(65 + oi)
                      )}
                    </span>
                    <span>{option}</span>
                  </button>
                );
              })}
            </div>
            {progress.submitted && q.explanation && (
              <p className="mt-3 rounded-lg bg-neutral-50 p-3 text-sm text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-400">
                {q.explanation}
              </p>
            )}
          </div>
        );
      })}

      <div className="flex gap-3">
        {!progress.submitted ? (
          <button
            onClick={() => onProgress({ ...progress, submitted: true })}
            disabled={readOnly || answered < questions.length}
            className="rounded-lg bg-neutral-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            {answered < questions.length
              ? `Answer all ${questions.length} questions`
              : "Submit answers"}
          </button>
        ) : (
          <button
            onClick={() => onProgress({ answers: {}, submitted: false })}
            disabled={readOnly}
            className="rounded-lg border border-neutral-300 px-5 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
