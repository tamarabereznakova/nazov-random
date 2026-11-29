"use client";

import { useState } from "react";
import { Crosshair } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RendererProps } from "@/lib/modules/types";
import { FlashcardsRenderer } from "@/modules/flashcards/Renderer";
import { QuizRenderer } from "@/modules/quiz/Renderer";
import {
  FRESH_FLASHCARDS_PROGRESS,
  FRESH_QUIZ_PROGRESS,
  asFlashcardsProgress,
  asQuizProgress,
  type WeakspotsClientPayload,
  type WeakspotsProgress,
} from "./schema";

export function WeakspotsRenderer({
  payload,
  progress,
  onProgress,
  readOnly,
}: RendererProps<WeakspotsClientPayload, WeakspotsProgress>) {
  const { topics, practice } = payload;
  const [practising, setPractising] = useState(false);

  if (practising) {
    // the stored progress may be the other practice's shape (the module's
    // initial progress is the flashcards one), so read it as this practice's
    // and start fresh when it is not
    if ("cards" in practice) {
      return (
        <FlashcardsRenderer
          payload={practice}
          progress={asFlashcardsProgress(progress) ?? FRESH_FLASHCARDS_PROGRESS}
          onProgress={onProgress}
          readOnly={readOnly}
        />
      );
    }
    return (
      <QuizRenderer
        payload={practice}
        progress={asQuizProgress(progress) ?? FRESH_QUIZ_PROGRESS}
        onProgress={onProgress}
        readOnly={readOnly}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-center gap-2">
          <Crosshair className="h-4 w-4 text-red-500" />
          <h2 className="text-base font-medium">Your weakest topics</h2>
        </div>
        <p className="mt-1 text-sm text-neutral-500">
          Ranked from least to most mastered. Practice these to improve.
        </p>

        <ul className="mt-4 space-y-3">
          {topics.map((topic, i) => (
            <li key={topic.conceptId} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">
                  {i + 1}. {topic.name}
                </span>
                <span
                  className={cn(
                    "tabular-nums",
                    topic.mastery < 0.34
                      ? "text-red-600 dark:text-red-400"
                      : topic.mastery < 0.67
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {Math.round(topic.mastery * 100)}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
                <div
                  className={cn(
                    "h-full rounded-full",
                    topic.mastery < 0.34
                      ? "bg-red-500"
                      : topic.mastery < 0.67
                        ? "bg-amber-500"
                        : "bg-emerald-500",
                  )}
                  style={{ width: `${Math.round(topic.mastery * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>

      <button
        onClick={() => setPractising(true)}
        disabled={readOnly}
        className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
      >
        Practice this
      </button>
    </div>
  );
}