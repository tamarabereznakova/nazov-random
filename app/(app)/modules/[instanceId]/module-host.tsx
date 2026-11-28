"use client";

import { useOptimistic, useState, useTransition } from "react";
import { ModuleRenderer } from "@/lib/modules/renderers";
import { saveProgressAction } from "../actions";

/**
 * Client half of the generic module host.
 *
 * Holds progress optimistically and persists through the one shared action,
 * so a module's Renderer only ever calls onProgress(next) and knows nothing
 * about the server.
 */
export function ModuleHost({
  moduleInstanceId,
  moduleType,
  payload,
  initialProgress,
  readOnly,
}: {
  moduleInstanceId: string;
  moduleType: string;
  payload: unknown;
  initialProgress: unknown;
  readOnly?: boolean;
}) {
  const [saved, setSaved] = useState(initialProgress);
  const [progress, setProgress] = useOptimistic(saved);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleProgress(next: unknown) {
    if (readOnly) return;
    setSaved(next);
    startTransition(async () => {
      setProgress(next);
      try {
        await saveProgressAction(moduleInstanceId, next);
        setError(null);
      } catch {
        setError("Could not save your progress — it is kept locally for now.");
      }
    });
  }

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
        readOnly={readOnly}
      />
    </div>
  );
}
