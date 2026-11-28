"use client";

import { useActionState } from "react";
import { Send } from "lucide-react";
import { Button, ErrorText, Textarea } from "@/components/ui";
import { answerQuestionAction, type AnswerState } from "./actions";

/** The teacher's reply box under one question. */
export function AnswerForm({
  courseId,
  questionId,
  initialAnswer,
}: {
  courseId: string;
  questionId: string;
  initialAnswer?: string | null;
}) {
  const [state, formAction, pending] = useActionState<AnswerState, FormData>(
    answerQuestionAction.bind(null, courseId, questionId),
    {},
  );

  return (
    <form action={formAction} className="space-y-2">
      <label htmlFor={`answer-${questionId}`} className="sr-only">
        Your answer
      </label>
      <Textarea
        id={`answer-${questionId}`}
        name="answer"
        rows={3}
        required
        defaultValue={initialAnswer ?? ""}
        placeholder="Write your answer — the student will see it in their Ask conversation."
      />
      <ErrorText>{state.error}</ErrorText>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          <Send className="h-4 w-4" />
          {pending ? "Sending…" : initialAnswer ? "Update answer" : "Send answer"}
        </Button>
        {state.ok && (
          <span className="text-sm text-emerald-700 dark:text-emerald-300">
            Sent. The student will see it next time they open Ask.
          </span>
        )}
      </div>
    </form>
  );
}
