"use client";

import { useActionState, useTransition } from "react";
import { UserPlus, X } from "lucide-react";
import { Badge, Button, Card, ErrorText, Input, Select } from "@/components/ui";
import {
  enrollUserAction,
  removeEnrollmentAction,
  type FormState,
} from "../actions";

export function EnrollmentPanel({
  courseId,
  ownerId,
  members,
}: {
  courseId: string;
  ownerId: string;
  members: {
    userId: string;
    name: string | null;
    email: string;
    courseRole: string;
    platformRole: string;
  }[];
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    enrollUserAction.bind(null, courseId),
    {},
  );
  const [, startTransition] = useTransition();

  return (
    <div className="space-y-4">
      <Card>
        <form action={formAction} className="space-y-3">
          <Input name="email" type="email" required placeholder="student@example.com" />
          <Select name="role" defaultValue="STUDENT">
            <option value="STUDENT">Enrol as student</option>
            <option value="TEACHER">Enrol as co-teacher</option>
          </Select>
          <ErrorText>{state.error}</ErrorText>
          {state.ok && <p className="text-sm text-emerald-600">Enrolled.</p>}
          <Button type="submit" disabled={pending} className="w-full">
            <UserPlus className="h-4 w-4" />
            {pending ? "Enrolling…" : "Enrol"}
          </Button>
        </form>
      </Card>

      <div className="space-y-2">
        {members.map((m) => (
          <div
            key={m.userId}
            className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{m.name ?? m.email}</p>
              <p className="truncate text-xs text-neutral-500">{m.email}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge tone={m.courseRole === "TEACHER" ? "blue" : "neutral"}>
                {m.courseRole.toLowerCase()}
              </Badge>
              {m.userId !== ownerId && (
                <button
                  onClick={() => {
                    if (!confirm(`Remove ${m.email} from this course?`)) return;
                    startTransition(() => removeEnrollmentAction(courseId, m.userId));
                  }}
                  className="text-neutral-400 hover:text-red-600"
                  aria-label={`Remove ${m.email}`}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
