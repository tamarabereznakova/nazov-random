import { prisma } from "@/lib/db";
import { NO_REWARDS, type LearningEvent, type Rewards } from "@/lib/events/types";
import { isLearner } from "@/lib/gamification/service";
import { getAdapter, type LaunchInput } from "./adapter";
import { moodleEnabled } from "./config";
import { LtiError } from "./errors";
import { provisionMember, type ProvisionResult } from "./provision";

export { linkCourse, linkModuleInstance } from "./provision";

/**
 * The Moodle module's public API: launches, grades, roster.
 *
 * Grades travel by an OUTBOX. Each score owed to a platform is first written as
 * a row (LmsGradeSync), and only then sent. If the process dies mid-send, or the
 * platform is down, the row is still there to be retried, instead of a grade that
 * a student earned silently never reaching the gradebook.
 */

/** Verify a launch and provision the account, course and enrolment. */
export function handleLaunch(input: LaunchInput): Promise<ProvisionResult> {
  return getAdapter().launch(input);
}

// ---------------------------------------------------------------- grades

/** Learning events that carry a final mark worth putting in a gradebook. */
const GRADED_EVENTS = new Set(["quiz_submitted", "task_graded"]);

/**
 * Writes an outbox row for every placement this module's score should reach.
 * Returns the ids of the rows to deliver.
 *
 * A placement is skipped when it is not set to send grades, has no gradebook
 * column, or the person never came from that platform (nothing to grade them
 * under). In "best" mode a score is skipped unless it beats one already sent.
 */
export async function queueGrades(input: {
  userId: string;
  moduleInstanceId: string;
  score: number;
}): Promise<string[]> {
  const links = await prisma.lmsResourceLink.findMany({
    where: {
      moduleInstanceId: input.moduleInstanceId,
      sendGrades: true,
      lineItemUrl: { not: null },
      platform: { enabled: true },
    },
  });

  const ids: string[] = [];
  for (const link of links) {
    const userLink = await prisma.lmsUserLink.findUnique({
      where: { platformId_userId: { platformId: link.platformId, userId: input.userId } },
      select: { id: true },
    });
    if (!userLink) continue;

    if (link.scoreMode === "BEST") {
      const best = await prisma.lmsGradeSync.aggregate({
        _max: { score: true },
        where: { resourceLinkId: link.id, userId: input.userId, status: "SENT" },
      });
      if (best._max.score !== null && best._max.score >= input.score) continue;
    }

    const row = await prisma.lmsGradeSync.create({
      data: { resourceLinkId: link.id, userId: input.userId, score: input.score },
      select: { id: true },
    });
    ids.push(row.id);
  }
  return ids;
}

/**
 * Sends one outbox row. Safe to call twice: an attempt is claimed with a
 * conditional counter bump, so a manual retry and an automatic one cannot both
 * send the same grade.
 */
