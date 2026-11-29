import { Prisma, type LmsPlatform } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { LaunchClaims } from "./claims";
import { allowInsecure } from "./config";
import { LtiError } from "./errors";
import { customModuleId, parseRoleMap, syntheticEmail } from "./identity";
import { mapCourseRole, mapPlatformRole, type CourseRoleName, type PlatformRole } from "./roles";
import { assertSafeUrl } from "./url-safety";

/**
 * Turning a verified launch into an account, a course, an enrolment and,
 * for an instructor opening a module, a gradebook placement.
 *
 * Everything here runs only AFTER the launch token's signature, issuer,
 * audience, nonce and deployment have been verified, so the roles and ids it
 * reads are trustworthy. It still never trusts them blindly: it re-checks that a
 * module belongs to the course and is shared before linking it.
 */

export interface ProvisionResult {
  userId: string;
  courseId: string | null;
  /** Always an internal path. */
  redirectTo: string;
  createdUser: boolean;
  createdCourse: boolean;
}

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

export async function provisionFromLaunch(
  platform: LmsPlatform,
  claims: LaunchClaims,
): Promise<ProvisionResult> {
  const { map, valid } = parseRoleMap(platform.roleMap);
  if (!valid) {
    console.error(`[moodle] role map of platform "${platform.name}" is invalid; everyone maps to STUDENT`);
  }
  const platformRole = mapPlatformRole(claims.roleNames, map);
  const courseRole = mapCourseRole(claims.roleNames, map);

  const { user, created } = await upsertLinkedUser(platform, claims.sub, claims.name, platformRole);

  // A launch from outside any course (a site-level link): sign in, nothing to link.
  if (!claims.context) {
    return { userId: user.id, courseId: null, redirectTo: "/dashboard", createdUser: created, createdCourse: false };
  }

  const { courseId, created: createdCourse } = await ensureCourse(platform, claims, user.id, courseRole);

  await reconcileOwnership(courseId, user.id, courseRole);
  await prisma.enrollment.upsert({
    where: { userId_courseId: { userId: user.id, courseId } },
    create: { userId: user.id, courseId, role: courseRole },
    update: { role: courseRole },
  });

  const moduleId = await resolveModule(platform, claims, courseId, courseRole);

  return {
    userId: user.id,
    courseId,
    redirectTo: moduleId ? `/modules/${moduleId}` : `/courses/${courseId}`,
    createdUser: created,
    createdCourse,
  };
}

/**
 * Finds the account for a platform user, or creates one.
 *
 * Matched on the platform's stable user id ONLY. It is deliberately never
 * matched on email: see syntheticEmail. The role is re-derived on every launch,
 * so the platform stays the source of truth for accounts it created and a
 * demoted administrator does not keep admin rights here.
 */
async function upsertLinkedUser(
  platform: LmsPlatform,
  sub: string,
  name: string | null,
  role: PlatformRole,
) {
  const find = () =>
    prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: sub } },
      include: { user: true },
    });

  const refresh = async (link: NonNullable<Awaited<ReturnType<typeof find>>>) => {
    const data: { role?: PlatformRole; name?: string } = {};
    if (link.user.role !== role) data.role = role;
    if (name && name !== link.user.name) data.name = name;
    const user = Object.keys(data).length
      ? await prisma.user.update({ where: { id: link.userId }, data })
      : link.user;
    return { user, created: false };
  };

  const existing = await find();
  if (existing) return refresh(existing);

  try {
    // account and link together or not at all: a half-created account that no
    // launch can ever reach again would be debris
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { email: syntheticEmail(platform.id, sub), name, role, hashedPassword: null },
      });
      await tx.lmsUserLink.create({
        data: { platformId: platform.id, moodleUserId: sub, userId: u.id },
      });
      return u;
    });
    console.info(`[moodle] user_linked platform="${platform.name}" user=${user.id}`);
    return { user, created: true };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // two launches for the same person raced; the other one won
    const winner = await find();
    if (!winner) throw err;
    return refresh(winner);
  }
}

