import { Flame, Zap } from "lucide-react";
import { getLearnerStats, listAchievements } from "@/lib/gamification/service";
import { AchievementIcon } from "@/components/achievement-icon";
import { Card } from "@/components/ui";
import { cn } from "@/lib/utils";

/**
 * "Your progress" on the dashboard: level, XP to the next level, streak and
 * achievements. Renders nothing for teachers and admins.
 */
export async function LearnerProgress({ userId }: { userId: string }) {
  const [stats, achievements] = await Promise.all([
    getLearnerStats(userId),
    listAchievements(userId),
  ]);
  if (!stats) return null;

  const { totalXp, level, streak } = stats;
  const earned = achievements.filter((a) => a.earnedAt).length;

  return (
    <section id="progress" className="mb-10 scroll-mt-6">
      <h2 className="mb-4 text-lg font-medium">Your progress</h2>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="sm:col-span-2">
          <div className="flex items-baseline justify-between">
            <p className="text-2xl font-semibold">Level {level.level}</p>
            <p className="flex items-center gap-1 text-sm text-neutral-700 dark:text-neutral-300">
              <Zap className="h-4 w-4 text-amber-500" aria-hidden /> {totalXp} XP in total
            </p>
          </div>
          <div
            className="mt-3 h-3 rounded-full bg-neutral-100 dark:bg-neutral-800"
            role="progressbar"
            aria-label={`Progress to level ${level.level + 1}`}
            aria-valuenow={level.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-3 rounded-full bg-amber-400"
              style={{ width: `${Math.max(level.percent, 2)}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
            {level.levelSize - level.intoLevel} XP to level {level.level + 1}. Review cards,
            take quizzes and ask questions to earn more.
          </p>
        </Card>

        <Card>
          <p className="flex items-center gap-2 text-2xl font-semibold">
            <Flame
              className={streak.activeToday ? "h-6 w-6 text-orange-500" : "h-6 w-6 text-neutral-400"}
              aria-hidden
            />
            {streak.current} {streak.current === 1 ? "day" : "days"}
          </p>
          <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
            {streak.current === 0
              ? "Study today to start a streak."
              : streak.activeToday
                ? "You studied today. See you tomorrow!"
                : "Study today to keep your streak going."}
          </p>
          {streak.longest > 0 && (
            <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
              Longest: {streak.longest} {streak.longest === 1 ? "day" : "days"}
            </p>
          )}
        </Card>
      </div>

      <h3 className="mt-6 mb-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">
        Achievements · {earned} of {achievements.length}
      </h3>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {achievements.map((a) => (
          <li
            key={a.code}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3",
              a.earnedAt
                ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
                : "border-dashed border-neutral-300 dark:border-neutral-700",
            )}
          >
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                a.earnedAt
                  ? "bg-amber-400 text-amber-950"
                  : "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400",
              )}
            >
              <AchievementIcon name={a.icon} className="h-5 w-5" />
            </span>
            <span>
              <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">
                {a.name}
              </span>
              <span className="block text-xs text-neutral-700 dark:text-neutral-300">
                {a.earnedAt ? `Unlocked · ${a.description}` : a.description}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
