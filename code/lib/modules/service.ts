import { ModuleStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ai } from "@/lib/ai/client";
import { createGenerateContext } from "./context";
import { getModule } from "./registry";

/**
 * Generation and progress handling shared by every module type. The generic
 * host page and the teacher UI both go through here, so module code never
 * touches the database.
 */

export async function generateModuleContent(moduleInstanceId: string) {
  const instance = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: moduleInstanceId },
  });
  const learningModule = getModule(instance.moduleType);

  await prisma.moduleInstance.update({
    where: { id: instance.id },
    data: { status: ModuleStatus.GENERATING, error: null },
  });

  try {
    const config = learningModule.configSchema.parse(instance.config);
    const ctx = createGenerateContext({
      courseId: instance.courseId,
      documentIds: instance.sourceDocumentIds,
    });

    const payload = learningModule.payloadSchema.parse(
      await learningModule.generate(ctx, config),
    );
    const aiSettings = await ai.settings();

    const last = await prisma.moduleContent.findFirst({
      where: { moduleInstanceId: instance.id },
      orderBy: { generation: "desc" },
      select: { generation: true },
    });

    // new generation rather than an overwrite: regenerating never destroys
    // content a student may be mid-way through
    const content = await prisma.moduleContent.create({
      data: {
        moduleInstanceId: instance.id,
        generation: (last?.generation ?? 0) + 1,
        payload: payload as object,
        model: aiSettings.mocked ? "mock" : aiSettings.chatModel,
      },
    });

    await prisma.moduleInstance.update({
      where: { id: instance.id },
      data: { status: ModuleStatus.READY, error: null },
    });

    return content;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.moduleInstance.update({
      where: { id: instance.id },
      data: { status: ModuleStatus.FAILED, error: message.slice(0, 1000) },
    });
    throw err;
  }
}

/** Latest generation of content for an instance, or null if never generated. */
export async function getLatestContent(moduleInstanceId: string) {
  return prisma.moduleContent.findFirst({
    where: { moduleInstanceId },
    orderBy: { generation: "desc" },
  });
}

export async function getProgress(moduleInstanceId: string, userId: string) {
  return prisma.moduleProgress.findUnique({
    where: { moduleInstanceId_userId: { moduleInstanceId, userId } },
  });
}

/** Validates against the module's own progressSchema before persisting. */
export async function saveProgress(opts: {
  moduleInstanceId: string;
  userId: string;
  moduleType: string;
  state: unknown;
}) {
  const learningModule = getModule(opts.moduleType);
  const parsed = learningModule.progressSchema.parse(opts.state);

  const content = await getLatestContent(opts.moduleInstanceId);
  let score: number | null = null;
  if (content) {
    const payload = learningModule.payloadSchema.parse(content.payload);
    score = learningModule.summarizeProgress(parsed, payload).percent;
  }

  return prisma.moduleProgress.upsert({
    where: {
      moduleInstanceId_userId: {
        moduleInstanceId: opts.moduleInstanceId,
        userId: opts.userId,
      },
    },
    create: {
      moduleInstanceId: opts.moduleInstanceId,
      userId: opts.userId,
      state: parsed as object,
      score,
    },
    update: { state: parsed as object, score },
  });
}

export { ModuleStatus };
