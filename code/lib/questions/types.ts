import { z } from "zod";

/**
 * Shapes for the question inbox that are safe to import from client
 * components: zod and plain types only, no Prisma.
 */

/** Where an answer came from. The passage is copied, not referenced, so a
 *  re-processed document never breaks an answer given earlier. */
export const citationSchema = z.object({
  chunkId: z.string(),
  documentTitle: z.string(),
  headingPath: z.array(z.string()),
  excerpt: z.string(),
});
export type Citation = z.infer<typeof citationSchema>;

export type QuestionStatus = "AI_ANSWERED" | "ESCALATED" | "TEACHER_ANSWERED";

/** One question as the learner (or a teacher reading along) sees it. */
export const threadItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  aiAnswer: z.string(),
  citations: z.array(citationSchema),
  answerable: z.boolean(),
  status: z.enum(["AI_ANSWERED", "ESCALATED", "TEACHER_ANSWERED"]),
  teacherAnswer: z.string().nullable(),
  /** Socratic tutoring: 1-3 on the hint ladder, null for a plain answer. */
  hintLevel: z.number().int().min(1).max(3).nullable().default(null),
  /** What the student was stuck on, as the tutor named it. */
  concept: z.string().nullable().default(null),
  /** ISO timestamps — these cross the server/client boundary. */
  createdAt: z.string(),
  answeredAt: z.string().nullable(),
});
export type ThreadItem = z.infer<typeof threadItemSchema>;

/**
 * The slice of the inbox a module's action may use, already scoped to one
 * learner and one module — a module cannot read or write anyone else's
 * questions because it is never given the means to.
 */
export interface QuestionInbox {
  /** The learner's questions on this module, oldest first. */
  thread(): Promise<ThreadItem[]>;
  /** How many questions the learner asked on this module today. */
  countToday(): Promise<number>;
  /** Stores a new question and its AI answer. Write actions only. */
  record(question: {
    text: string;
    aiAnswer: string;
    citations: Citation[];
    answerable: boolean;
    /** Set for a Socratic hint: where it sits on the ladder, and on what. */
    hintLevel?: number | null;
    concept?: string | null;
  }): Promise<ThreadItem>;
  /** Sends one of the learner's own questions to the teacher. Write actions only. */
  escalate(questionId: string): Promise<ThreadItem>;
}
