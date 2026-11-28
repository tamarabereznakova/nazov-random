import { ModuleStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ai } from "@/lib/ai/client";
import { filterCourseDocumentIds } from "@/lib/knowledge";
import { createGenerateContext } from "./context";
import { updateMasteryFromProgress } from "./mastery";
import { getModule } from "./registry";

/**
 * Generation and progress handling shared by every module type. The generic
 * host page and the create/regenerate actions both go through here, so module
 * code never touches the database.
 *
 * Nothing in this file authorizes anything: callers must already have passed
 * loadModuleForViewer (lib/modules/access.ts) or requireCourseAccess.
 */

/**
 * A run older than this is presumed dead (process crashed or timed out
 * mid-generation) and may be claimed again. Without it a crash would leave the
 * module in GENERATING forever, and only its owner can regenerate it.
 */
const GENERATION_STALE_MS = 5 * 60_000;

export class ModuleBusyError extends Error {
  constructor() {
    super("This module is already being generated. Give it a moment.");
    this.name = "ModuleBusyError";
  }
}

export async function generateModuleContent(moduleInstanceId: string) {
  const instance = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: moduleInstanceId },
  });
  const learningModule = getModule(instance.moduleType);

  // Claim the instance with a conditional write rather than a plain update.
  // Two clicks on Regenerate would otherwise run two full generations in
  // parallel (double the AI spend), and both would compute the same next
  // generation number — the loser then fails on the unique constraint and
  // would stamp FAILED onto a module that actually succeeded.
  const claimed = await prisma.moduleInstance.updateMany({
    where: {
      id: instance.id,
      OR: [
        { status: { not: ModuleStatus.GENERATING } },
        { updatedAt: { lt: new Date(Date.now() - GENERATION_STALE_MS) } },
      ],
    },
    data: { status: ModuleStatus.GENERATING, error: null },
  });
  if (claimed.count === 0) throw new ModuleBusyError();

  try {
    // The stored document ids are trusted input to generation, so they are
    // re-checked against the course here, where they are actually read. This
    // covers create AND regenerate, and holds even if a row was written by
    // something that skipped the action-level validation.
    const allowedDocumentIds = await filterCourseDocumentIds(
      instance.courseId,
      instance.sourceDocumentIds,
    );
    if (allowedDocumentIds.length !== new Set(instance.sourceDocumentIds).size) {
      throw new Error(
        "This module references material that is not part of its course.",
      );
    }

    const config = learningModule.configSchema.parse(instance.config);
    const ctx = createGenerateContext({
      courseId: instance.courseId,
      documentIds: allowedDocumentIds,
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
    // conditional: only record the failure while this run still holds the
    // claim, so it can never overwrite a READY written by another run
    await prisma.moduleInstance.updateMany({
      where: { id: instance.id, status: ModuleStatus.GENERATING },
      data: { status: ModuleStatus.FAILED, error: message.slice(0, 1000) },
    });
    throw err;
  }
}

/**
 * The progress shape a module starts with for a given payload.
 *
 * Needed because a module's progress schema can be a union (weakspots
 * delegates to flashcards or quiz), so a single static initialProgress cannot
 * be right for every payload. Matching on the payload — the thing the
 * renderer actually receives — keeps the two sides in step.
 */
export function moduleInitialProgress(
  moduleType: string,
  payload: unknown,
): unknown {
  if (moduleType === "weakspots" && payload && typeof payload === "object") {
    return "questions" in payload
      ? { answers: {}, submitted: false }
      : { lastIndex: 0, known: [], unknown: [] };
  }
  return getModule(moduleType).initialProgress;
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
  courseId?: string;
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

  const saved = await prisma.moduleProgress.upsert({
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

  // mastery after the progress row: a failure here must not lose the save
  if (opts.courseId) {
    await updateMasteryFromProgress({
      moduleInstanceId: opts.moduleInstanceId,
      moduleType: opts.moduleType,
      userId: opts.userId,
      courseId: opts.courseId,
      state: opts.state,
    }).catch((err) => console.error("[mastery] update failed:", err));
  }

  return saved;
}

export { ModuleStatus };
