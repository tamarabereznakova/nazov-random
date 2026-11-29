import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionContext, GenerateContext } from "@/lib/modules/types";
import {
  MAX_TASK_ATTEMPTS,
  handInRefusal,
  type SubmissionView,
  type TaskSubmissions,
} from "@/lib/tasks/types";
import { daysUntil, dueLabel, formatDueDate, isLate } from "@/modules/tasks/due";
import { generateTask, normalizeRubric } from "@/modules/tasks/generate";
import { tasksModule } from "@/modules/tasks/module";
import type { TasksConfig, TasksPayload } from "@/modules/tasks/schema";

const task: TasksPayload = tasksModule.payloadSchema.parse({
  title: "Osmosis",
  instructions: "Explain osmosis in your own words.",
  deliverables: ["150-300 words"],
  rubric: [{ criterion: "Accuracy", description: "Matches the material.", points: 100 }],
  dueDate: null,
  aiFeedback: true,
});

function view(over: Partial<SubmissionView> = {}): SubmissionView {
  return {
    id: "s1",
    text: "An answer.",
    attempts: 1,
    attemptsLeft: MAX_TASK_ATTEMPTS - 1,
    late: false,
    submittedAt: "2026-11-29T10:00:00.000Z",
    aiReview: null,
    grade: null,
    feedback: null,
    gradedAt: null,
    ...over,
  };
}

/** An action context with an in-memory submission store and a stub AI. */
function fakeContext(
  opts: {
    canTeach?: boolean;
    mine?: SubmissionView | null;
    payload?: TasksPayload | null;
    review?: () => Promise<unknown>;
  } = {},
) {
  const emitted: unknown[] = [];
  const submitted: Parameters<TaskSubmissions["submit"]>[0][] = [];
  const graded: Parameters<TaskSubmissions["grade"]>[0][] = [];
  const structured = vi.fn(async (o: { mock?: () => unknown }) =>
    opts.review ? opts.review() : o.mock!(),
  );

  const ctx = {
    courseId: "course-1",
    moduleInstanceId: "task-1",
    learnerId: "user-1",
    viewerCanTeach: opts.canTeach ?? false,
    config: tasksModule.configSchema.parse({}),
    payload: opts.payload === undefined ? task : opts.payload,
    search: async () => [],
    ai: { mocked: async () => true, chat: async () => "", structured },
    questions: {},
    tasks: {
      mine: async () => opts.mine ?? null,
      submit: async (answer) => {
        submitted.push(answer);
        return view({ text: answer.text, aiReview: answer.aiReview, late: answer.late });
      },
      all: async () => [view({ learner: { name: "Sam" } })],
      grade: async (mark) => {
        graded.push(mark);
        return view({ grade: mark.grade, feedback: mark.feedback });
      },
    } satisfies TaskSubmissions,
    emit: (event: unknown) => emitted.push(event),
  } as unknown as ActionContext<TasksConfig, TasksPayload>;

  return { ctx, emitted, submitted, graded, structured };
}

const actions = tasksModule.actions!;
const submit = (ctx: ActionContext<TasksConfig, TasksPayload>, text: string) =>
  actions.submit.run(ctx, actions.submit.input.parse({ text }));

