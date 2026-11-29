import { conceptKey } from "@/lib/ai/socratic";

/**
 * "Where the class gets stuck", computed from rows already in the database.
 * Pure — no Prisma — so every number on the page is unit-tested.
 */

/** Mastery below this counts as "struggling" (0–1). */
export const STRUGGLING_BELOW = 0.5;

export interface WeakConcept {
  name: string;
  /** Average mastery over the students who practised it, 0–100. */
  average: number;
  /** Students who practised it at all. */
  students: number;
  /** …and how many of them are below 50 %. */
  struggling: number;
}

/** The weakest concepts of the class, by average mastery. */
export function weakestConcepts(
  concepts: { name: string; scores: { userId: string; score: number }[] }[],
  limit = 5,
): WeakConcept[] {
  // the same concept can be extracted from two documents: count it once
  const merged = new Map<string, { name: string; byUser: Map<string, number> }>();
  for (const c of concepts) {
    const key = conceptKey(c.name);
    const entry = merged.get(key) ?? { name: c.name, byUser: new Map<string, number>() };
    for (const { userId, score } of c.scores) {
      // a student with the concept in two documents: their lower score
      entry.byUser.set(userId, Math.min(score, entry.byUser.get(userId) ?? 1));
    }
    merged.set(key, entry);
  }
  return [...merged.values()]
    .filter((c) => c.byUser.size > 0)
    .map((c) => {
      const scores = [...c.byUser.values()];
      return {
        name: c.name,
        average: Math.round((100 * scores.reduce((a, b) => a + b, 0)) / scores.length),
        students: scores.length,
        struggling: scores.filter((s) => s < STRUGGLING_BELOW).length,
      };
    })
    .sort((a, b) => a.average - b.average || b.struggling - a.struggling)
    .slice(0, limit);
}

export interface HintGroup {
  label: string;
  hints: number;
  students: number;
  /** Students who needed the last hint (level 3) here. */
  reachedLast: number;
}

/** Hint requests grouped by concept or by module, most asked first. */
export function hintGroups(
  hints: { userId: string; level: number; label: string }[],
  limit = 8,
): HintGroup[] {
  const groups = new Map<string, { label: string; hints: number; users: Set<string>; top: Set<string> }>();
  for (const h of hints) {
    const key = conceptKey(h.label);
    const g = groups.get(key) ?? { label: h.label, hints: 0, users: new Set(), top: new Set() };
    g.hints++;
    g.users.add(h.userId);
    if (h.level >= 3) g.top.add(h.userId);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ label: g.label, hints: g.hints, students: g.users.size, reachedLast: g.top.size }))
    .sort((a, b) => b.hints - a.hints || b.reachedLast - a.reachedLast)
    .slice(0, limit);
}

export interface HintShare {
  topic: string;
  /** % of the class who needed the last hint (level 3) on this topic. */
  neededLast: number;
  /** % of the class who asked for any hint on it. */
  askedAny: number;
  /** Students who asked for a hint on it. */
  students: number;
}

/**
 * "Difficult parts at a glance": for each topic, the share of the WHOLE class
 * (not only of those who asked) who needed hint 3, and who asked at all.
 * The hardest topics first.
 */
export function hintShareByTopic(
  hints: { userId: string; level: number; label: string }[],
  learnerCount: number,
  limit = 6,
): HintShare[] {
  if (learnerCount <= 0) return [];
  const pct = (n: number) => Math.round((100 * Math.min(n, learnerCount)) / learnerCount);
  return hintGroups(hints, Number.POSITIVE_INFINITY)
    .map((g) => ({
      topic: g.label,
      neededLast: pct(g.reachedLast),
      askedAny: pct(g.students),
      students: g.students,
    }))
    .sort((a, b) => b.neededLast - a.neededLast || b.askedAny - a.askedAny)
    .slice(0, limit);
}

export interface FailingTest {
  module: string;
  test: string;
  /** Runs in which it failed. */
  failures: number;
  /** Students it failed for at least once. */
  students: number;
  /** …of whom it still fails in their latest run. */
  stillFailing: number;
}

/** Tests of coding exercises, the ones that trip the most students first. */
export function failingTests(
  runs: {
    userId: string;
    module: string;
    createdAt: Date;
    results: { name: string; passed: boolean }[];
  }[],
  limit = 8,
): FailingTest[] {
  const latest = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    const key = `${run.module}\u0000${run.userId}`;
    const seen = latest.get(key);
    if (!seen || seen.createdAt < run.createdAt) latest.set(key, run);
  }

  const tests = new Map<string, { module: string; test: string; failures: number; users: Set<string>; still: Set<string> }>();
  for (const run of runs) {
    for (const r of run.results) {
      if (r.passed) continue;
      const key = `${run.module}\u0000${r.name}`;
      const t = tests.get(key) ?? { module: run.module, test: r.name, failures: 0, users: new Set(), still: new Set() };
      t.failures++;
      t.users.add(run.userId);
      const last = latest.get(`${run.module}\u0000${run.userId}`);
      if (last?.results.some((x) => x.name === r.name && !x.passed)) t.still.add(run.userId);
      tests.set(key, t);
    }
  }
  return [...tests.values()]
    .map((t) => ({
      module: t.module,
      test: t.test,
      failures: t.failures,
      students: t.users.size,
      stillFailing: t.still.size,
    }))
    .sort((a, b) => b.students - a.students || b.failures - a.failures)
    .slice(0, limit);
}
