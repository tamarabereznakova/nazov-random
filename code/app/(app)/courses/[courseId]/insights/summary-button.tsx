"use client";

import { useState, useTransition } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Mascot } from "@/components/brand";
import { summarizeInsightsAction } from "./actions";

/** Asks the AI to turn the numbers into three sentences of advice. */
export function SummaryButton({ courseId }: { courseId: string }) {
  const [sentences, setSentences] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await summarizeInsightsAction(courseId);
            if (result.ok) setSentences(result.sentences);
            else setError(result.error);
          })
        }
        className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        {pending ? "Reading the numbers…" : "Summarize it for me"}
      </button>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {sentences && (
        <div className="flex items-start gap-4 rounded-3xl bg-brand-100 p-4">
          <Mascot mood="thinking" className="hidden h-14 w-14 shrink-0 sm:block" />
          <div className="space-y-1.5 text-sm leading-relaxed text-ink">
            <p className="font-display text-base font-semibold text-brand-700">Muro suggests</p>
            {sentences.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
