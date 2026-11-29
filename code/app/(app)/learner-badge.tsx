import Link from "next/link";
import { PawPrint } from "lucide-react";
import { getLearnerStats } from "@/lib/gamification/service";

/**
 * Streak and level pills in the header — for students only. Teachers and
 * admins get nothing here: they do not earn points, so a "0 XP" badge would
 * only be noise (and suggest they are being counted as learners).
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
      className="flex items-center gap-2 font-display text-sm font-semibold"
    >
      <span
        className={
          streak.activeToday
            ? "flex items-center gap-1.5 rounded-full bg-reward-50 px-3 py-1.5 text-ink"
            : "flex items-center gap-1.5 rounded-full bg-neutral-100 px-3 py-1.5 text-muted"
        }
      >
        <PawPrint className={streak.activeToday ? "h-4 w-4 text-reward" : "h-4 w-4"} aria-hidden />
        {streak.current} {streak.current === 1 ? "day" : "days"}
      </span>
      <span className="rounded-full bg-brand-100 px-3 py-1.5 text-ink">
        Level {level.level} · {totalXp} XP
      </span>
    </Link>
  );
}
