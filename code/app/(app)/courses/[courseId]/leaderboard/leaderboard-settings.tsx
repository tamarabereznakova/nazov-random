"use client";

import { useState, useTransition } from "react";
import { setLeaderboardEnabledAction, setLeaderboardOptOutAction } from "./actions";

/** One labelled switch that saves as soon as it is flipped. */
function SavingCheckbox({
  id,
  label,
  help,
  checked,
  save,
}: {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  save(next: boolean): Promise<void>;
}) {
  const [value, setValue] = useState(checked);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <label htmlFor={id} className="flex items-start gap-3 text-sm">
        <input
          id={id}
          type="checkbox"
          checked={value}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            setValue(next);
            setError(null);
            startTransition(async () => {
              try {
                await save(next);
              } catch {
                setValue(!next);
                setError("Could not save that. Please try again.");
              }
            });
          }}
          className="mt-0.5 h-4 w-4"
        />
        <span>
          <span className="block font-medium text-neutral-900 dark:text-neutral-100">{label}</span>
          <span className="block text-neutral-700 dark:text-neutral-300">{help}</span>
        </span>
      </label>
      {error && <p className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}

export function LeaderboardEnabledToggle({
  courseId,
  enabled,
}: {
  courseId: string;
  enabled: boolean;
}) {
  return (
    <SavingCheckbox
      id="leaderboard-enabled"
      label="Show the leaderboard to students"
      help="Some classes love a little competition, some don't. XP and achievements keep working either way."
      checked={enabled}
      save={(next) => setLeaderboardEnabledAction(courseId, next)}
    />
  );
}

export function LeaderboardOptOutToggle({
  courseId,
  optedOut,
}: {
  courseId: string;
  optedOut: boolean;
}) {
  return (
    <SavingCheckbox
      id="leaderboard-opt-out"
      label="Hide me from the leaderboard"
      help="Classmates won't see you on any leaderboard. You keep earning XP, and your teacher still sees your progress."
      checked={optedOut}
      save={(next) => setLeaderboardOptOutAction(courseId, next)}
    />
  );
}
