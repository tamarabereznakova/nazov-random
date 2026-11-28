/**
 * How mastery moves, as pure functions — unit-tested without a database.
 *
 * Mastery is a number from 0 (never shown) to 1 (consistently right) per
 * student and concept. Each piece of evidence pulls it part of the way towards
 * what the evidence says (1 for right, 0 for wrong, or a quiz score), so one
 * lucky answer does not make a topic "mastered", and one slip does not wipe
 * out a week of good work.
 */

/** How far one piece of evidence moves mastery towards its target. */
export const MASTERY_STEP = 0.35;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** What an event says about understanding (0–1), or null if it says nothing. */
export function evidenceTarget(event: { correct?: boolean; score?: number }): number | null {
  if (event.correct !== undefined) return event.correct ? 1 : 0;
  if (event.score !== undefined && Number.isFinite(event.score)) return clamp01(event.score / 100);
  return null;
}

/** Mastery after one more piece of evidence. Never practised counts as 0. */
export function nextMastery(current: number, target: number, step = MASTERY_STEP): number {
  return clamp01(current + step * (clamp01(target) - clamp01(current)));
}

/** Case- and whitespace-insensitive concept-name comparison key. */
export function conceptNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}
