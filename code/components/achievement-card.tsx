import type { AchievementView } from "@/lib/gamification/service";
import { APP_TIME_ZONE } from "@/lib/time";
import { cn } from "@/lib/utils";
import { AchievementIcon } from "./achievement-icon";

// in the app's zone, like every other date, so server and browser agree
const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: APP_TIME_ZONE });

/**
 * One achievement, for a list: unlocked ones say when, locked ones with a goal
 * above one show how far along the learner is.
 */
export function AchievementCard({ achievement: a }: { achievement: AchievementView }) {
  return (
    <li
      className={cn(
        "flex items-start gap-3 rounded-xl border p-3",
        a.unlocked
          ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
          : "border-dashed border-neutral-300 dark:border-neutral-700",
      )}
    >
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
          a.unlocked
            ? "bg-amber-400 text-amber-950"
            : "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400",
        )}
      >
        <AchievementIcon name={a.icon} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">
          {a.name}
        </span>
        <span className="block text-xs text-neutral-700 dark:text-neutral-300">
          {a.description}
        </span>
        {a.unlocked ? (
          <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
            Unlocked{a.earnedAt ? ` · ${day.format(a.earnedAt)}` : ""}
          </span>
        ) : (
          a.goal > 1 && (
            <span className="mt-2 flex items-center gap-2">
              <span
                className="h-1.5 flex-1 rounded-full bg-neutral-100 dark:bg-neutral-800"
                role="progressbar"
                aria-label={`Progress towards ${a.name}`}
                aria-valuenow={a.current}
                aria-valuemin={0}
                aria-valuemax={a.goal}
              >
                <span
                  className="block h-1.5 rounded-full bg-amber-400"
                  style={{ width: `${Math.round((a.current / a.goal) * 100)}%` }}
                />
              </span>
              <span className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
                {a.current}/{a.goal}
              </span>
            </span>
          )
        )}
      </span>
    </li>
  );
}
