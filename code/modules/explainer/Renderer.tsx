"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, ChevronRight, Square, Volume2 } from "lucide-react";
import type { RendererProps } from "@/lib/modules/types";
import { Markdown } from "./Markdown";
import { markdownToPlainText } from "./parse-markdown";
import type { ExplainerPayload, ExplainerProgress } from "./schema";

const noopSubscribe = () => () => {};

/**
 * Whether the browser can read text aloud. useSyncExternalStore rather than an
 * effect: the server renders `false` and the client re-checks after hydrating,
 * so the button appears without a hydration mismatch.
 */
function useSpeechSupported(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => typeof window !== "undefined" && "speechSynthesis" in window,
    () => false,
  );
}

export function ExplainerRenderer({
  payload,
  progress,
  onProgress,
  readOnly,
}: RendererProps<ExplainerPayload, ExplainerProgress>) {
  const sections = payload.sections;
  const total = sections.length;
  const speechSupported = useSpeechSupported();
  const [speaking, setSpeaking] = useState<number | null>(null);

  // Resume where the learner left off, but only if they had actually started:
  // otherwise opening section 0 by default would count it as read.
  const [initiallyOpen] = useState(() =>
    progress.sectionsRead.length > 0 && progress.lastSection < total
      ? progress.lastSection
      : -1,
  );

  // never leave the browser talking after the learner navigates away
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const read = new Set(progress.sectionsRead.filter((i) => i < total));

  function markOpened(index: number) {
    if (readOnly) return;
    if (read.has(index) && progress.lastSection === index) return;
    onProgress({
      sectionsRead: [...new Set([...progress.sectionsRead, index])].sort((a, b) => a - b),
      lastSection: index,
    });
  }

  function toggleListen(index: number) {
    const synth = window.speechSynthesis;
    if (speaking === index) {
      synth.cancel();
      setSpeaking(null);
      return;
    }
    synth.cancel(); // stop whatever was reading before
    const section = sections[index];
    const text = [
      section.title,
      markdownToPlainText(section.body),
      ...section.examples.map((e, i) => `Example ${i + 1}. ${e}`),
    ].join("\n\n");
    const utterance = new SpeechSynthesisUtterance(text);
    const finished = () => setSpeaking((current) => (current === index ? null : current));
    utterance.onend = finished;
    utterance.onerror = finished;
    setSpeaking(index);
    synth.speak(utterance);
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center justify-between text-sm text-neutral-500">
          <span>
            {read.size === total
              ? "All sections read"
              : `${read.size} of ${total} sections read`}
          </span>
          {read.size === total && <Check className="h-4 w-4 text-emerald-600" />}
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div
            className="h-full rounded-full bg-neutral-900 transition-all dark:bg-neutral-100"
            style={{ width: `${(read.size / total) * 100}%` }}
          />
        </div>
      </div>

      <div className="space-y-3">
        {sections.map((section, i) => (
          <details
            key={i}
            open={i === initiallyOpen}
            className="group rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
          >
            <summary
              className="flex cursor-pointer list-none items-center gap-3 p-4"
              // recorded on a real click, not on the toggle event: the browser
              // can fire toggle for an initially-open section, which would mark
              // it read without the learner doing anything
              onClick={(e) => {
                const details = e.currentTarget.parentElement as HTMLDetailsElement;
                if (!details.open) markOpened(i);
              }}
            >
              <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-open:rotate-90" />
              <span className="flex-1 font-medium">{section.title}</span>
              {read.has(i) && (
                <Check
                  className="h-4 w-4 shrink-0 text-emerald-600"
                  aria-label="Read"
                />
              )}
            </summary>

            <div className="space-y-4 border-t border-neutral-100 p-4 dark:border-neutral-800">
              <Markdown source={section.body} />

              {section.examples.length > 0 && (
                <div className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-800/50">
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-neutral-500">
                    {section.examples.length === 1 ? "Example" : "Examples"}
                  </p>
                  <ul className="list-disc space-y-1.5 pl-5 text-sm text-neutral-700 dark:text-neutral-300">
                    {section.examples.map((example, j) => (
                      <li key={j}>{example}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500">
                <span>
                  Based on {section.sourceChunkIds.length} passage
                  {section.sourceChunkIds.length === 1 ? "" : "s"} of the course material
                </span>
                {speechSupported && (
                  <button
                    type="button"
                    onClick={() => toggleListen(i)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  >
                    {speaking === i ? (
                      <>
                        <Square className="h-3.5 w-3.5" /> Stop
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" /> Listen
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
