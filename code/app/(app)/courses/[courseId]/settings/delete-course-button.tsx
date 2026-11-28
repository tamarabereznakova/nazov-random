"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { deleteCourseAction } from "../../actions";

export function DeleteCourseButton({
  courseId,
  title,
}: {
  courseId: string;
  title: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="danger"
      disabled={pending}
      onClick={() => {
        const typed = prompt(
          `Type the course title to confirm deletion:\n${title}`,
        );
        if (typed !== title) return;
        startTransition(() => deleteCourseAction(courseId));
      }}
    >
      <Trash2 className="h-4 w-4" />
      {pending ? "Deleting…" : "Delete course"}
    </Button>
  );
}