/**
 * The course a launch belongs to. The first launch from a Moodle course creates
 * the local course, but only an INSTRUCTOR's launch can: a course needs an owner,
 * and a student must not become the owner of their own course.
 */
async function ensureCourse(
  platform: LmsPlatform,
  claims: LaunchClaims,
  userId: string,
  courseRole: CourseRoleName,
): Promise<{ courseId: string; created: boolean }> {
  const context = claims.context!;
  const key = { platformId_moodleCourseId: { platformId: platform.id, moodleCourseId: context.id } };
  const membershipsUrl = safeUrlOrNull(claims.membershipsUrl, "roster URL");

  const existing = await prisma.lmsCourseLink.findUnique({ where: key });
  if (existing) {
    if (existing.membershipsUrl !== membershipsUrl) {
      await prisma.lmsCourseLink.update({ where: key, data: { membershipsUrl } });
    }
    return { courseId: existing.courseId, created: false };
  }

  if (courseRole !== "TEACHER") {
    throw new LtiError(
      "course_not_ready",
      "This Moodle course has not been set up here yet. Ask your instructor to open the activity once, then try again.",
      409,
    );
  }

  try {
    const courseId = await prisma.$transaction(async (tx) => {
      const course = await tx.course.create({
        data: {
          title: context.title ?? context.label ?? "Moodle course",
          description: context.label ? `Moodle course ${context.label}` : null,
          ownerId: userId,
          isPublished: true,
        },
      });
      await tx.lmsCourseLink.create({
        data: { platformId: platform.id, moodleCourseId: context.id, courseId: course.id, membershipsUrl },
      });
      return course.id;
    });
    return { courseId, created: true };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // another instructor's launch created it first: use theirs
    const winner = await prisma.lmsCourseLink.findUnique({ where: key });
    if (!winner) throw err;
    return { courseId: winner.courseId, created: false };
  }
}

/**
 * A course owner always keeps teaching rights here, whatever their enrolment
 * says. So if the platform now lists the owner as a student, leaving them as
 * owner would let a demoted instructor keep reading every student's work.
 * Ownership passes to another instructor; if there is none, the launch is refused
 * rather than leaving a student in charge.
 */
