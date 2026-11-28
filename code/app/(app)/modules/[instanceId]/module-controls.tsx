"use client";

import { useState, useTransition } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { deleteModuleAction, regenerateModuleAction } from "../actions";

/**
 * Regenerate and delete. Rendered only for someone who may manage the module
 * (its creator, or an admin) — the server enforces the same rule, so hiding
 * this is a courtesy and never the protection.
 *
 * `ownerName` is set when an admin is acting on someone else's module, so the
 * delete confirmation says whose work is about to disappear.
 */
export function ModuleControls({
  instanceId,
  ownerName,
}: {
  instanceId: string;
  ownerName?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setNotice(null);
            setError(null);
            const result = await regenerateModuleAction(instanceId);
            setNotice(result.message ?? null);
            setError(result.error ?? null);
          })
        }
      >
        <RefreshCw className={pending ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
        {pending ? "Generating…" : "Regenerate"}
      </Button>

      <Button
        variant="danger"
        disabled={pending}
        onClick={() => {
          const message = ownerName
            ? `This is ${ownerName}'s own module. Delete it and their progress on it? This cannot be undone.`
            : "Delete this module and your progress on it? This cannot be undone.";
          if (!confirm(message)) return;
          startTransition(() => deleteModuleAction(instanceId));
        }}
      >
        <Trash2 className="h-4 w-4" /> Delete
      </Button>

      {notice && <span className="text-sm text-emerald-600">{notice}</span>}
      {error && <span className="text-sm text-red-600">{error}</span>}
    </div>
  );
}
