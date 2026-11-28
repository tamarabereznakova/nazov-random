import { prisma } from "@/lib/db";
import {
  NO_REWARDS,
  type ConceptEvidence,
  type LearningEvent,
  type Rewards,
} from "@/lib/events/types";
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

/**
 * Event-bus consumer: moves mastery for every piece of evidence an event
 * carries, in order — two right answers and one wrong on the same concept in
 * one quiz move it three times, which is what happened.
 */
export async function consumeForMastery(events: LearningEvent[]): Promise<Rewards> {
  for (const event of events) {
    if (!event.evidence?.length) continue;
    // the same rule as XP: a teacher trying a deck is not a learner
    if (!(await isLearner(event.userId, event.courseId))) continue;

    for (const item of event.evidence) {
      const target = evidenceTarget(item);
      if (target === null) continue;

      for (const conceptId of await resolveConcepts(item, event.moduleInstanceId)) {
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
  }
  // mastery is quiet: nothing to show the learner in a toast
  return NO_REWARDS;
}

/**
 * Concept ids a piece of evidence is about. Ids are checked to still exist (a
 * document may have been re-processed since the content was generated); names
 * are matched among the concepts of the module's own documents.
 */
async function resolveConcepts(
  item: ConceptEvidence,
  moduleInstanceId: string,
): Promise<string[]> {
  const ids = new Set<string>();

  if (item.conceptIds?.length) {
    const rows = await prisma.concept.findMany({
      where: { id: { in: item.conceptIds } },
      select: { id: true },
    });
    rows.forEach((r) => ids.add(r.id));
  }

  if (item.conceptNames?.length) {
    const instance = await prisma.moduleInstance.findUnique({
      where: { id: moduleInstanceId },
      select: { sourceDocumentIds: true },
    });
    if (instance) {
      const wanted = new Set(item.conceptNames.map(conceptNameKey));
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
