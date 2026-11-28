import { CourseRole, Role } from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { auth } from "./config";

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "You do not have access to this resource") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class UnauthenticatedError extends Error {
  readonly status = 401;
  constructor(message = "You must be signed in") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

/**
 * Current user, or null.
 *
 * The JWT is trusted for identity and nothing else: the row is re-read so a
 * deleted account loses access immediately and a role change by an admin takes
 * effect on the next request. Auth.js v5 offers no way to revoke a JWT it has
 * already issued — returning null from the jwt callback does not invalidate
 * the session (verified) — so this is the boundary that has to enforce it.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, name: true, role: true },
  });
  if (!user) return null;

  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

/**
 * Every server action and route handler starts with one of these. Pages use
 * `requireUser({ redirectTo })`; actions and handlers let the error throw so a
 * missing guard can never silently become a permitted operation.
 */
export async function requireUser(opts?: { redirectTo?: string }): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    if (opts?.redirectTo) redirect(opts.redirectTo);
    throw new UnauthenticatedError();
  }
  return user;
}

export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) {
    throw new ForbiddenError(`Requires role: ${roles.join(" or ")}`);
  }
  return user;
}

export type AccessLevel = "view" | "teach";

export interface CourseAccess {
  user: SessionUser;
  courseId: string;
  /** True when the user may upload, ingest and create modules. */
  canTeach: boolean;
}

/**
 * Authorization for a single course.
 *
 * - admins: everything
 * - course owner, or enrolment with CourseRole.TEACHER: teach
 * - any enrolment: view
 *
 * Role on the User row alone never grants course access — a TEACHER has no
 * rights over another teacher's course.
 */
export async function requireCourseAccess(
  courseId: string,
  level: AccessLevel = "view",
): Promise<CourseAccess> {
  const user = await requireUser();

  if (user.role === Role.ADMIN) {
    return { user, courseId, canTeach: true };
  }

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      ownerId: true,
      enrollments: { where: { userId: user.id }, select: { role: true } },
    },
  });
  if (!course) throw new ForbiddenError("Course not found");

  const enrollment = course.enrollments[0];
  const canTeach =
    course.ownerId === user.id || enrollment?.role === CourseRole.TEACHER;
  const canView = canTeach || Boolean(enrollment);

  if (level === "teach" && !canTeach) throw new ForbiddenError();
  if (!canView) throw new ForbiddenError();

  return { user, courseId, canTeach };
}

export { Role, CourseRole };