async function reconcileOwnership(
  courseId: string,
  userId: string,
  courseRole: CourseRoleName,
): Promise<void> {
  if (courseRole === "TEACHER") return;

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { ownerId: true } });
  if (course?.ownerId !== userId) return;

  const successor = await prisma.enrollment.findFirst({
    where: { courseId, role: "TEACHER", userId: { not: userId } },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  if (!successor) {
    throw new LtiError(
      "course_not_ready",
      "You own this course here, but Moodle lists you as a student and no other instructor has opened it yet. Ask an instructor to open the activity first.",
      409,
    );
  }
  await prisma.course.update({ where: { id: courseId }, data: { ownerId: successor.userId } });
  console.info(`[moodle] course ${courseId} ownership moved off a user who is now a student`);
}

/**
 * The module this placement opens, if any.
 *
 * An instructor sets it with the custom parameter `module=<id>` on the Moodle
 * activity. The id comes from the platform, so it is re-checked: the module must
 * exist in THIS course and be shared with the class (a student's private module
 * is never placed in a gradebook), and only an instructor's launch may create or
 * change the link. A student's launch just follows a link that already exists.
 */
async function resolveModule(
  platform: LmsPlatform,
  claims: LaunchClaims,
  courseId: string,
  courseRole: CourseRoleName,
): Promise<string | null> {
  const key = { platformId_resourceLinkId: { platformId: platform.id, resourceLinkId: claims.resourceLinkId } };
  const requested = customModuleId(claims.custom);

  if (courseRole === "TEACHER" && requested) {
    const instance = await prisma.moduleInstance.findFirst({
      where: { id: requested, courseId, visibility: "SHARED" },
      select: { id: true },
    });
    if (instance) {
      const lineItemUrl = safeUrlOrNull(claims.ags?.lineItemUrl ?? null, "grade column URL");
      const data = { moduleInstanceId: instance.id, moodleCourseId: claims.context!.id, lineItemUrl };
      await prisma.lmsResourceLink.upsert({
        where: key,
        create: { platformId: platform.id, resourceLinkId: claims.resourceLinkId, sendGrades: platform.gradePassback, ...data },
        update: data,
      });
      return instance.id;
    }
    console.warn(`[moodle] module "${requested}" is not a shared module of course ${courseId}; not linked`);
  }

  const link = await prisma.lmsResourceLink.findUnique({ where: key, select: { moduleInstanceId: true } });
  if (!link) return null;
  // the link must still point into this course (modules can be deleted or moved)
  const still = await prisma.moduleInstance.findFirst({
    where: { id: link.moduleInstanceId, courseId },
    select: { id: true },
  });
  return still?.id ?? null;
}

/** A URL taken from a launch is stored only if it passes the safety check. */
function safeUrlOrNull(raw: string | null, what: string): string | null {
  if (!raw) return null;
  try {
    return assertSafeUrl(raw, { allowInsecure: allowInsecure(), what }).href;
  } catch (err) {
    console.warn(`[moodle] ignoring unsafe ${what}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** Public API: link an existing local course to a platform course by hand. */
export async function linkCourse(input: {
  platformId: string;
  moodleCourseId: string;
  courseId: string;
}): Promise<void> {
  const course = await prisma.course.findUnique({ where: { id: input.courseId }, select: { id: true } });
  if (!course) throw new LtiError("bad_request", "That course does not exist.", 404);
  await prisma.lmsCourseLink.upsert({
    where: {
      platformId_moodleCourseId: { platformId: input.platformId, moodleCourseId: input.moodleCourseId },
    },
    create: input,
    update: { courseId: input.courseId },
  });
}

/**
 * Public API: place a module on a platform activity by hand. Used by the launch
 * flow's rules too, so the same constraints hold: the module must be shared.
 */
export async function linkModuleInstance(input: {
  platformId: string;
  resourceLinkId: string;
  moodleCourseId: string;
  moduleInstanceId: string;
  lineItemUrl: string | null;
}): Promise<void> {
  const instance = await prisma.moduleInstance.findFirst({
    where: { id: input.moduleInstanceId, visibility: "SHARED" },
    select: { id: true },
  });
  if (!instance) {
    throw new LtiError("bad_request", "Only a module shared with the class can be placed in a gradebook.", 400);
  }
  const lineItemUrl = safeUrlOrNull(input.lineItemUrl, "grade column URL");
  await prisma.lmsResourceLink.upsert({
    where: {
      platformId_resourceLinkId: { platformId: input.platformId, resourceLinkId: input.resourceLinkId },
    },
    create: {
      platformId: input.platformId,
      resourceLinkId: input.resourceLinkId,
      moodleCourseId: input.moodleCourseId,
      moduleInstanceId: instance.id,
      lineItemUrl,
    },
    update: { moduleInstanceId: instance.id, moodleCourseId: input.moodleCourseId, lineItemUrl },
  });
}

/**
 * Provisions one person from a roster (no launch): account, role and enrolment.
 * Returns true if the account was newly created. Such an account has no password
 * and can only be entered through a verified launch.
 */
export async function provisionMember(
  platform: LmsPlatform,
  courseId: string,
  member: { moodleUserId: string; roleNames: string[]; name: string | null },
): Promise<boolean> {
  const { map } = parseRoleMap(platform.roleMap);
  const platformRole = mapPlatformRole(member.roleNames, map);
  const courseRole = mapCourseRole(member.roleNames, map);

  const { user, created } = await upsertLinkedUser(platform, member.moodleUserId, member.name, platformRole);
  await reconcileOwnership(courseId, user.id, courseRole);
  await prisma.enrollment.upsert({
    where: { userId_courseId: { userId: user.id, courseId } },
    create: { userId: user.id, courseId, role: courseRole },
    update: { role: courseRole },
  });
  return created;
}
