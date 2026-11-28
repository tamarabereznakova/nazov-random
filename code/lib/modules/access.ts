import { prisma } from "@/lib/db";
import {
  ForbiddenError,
  requireCourseAccess,
  requireUser,
} from "@/lib/auth/guards";
import {
  canManageModule,
  canRecordProgress,
  canViewModule,
  type ModuleAccessInput,
} from "./policy";

const NOT_FOUND = "Module not found";

/**
 * Loads a module for the signed-in viewer and decides, in one place, what they
 * may do with it. Every action and page that takes a module id goes through
 * this, so no call site re-derives the rules.
 *
 * A module that does not exist and a module the viewer may not see throw the
 * same error with the same message. Otherwise the difference would let anyone
 * probe which ids exist, including other students' private modules.
 */
export async function loadModuleForViewer(moduleInstanceId: string) {
  const user = await requireUser();

  const instance = await prisma.moduleInstance.findUnique({
    where: { id: moduleInstanceId },
    include: {
      course: { select: { id: true, title: true } },
      createdBy: { select: { name: true, email: true } },
    },
  });
  if (!instance) throw new ForbiddenError(NOT_FOUND);

  let canTeach: boolean;
  try {
    ({ canTeach } = await requireCourseAccess(instance.courseId, "view"));
  } catch (err) {
    if (err instanceof ForbiddenError) throw new ForbiddenError(NOT_FOUND);
    throw err;
  }

  const access: ModuleAccessInput = {
    viewerId: user.id,
    viewerRole: user.role,
    viewerCanTeach: canTeach,
    createdById: instance.createdById,
    visibility: instance.visibility,
  };

  if (!canViewModule(access)) throw new ForbiddenError(NOT_FOUND);

  const isOwner = instance.createdById === user.id;

  return {
    user,
    instance,
    canTeach,
    isOwner,
    canManage: canManageModule(access),
    canRecordProgress: canRecordProgress(access),
    /**
     * Whose progress the page should show. A teacher looking at a student's
     * private module sees that student's progress; everywhere else the viewer
     * sees their own.
     */
    progressUserId:
      instance.visibility === "PRIVATE" && !isOwner ? instance.createdById : user.id,
  };
}
