import Link from "next/link";
import { ArrowRight, Flame, Zap } from "lucide-react";
import { getLearnerStats, listAchievements } from "@/lib/gamification/service";
import { AchievementCard } from "@/components/achievement-card";
import { AchievementIcon } from "@/components/achievement-icon";
import { Card } from "@/components/ui";

/**
 * "Your progress" on the dashboard: level, XP to the next level, streak and
 * achievements. Renders nothing for teachers and admins.
 *
 * Achievements are a summary here — the latest unlocked, and the ones closest
 * to unlocking — so the dashboard stays the same size however many there are.
 * The full list is on /achievements.
 */
export async function LearnerProgress({ userId }: { userId: string }) {
  const [stats, achievements] = await Promise.all([
    getLearnerStats(userId),
    listAchievements(userId),
  ]);
  if (!stats) return null;

  const { totalXp, level, streak } = stats;
  const unlocked = achievements.filter((a) => a.unlocked);
  // latest first; one reached but not recorded yet has no date, so goes last
  const recent = [...unlocked]
    .sort((a, b) => (b.earnedAt?.getTime() ?? 0) - (a.earnedAt?.getTime() ?? 0))
    .slice(0, 5);
  // closest to unlocking first; between equals, the smaller goal (the easier)
  const nextUp = achievements
    .filter((a) => !a.unlocked)
    .sort((a, b) => b.current / b.goal - a.current / a.goal || a.goal - b.goal)
    .slice(0, 4);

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

      <div className="mt-6 mb-3 flex items-baseline justify-between gap-4">
        <h3 className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
          Achievements · {unlocked.length} of {achievements.length}
        </h3>
        <Link
          href="/achievements"
          className="inline-flex items-center gap-1 text-sm font-medium text-amber-800 hover:underline dark:text-amber-300"
        >
          See all <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      {recent.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-neutral-600 dark:text-neutral-400">Latest:</span>
          <ul className="flex flex-wrap gap-2">
            {recent.map((a) => (
              <li
                key={a.code}
                title={a.description}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 py-0.5 pr-3 pl-0.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-amber-950">
                  <AchievementIcon name={a.icon} className="h-3 w-3" />
                </span>
                {a.name}
              </li>
            ))}
          </ul>
        </div>
      )}

      {nextUp.length > 0 ? (
        <>
          <p className="mb-2 text-xs text-neutral-600 dark:text-neutral-400">Next up</p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {nextUp.map((a) => (
              <AchievementCard key={a.code} achievement={a} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-neutral-700 dark:text-neutral-300">
          You have unlocked every achievement. Impressive!
        </p>
      )}
    </section>
  );
}
