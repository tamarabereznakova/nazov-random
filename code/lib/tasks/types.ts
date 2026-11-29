import { z } from "zod";

/**
 * Shapes for task submissions that are safe to import from client
 * components: zod and plain types only, no Prisma.
 */

/** Most hand-ins per learner per task: each one can ask the AI for feedback. */
export const MAX_TASK_ATTEMPTS = 5;

/** Longest answer a learner can hand in, in characters. */
export const MAX_ANSWER_LENGTH = 20_000;

/** The AI's first look at a hand-in. Advice, not a grade. */
export const aiReviewSchema = z.object({
  summary: z.string(),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  /** What the rubric would give, 0–100: a starting point for the teacher. */
  suggestedScore: z.number().int().min(0).max(100),
});
export type AiReview = z.infer<typeof aiReviewSchema>;

/** One submission as its learner sees it, or with `learner`, as a teacher does. */
export interface SubmissionView {
  id: string;
  /** Who handed it in. Only in a teacher's list. */
  learner?: { name: string };
  text: string;
  attempts: number;
  /** Hand-ins left; 0 once graded, because a graded answer is final. */
  attemptsLeft: number;
  late: boolean;
  /** ISO timestamps: these cross the server/client boundary. */
  submittedAt: string;
  aiReview: AiReview | null;
  /** 0–100, null until a teacher grades it. */
  grade: number | null;
  feedback: string | null;
  gradedAt: string | null;
}

/** Why a learner cannot hand in (again), or null when they can. */
export function handInRefusal(existing: SubmissionView | null): string | null {
  if (!existing) return null;
  if (existing.grade !== null) {
    return "Your teacher has already graded this task, so it can no longer be changed.";
  }
  if (existing.attemptsLeft <= 0) {
    return `You have handed this in ${MAX_TASK_ATTEMPTS} times, the most allowed.`;
  }
  return null;
}

/**
 * The slice of task submissions a module's action may use, already scoped to
 * one task and one learner — a module is never given the means to touch
 * anyone else's work. The course's teachers also see and grade everyone's.
 */
export interface TaskSubmissions {
  /** The learner's own submission on this task, or null. */
  mine(): Promise<SubmissionView | null>;
  /** Hands in the learner's answer, or replaces it until it is graded. Write actions only. */
  submit(answer: {
    text: string;
    late: boolean;
    aiReview: AiReview | null;
  }): Promise<SubmissionView>;
  /** Every learner's submission on this task, oldest first. Teachers only. */
  all(): Promise<SubmissionView[]>;
  /** Grades one submission on this task. Teachers only, in write actions. */
  grade(mark: { submissionId: string; grade: number; feedback: string }): Promise<SubmissionView>;
}
