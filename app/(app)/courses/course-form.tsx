"use client";

import { useActionState } from "react";
import { Button, Card, ErrorText, Input, Label, Textarea } from "@/components/ui";
import {
  createCourseAction,
  updateCourseAction,
  type FormState,
} from "./actions";

export function CourseForm({
  mode,
  courseId,
  initial,
}: {
  mode: "create" | "edit";
  courseId?: string;
  initial?: { title: string; description: string | null; isPublished: boolean };
}) {
  const action =
    mode === "create"
      ? createCourseAction
      : updateCourseAction.bind(null, courseId!);

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    action,
    {},
  );

  return (
    <Card>
      <form action={formAction} className="space-y-4">
        <div>
          <Label htmlFor="title">Title</Label>
          <Input
            id="title"
            name="title"
            required
            defaultValue={initial?.title}
            placeholder="Introduction to Biology"
          />
        </div>
        <div>
          <Label htmlFor="description">Description</Label>
          <Textarea
            id="description"
            name="description"
            rows={3}
            defaultValue={initial?.description ?? ""}
            placeholder="What this course covers"
          />
        </div>

        {mode === "edit" && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="isPublished"
              defaultChecked={initial?.isPublished}
              className="h-4 w-4"
            />
            Visible to enrolled students
          </label>
        )}

        <ErrorText>{state.error}</ErrorText>
        {state.ok && <p className="text-sm text-emerald-600">Saved.</p>}

        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : mode === "create" ? "Create course" : "Save changes"}
        </Button>
      </form>
    </Card>
  );
}
