"use server";

import { ModuleStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { filterCourseDocumentIds } from "@/lib/knowledge";
import { loadModuleForViewer } from "@/lib/modules/access";
import { visibilityForCreator } from "@/lib/modules/policy";
import { getModule, hasModule } from "@/lib/modules/registry";
import {
  ModuleBusyError,
  StaleContentError,
  generateModuleContent,
  runModuleAction,
  saveProgress,
} from "@/lib/modules/service";
import { ModuleActionError } from "@/lib/modules/types";
import { hasRewards, type Rewards } from "@/lib/events/types";

export interface ModuleFormState {
  error?: string;
  message?: string;
}

const createSchema = z.object({
  moduleType: z.string().min(1),
  title: z.string().trim().min(1, "Give the module a title").max(200),
  documentIds: z.array(z.string()).min(1, "Select at least one document"),
});

/**
 * Creates a module instance and generates its first content in one step.
 * Config is validated by the module's own configSchema — core code never
 * knows what a module's options mean.
 *
 * Any member of the course may create one. A student's module is private to
 * them; a teacher's is shared with the class. Which one is decided here, from
 * the caller's course access, and is never read from the form.
 */
export async function createModuleAction(
  courseId: string,
  _prev: ModuleFormState,
  formData: FormData,
): Promise<ModuleFormState> {
  const { user, canTeach } = await requireCourseAccess(courseId, "view");

  const moduleType = String(formData.get("moduleType") ?? "");
  if (!hasModule(moduleType)) return { error: `Unknown module type: ${moduleType}` };

  const parsedBase = createSchema.safeParse({
    moduleType,
    title: formData.get("title"),
    documentIds: formData.getAll("documentIds").map(String),
  });
  if (!parsedBase.success) return { error: parsedBase.error.issues[0].message };

  // Every submitted document must belong to THIS course. Without this, anyone
  // enrolled could post another course's document ids and have a module
  // generated from material they have no access to. (generateModuleContent
  // checks again where the ids are actually read; this is for a clear error.)
  const requestedIds = [...new Set(parsedBase.data.documentIds)];
  const courseDocumentIds = await filterCourseDocumentIds(courseId, requestedIds);
  if (courseDocumentIds.length !== requestedIds.length) {
    return { error: "One or more selected documents are not part of this course." };
  }

  const learningModule = getModule(moduleType);

  // The form already hides these from teachers; this is the actual rule.
  if (learningModule.personal && canTeach) {
    return {
      error: `${learningModule.name} is personal: each student creates their own from their own progress.`,
    };
  }
  if (learningModule.forTeachers && !canTeach) {
    return { error: `Only the course's teachers can set a ${learningModule.name.toLowerCase()}.` };
  }

  // only the keys the module declared, so stray form fields cannot smuggle in config
  const rawConfig: Record<string, unknown> = {};
  for (const field of learningModule.configFields) {
    const value = formData.get(`config.${field.name}`);
    if (field.type === "checkbox") {
      rawConfig[field.name] = value === "on";
    } else if (value !== null && value !== "") {
      rawConfig[field.name] = value;
    }
  }

  const config = learningModule.configSchema.safeParse(rawConfig);
  if (!config.success) {
    return { error: `Invalid options: ${config.error.issues[0].message}` };
  }

  const instance = await prisma.moduleInstance.create({
    data: {
      courseId,
      moduleType,
      title: parsedBase.data.title,
      config: config.data as object,
      sourceDocumentIds: courseDocumentIds,
      createdById: user.id,
      visibility: visibilityForCreator(canTeach),
      status: ModuleStatus.DRAFT,
    },
  });

  try {
    await generateModuleContent(instance.id);
  } catch (err) {
    revalidatePath(`/courses/${courseId}`);
    return {
      error: `Module created but generation failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }

  revalidatePath(`/courses/${courseId}`);
  redirect(`/modules/${instance.id}`);
}

/** Regenerating and deleting are owner-only (plus admin): a teacher can read a
 *  student's module but not alter it. */
export async function regenerateModuleAction(
  moduleInstanceId: string,
): Promise<ModuleFormState> {
  const { canManage } = await loadModuleForViewer(moduleInstanceId);
  if (!canManage) throw new ForbiddenError("Module not found");

  try {
    const content = await generateModuleContent(moduleInstanceId);
    revalidatePath(`/modules/${moduleInstanceId}`);
    return { message: `Generated version ${content.generation}.` };
  } catch (err) {
    revalidatePath(`/modules/${moduleInstanceId}`);
    if (err instanceof ModuleBusyError) return { error: err.message };
    return { error: err instanceof Error ? err.message : "Generation failed" };
  }
}

export async function deleteModuleAction(moduleInstanceId: string) {
  const { canManage, instance } = await loadModuleForViewer(moduleInstanceId);
  if (!canManage) throw new ForbiddenError("Module not found");

  await prisma.moduleInstance.delete({ where: { id: moduleInstanceId } });
  revalidatePath(`/courses/${instance.courseId}`);
  redirect(`/courses/${instance.courseId}`);
}

export interface SaveProgressResult {
  /** XP, level-ups and achievements this save earned, if any. */
  rewards?: Rewards;
  /**
   * Set when the module decides what the browser may see from progress (the
   * quiz reveals its answer key once submitted). Replaces the shown payload.
   */
  payload?: unknown;
  /**
   * The module was regenerated while the page was open. Nothing was saved:
   * the page needs a reload to show the new version.
   */
  stale?: true;
}

/**
 * The one progress endpoint every module shares. The state is opaque here and
 * validated by the module's progressSchema inside saveProgress; `generation`
 * is the version of the content the page shows.
 *
 * Gated on canRecordProgress, not on being able to view: a teacher browsing a
 * student's private module has read-only access, and the client-side readOnly
 * flag alone would not stop a hand-crafted call to this action.
 */
export async function saveProgressAction(
  moduleInstanceId: string,
  generation: number,
  state: unknown,
): Promise<SaveProgressResult> {
  const { user, instance, canTeach, canRecordProgress } =
    await loadModuleForViewer(moduleInstanceId);
  if (!canRecordProgress) throw new ForbiddenError("Module not found");

  let saved;
  try {
    saved = await saveProgress({
      moduleInstanceId,
      courseId: instance.courseId,
      userId: user.id,
      moduleType: instance.moduleType,
      generation,
      state,
    });
  } catch (err) {
    // returned, not thrown: production builds hide a thrown error's message
    if (err instanceof StaleContentError) return { stale: true };
    throw err;
  }

  const learningModule = getModule(instance.moduleType);
  return {
    rewards: hasRewards(saved.rewards) ? saved.rewards : undefined,
    payload: learningModule.clientPayload
      ? learningModule.clientPayload(saved.payload, saved.state, { canTeach })
      : undefined,
  };
}

export type ModuleActionResponse =
  | { ok: true; result: unknown; rewards?: Rewards }
  | { ok: false; error: string };

/**
 * The one entry point for every module's server-side actions (the Ask
 * module's "ask a question", for one). Access is decided here, once, exactly
 * as for progress: you act in your own name, or — reading a student's private
 * module as their teacher — read theirs without being able to change it.
 */
export async function callModuleAction(
  moduleInstanceId: string,
  name: string,
  input: unknown,
): Promise<ModuleActionResponse> {
  const { user, instance, canTeach, canRecordProgress, progressUserId } =
    await loadModuleForViewer(moduleInstanceId);

  try {
    const { result, rewards } = await runModuleAction({
      instance,
      name,
      input,
      writable: canRecordProgress,
      learnerId: canRecordProgress ? user.id : progressUserId,
      viewerCanTeach: canTeach,
    });
    return { ok: true, result, rewards: hasRewards(rewards) ? rewards : undefined };
  } catch (err) {
    if (err instanceof ModuleActionError) return { ok: false, error: err.message };
    console.error(`[modules] action "${name}" failed on ${moduleInstanceId}`, err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
