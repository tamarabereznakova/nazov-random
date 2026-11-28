"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCourseAccess } from "@/lib/auth/guards";
import { answerQuestion } from "@/lib/questions";

export interface AnswerState {
  error?: string;
  ok?: boolean;
}

const answerSchema = z.object({
  answer: z
    .string()
    .trim()
    .min(1, "Write an answer first.")
    .max(4000, "Please keep the answer under 4000 characters."),
});

/**
 * A teacher's reply to a student's question. Works for escalated questions
 * and for any other one too — a teacher who spots a weak AI answer can add
 * their own. The student sees it in their Ask conversation.
 */
export async function answerQuestionAction(
  courseId: string,
  questionId: string,
  _prev: AnswerState,
  formData: FormData,
): Promise<AnswerState> {
  const { user } = await requireCourseAccess(courseId, "teach");

  const parsed = answerSchema.safeParse({ answer: formData.get("answer") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const saved = await answerQuestion({
    courseId,
    questionId,
    teacherId: user.id,
    answer: parsed.data.answer,
  });
  if (!saved) return { error: "That question no longer exists." };

  revalidatePath(`/courses/${courseId}/questions`);
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}
