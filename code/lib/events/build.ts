import { localDateKey } from "@/lib/time";
import type { LearningEvent, LearningEventDraft } from "./types";

/**
 * Fills in who and where, and turns a module's draft key into a stable refId.
 * Pure (no database), so it is unit-tested directly.
 */
export function toLearningEvents(
  drafts: LearningEventDraft[],
  context: { userId: string; courseId: string; moduleInstanceId: string },
  now: Date = new Date(),
): LearningEvent[] {
  return drafts.map((draft) => ({
    type: draft.type,
    userId: context.userId,
    courseId: context.courseId,
    moduleInstanceId: context.moduleInstanceId,
    // Module id first: the same key ("card-3") in two decks is two things.
    // A daily event gets the local date, so it can count again tomorrow.
    refId:
      draft.repeat === "daily"
        ? `${context.moduleInstanceId}:${draft.key}:${localDateKey(now)}`
        : `${context.moduleInstanceId}:${draft.key}`,
    score: draft.score,
    conceptIds: draft.conceptIds,
    conceptNames: draft.conceptNames,
    correct: draft.correct,
    at: now,
  }));
}