describe("tasks: handing in", () => {
  afterEach(() => vi.restoreAllMocks());

  it("stores the answer with an AI first look, and pays XP once per task", async () => {
    const { ctx, submitted, emitted } = fakeContext();
    const result = (await submit(ctx, "  Water moves across a membrane.  ")) as {
      submission: SubmissionView;
    };
    expect(submitted).toEqual([
      {
        text: "Water moves across a membrane.",
        late: false,
        aiReview: expect.objectContaining({ suggestedScore: 70 }),
      },
    ]);
    expect(result.submission.aiReview).not.toBeNull();
    expect(emitted).toEqual([{ type: "task_submitted", key: "submitted" }]);
  });

  it("still hands in when the AI review fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, submitted } = fakeContext({ review: () => Promise.reject(new Error("down")) });
    await submit(ctx, "An answer.");
    expect(submitted[0].aiReview).toBeNull();
  });

  it("asks the AI nothing when the teacher turned the first look off", async () => {
    const { ctx, structured, submitted } = fakeContext({ payload: { ...task, aiFeedback: false } });
    await submit(ctx, "An answer.");
    expect(structured).not.toHaveBeenCalled();
    expect(submitted[0].aiReview).toBeNull();
  });

  it("marks a hand-in after the due day as late", async () => {
    const { ctx, submitted } = fakeContext({ payload: { ...task, dueDate: "2020-01-01" } });
    await submit(ctx, "An answer.");
    expect(submitted[0].late).toBe(true);
  });

  it("refuses teachers, graded work and used-up attempts — before asking the AI", async () => {
    const cases = [
      { setup: { canTeach: true }, message: /Teachers grade tasks/ },
      { setup: { mine: view({ grade: 80, attemptsLeft: 0 }) }, message: /already graded/ },
      { setup: { mine: view({ attempts: 5, attemptsLeft: 0 }) }, message: /5 times/ },
      { setup: { payload: null }, message: /no instructions/ },
    ];
    for (const { setup, message } of cases) {
      const { ctx, structured, submitted } = fakeContext(setup);
      await expect(submit(ctx, "An answer.")).rejects.toThrow(message);
      expect(structured).not.toHaveBeenCalled();
      expect(submitted).toEqual([]);
    }
  });

  it("rejects an empty answer", () => {
    expect(actions.submit.input.safeParse({ text: "   " }).success).toBe(false);
  });
});

describe("tasks: grading", () => {
  it("is for the course's teachers only", async () => {
    const mark = actions.grade.input.parse({ submissionId: "s1", grade: "85", feedback: "Good" });
    expect(mark).toEqual({ submissionId: "s1", grade: 85, feedback: "Good" });

    const student = fakeContext();
    await expect(actions.grade.run(student.ctx, mark)).rejects.toThrow(/teachers can grade/);
    expect(student.graded).toEqual([]);

    const teacher = fakeContext({ canTeach: true });
    await actions.grade.run(teacher.ctx, mark);
    expect(teacher.graded).toEqual([mark]);
  });

  it("takes whole grades from 0 to 100 only", () => {
    const grade = (value: unknown) =>
      actions.grade.input.safeParse({ submissionId: "s1", grade: value }).success;
    expect(grade(0)).toBe(true);
    expect(grade(100)).toBe(true);
    expect(grade(101)).toBe(false);
    expect(grade(-1)).toBe(false);
    expect(grade(72.5)).toBe(false);
  });

  it("shows a learner their own work, and a teacher the class", async () => {
    const mine = view();
    await expect(tasksModule.loadInitialData!(fakeContext({ mine }).ctx)).resolves.toEqual({
      view: "learner",
      mine,
    });
    const forTeacher = (await tasksModule.loadInitialData!(fakeContext({ canTeach: true }).ctx)) as {
      view: string;
      submissions: SubmissionView[];
    };
    expect(forTeacher.view).toBe("teacher");
    expect(forTeacher.submissions[0].learner?.name).toBe("Sam");
  });
});

describe("tasks: rules", () => {
  it("explain why a learner cannot hand in again", () => {
    expect(handInRefusal(null)).toBeNull();
    expect(handInRefusal(view())).toBeNull();
    expect(handInRefusal(view({ grade: 90, attemptsLeft: 0 }))).toMatch(/already graded/);
    expect(handInRefusal(view({ attempts: 5, attemptsLeft: 0 }))).toMatch(/5 times/);
  });

  it("keep grades out of what the browser saves", () => {
    const progress = tasksModule.progressSchema;
    expect(progress.safeParse({ draft: "x", handedIn: false }).success).toBe(true);
    expect(progress.safeParse({ draft: "x", handedIn: true, grade: 100 }).success).toBe(false);
  });

  it("summarize progress for the course page", () => {
    const summary = (p: { draft: string; handedIn: boolean }) =>
      tasksModule.summarizeProgress(p, task).label;
    expect(summary({ draft: "", handedIn: false })).toBe("Not started");
    expect(summary({ draft: "Half an answer", handedIn: false })).toBe("Draft saved");
    expect(tasksModule.summarizeProgress({ draft: "", handedIn: true }, task)).toEqual({
      label: "Handed in",
      percent: 100,
    });
  });

  it("are set by teachers only", () => {
    expect(tasksModule.forTeachers).toBe(true);
  });
});

