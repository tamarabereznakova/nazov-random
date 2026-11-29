"use client";

import { useActionState } from "react";
import { Badge, Button, Card, ErrorText, Input, Label, Select } from "@/components/ui";
import { updatePlacementAction, type PlacementFormState } from "../moodle-actions";

export interface Placement {
  id: string;
  platform: string;
  moodleCourseId: string;
  hasGradeColumn: boolean;
  sendGrades: boolean;
  scoreMode: "LATEST" | "BEST";
}

function PlacementForm({ moduleInstanceId, placement }: { moduleInstanceId: string; placement: Placement }) {
  const [state, action, pending] = useActionState<PlacementFormState, FormData>(
    updatePlacementAction.bind(null, moduleInstanceId, placement.id),
    {},
  );

  return (
    <form action={action} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{placement.platform}</p>
        <span className="text-xs text-neutral-500">Moodle course {placement.moodleCourseId}</span>
        {placement.hasGradeColumn ? (
          <Badge tone="green">grade column linked</Badge>
        ) : (
          <Badge tone="amber">no grade column</Badge>
        )}
      </div>

      {!placement.hasGradeColumn && (
        <p className="mb-3 text-xs text-amber-700 dark:text-amber-300">
          Moodle did not offer a grade column for this activity, so nothing can be sent. Edit the activity in
          Moodle and set <b>Accept grades from the tool</b> to <b>Always</b>, then open it again from Moodle.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="sendGrades" defaultChecked={placement.sendGrades} className="h-4 w-4" />
          Send each student&apos;s quiz score to Moodle
        </label>
        <div>
          <Label htmlFor={`mode-${placement.id}`}>Which score counts</Label>
          <Select id={`mode-${placement.id}`} name="scoreMode" defaultValue={placement.scoreMode}>
            <option value="LATEST">The latest attempt</option>
            <option value="BEST">The best attempt</option>
          </Select>
        </div>
      </div>

      <ErrorText>{state.error}</ErrorText>
      {state.message && <p className="mt-2 text-sm text-emerald-600">{state.message}</p>}
      <Button type="submit" variant="secondary" disabled={pending} className="mt-3">
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

/**
 * Shown to whoever manages a shared module when the Moodle integration is on:
 * the line that places the module on a Moodle activity, and how each placement
 * reports scores.
 */
export function ModuleMoodlePanel({
  moduleInstanceId,
  placements,
}: {
  moduleInstanceId: string;
  placements: Placement[];
}) {
  return (
    <Card>
      <h3 className="mb-1 font-medium">Moodle</h3>
      <p className="mb-3 text-sm text-neutral-500">
        To put this module on a Moodle activity, add this app as an external tool activity and paste this into
        its <b>Custom parameters</b>. The first time you open the activity from Moodle, it is linked here.
      </p>
      <div className="mb-4 max-w-sm">
        <Label>Custom parameter</Label>
        <Input readOnly value={`module=${moduleInstanceId}`} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
      </div>

      {placements.length === 0 ? (
        <p className="text-sm text-neutral-500">Not placed on any Moodle activity yet.</p>
      ) : (
        <div className="space-y-3">
          {placements.map((p) => (
            <PlacementForm key={p.id} moduleInstanceId={moduleInstanceId} placement={p} />
          ))}
        </div>
      )}
    </Card>
  );
}
