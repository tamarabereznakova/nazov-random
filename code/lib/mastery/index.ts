import { prisma } from "@/lib/db";
import { NO_REWARDS, type LearningEvent, type Rewards } from "@/lib/events/types";
import { isLearner } from "@/lib/gamification/service";
import { conceptNameKey, evidenceTarget, nextMastery } from "./rules";

/**
 * Topic mastery: how well each student knows each concept, from 0 to 1.
 *
 * Written only from learning events (an event-bus consumer, like
 * gamification), read by the weak-spots module through its generate context.
 * Modules never write it themselves, so a new module that reports concept
 * evidence feeds weak spots without anyone touching this file.
 */

/** Event-bus consumer: moves mastery for every event that carries evidence. */
export async function consumeForMastery(events: LearningEvent[]): Promise<Rewards> {
  for (const event of events) {
    const target = evidenceTarget(event);
    if (target === null) continue;
    if (!event.conceptIds?.length && !event.conceptNames?.length) continue;
    // the same rule as XP: a teacher trying a deck is not a learner
    if (!(await isLearner(event.userId, event.courseId))) continue;

    for (const conceptId of await resolveConcepts(event)) {
      const key = { userId_conceptId: { userId: event.userId, conceptId } };
      const current = await prisma.topicMastery.findUnique({ where: key, select: { score: true } });
      const score = nextMastery(current?.score ?? 0, target);
      await prisma.topicMastery.upsert({
        where: key,
        create: { userId: event.userId, conceptId, score },
        update: { score },
      });
    }
  }
  // mastery is quiet: nothing to show the learner in a toast
  return NO_REWARDS;
}

/**
 * Concept ids an event is about. Ids are checked to still exist (a document
 * may have been re-processed since the content was generated); names are
 * matched among the concepts of the module's own documents.
 */
async function resolveConcepts(event: LearningEvent): Promise<string[]> {
  const ids = new Set<string>();

  if (event.conceptIds?.length) {
    const rows = await prisma.concept.findMany({
      where: { id: { in: event.conceptIds } },
      select: { id: true },
    });
    rows.forEach((r) => ids.add(r.id));
  }

  if (event.conceptNames?.length) {
    const instance = await prisma.moduleInstance.findUnique({
      where: { id: event.moduleInstanceId },
      select: { sourceDocumentIds: true },
    });
    if (instance) {
      const wanted = new Set(event.conceptNames.map(conceptNameKey));
      const concepts = await prisma.concept.findMany({
        where: { documentId: { in: instance.sourceDocumentIds } },
        select: { id: true, name: true },
      });
      concepts
        .filter((c) => wanted.has(conceptNameKey(c.name)))
        .forEach((c) => ids.add(c.id));
    }
  }

  return [...ids];
}

/** A user's mastery of the given concepts. Never-practised concepts are absent. */
export async function masteryFor(
  userId: string,
  conceptIds: string[],
): Promise<Record<string, number>> {
  if (conceptIds.length === 0) return {};
  const rows = await prisma.topicMastery.findMany({
    where: { userId, conceptId: { in: conceptIds } },
    select: { conceptId: true, score: true },
  });
  return Object.fromEntries(rows.map((r) => [r.conceptId, r.score]));
}
