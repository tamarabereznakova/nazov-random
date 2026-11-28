/**
 * Learning events: the common language between learning modules and the
 * services that react to learning (gamification now, weak spots later).
 *
 * A module only DESCRIBES what happened — "card 3 was reviewed", "the quiz was
 * submitted". The core adds who and where, then hands the event to every
 * consumer, and each consumer decides what it is worth. Modules never import a
 * consumer, so adding a module never means editing gamification, and the other
 * way round.
 */

/** What a module reports. Who and where are filled in by the core. */
export interface LearningEventDraft {
  /** What happened: "card_reviewed", "quiz_submitted", "question_asked", … */
  type: string;
  /**
   * Which thing it happened to, within this module — "card-3", a question id.
   * The same type + key only ever counts once (or once a day, see `repeat`),
   * so reloading a deck or replaying a save cannot farm points.
   */
  key: string;
  /** "once" (the default) counts the first time only; "daily" once per day. */
  repeat?: "once" | "daily";
  /** 0–100, where the event has a score (a quiz). */
  score?: number;
  /**
   * What the event shows about understanding, for topic mastery (weak spots).
   * A list, because one event can say several things: a submitted quiz has
   * one item per question. Events without evidence say nothing about mastery.
   */
  evidence?: ConceptEvidence[];
}

/** One piece of evidence about how well a learner knows some concepts. */
export interface ConceptEvidence {
  /** Which concepts — by id, or by name when only the name is known (a
   *  flashcard or a quiz question carries its concept's name). */
  conceptIds?: string[];
  conceptNames?: string[];
  /** How it went: right or wrong, or else a 0–100 score. */
  correct?: boolean;
  score?: number;
}

/** A draft with its context filled in by the core. */
export interface LearningEvent {
  type: string;
  userId: string;
  courseId: string;
  moduleInstanceId: string;
  /** Idempotency key — unique per (userId, type). */
  refId: string;
  score?: number;
  evidence?: ConceptEvidence[];
  at: Date;
}

/** What a learner earned from one action — shown as a small toast. */
export interface Rewards {
  xp: number;
  levelUp?: { from: number; to: number };
  achievements: { code: string; name: string; description: string }[];
}

export const NO_REWARDS: Rewards = { xp: 0, achievements: [] };

export function mergeRewards(a: Rewards, b: Rewards): Rewards {
  return {
    xp: a.xp + b.xp,
    levelUp: b.levelUp ?? a.levelUp,
    achievements: [...a.achievements, ...b.achievements],
  };
}

/** True when there is something worth telling the learner about. */
export function hasRewards(r: Rewards | null | undefined): r is Rewards {
  return Boolean(r && (r.xp > 0 || r.levelUp || r.achievements.length > 0));
}
