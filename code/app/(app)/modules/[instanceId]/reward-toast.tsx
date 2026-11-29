"use client";

import { useEffect } from "react";
import { Star, Trophy, Zap } from "lucide-react";
import type { Rewards } from "@/lib/events/types";
import { Mascot } from "@/components/brand";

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
      className="fixed right-4 bottom-4 z-50 flex w-80 gap-3 rounded-3xl border border-reward-100 bg-white p-4 text-sm shadow-lg"
    >
      <Mascot mood="happy" className="h-14 w-14" />
      <div className="min-w-0 flex-1 space-y-2">
      {rewards.xp > 0 && (
        <p className="flex items-center gap-2 font-display text-lg font-semibold text-reward-700">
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
    </div>
  );
}
