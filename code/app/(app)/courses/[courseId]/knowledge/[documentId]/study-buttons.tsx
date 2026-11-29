"use client";

import { useActionState } from "react";
import { Layers, Lightbulb, ListChecks, Loader2, MessageCircleQuestion } from "lucide-react";
import { createModuleAction, type ModuleFormState } from "@/app/(app)/modules/actions";

const OPTIONS = [
  { key: "explainer", label: "Explain it to me", icon: Lightbulb, config: {} },
  { key: "flashcards", label: "Flashcards", icon: Layers, config: {} },
  { key: "quiz", label: "Quiz me", icon: ListChecks, config: {} },
  {
    key: "ask",
    label: "Ask the tutor",
    icon: MessageCircleQuestion,
    // the tutor guides with hints rather than handing out answers
    config: { answerStyle: "socratic" },
  },
] as const;

/**
 * One click from a document to studying it: each button creates the
 * student's own module from this document and opens it. The same server
 * action as the course page's form, so the same rules apply.
 */
export function StudyButtons({
  courseId,
  documentId,
  documentTitle,
}: {
  courseId: string;
  documentId: string;
  documentTitle: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {OPTIONS.map((option) => (
        <StudyButton
          key={option.key}
          courseId={courseId}
          documentId={documentId}
          title={`${option.label}: ${documentTitle}`}
          option={option}
        />
      ))}
    </div>
  );
}

function StudyButton({
  courseId,
  documentId,
  title,
  option,
}: {
  courseId: string;
  documentId: string;
  title: string;
  option: (typeof OPTIONS)[number];
}) {
  const [state, formAction, pending] = useActionState<ModuleFormState, FormData>(
    createModuleAction.bind(null, courseId),
    {},
  );
  const Icon = option.icon;
  return (
    <form action={formAction}>
      <input type="hidden" name="moduleType" value={option.key} />
      <input type="hidden" name="title" value={title.slice(0, 200)} />
      <input type="hidden" name="documentIds" value={documentId} />
      {Object.entries(option.config).map(([name, value]) => (
        <input key={name} type="hidden" name={`config.${name}`} value={value} />
      ))}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
        {pending ? "Preparing…" : option.label}
      </button>
      {state.error && <p className="mt-1 max-w-xs text-xs text-red-700">{state.error}</p>}
    </form>
  );
}
