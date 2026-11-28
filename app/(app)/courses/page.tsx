import Link from "next/link";
import { Role } from "@prisma/client";
import { requireUser } from "@/lib/auth/guards";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { listVisibleCourses } from "./actions";

export default async function CoursesPage() {
  const user = await requireUser({ redirectTo: "/sign-in" });
  const courses = await listVisibleCourses();

  return (
    <>
      <PageHeader
        title="Courses"
        description={
          user.role === Role.STUDENT
            ? "Courses you are enrolled in."
            : "Courses you own or teach."
        }
        action={
          user.role !== Role.STUDENT ? (
            <ButtonLink href="/courses/new">New course</ButtonLink>
          ) : undefined
        }
      />

      {courses.length === 0 ? (
        <EmptyState
          title="No courses"
          description={
            user.role === Role.STUDENT
              ? "A teacher needs to enrol you before courses appear here."
              : "Create your first course to upload material."
          }
          action={
            user.role !== Role.STUDENT ? (
              <ButtonLink href="/courses/new">New course</ButtonLink>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {courses.map((course) => (
            <Link key={course.id} href={`/courses/${course.id}`} className="block">
              <Card className="transition hover:border-neutral-400 dark:hover:border-neutral-600">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-medium">{course.title}</h3>
                      {course.isPublished ? (
                        <Badge tone="green">published</Badge>
                      ) : (
                        <Badge tone="amber">draft</Badge>
                      )}
                    </div>
                    {course.description && (
                      <p className="mt-1 text-sm text-neutral-500">{course.description}</p>
                    )}
                    <p className="mt-3 text-xs text-neutral-500">
                      {course.owner.name ?? course.owner.email} ·{" "}
                      {course._count.sourceFiles} files ·{" "}
                      {course._count.moduleInstances} modules ·{" "}
                      {course._count.enrollments} enrolled
                    </p>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
