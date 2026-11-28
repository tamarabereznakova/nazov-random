"use client";

import { useEffect } from "react";
import { Star, Trophy, Zap } from "lucide-react";
import type { Rewards } from "@/lib/events/types";

/** How long a reward stays up after the last one arrived. */
const SHOW_MS = 4500;

/**
 * A small, friendly pop-up for XP, level-ups and achievements. Polite to
 * screen readers and never in the way: it sits in a corner and leaves on its
 * own a few seconds after the last reward.
 */
export function RewardToast({
  rewards,
  onDone,
}: {
  rewards: Rewards | null;
  onDone(): void;
}) {
  useEffect(() => {
    if (!rewards) return;
    const timer = setTimeout(onDone, SHOW_MS);
    return () => clearTimeout(timer);
  }, [rewards, onDone]);

  if (!rewards) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 w-72 space-y-2 rounded-xl border border-amber-300 bg-white p-4 text-sm shadow-lg dark:border-amber-700/70 dark:bg-neutral-900"
    >
      {rewards.xp > 0 && (
        <p className="flex items-center gap-2 text-base font-semibold text-amber-700 dark:text-amber-300">
          <Zap className="h-5 w-5" /> +{rewards.xp} XP
        </p>
      )}
      {rewards.levelUp && (
        <p className="flex items-center gap-2 font-medium text-neutral-900 dark:text-neutral-100">
          <Star className="h-4 w-4 text-amber-500" /> Level up! You are now level{" "}
          {rewards.levelUp.to}.
        </p>
      )}
      {rewards.achievements.map((a) => (
        <p key={a.code} className="flex items-start gap-2 text-neutral-800 dark:text-neutral-200">
          <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <span>
            <strong>{a.name}</strong> unlocked — {a.description}
          </span>
        </p>
      ))}
    </div>
  );
}
