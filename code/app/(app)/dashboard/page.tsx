import Link from "next/link";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/guards";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { ai } from "@/lib/ai/client";
import { visibleModulesWhere } from "@/lib/modules/policy";
import { LearnerProgress } from "./learner-progress";

export default async function DashboardPage() {
  const user = await requireUser({ redirectTo: "/sign-in" });

  const mocked = await ai.isMocked();

  // Counts must follow the same visibility rule as the lists they summarise,
  // or "N modules" on a course card would reveal how much private material
  // other students have made. Admins see everything; for anyone else this is
  // shared material plus their own, so a course owner's card can read lower
  // than the course page, which also lists their students' material.
  const visibleToMe = visibleModulesWhere({
    viewerId: user.id,
    viewerCanTeach: user.role === Role.ADMIN,
  });

  const [courses, moduleCount, progress] = await Promise.all([
    prisma.course.findMany({
      where:
        user.role === Role.ADMIN
          ? {}
          : {
              OR: [
                { ownerId: user.id },
                { enrollments: { some: { userId: user.id } } },
              ],
            },
      orderBy: { updatedAt: "desc" },
      take: 6,
      include: {
        _count: {
          select: {
            sourceFiles: true,
            moduleInstances: { where: visibleToMe },
            enrollments: true,
          },
        },
      },
    }),
    prisma.moduleInstance.count({
      where:
        user.role === Role.ADMIN
          ? {}
          : {
              course: { enrollments: { some: { userId: user.id } } },
              ...visibleToMe,
            },
    }),
    prisma.moduleProgress.count({ where: { userId: user.id } }),
  ]);

  return (
    <>
      <PageHeader
        title={`Welcome${user.name ? `, ${user.name.split(" ")[0]}` : ""}`}
        description="Your courses, material and learning modules."
        action={
          user.role !== Role.STUDENT ? (
            <ButtonLink href="/courses/new">New course</ButtonLink>
          ) : undefined
        }
      />

      {mocked && (
        <Card className="mb-6 border-amber-300 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30">
          <p className="text-sm text-amber-900 dark:text-amber-200">
            <strong>Mock AI mode.</strong> No API key is configured, or mock mode is
            switched on, so generated content comes from offline fixtures. An admin can
            set the provider under Administration.
          </p>
        </Card>
      )}

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-neutral-500">Courses</p>
          <p className="mt-1 text-2xl font-semibold">{courses.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-neutral-500">Modules available</p>
          <p className="mt-1 text-2xl font-semibold">{moduleCount}</p>
        </Card>
        <Card>
          <p className="text-sm text-neutral-500">Modules started</p>
          <p className="mt-1 text-2xl font-semibold">{progress}</p>
        </Card>
      </div>

      {/* students only — renders nothing for teachers and admins */}
      <LearnerProgress userId={user.id} />

      <h2 className="mb-4 text-lg font-medium">Recent courses</h2>
      {courses.length === 0 ? (
        <EmptyState
          title="No courses yet"
          description={
            user.role === Role.STUDENT
              ? "You will see courses here once a teacher enrols you."
              : "Create a course to upload material and generate learning modules."
          }
          action={
            user.role !== Role.STUDENT ? (
              <ButtonLink href="/courses/new">New course</ButtonLink>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {courses.map((course) => (
            <Link key={course.id} href={`/courses/${course.id}`}>
              <Card className="h-full transition hover:border-neutral-400 dark:hover:border-neutral-600">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-medium">{course.title}</h3>
                  {course.ownerId === user.id && <Badge tone="blue">owner</Badge>}
                </div>
                {course.description && (
                  <p className="mt-1 line-clamp-2 text-sm text-neutral-500">
                    {course.description}
                  </p>
                )}
                <p className="mt-4 text-xs text-neutral-500">
                  {course._count.sourceFiles} files · {course._count.moduleInstances}{" "}
                  modules · {course._count.enrollments} enrolled
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
