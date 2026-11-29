import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { publishLearningEvents, toLearningEvents } from "@/lib/events";
import type { LearningEventDraft } from "@/lib/events/types";
import { ModuleActionError } from "@/lib/modules/types";
import {
  MAX_TASK_ATTEMPTS,
  aiReviewSchema,
  handInRefusal,
  type SubmissionView,
  type TaskSubmissions,
} from "./types";

/**
 * Task submissions: what learners hand in for a task module, and the
 * teacher's grade.
 *
 * Nothing here decides who the viewer is. Modules reach it through an action
 * whose context the core has already scoped (createActionContext in
 * lib/modules/context.ts, after loadModuleForViewer); this only enforces what
 * that scope allows.
 */

/** A refusal the learner or teacher reads as-is (shown by the module host). */
export class TaskSubmissionError extends ModuleActionError {
  constructor(message: string) {
    super(message);
    this.name = "TaskSubmissionError";
  }
}

const SELECT = {
  id: true,
  text: true,
  attempts: true,
  late: true,
  submittedAt: true,
  aiReview: true,
  grade: true,
  feedback: true,
  gradedAt: true,
  user: { select: { name: true, email: true } },
} satisfies Prisma.TaskSubmissionSelect;

type Row = Prisma.TaskSubmissionGetPayload<{ select: typeof SELECT }>;

function toView(row: Row, withLearner: boolean): SubmissionView {
  // JSON in the database: a malformed review is dropped, never allowed to break the page
  const review = aiReviewSchema.safeParse(row.aiReview);
  return {
    id: row.id,
    ...(withLearner ? { learner: { name: row.user.name ?? row.user.email } } : {}),
    text: row.text,
    attempts: row.attempts,
    attemptsLeft: row.grade === null ? Math.max(0, MAX_TASK_ATTEMPTS - row.attempts) : 0,
    late: row.late,
    submittedAt: row.submittedAt.toISOString(),
    aiReview: review.success ? review.data : null,
    grade: row.grade,
    feedback: row.feedback,
    gradedAt: row.gradedAt?.toISOString() ?? null,
  };
}

/**
 * Submissions scoped to one task and one learner. `writable` is false when a
 * teacher reads a student's private module; `viewerCanTeach` unlocks the
 * class list and grading.
 */
export function scopedSubmissions(scope: {
  courseId: string;
  moduleInstanceId: string;
  learnerId: string;
  viewerCanTeach: boolean;
  writable: boolean;
}): TaskSubmissions {
  const ids = { moduleInstanceId: scope.moduleInstanceId, userId: scope.learnerId };
  const mine = { moduleInstanceId_userId: ids };

  async function readMine(): Promise<SubmissionView | null> {
    const row = await prisma.taskSubmission.findUnique({ where: mine, select: SELECT });
    return row ? toView(row, false) : null;
  }

  return {
    mine: readMine,

    async submit(answer) {
      if (!scope.writable) throw new TaskSubmissionError("This view is read-only.");
      const data = {
        text: answer.text,
        late: answer.late,
        aiReview: answer.aiReview ?? Prisma.DbNull,
        submittedAt: new Date(),
      };

      // The conditions live in the WHERE, so a grade or the last attempt
      // landing a moment earlier cannot be overwritten by this hand-in.
      const replaced = await prisma.taskSubmission.updateMany({
        where: { ...ids, grade: null, attempts: { lt: MAX_TASK_ATTEMPTS } },
        data: { ...data, attempts: { increment: 1 } },
      });

      if (replaced.count === 0) {
        const refusal = handInRefusal(await readMine());
        if (refusal) throw new TaskSubmissionError(refusal);
        try {
          await prisma.taskSubmission.create({ data: { courseId: scope.courseId, ...ids, ...data } });
        } catch (err) {
          // a double click: the other request created it a moment ago
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            throw new TaskSubmissionError("This was just handed in. Reload the page to see it.");
          }
          throw err;
        }
      }

      const saved = await readMine();
      if (!saved) throw new Error("Submission vanished right after it was saved");
      return saved;
    },

    async all() {
      if (!scope.viewerCanTeach) {
        throw new TaskSubmissionError("Only the course's teachers can see everyone's work.");
      }
      const rows = await prisma.taskSubmission.findMany({
        where: { moduleInstanceId: scope.moduleInstanceId },
        orderBy: { submittedAt: "asc" },
        select: SELECT,
      });
      return rows.map((row) => toView(row, true));
    },

    async grade(mark) {
      if (!scope.viewerCanTeach || !scope.writable) {
        throw new TaskSubmissionError("Only the course's teachers can grade.");
      }
      if (!Number.isInteger(mark.grade) || mark.grade < 0 || mark.grade > 100) {
        throw new TaskSubmissionError("A grade is a whole number from 0 to 100.");
      }

      // scoped to this task in the WHERE, so an id from another task matches nothing
      const target = await prisma.taskSubmission.findFirst({
        where: { id: mark.submissionId, moduleInstanceId: scope.moduleInstanceId },
        select: { id: true, userId: true, submittedAt: true },
      });
      if (!target) throw new TaskSubmissionError("That submission is not part of this task.");

      const row = await prisma.taskSubmission.update({
        where: { id: target.id },
        data: {
          grade: mark.grade,
          feedback: mark.feedback.trim() || null,
          // in a write action the learner is the signed-in teacher
          gradedById: scope.learnerId,
          gradedAt: new Date(),
        },
        select: SELECT,
      });

      await publishGrade({
        userId: target.userId,
        courseId: scope.courseId,
        moduleInstanceId: scope.moduleInstanceId,
        submittedAt: target.submittedAt,
        grade: mark.grade,
      });
      return toView(row, true);
    },
  };
}

/**
 * Puts a grade on the learning-event bus for the learner who earned it:
 * gamification (XP for top marks, achievements) and, when it is switched on,
 * the Moodle gradebook. The events carry the time the work was handed in, not
 * when it was graded, so a teacher marking on Sunday does not give the learner
 * a streak day for Sunday. What they earn is theirs, not the teacher's, so the
 * rewards are not returned to the teacher's page.
 */
async function publishGrade(g: {
  userId: string;
  courseId: string;
  moduleInstanceId: string;
  submittedAt: Date;
  grade: number;
}) {
  const drafts: LearningEventDraft[] = [{ type: "task_graded", key: "graded", score: g.grade }];
  if (g.grade >= 90) drafts.push({ type: "task_mastered", key: "mastered", score: g.grade });
  await publishLearningEvents(
    toLearningEvents(
      drafts,
      { userId: g.userId, courseId: g.courseId, moduleInstanceId: g.moduleInstanceId },
      g.submittedAt,
    ),
  );
}
