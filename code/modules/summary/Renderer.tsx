"use client";

import { useEffect } from "react";
import { BookOpen } from "lucide-react";
import type { RendererProps } from "@/lib/modules/types";
import type { SummaryPayload, SummaryProgress } from "./schema";

export function SummaryRenderer({
  payload,
  progress,
  onProgress,
  readOnly,
}: RendererProps<SummaryPayload, SummaryProgress>) {
  // A summary is "done" once it has been read; mark it viewed on first render.
  useEffect(() => {
    if (!progress.viewed && !readOnly) onProgress({ viewed: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <article className="space-y-8">
      <header>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <BookOpen className="h-5 w-5 text-neutral-500" />
          {payload.title}
        </h2>
      </header>

      <section>
        <h3 className="mb-3 text-sm font-medium uppercase tracking-wide text-neutral-500">
          Key points
        </h3>
        <ul className="space-y-2">
          {payload.keyPoints.map((point, i) => (
            <li
              key={i}
              className="flex gap-3 rounded-lg border border-neutral-200 bg-white p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900"
            >
              <span className="font-medium text-neutral-400">{i + 1}.</span>
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </section>

      {payload.outline.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-medium uppercase tracking-wide text-neutral-500">
            Outline
          </h3>
          <div className="space-y-4">
            {payload.outline.map((section, si) => (
              <details
                key={si}
                open
                className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
              >
                <summary className="cursor-pointer font-medium">{section.heading}</summary>
                <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
                  {section.points.map((point, pi) => (
                    <li key={pi}>{point}</li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </section>
      )}

      {payload.glossary.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-medium uppercase tracking-wide text-neutral-500">
            Glossary
          </h3>
          <dl className="grid gap-3 sm:grid-cols-2">
            {payload.glossary.map((entry, gi) => (
              <div
                key={gi}
                className="rounded-lg border border-neutral-200 bg-white p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900"
              >
                <dt className="font-medium">{entry.term}</dt>
                <dd className="mt-1 text-neutral-600 dark:text-neutral-400">
                  {entry.definition}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </article>
  );
}
