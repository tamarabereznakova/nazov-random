import Link from "next/link";
import { Flame, Zap } from "lucide-react";
import { getLearnerStats } from "@/lib/gamification/service";

/**
 * XP, level and streak in the header — for students only. Teachers and admins
 * get nothing here: they do not earn points, so a "0 XP" badge would only be
 * noise (and suggest they are being counted as learners).
 */
export async function LearnerBadge({ userId }: { userId: string }) {
  const stats = await getLearnerStats(userId);
  if (!stats) return null;

  const { totalXp, level, streak } = stats;
  const streakText =
    streak.current === 0
      ? "No streak yet — study today to start one"
      : `${streak.current}-day streak${streak.activeToday ? "" : " — study today to keep it"}`;

  return (
    <Link
      href="/dashboard#progress"
      title={`Level ${level.level} · ${totalXp} XP · ${streakText}`}
      className="flex items-center gap-3 rounded-full border border-neutral-200 px-3 py-1 text-sm text-neutral-800 transition hover:border-amber-400 dark:border-neutral-700 dark:text-neutral-100 dark:hover:border-amber-600"
    >
      <span className="font-semibold">Lv {level.level}</span>
      <span className="flex items-center gap-1">
        <Zap className="h-4 w-4 text-amber-500" aria-hidden /> {totalXp}
        <span className="sr-only">XP</span>
      </span>
      <span className="flex items-center gap-1">
        <Flame
          className={
            streak.activeToday ? "h-4 w-4 text-orange-500" : "h-4 w-4 text-neutral-400"
          }
          aria-hidden
        />
        {streak.current}
        <span className="sr-only">day streak</span>
      </span>
    </Link>
  );
}
