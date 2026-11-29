import { Prisma, QuestionStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { startOfLocalDay } from "@/lib/time";
import {
  citationSchema,
  type Citation,
  type QuestionInbox,
  type ThreadItem,
} from "./types";

/**
 * The question inbox: every question asked through an Ask module, with the
 * AI's answer, and the teacher's reply when a student escalated it.
 *
 * Nothing here authorizes anything. Learners reach it through a module action
 * (createActionContext in lib/modules/context.ts hands the module an inbox
 * already scoped to one learner and module); teachers through the course's
 * Questions page, after requireCourseAccess(courseId, "teach").
 */

const THREAD_SELECT = {
  id: true,
  text: true,
  aiAnswer: true,
  citations: true,
  answerable: true,
  status: true,
  teacherAnswer: true,
  createdAt: true,
  answeredAt: true,
  hintLevel: true,
  concept: true,
} satisfies Prisma.QuestionSelect;

type ThreadRow = Prisma.QuestionGetPayload<{ select: typeof THREAD_SELECT }>;

/** Citations are JSON in the database; anything malformed is dropped rather
 *  than allowed to break the page. */
export function parseCitations(value: Prisma.JsonValue): Citation[] {
  const parsed = citationSchema.array().safeParse(value);
  return parsed.success ? parsed.data : [];
}

function toThreadItem(row: ThreadRow): ThreadItem {
  return {
    id: row.id,
    text: row.text,
    aiAnswer: row.aiAnswer,
    citations: parseCitations(row.citations),
    answerable: row.answerable,
    status: row.status,
    teacherAnswer: row.teacherAnswer,
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
    hintLevel: row.hintLevel,
    concept: row.concept,
  };
}

export class ReadOnlyInboxError extends Error {
  constructor() {
    super("This view is read-only.");
    this.name = "ReadOnlyInboxError";
  }
}

/**
 * An inbox scoped to one learner on one module. `writable` is false when a
 * teacher is reading a student's module: they may read the thread, never add
 * to it in the student's name.
 */
export function scopedInbox(scope: {
  courseId: string;
  moduleInstanceId: string;
  learnerId: string;
  writable: boolean;
}): QuestionInbox {
  const mine = { moduleInstanceId: scope.moduleInstanceId, userId: scope.learnerId };

  return {
    async thread() {
      const rows = await prisma.question.findMany({
        where: mine,
        orderBy: { createdAt: "asc" },
        select: THREAD_SELECT,
      });
      return rows.map(toThreadItem);
    },

    async countToday() {
      return prisma.question.count({
        where: { ...mine, createdAt: { gte: startOfLocalDay(new Date()) } },
      });
    },

    async record(question) {
      if (!scope.writable) throw new ReadOnlyInboxError();
      const row = await prisma.question.create({
        data: {
          courseId: scope.courseId,
          ...mine,
          text: question.text,
          aiAnswer: question.aiAnswer,
          citations: question.citations,
          answerable: question.answerable,
          hintLevel: question.hintLevel ?? null,
          concept: question.concept ?? null,
        },
        select: THREAD_SELECT,
      });
      return toThreadItem(row);
    },

    async escalate(questionId) {
      if (!scope.writable) throw new ReadOnlyInboxError();
      // Scoped by owner and module in the WHERE, so a guessed id from someone
      // else's thread matches nothing. Only AI_ANSWERED moves: escalating
      // twice, or after the teacher replied, changes nothing and is harmless.
      await prisma.question.updateMany({
        where: { id: questionId, ...mine, status: QuestionStatus.AI_ANSWERED },
        data: { status: QuestionStatus.ESCALATED, escalatedAt: new Date() },
      });
      const row = await prisma.question.findFirst({
        where: { id: questionId, ...mine },
        select: THREAD_SELECT,
      });
      if (!row) throw new Error("Question not found");
      return toThreadItem(row);
    },
  };
}

// ------------------------------------------------------------ teacher side

/**
 * Questions asked by the course's students. A teacher trying a module out
 * asks questions too; leaving those out everywhere — the list AND the
 * "waiting" count — keeps the badge and the page telling the same story.
 */
async function studentQuestionsWhere(courseId: string): Promise<Prisma.QuestionWhereInput> {
  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    select: {
      ownerId: true,
      enrollments: { where: { role: "TEACHER" }, select: { userId: true } },
    },
  });
  const teacherIds = [course.ownerId, ...course.enrollments.map((e) => e.userId)];
  return { courseId, userId: { notIn: teacherIds } };
}

/** Everything a course's teachers see on the Questions page — students only. */
export async function getCourseQuestions(courseId: string) {
  const rows = await prisma.question.findMany({
    where: await studentQuestionsWhere(courseId),
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      ...THREAD_SELECT,
      escalatedAt: true,
      user: { select: { name: true, email: true } },
      moduleInstance: { select: { id: true, title: true } },
      answeredBy: { select: { name: true, email: true } },
    },
  });

  return rows.map((row) => ({
    ...toThreadItem(row),
    escalatedAt: row.escalatedAt?.toISOString() ?? null,
    studentName: row.user.name ?? row.user.email,
    module: row.moduleInstance,
    answeredByName: row.answeredBy ? (row.answeredBy.name ?? row.answeredBy.email) : null,
  }));
}

export type CourseQuestion = Awaited<ReturnType<typeof getCourseQuestions>>[number];

/** How many students' escalated questions wait for a teacher in a course. */
export async function countWaitingQuestions(courseId: string): Promise<number> {
  return prisma.question.count({
    where: { ...(await studentQuestionsWhere(courseId)), status: QuestionStatus.ESCALATED },
  });
}

/**
 * Records a teacher's reply. Scoped by course in the WHERE: a question id from
 * another course matches nothing, whatever the caller passes.
 */
export async function answerQuestion(opts: {
  courseId: string;
  questionId: string;
  teacherId: string;
  answer: string;
}): Promise<boolean> {
  const updated = await prisma.question.updateMany({
    where: { id: opts.questionId, courseId: opts.courseId },
    data: {
      status: QuestionStatus.TEACHER_ANSWERED,
      teacherAnswer: opts.answer,
      answeredById: opts.teacherId,
      answeredAt: new Date(),
    },
  });
  return updated.count === 1;
}

// "Where students get stuck" is computed from these rows by the pure
// topicsFromQuestions in ./topics, re-exported here for convenience.
export { topicsFromQuestions, type StuckTopic } from "./topics";
