import { actionsFor, defineModule, ModuleActionError } from "@/lib/modules/types";
import { handInRefusal, type AiReview } from "@/lib/tasks/types";
import { isLate } from "./due";
import { generateTask } from "./generate";
import { TasksRenderer } from "./Renderer";
import { reviewSubmission } from "./review";
import {
  gradeInputSchema,
  submitInputSchema,
  tasksConfigSchema,
  tasksPayloadSchema,
  tasksProgressSchema,
  type TasksConfig,
  type TasksInitialData,
  type TasksPayload,
  type TasksProgress,
} from "./schema";

const action = actionsFor<TasksConfig, TasksPayload>();

/**
 * Tasks: an assignment the teacher sets for the class.
 *
 * The AI drafts the instructions and a rubric from the material; students
 * write their answer (saved as a draft while they type), hand it in and get
 * an AI first look; the teacher grades every hand-in out of 100.
 *
 * Hand-ins and grades live in TaskSubmission, written only through
 * `ctx.tasks` on the server, never in the progress the browser saves — so a
 * student cannot grade themselves. A grade goes out as a learning event for
 * the student: XP and achievements, and Moodle's gradebook when it is on.
 */
export const tasksModule = defineModule<TasksConfig, TasksPayload, TasksProgress>({
  key: "tasks",
  name: "Task",
  description:
    "An assignment for the class: instructions and a rubric drafted from the material, answers handed in and graded, with an AI first look.",
  icon: "ClipboardCheck",
  forTeachers: true,

  configSchema: tasksConfigSchema,
  payloadSchema: tasksPayloadSchema,
  progressSchema: tasksProgressSchema,

  configFields: [
    {
      name: "brief",
      label: "What should students do? (optional)",
      type: "text",
      help: 'For example "Write five everyday examples of osmosis". Left empty, the AI picks a central topic.',
    },
    {
      name: "criteria",
      label: "What to grade on (optional)",
      type: "text",
      help: 'Shapes the rubric, e.g. "accuracy, own examples, clear structure".',
    },
    { name: "dueDate", label: "Due date (optional)", type: "date" },
    {
      name: "aiFeedback",
      label: "Give students an AI first look when they hand in",
      type: "checkbox",
      defaultValue: true,
    },
  ],

  initialProgress: { draft: "", handedIn: false },

  generate: generateTask,
  Renderer: TasksRenderer,

  summarizeProgress(progress) {
    if (progress.handedIn) return { label: "Handed in", percent: 100 };
    if (progress.draft.trim()) return { label: "Draft saved", percent: 0 };
    return { label: "Not started", percent: 0 };
  },

  async loadInitialData(ctx): Promise<TasksInitialData> {
    return ctx.viewerCanTeach
      ? { view: "teacher", submissions: await ctx.tasks.all() }
      : { view: "learner", mine: await ctx.tasks.mine() };
  },

  actions: {
    submit: action({
      access: "write",
      input: submitInputSchema,
      async run(ctx, { text }) {
        if (ctx.viewerCanTeach) {
          throw new ModuleActionError("Teachers grade tasks rather than hand them in.");
        }
        const task = ctx.payload;
        if (!task) throw new ModuleActionError("This task has no instructions yet.");

        // checked before the AI is asked, so a refused hand-in costs nothing
        const refusal = handInRefusal(await ctx.tasks.mine());
        if (refusal) throw new ModuleActionError(refusal);

        // A failed review must never cost the learner their hand-in.
        let aiReview: AiReview | null = null;
        if (task.aiFeedback) {
          try {
            aiReview = await reviewSubmission(ctx, task, text);
          } catch (err) {
            console.error("[tasks] AI review failed; handed in without it", err);
          }
        }

        const submission = await ctx.tasks.submit({
          text,
          late: isLate(task.dueDate, new Date()),
          aiReview,
        });
        // XP for handing in once per task: the key is once-only
        ctx.emit({ type: "task_submitted", key: "submitted" });
        return { submission };
      },
    }),

    grade: action({
      access: "write",
      input: gradeInputSchema,
      async run(ctx, mark) {
        if (!ctx.viewerCanTeach) {
          throw new ModuleActionError("Only the course's teachers can grade.");
        }
        return { submission: await ctx.tasks.grade(mark) };
      },
    }),
  },
});
