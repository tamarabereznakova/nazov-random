import { prisma } from "@/lib/db";
import { getModule } from "./registry";

/**
 * Derives per-concept mastery from a learner's saved progress and upserts
 * TopicMastery rows.
 *
 * This is the write half of the mastery feature (the read half is
 * GenerateContext.getMastery). It is deliberately not a full event bus: the
 * one shared saveProgress call site is enough for the modules that exist, and
 * a module is opted in by exposing `masteryFromProgress`.
 *
 * Concept ids are resolved by name against the module's payload items
 * (cards/questions), because payloads carry conceptName rather than ids. A
 * name with no matching Concept row is skipped, so unknown output from the
 * model can never create phantom mastery.
 */

export async function updateMasteryFromProgress(opts: {
  moduleInstanceId: string;
  moduleType: string;
  userId: string;
  courseId: string;
  state: unknown;
}) {
  const learningModule = getModule(opts.moduleType);
  const derive = learningModule.masteryFromProgress;
  if (!derive) return;

  const content = await prisma.moduleContent.findFirst({
    where: { moduleInstanceId: opts.moduleInstanceId },
    orderBy: { generation: "desc" },
    select: { payload: true },
  });
  if (!content) return;

  const parsed = learningModule.progressSchema.safeParse(opts.state);
  if (!parsed.success) return;

  const payload = learningModule.payloadSchema.safeParse(content.payload);
  if (!payload.success) return;

  const result = derive(parsed.data, payload.data);
  if (result.size === 0) return;

  const rows = await prisma.concept.findMany({
    where: {
      name: { in: [...result.keys()] },
      document: { sourceFile: { courseId: opts.courseId } },
    },
    select: { id: true, name: true },
  });

  await prisma.$transaction(
    rows.map((row) => {
      const score = result.get(row.name) ?? 0;
      return prisma.topicMastery.upsert({
        where: { userId_conceptId: { userId: opts.userId, conceptId: row.id } },
        create: { userId: opts.userId, conceptId: row.id, score },
        update: { score },
      });
    }),
  );
}
