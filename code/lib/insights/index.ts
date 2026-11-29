import { CourseRole, Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { parseResults } from "@/lib/code";
import {
  failingTests,
  hintGroups,
  hintShareByTopic,
  weakestConcepts,
  type FailingTest,
  type HintGroup,
  type HintShare,
  type WeakConcept,
} from "./aggregate";

export * from "./aggregate";

/**
 * The data behind a course's "Where the class gets stuck" page. Nothing here
 * authorizes anything: the page calls requireCourseAccess(courseId, "teach")
 * first. Only students count — the same rule as the course page's learner
 * list — so a teacher trying their own exercise never shows up as "stuck".
 */

export async function courseLearnerIds(courseId: string): Promise<string[]> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      ownerId: true,
      enrollments: {
        where: { role: CourseRole.STUDENT, user: { role: { not: Role.ADMIN } } },
        select: { userId: true },
      },
    },
  });
  if (!course) return [];
  return course.enrollments.map((e) => e.userId).filter((id) => id !== course.ownerId);
}

export interface CourseInsights {
  learners: number;
  weakConcepts: WeakConcept[];
  hintsByConcept: HintGroup[];
  hintsByModule: HintGroup[];
  /** Share of the class who needed hint 3 (and any hint), by topic. */
  hintShare: HintShare[];
  totalHints: number;
  failingTests: FailingTest[];
  notCovered: { text: string; module: string; createdAt: string }[];
  totalNotCovered: number;
}

export async function getCourseInsights(courseId: string): Promise<CourseInsights> {
  const learners = await courseLearnerIds(courseId);
  const mine = { courseId, userId: { in: learners } };

  const [concepts, hints, runs, notCovered, totalNotCovered] = await Promise.all([
    prisma.concept.findMany({
      where: { document: { sourceFile: { courseId } } },
      select: {
        name: true,
        mastery: { where: { userId: { in: learners } }, select: { userId: true, score: true } },
      },
    }),
    prisma.question.findMany({
      where: { ...mine, hintLevel: { not: null } },
      select: {
        userId: true,
        hintLevel: true,
        concept: true,
        moduleInstance: { select: { title: true } },
      },
    }),
    prisma.codeRun.findMany({
      where: mine,
      select: {
        userId: true,
        createdAt: true,
        results: true,
        moduleInstance: { select: { title: true } },
      },
    }),
    prisma.question.findMany({
      where: { ...mine, answerable: false },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { text: true, createdAt: true, moduleInstance: { select: { title: true } } },
    }),
    prisma.question.count({ where: { ...mine, answerable: false } }),
  ]);

  const byConcept = hints.map((h) => ({
    userId: h.userId,
    level: h.hintLevel ?? 1,
    label: h.concept ?? "Other",
  }));

  return {
    learners: learners.length,
    weakConcepts: weakestConcepts(concepts.map((c) => ({ name: c.name, scores: c.mastery }))),
    hintsByConcept: hintGroups(byConcept),
    hintShare: hintShareByTopic(byConcept, learners.length),
    hintsByModule: hintGroups(
      hints.map((h) => ({ userId: h.userId, level: h.hintLevel ?? 1, label: h.moduleInstance.title })),
    ),
    totalHints: hints.length,
    failingTests: failingTests(
      runs.map((r) => ({
        userId: r.userId,
        module: r.moduleInstance.title,
        createdAt: r.createdAt,
        results: parseResults(r.results),
      })),
    ),
    notCovered: notCovered.map((q) => ({
      text: q.text,
      module: q.moduleInstance.title,
      createdAt: q.createdAt.toISOString(),
    })),
    totalNotCovered,
  };
}
