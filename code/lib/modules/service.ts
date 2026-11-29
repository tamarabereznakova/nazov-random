import { ModuleStatus, type ModuleProgress, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ai } from "@/lib/ai/client";
import { filterCourseDocumentIds } from "@/lib/knowledge";
import { publishLearningEvents, toLearningEvents } from "@/lib/events";
import { NO_REWARDS, type Rewards } from "@/lib/events/types";
import { createActionContext, createGenerateContext } from "./context";
import { getModule } from "./registry";
import { ModuleActionError } from "./types";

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

/**
 * Progress made on a version of the content that has since been replaced: the
 * page was open while the module was regenerated. Saving it would apply
 * answers to questions (or card numbers to cards) it was never made for.
 */
export class StaleContentError extends Error {
  constructor() {
    super("This module was regenerated. Reload the page to get the new version.");
    this.name = "StaleContentError";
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
      ownerId: instance.createdById,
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

    // A new generation rather than an overwrite, so earlier content is kept.
    // Progress is not: it describes the old version (answers to other
    // questions, numbers of other cards), and applied to the new one it would
    // show a quiz nobody took as already submitted. So everyone starts the new
    // version afresh — in the same transaction, so no one sees the new content
    // with old progress. XP and mastery already earned live elsewhere and stay.
    const [content] = await prisma.$transaction([
      prisma.moduleContent.create({
        data: {
          moduleInstanceId: instance.id,
          generation: (last?.generation ?? 0) + 1,
          payload: payload as object,
          model: aiSettings.mocked ? "mock" : aiSettings.chatModel,
        },
      }),
      prisma.moduleProgress.deleteMany({ where: { moduleInstanceId: instance.id } }),
    ]);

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

/**
 * Validates against the module's own progressSchema, persists, then publishes
 * the learning events the change implies (see LearningModule.events).
 *
 * Progress is only ever saved for the latest content: `generation` is the
 * version the learner was looking at, and a save for any other one throws
 * StaleContentError (regenerating restarts progress, see generateModuleContent).
 *
 * Returns the full payload too, so the caller can work out what the browser
 * may now see (LearningModule.clientPayload) without loading it twice.
 */
export async function saveProgress(opts: {
  moduleInstanceId: string;
  courseId: string;
  userId: string;
  moduleType: string;
  /** ModuleContent.generation of the content the progress was made on. */
  generation: number;
  state: unknown;
}): Promise<{
  progress: ModuleProgress;
  /** The validated state that was saved. */
  state: unknown;
  rewards: Rewards;
  /** Full payload of the content the progress belongs to. */
  payload: unknown;
}> {
  const learningModule = getModule(opts.moduleType);
  const where = {
    moduleInstanceId_userId: { moduleInstanceId: opts.moduleInstanceId, userId: opts.userId },
  };

  // The generation is checked before the state is parsed: a stale save is
  // stale whatever it contains, and answering "regenerated, reload" is more
  // useful than a schema error for a page that is out of date anyway.
  const [content, existing] = await Promise.all([
    getLatestContent(opts.moduleInstanceId),
    prisma.moduleProgress.findUnique({ where, select: { state: true } }),
  ]);
  if (!content || content.generation !== opts.generation) throw new StaleContentError();

  const parsed = learningModule.progressSchema.parse(opts.state);
  const payload: unknown = learningModule.payloadSchema.parse(content.payload);
  const score = learningModule.summarizeProgress(parsed, payload).percent;

  const progress = await prisma.moduleProgress.upsert({
    where,
    create: {
      moduleInstanceId: opts.moduleInstanceId,
      userId: opts.userId,
      state: parsed as object,
      score,
    },
    update: { state: parsed as object, score },
  });

  let rewards: Rewards = NO_REWARDS;
  if (learningModule.events) {
    const previous = existing
      ? learningModule.progressSchema.safeParse(existing.state)
      : null;
    const drafts = learningModule.events({
      previous: previous?.success ? previous.data : null,
      next: parsed,
      payload,
    });
    rewards = await publishLearningEvents(
      toLearningEvents(drafts, {
        userId: opts.userId,
        courseId: opts.courseId,
        moduleInstanceId: opts.moduleInstanceId,
      }),
    );
  }

  return { progress, state: parsed, rewards, payload };
}

/** The module instance fields an action context is built from. */
interface ContextInstance {
  id: string;
  courseId: string;
  moduleType: string;
  config: Prisma.JsonValue;
  sourceDocumentIds: string[];
}

/** One place that turns an instance into a module's sandbox. */
async function contextFor(
  instance: ContextInstance,
  who: { learnerId: string; viewerCanTeach: boolean; writable: boolean },
) {
  const learningModule = getModule(instance.moduleType);
  const content = await getLatestContent(instance.id);
  const payload = content ? learningModule.payloadSchema.safeParse(content.payload) : null;

  return createActionContext({
    courseId: instance.courseId,
    moduleInstanceId: instance.id,
    // same rule as generation: only material that belongs to this course
    documentIds: await filterCourseDocumentIds(instance.courseId, instance.sourceDocumentIds),
    ...who,
    config: learningModule.configSchema.parse(instance.config),
    payload: payload?.success ? payload.data : null,
  });
}

/**
 * What the module wants on first paint (LearningModule.loadInitialData), read
 * on the server for `learnerId`. Undefined for modules that need nothing.
 * The caller has already authorized the viewer (loadModuleForViewer).
 */
export async function loadModuleInitialData(opts: {
  instance: ContextInstance;
  learnerId: string;
  viewerCanTeach: boolean;
}): Promise<unknown> {
  const learningModule = getModule(opts.instance.moduleType);
  if (!learningModule.loadInitialData) return undefined;
  const { ctx } = await contextFor(opts.instance, {
    learnerId: opts.learnerId,
    viewerCanTeach: opts.viewerCanTeach,
    writable: false,
  });
  return learningModule.loadInitialData(ctx);
}

/**
 * Runs one of a module's declared actions inside its sandbox.
 *
 * The caller has already authorized the viewer (loadModuleForViewer) and says
 * whose data this is (`learnerId`) and whether they may write. Everything the
 * module returns, and every event it emits, is attributed to that learner.
 */
export async function runModuleAction(opts: {
  instance: ContextInstance;
  learnerId: string;
  viewerCanTeach: boolean;
  writable: boolean;
  name: string;
  input: unknown;
}): Promise<{ result: unknown; rewards: Rewards }> {
  const learningModule = getModule(opts.instance.moduleType);
  const action = learningModule.actions?.[opts.name];
  if (!action) throw new Error(`Module "${learningModule.key}" has no action "${opts.name}"`);

  if (action.access === "write" && !opts.writable) {
    throw new ModuleActionError("You can read this module, but not use it.");
  }

  const input = action.input.safeParse(opts.input);
  if (!input.success) throw new ModuleActionError(input.error.issues[0].message);

  const { ctx, emitted } = await contextFor(opts.instance, {
    learnerId: opts.learnerId,
    viewerCanTeach: opts.viewerCanTeach,
    writable: opts.writable && action.access === "write",
  });

  const result = await action.run(ctx, input.data);

  const rewards = await publishLearningEvents(
    toLearningEvents(emitted, {
      userId: opts.learnerId,
      courseId: opts.instance.courseId,
      moduleInstanceId: opts.instance.id,
    }),
  );

  return { result, rewards };
}

export { ModuleStatus };
