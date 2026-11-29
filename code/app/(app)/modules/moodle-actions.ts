"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { ForbiddenError } from "@/lib/auth/guards";
import { loadModuleForViewer } from "@/lib/modules/access";

export interface PlacementFormState {
  error?: string;
  message?: string;
}

/**
 * How one Moodle activity reports this module's scores: whether to send them at
 * all, and whether a new score always replaces the old one or only a higher one
 * does. Only someone who may manage the module can change it, and the placement
 * must belong to THIS module, so a placement id from somewhere else is ignored.
 */
export async function updatePlacementAction(
  moduleInstanceId: string,
  placementId: string,
  _prev: PlacementFormState,
  formData: FormData,
): Promise<PlacementFormState> {
  const { canManage } = await loadModuleForViewer(moduleInstanceId);
  if (!canManage) throw new ForbiddenError("Module not found");

  const placement = await prisma.lmsResourceLink.findFirst({
    where: { id: placementId, moduleInstanceId },
    select: { id: true },
  });
  if (!placement) return { error: "That Moodle activity is no longer linked to this module." };

  await prisma.lmsResourceLink.update({
    where: { id: placement.id },
    data: {
      sendGrades: formData.get("sendGrades") === "on",
      scoreMode: formData.get("scoreMode") === "BEST" ? "BEST" : "LATEST",
    },
  });
  revalidatePath(`/modules/${moduleInstanceId}`);
  return { message: "Saved." };
}
