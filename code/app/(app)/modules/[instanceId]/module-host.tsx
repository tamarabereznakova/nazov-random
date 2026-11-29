"use client";

import { useCallback, useOptimistic, useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { mergeRewards, type Rewards } from "@/lib/events/types";
import { ModuleRenderer } from "@/lib/modules/renderers";
import { callModuleAction, saveProgressAction } from "../actions";
import { RewardToast } from "./reward-toast";

/**
 * Client half of the generic module host.
 *
 * Holds progress optimistically and persists through the one shared action,
 * so a module's Renderer only ever calls onProgress(next) — or runAction(…)
 * for a server-side call — and knows nothing about the server. Points earned
 * along the way show up as a toast here; modules never deal with them.
 */
export function ModuleHost({
  moduleInstanceId,
  moduleType,
  generation,
  payload: initialPayload,
  initialProgress,
  initialData,
  canTeach,
  readOnly,
}: {
  moduleInstanceId: string;
  moduleType: string;
  /** Version of the content shown; saves name it, so they can never land on a newer one. */
  generation: number;
  payload: unknown;
  initialProgress: unknown;
  /** From the module's loadInitialData, read on the server. */
  initialData?: unknown;
  /** The viewer teaches this course, so modules can show a teacher's view. */
  canTeach: boolean;
  readOnly?: boolean;
}) {
  const [saved, setSaved] = useState(initialProgress);
  const [progress, setProgress] = useOptimistic(saved);
  // the server can swap what the browser sees after a save (the quiz reveals
  // its answers on submit), so the payload is state too
  const [payload, setPayload] = useState(initialPayload);
  const [rewards, setRewards] = useState<Rewards | null>(null);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Nothing on this page can be saved any more, and the page offers a reload:
  // the module was regenerated while the page was open, or the app itself was
  // updated (redeployed), so this page's code no longer matches the server's.
  const [outdated, setOutdated] = useState<"regenerated" | "app-updated" | null>(null);
  const router = useRouter();

  // quick successive rewards (+1 XP per card) add up in one toast
  const addRewards = useCallback((next: Rewards) => {
    setRewards((current) => (current ? mergeRewards(current, next) : next));
  }, []);
  const clearRewards = useCallback(() => setRewards(null), []);

  function handleProgress(next: unknown) {
    if (readOnly) return;
    setSaved(next);
    startTransition(async () => {
      setProgress(next);
      try {
        const result = await saveProgressAction(moduleInstanceId, generation, next);
        if (result.stale) {
          setOutdated("regenerated");
          return;
        }
        if (result.payload !== undefined) setPayload(result.payload);
        if (result.rewards) addRewards(result.rewards);
        setError(null);
      } catch (err) {
        if (unstable_isUnrecognizedActionError(err)) {
          setOutdated("app-updated");
          return;
        }
        setError("Could not save your progress — it is kept locally for now.");
      }
    });
  }

  // stable identity, so a Renderer can safely load data in an effect with it
  const runAction = useCallback(
    async (name: string, input?: unknown): Promise<unknown> => {
      let response;
      try {
        response = await callModuleAction(moduleInstanceId, name, input ?? {});
      } catch (err) {
        if (unstable_isUnrecognizedActionError(err)) {
          setOutdated("app-updated");
          throw new Error("The app was updated since you opened this page. Reload the page and try again.");
        }
        throw new Error("Could not reach the server. Check your connection and try again.");
      }
      if (!response.ok) throw new Error(response.error);
      if (response.rewards) addRewards(response.rewards);
      return response.result;
    },
    [moduleInstanceId, addRewards],
  );

  return (
    <div className="space-y-4">
      {(outdated || error) && (
        // sticky: a learner halfway down a quiz has to see that their answers
        // are not being saved, rather than find out after submitting
        <div className="sticky top-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 shadow-sm dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <span>
            {outdated === "regenerated"
              ? "This module was regenerated since you opened it, so your answers here are no longer saved."
              : outdated === "app-updated"
                ? "The app was updated since you opened this page, so your answers here are not being saved."
                : error}
          </span>
          {outdated === "regenerated" && (
            // a new key for the host (the content id) remounts it fresh
            <Button type="button" className="px-3 py-1.5 text-xs" onClick={() => router.refresh()}>
              Load the new version
            </Button>
          )}
          {outdated === "app-updated" && (
            // the page runs the old build's code: only a full reload gets the new one
            <Button
              type="button"
              className="px-3 py-1.5 text-xs"
              onClick={() => window.location.reload()}
            >
              Reload the page
            </Button>
          )}
        </div>
      )}
      <ModuleRenderer
        moduleType={moduleType}
        payload={payload}
        progress={progress}
        onProgress={handleProgress}
        runAction={runAction}
        initialData={initialData}
        viewer={{ canTeach }}
        readOnly={readOnly}
      />
      <RewardToast rewards={rewards} onDone={clearRewards} />
    </div>
  );
}
