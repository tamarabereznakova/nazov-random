import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { startOfLocalDay } from "@/lib/time";
import { testResultSchema, type CodeRunView, type CodeRuns, type TestResult } from "./types";

export { runProgram, type ProgramResult } from "./runner";

/**
 * The code-run log: every "Run tests" of a coding module, written only by the
 * server. Like the question inbox, nothing here authorizes anything — a module
 * reaches it through createActionContext, already scoped to one learner.
 */

const RUN_SELECT = {
  id: true,
  code: true,
  passed: true,
  total: true,
  results: true,
  createdAt: true,
} satisfies Prisma.CodeRunSelect;

type RunRow = Prisma.CodeRunGetPayload<{ select: typeof RUN_SELECT }>;

/** Results are JSON in the database; malformed rows are dropped, not shown. */
export function parseResults(value: Prisma.JsonValue): TestResult[] {
  const parsed = testResultSchema.array().safeParse(value);
  return parsed.success ? parsed.data : [];
}

function toView(row: RunRow): CodeRunView {
  return {
    id: row.id,
    code: row.code,
    passed: row.passed,
    total: row.total,
    results: parseResults(row.results),
    createdAt: row.createdAt.toISOString(),
  };
}

export class ReadOnlyRunsError extends Error {
  constructor() {
    super("This view is read-only.");
    this.name = "ReadOnlyRunsError";
  }
}

export function scopedCodeRuns(scope: {
  courseId: string;
  moduleInstanceId: string;
  learnerId: string;
  writable: boolean;
}): CodeRuns {
  const mine = { moduleInstanceId: scope.moduleInstanceId, userId: scope.learnerId };

  return {
    async latest() {
      const row = await prisma.codeRun.findFirst({
        where: mine,
        orderBy: { createdAt: "desc" },
        select: RUN_SELECT,
      });
      return row ? toView(row) : null;
    },

    async countToday() {
      return prisma.codeRun.count({
        where: { ...mine, createdAt: { gte: startOfLocalDay(new Date()) } },
      });
    },

    async record(run) {
      if (!scope.writable) throw new ReadOnlyRunsError();
      const row = await prisma.codeRun.create({
        data: {
          courseId: scope.courseId,
          ...mine,
          code: run.code,
          passed: run.results.filter((r) => r.passed).length,
          total: run.results.length,
          results: run.results,
        },
        select: RUN_SELECT,
      });
      return toView(row);
    },
  };
}