describe("tasks: due dates", () => {
  // 29 Nov 2026, 11:00 in Bratislava (UTC+1)
  const now = new Date("2026-11-29T10:00:00Z");

  it("are late only once the due day is over, at local midnight", () => {
    expect(isLate(null, now)).toBe(false);
    expect(isLate("2026-11-29", now)).toBe(false);
    expect(isLate("2026-11-28", now)).toBe(true);
    // 00:30 on 30 Nov in Bratislava is still 29 Nov in UTC
    expect(isLate("2026-11-29", new Date("2026-11-29T23:30:00Z"))).toBe(true);
  });

  it("read as days from today", () => {
    expect(daysUntil("2026-12-04", now)).toBe(5);
    expect(dueLabel("2026-11-29", now)).toBe("Due today");
    expect(dueLabel("2026-11-30", now)).toBe("Due tomorrow");
    expect(dueLabel("2026-12-04", now)).toBe("Due in 5 days");
    expect(dueLabel("2026-11-28", now)).toBe("Overdue by 1 day");
    expect(dueLabel("2026-11-26", now)).toBe("Overdue by 3 days");
    expect(formatDueDate("2026-12-05")).toBe("5 Dec 2026");
  });
});

describe("tasks: generation", () => {
  it("scales any rubric to exactly 100 points, at least one per criterion", () => {
    const points = (values: number[]) =>
      normalizeRubric(values.map((p, i) => ({ criterion: `c${i}`, description: "d", points: p }))).map(
        (c) => c.points,
      );
    expect(points([40, 40, 20])).toEqual([40, 40, 20]);
    expect(points([10, 10, 10])).toEqual([34, 33, 33]);
    expect(points([1, 100, 100])).toEqual([1, 50, 49]);
    for (const values of [[3, 7], [99, 99, 99, 1], [5, 5, 5, 5, 5, 5]]) {
      const scaled = points(values);
      expect(scaled.reduce((a, b) => a + b, 0)).toBe(100);
      expect(Math.min(...scaled)).toBeGreaterThanOrEqual(1);
    }
  });

  it("drafts a task from the material, keeping the teacher's settings", async () => {
    const chunk = { id: "chunk-1", documentTitle: "Cells", content: "Osmosis is..." };
    const ctx = {
      documents: async () => [{ id: "doc-1", title: "Cells", summary: "" }],
      search: vi.fn(async () => [chunk]),
      sample: vi.fn(async () => [chunk]),
      ai: { structured: async (o: { mock: () => unknown }) => o.mock() },
    } as unknown as GenerateContext;

    const payload = await generateTask(
      ctx,
      tasksModule.configSchema.parse({
        brief: "Write five everyday examples of osmosis",
        dueDate: "2026-12-05",
        aiFeedback: false,
      }),
    );
    expect(payload.instructions).toContain("five everyday examples of osmosis");
    expect(payload.dueDate).toBe("2026-12-05");
    expect(payload.aiFeedback).toBe(false);
    expect(payload.rubric.reduce((sum, c) => sum + c.points, 0)).toBe(100);
    expect(payload.sourceChunkIds).toEqual(["chunk-1"]);
    // a brief names the topic, so the material is searched for it
    expect(ctx.search).toHaveBeenCalledWith("Write five everyday examples of osmosis", 12);
  });
});