export async function deliverGrade(syncId: string): Promise<"sent" | "failed" | "skipped"> {
  const sync = await prisma.lmsGradeSync.findUnique({
    where: { id: syncId },
    include: { resourceLink: { include: { platform: true } } },
  });
  if (!sync || sync.status === "SENT") return "skipped";

  const claimed = await prisma.lmsGradeSync.updateMany({
    where: { id: sync.id, attempts: sync.attempts, status: { not: "SENT" } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) return "skipped";

  const fail = async (reason: string) => {
    await prisma.lmsGradeSync.update({
      where: { id: sync.id },
      data: { status: "FAILED", lastError: reason.slice(0, 500) },
    });
    console.warn(`[moodle] grade_failed sync=${sync.id} user=${sync.userId}: ${reason}`);
    return "failed" as const;
  };

  const link = sync.resourceLink;
  if (!link.lineItemUrl) return fail("The placement has no grade column.");
  if (!link.platform.enabled) return fail("The platform is disabled.");

  const userLink = await prisma.lmsUserLink.findUnique({
    where: { platformId_userId: { platformId: link.platformId, userId: sync.userId } },
    select: { moodleUserId: true },
  });
  if (!userLink) return fail("The student is no longer linked to a Moodle account.");

  try {
    await getAdapter().passbackGrade({
      platform: link.platform,
      lineItemUrl: link.lineItemUrl,
      moodleUserId: userLink.moodleUserId,
      score: sync.score,
      // when it was earned, so a late retry cannot overwrite a newer grade
      earnedAt: sync.createdAt,
    });
  } catch (err) {
    if (err instanceof LtiError) return fail(err.message);
    // anything else may carry internals; keep them in the log, not on the admin page
    console.error("[moodle] unexpected error sending a grade", err);
    return fail("Unexpected error while sending the grade (see the server log).");
  }

  await prisma.lmsGradeSync.update({
    where: { id: sync.id },
    data: { status: "SENT", sentAt: new Date(), lastError: null },
  });
  console.info(`[moodle] grade_sent sync=${sync.id} user=${sync.userId} score=${sync.score}`);
  return "sent";
}

/** Public API: queue and send a person's score for a module, and wait for it. */
export async function sendGrade(
  userId: string,
  moduleInstanceId: string,
  score: number,
): Promise<{ sent: number; failed: number; skipped: number }> {
  const ids = await queueGrades({ userId, moduleInstanceId, score });
  const out = { sent: 0, failed: 0, skipped: 0 };
  for (const id of ids) out[await deliverGrade(id)]++;
  return out;
}

/**
 * Event-bus consumer: when a learner submits something gradable, queue the grade
 * and send it in the background. The learner's save never waits on the platform,
 * and never fails because of it: the outbox row keeps the grade safe either way.
 */
export async function consumeForMoodle(events: LearningEvent[]): Promise<Rewards> {
  if (!moodleEnabled()) return NO_REWARDS;

  for (const event of events) {
    if (!GRADED_EVENTS.has(event.type) || event.score === undefined) continue;
    // a teacher trying a quiz is not a student with a grade
    if (!(await isLearner(event.userId, event.courseId))) continue;

    const ids = await queueGrades({
      userId: event.userId,
      moduleInstanceId: event.moduleInstanceId,
      score: event.score,
    });
    for (const id of ids) {
      void deliverGrade(id).catch((err) => console.error("[moodle] delivery crashed", err));
    }
  }
  return NO_REWARDS;
}

/** A send that started and never finished (a crash) is retried after this long. */
const STUCK_AFTER_MS = 2 * 60_000;

export async function retryGrade(syncId: string): Promise<"sent" | "failed" | "skipped"> {
  return deliverGrade(syncId);
}

/** Retries every failed grade and every one stuck pending. */
export async function retryFailedGrades(): Promise<{ sent: number; failed: number; skipped: number }> {
  const rows = await prisma.lmsGradeSync.findMany({
    where: {
      OR: [
        { status: "FAILED" },
        { status: "PENDING", updatedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true },
  });
  const out = { sent: 0, failed: 0, skipped: 0 };
  // one after another: the platform limits how many requests may be in flight
  for (const row of rows) out[await deliverGrade(row.id)]++;
  return out;
}

// ---------------------------------------------------------------- roster

/**
 * Public API: pull the roster of every platform course linked to this course and
 * make sure each active member has an account and an enrolment. Only ever adds
 * and updates: it never removes anyone, so a hiccup on the platform's side cannot
 * un-enrol a class.
 */
export async function syncRoster(courseId: string): Promise<{
  courses: number;
  created: number;
  enrolled: number;
  errors: number;
}> {
  const links = await prisma.lmsCourseLink.findMany({
    where: { courseId, membershipsUrl: { not: null }, platform: { enabled: true } },
    include: { platform: true },
  });

  const out = { courses: links.length, created: 0, enrolled: 0, errors: 0 };
  for (const link of links) {
    const members = await getAdapter().syncRoster(link.platform, link.membershipsUrl!);
    for (const member of members) {
      try {
        if (await provisionMember(link.platform, courseId, member)) out.created++;
        out.enrolled++;
      } catch (err) {
        out.errors++;
        console.warn(
          `[moodle] roster member skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
  return out;
}
