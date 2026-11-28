import type { Citation } from "./types";

export interface StuckTopic {
  topic: string;
  questions: number;
  /** Questions the AI said the material does not answer. */
  unanswered: number;
  /** Questions students sent on to a teacher. */
  escalated: number;
}

/** Label for questions whose answer leaned on no part of the material. */
export const NOT_COVERED = "Not covered by the material";

/**
 * "Where students get stuck": questions grouped by the section of the material
 * they were about, busiest first. The topic is the heading of the passage the
 * answer leaned on most, which costs nothing — no extra AI call per question.
 *
 * Pure, so it is unit-tested without a database.
 */
export function topicsFromQuestions(
  questions: { citations: Citation[]; answerable: boolean; escalatedAt: string | null }[],
  limit = 6,
): StuckTopic[] {
  const byTopic = new Map<string, StuckTopic>();
  for (const q of questions) {
    const source = q.citations[0];
    const topic = source ? (source.headingPath.at(-1) ?? source.documentTitle) : NOT_COVERED;
    const entry = byTopic.get(topic) ?? { topic, questions: 0, unanswered: 0, escalated: 0 };
    entry.questions++;
    if (!q.answerable) entry.unanswered++;
    if (q.escalatedAt) entry.escalated++;
    byTopic.set(topic, entry);
  }
  return [...byTopic.values()]
    .sort((a, b) => b.questions - a.questions || b.unanswered - a.unanswered)
    .slice(0, limit);
}
