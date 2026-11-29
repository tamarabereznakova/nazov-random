import { addDays } from "@/lib/time";

/**
 * The rules of the game, as plain data and pure functions — no database, so
 * every rule is unit-testable and tuning the game means editing numbers here.
 */

export interface XpRule {
  /** XP for one event of this type. */
  xp: number;
  /** The most XP this event type can earn a learner in one day. */
  dailyCap?: number;
}

/**
 * XP per learning event. The caps exist so points follow learning, not
 * clicking: re-marking cards or making deck after deck stops paying out once a
 * reasonable day's work is done.
 *
 * Reviewing a card pays the same whether the learner knew it or not —
 * rewarding only "I knew this" would teach students to lie to the deck.
 */
export const XP_RULES: Record<string, XpRule> = {
  card_reviewed: { xp: 1, dailyCap: 40 },
  deck_completed: { xp: 15, dailyCap: 45 },
  quiz_submitted: { xp: 10, dailyCap: 30 },
  quiz_mastered: { xp: 10, dailyCap: 30 },
  question_asked: { xp: 3, dailyCap: 15 },
  section_read: { xp: 2, dailyCap: 20 },
  // opening a summary is quick, and counts once per summary
  summary_read: { xp: 2, dailyCap: 10 },
  // a task is real work: handing one in pays most, once per task
  task_submitted: { xp: 15, dailyCap: 45 },
  // a grade is the teacher's doing, so it pays nothing itself; it is recorded
  // so achievements can count graded work. Top marks pay like a mastered quiz.
  task_graded: { xp: 0 },
  task_mastered: { xp: 10, dailyCap: 30 },
  // running code is how you work, not an achievement: it counts for the
  // streak but pays nothing, or "Run" would be a points button
  code_run: { xp: 0 },
  // all tests green, once per exercise
  code_passed: { xp: 20, dailyCap: 60 },
  // asking for a hint is good, but must not be a way to farm points
  hint_requested: { xp: 0 },
};

/** Events from a module this file has never heard of still count a little,
 *  so a new module earns XP without anyone editing gamification. */
export const DEFAULT_XP_RULE: XpRule = { xp: 2, dailyCap: 20 };

export function ruleFor(eventType: string): XpRule {
  return XP_RULES[eventType] ?? DEFAULT_XP_RULE;
}

/** XP an event actually earns, given what its type already earned today. */
export function cappedAmount(rule: XpRule, earnedTodayForType: number): number {
  const room = (rule.dailyCap ?? Number.POSITIVE_INFINITY) - earnedTodayForType;
  return Math.max(0, Math.min(rule.xp, room));
}

/**
 * Levels start at 1 and get further apart: 0, 50, 200, 450, 800 XP… A level is
 * a pure function of XP, so it is never stored and can never disagree with it.
 */
export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1;
}

/** XP needed to reach `level`. Inverse of levelForXp. */
export function xpForLevel(level: number): number {
  return 50 * (level - 1) ** 2;
}

export interface LevelProgress {
  level: number;
  /** XP earned inside the current level. */
  intoLevel: number;
  /** XP the current level spans. */
  levelSize: number;
  /** 0–100, how far towards the next level. */
  percent: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = levelForXp(xp);
  const floor = xpForLevel(level);
  const levelSize = xpForLevel(level + 1) - floor;
  const intoLevel = xp - floor;
  return { level, intoLevel, levelSize, percent: Math.floor((intoLevel / levelSize) * 100) };
}

export interface Streak {
  /** Consecutive active days ending today (or yesterday, until today ends). */
  current: number;
  longest: number;
  activeToday: boolean;
}

/**
 * Streaks from the set of days a learner was active ("YYYY-MM-DD", local).
 *
 * A streak that ended yesterday is still current until today is over —
 * otherwise everyone would see their streak drop to 0 every morning before
 * they had a chance to study.
 */
export function computeStreak(activeDays: Iterable<string>, today: string): Streak {
  const days = new Set(activeDays);

  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of [...days].sort()) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  const activeToday = days.has(today);
  let cursor = activeToday ? today : addDays(today, -1);
  let current = 0;
  while (days.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }

  return { current, longest, activeToday };
}
