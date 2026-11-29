import { z } from "zod";
import { MAX_ANSWER_LENGTH, type SubmissionView } from "@/lib/tasks/types";

export const tasksConfigSchema = z.object({
  /** What the teacher wants students to do; the AI turns it into a full task. */
  brief: z.string().trim().max(600).optional(),
  /** What the rubric should weigh. */
  criteria: z.string().trim().max(600).optional(),
  dueDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the due date from the calendar.")
    .optional(),
  /** Learners get an AI first look at what they hand in. */
  aiFeedback: z.boolean().default(true),
});

export const rubricCriterionSchema = z.object({
  criterion: z.string().min(1).describe("Short name of what is assessed"),
  description: z.string().min(1).describe("What a full-marks answer does for this criterion"),
  points: z.number().int().min(1).max(100).describe("Points; all criteria add up to 100"),
});

export const tasksPayloadSchema = z.object({
  title: z.string().min(1),
  /** Plain text; paragraphs separated by blank lines. */
  instructions: z.string().min(1),
  /** What the learner hands in, as checklist items. */
  deliverables: z.array(z.string().min(1)).default([]),
  /** Criteria whose points add up to 100, so a grade is out of 100. */
  rubric: z.array(rubricCriterionSchema).min(1),
  /** "YYYY-MM-DD", due at the end of that day in the app's time zone. */
  dueDate: z.string().nullable().default(null),
  aiFeedback: z.boolean().default(true),
  // shared convention: every payload records where its content came from
  sourceChunkIds: z.array(z.string()).default([]),
});

// strict: unknown keys mean the client sent something this module did not
// write, so reject it. Grades are never here — they live in TaskSubmission,
// which only the server writes.
export const tasksProgressSchema = z
  .object({
    /** The answer being written, saved as the learner types. */
    draft: z.string().max(MAX_ANSWER_LENGTH).default(""),
    /** Set once handed in, for the progress shown on the course page. */
    handedIn: z.boolean().default(false),
  })
  .strict();

export const submitInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Write your answer before handing it in.")
    .max(MAX_ANSWER_LENGTH, `An answer can be at most ${MAX_ANSWER_LENGTH} characters.`),
});

export const gradeInputSchema = z.object({
  submissionId: z.string().min(1),
  grade: z.coerce
    .number()
    .int("A grade is a whole number.")
    .min(0, "A grade is from 0 to 100.")
    .max(100, "A grade is from 0 to 100."),
  feedback: z.string().trim().max(5000, "Feedback can be at most 5000 characters.").default(""),
});

/** What the page loads first: the learner's own hand-in, or the class list. */
export type TasksInitialData =
  | { view: "learner"; mine: SubmissionView | null }
  | { view: "teacher"; submissions: SubmissionView[] };

export type TasksConfig = z.infer<typeof tasksConfigSchema>;
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;
export type TasksPayload = z.infer<typeof tasksPayloadSchema>;
export type TasksProgress = z.infer<typeof tasksProgressSchema>;
