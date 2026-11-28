/**
 * Achievements as rule objects. Each one is a pure check over a learner's
 * totals, so adding one is a single entry here and needs no migration — the
 * database only records who unlocked which code, and when.
 */

export interface AchievementStats {
  totalXp: number;
  level: number;
  longestStreak: number;
  /** How many times each learning event type happened for this learner. */
  counts: Record<string, number>;
}

/** Icon names the UI knows how to draw (see achievement-icon.tsx). */
export type AchievementIcon = "sparkles" | "layers" | "target" | "message" | "flame" | "star";

export interface Achievement {
  /** Stable, stored on UserAchievement. Never rename. */
  code: string;
  name: string;
  description: string;
  icon: AchievementIcon;
  earned(stats: AchievementStats): boolean;
}

const count = (stats: AchievementStats, type: string) => stats.counts[type] ?? 0;

export const ACHIEVEMENTS: Achievement[] = [
  {
    code: "first_steps",
    name: "First steps",
    description: "Earn your first XP.",
    icon: "sparkles",
    earned: (s) => s.totalXp > 0,
  },
  {
    code: "deck_master",
    name: "Deck master",
    description: "Know every card in a flashcard deck.",
    icon: "layers",
    earned: (s) => count(s, "deck_completed") >= 1,
  },
  {
    code: "quiz_ace",
    name: "Quiz ace",
    description: "Score 90% or more on a quiz.",
    icon: "target",
    earned: (s) => count(s, "quiz_mastered") >= 1,
  },
  {
    code: "curious_mind",
    name: "Curious mind",
    description: "Ask 5 questions about your course material.",
    icon: "message",
    earned: (s) => count(s, "question_asked") >= 5,
  },
  {
    code: "on_a_roll",
    name: "On a roll",
    description: "Study 3 days in a row.",
    icon: "flame",
    earned: (s) => s.longestStreak >= 3,
  },
  {
    code: "week_warrior",
    name: "Week warrior",
    description: "Study 7 days in a row.",
    icon: "flame",
    earned: (s) => s.longestStreak >= 7,
  },
  {
    code: "rising_star",
    name: "Rising star",
    description: "Reach level 5.",
    icon: "star",
    earned: (s) => s.level >= 5,
  },
];

/** Achievements the stats qualify for that are not yet in `alreadyEarned`. */
export function newlyEarned(
  stats: AchievementStats,
  alreadyEarned: ReadonlySet<string>,
): Achievement[] {
  return ACHIEVEMENTS.filter((a) => !alreadyEarned.has(a.code) && a.earned(stats));
}
