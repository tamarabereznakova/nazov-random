"use client";

import { useMemo, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import type { RendererProps } from "@/lib/modules/types";
import type { FlashcardsPayload, FlashcardsProgress } from "./schema";

export function FlashcardsRenderer({
  payload,
  progress,
  onProgress,
  readOnly,
}: RendererProps<FlashcardsPayload, FlashcardsProgress>) {
  const cards = payload.cards;

  // Cards marked "unknown" come back around before unseen ones; known cards
  // drop out. Cheap spaced repetition without extra state.
  const order = useMemo(() => {
    const unseen = cards
      .map((_, i) => i)
      .filter((i) => !progress.known.includes(i) && !progress.unknown.includes(i));
    return [...unseen, ...progress.unknown.filter((i) => i < cards.length)];
  }, [cards, progress.known, progress.unknown]);

  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const index = order[Math.min(position, Math.max(order.length - 1, 0))];
  const card = index === undefined ? undefined : cards[index];
  const done = order.length === 0 || card === undefined;

  function mark(known: boolean) {
    if (readOnly || index === undefined) return;
    const next: FlashcardsProgress = {
      lastIndex: index,
      known: known
        ? [...new Set([...progress.known, index])]
        : progress.known.filter((i) => i !== index),
      unknown: known
        ? progress.unknown.filter((i) => i !== index)
        : [...new Set([...progress.unknown, index])],
    };
    onProgress(next);
    setFlipped(false);
    setPosition((p) => p + 1);
  }

  function reset() {
    if (readOnly) return;
    onProgress({ lastIndex: 0, known: [], unknown: [] });
    setPosition(0);
    setFlipped(false);
  }

  if (done) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-10 text-center dark:border-neutral-800 dark:bg-neutral-900">
        <p className="text-lg font-medium">Deck complete</p>
        <p className="mt-2 text-sm text-neutral-500">
          {progress.known.length} of {cards.length} cards marked known.
        </p>
        <button
          onClick={reset}
          disabled={readOnly}
          className="mt-6 inline-flex items-center gap-2 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          <RotateCcw className="h-4 w-4" /> Start over
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-sm text-neutral-500">
        <span>
          Card {Math.min(position + 1, order.length)} of {order.length}
        </span>
        <span>
          {progress.known.length} known · {progress.unknown.length} to review
        </span>
      </div>

      <button
        onClick={() => setFlipped((f) => !f)}
        className="flex min-h-56 w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-neutral-200 bg-white p-8 text-center transition hover:border-neutral-300 dark:border-neutral-800 dark:bg-neutral-900"
      >
        {card.conceptName && (
          <span className="mb-3 rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
            {card.conceptName}
          </span>
        )}
        <p className={flipped ? "text-base text-neutral-700 dark:text-neutral-300" : "text-xl font-medium"}>
          {flipped ? card.back : card.front}
        </p>
        <span className="mt-6 text-xs uppercase tracking-wide text-neutral-400">
          {flipped ? "Answer" : "Click to reveal"}
        </span>
      </button>

      <div className="flex gap-3">
        <button
          onClick={() => mark(false)}
          disabled={readOnly}
          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <X className="h-4 w-4" /> Review again
        </button>
        <button
          onClick={() => mark(true)}
          disabled={readOnly}
          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <Check className="h-4 w-4" /> I knew this
        </button>
      </div>
    </div>
  );
}
