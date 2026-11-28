"use server";

import { ModuleStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireCourseAccess, requireUser } from "@/lib/auth/guards";
import { getModule, hasModule } from "@/lib/modules/registry";
import { generateModuleContent, saveProgress } from "@/lib/modules/service";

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
 */
export async function createModuleAction(
  courseId: string,
  _prev: ModuleFormState,
  formData: FormData,
): Promise<ModuleFormState> {
  const { user } = await requireCourseAccess(courseId, "teach");

  const moduleType = String(formData.get("moduleType") ?? "");
  if (!hasModule(moduleType)) return { error: `Unknown module type: ${moduleType}` };

  const parsedBase = createSchema.safeParse({
    moduleType,
    title: formData.get("title"),
    documentIds: formData.getAll("documentIds").map(String),
  });
  if (!parsedBase.success) return { error: parsedBase.error.issues[0].message };

  const learningModule = getModule(moduleType);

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
      sourceDocumentIds: parsedBase.data.documentIds,
      createdById: user.id,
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

export async function regenerateModuleAction(
  moduleInstanceId: string,
): Promise<ModuleFormState> {
  const instance = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: moduleInstanceId },
    select: { courseId: true },
  });
  await requireCourseAccess(instance.courseId, "teach");

  try {
    const content = await generateModuleContent(moduleInstanceId);
    revalidatePath(`/modules/${moduleInstanceId}`);
    return { message: `Generated version ${content.generation}.` };
  } catch (err) {
    revalidatePath(`/modules/${moduleInstanceId}`);
    return { error: err instanceof Error ? err.message : "Generation failed" };
  }
}

export async function deleteModuleAction(moduleInstanceId: string) {
  const instance = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: moduleInstanceId },
    select: { courseId: true },
  });
  await requireCourseAccess(instance.courseId, "teach");

  await prisma.moduleInstance.delete({ where: { id: moduleInstanceId } });
  revalidatePath(`/courses/${instance.courseId}`);
  redirect(`/courses/${instance.courseId}`);
}

/**
 * The one progress endpoint every module shares. The state is opaque here and
 * validated by the module's progressSchema inside saveProgress.
 */
export async function saveProgressAction(moduleInstanceId: string, state: unknown) {
  const user = await requireUser();

  const instance = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: moduleInstanceId },
    select: { courseId: true, moduleType: true },
  });
  await requireCourseAccess(instance.courseId, "view");

  await saveProgress({
    moduleInstanceId,
    userId: user.id,
    moduleType: instance.moduleType,
    state,
  });
}
