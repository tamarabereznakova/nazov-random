/**
 * Who may see and change a learning module.
 *
 * Deliberately free of Prisma, the session and next/*: it takes plain values
 * and returns booleans, so the whole access matrix is unit-testable without a
 * database. Every place that loads a module goes through these functions —
 * the rules live here once, not re-derived at each call site.
 *
 * The model:
 *  - A student's module is PRIVATE: its creator can open and change it.
 *  - A teacher's module is SHARED: everyone in the course can open it.
 *  - Teachers and admins can OPEN everything in their course, but read-only —
 *    they cannot regenerate or delete a student's module. Only the creator or
 *    an admin can manage one.
 */

export type ModuleVisibility = "PRIVATE" | "SHARED";
export type PlatformRole = "STUDENT" | "TEACHER" | "ADMIN";

export interface ModuleAccessInput {
  viewerId: string;
  viewerRole: PlatformRole;
  /** From requireCourseAccess: owner, course-teacher, or admin. */
  viewerCanTeach: boolean;
  createdById: string;
  visibility: ModuleVisibility;
}

/** May the viewer open the module and read its content? */
export function canViewModule(i: ModuleAccessInput): boolean {
  return (
    i.viewerCanTeach || i.viewerId === i.createdById || i.visibility === "SHARED"
  );
}

/**
 * May the viewer regenerate or delete the module?
 *
 * Teachers are excluded on purpose: seeing everything does not include the
 * right to alter a student's material.
 */
export function canManageModule(i: ModuleAccessInput): boolean {
  return i.viewerId === i.createdById || i.viewerRole === "ADMIN";
}

/**
 * May the viewer record progress on the module?
 *
 * Read-only access to someone else's private module means exactly that: a
 * teacher browsing a student's deck must not write progress rows against it.
 * On a SHARED module everyone who can open it keeps their own progress.
 */
export function canRecordProgress(i: ModuleAccessInput): boolean {
  return canViewModule(i) && (i.visibility === "SHARED" || i.viewerId === i.createdById);
}

/**
 * Visibility for a module being created. Derived from the creator's access on
 * the server and never read from the form, so a crafted request cannot publish
 * a private module to the class.
 */
export function visibilityForCreator(canTeach: boolean): ModuleVisibility {
  return canTeach ? "SHARED" : "PRIVATE";
}

/**
 * Prisma `where` fragment selecting the modules a viewer may list in a course.
 * Mirrors canViewModule, so a list and a detail page can never disagree about
 * what exists.
 */
export function visibleModulesWhere(viewer: {
  viewerId: string;
  viewerCanTeach: boolean;
}):
  | Record<string, never>
  | { OR: ({ createdById: string } | { visibility: "SHARED" })[] } {
  if (viewer.viewerCanTeach) return {};
  return { OR: [{ createdById: viewer.viewerId }, { visibility: "SHARED" }] };
}
