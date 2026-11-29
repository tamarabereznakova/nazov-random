"use client";

import { useCallback, useOptimistic, useState, useTransition } from "react";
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
          setError(
            "This module was regenerated since you opened it, so this was not saved. Reload the page to get the new version.",
          );
          return;
        }
        if (result.payload !== undefined) setPayload(result.payload);
        if (result.rewards) addRewards(result.rewards);
        setError(null);
      } catch {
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
      } catch {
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
      {error && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          {error}
        </p>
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
