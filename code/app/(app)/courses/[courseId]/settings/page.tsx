import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { Card, PageHeader } from "@/components/ui";
import { CourseForm } from "../../course-form";
import { DeleteCourseButton } from "./delete-course-button";

export default async function CourseSettingsPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  try {
    await requireCourseAccess(courseId, "teach");
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const course = await prisma.course.findUnique({ where: { id: courseId } });
  if (!course) notFound();

  return (
    <div className="max-w-xl">
      <Link
        href={`/courses/${courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" /> {course.title}
      </Link>

      <PageHeader title="Course settings" />

      <CourseForm
        mode="edit"
        courseId={courseId}
        initial={{
          title: course.title,
          description: course.description,
          isPublished: course.isPublished,
        }}
      />

      <Card className="mt-8 border-red-200 dark:border-red-900/60">
        <h3 className="font-medium">Delete this course</h3>
        <p className="mt-1 mb-4 text-sm text-neutral-500">
          Removes the course, its uploaded files, everything indexed from them, all
          modules and all student progress. This cannot be undone.
        </p>
        <DeleteCourseButton courseId={courseId} title={course.title} />
      </Card>
    </div>
  );
}
