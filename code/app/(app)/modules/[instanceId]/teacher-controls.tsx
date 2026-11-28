"use client";

import { useState, useTransition } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { deleteModuleAction, regenerateModuleAction } from "../actions";

export function TeacherControls({ instanceId }: { instanceId: string }) {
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
          if (!confirm("Delete this module and all student progress on it?")) return;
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
