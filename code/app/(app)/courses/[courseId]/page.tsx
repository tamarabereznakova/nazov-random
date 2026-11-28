import Link from "next/link";
import { notFound } from "next/navigation";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getCourseDocuments } from "@/lib/knowledge";
import { listModules } from "@/lib/modules/registry";
import { getModule } from "@/lib/modules/registry";
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  PageHeader,
} from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { SourceFilesPanel } from "./source-files-panel";
import { CreateModulePanel } from "./create-module-panel";
import { EnrollmentPanel } from "./enrollment-panel";

export default async function CoursePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  let access;
  try {
    access = await requireCourseAccess(courseId, "view");
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }
  const { user, canTeach } = access;

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: {
      owner: { select: { name: true, email: true } },
      sourceFiles: { orderBy: { createdAt: "desc" } },
      enrollments: {
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
        orderBy: { createdAt: "asc" },
      },
      moduleInstances: {
        orderBy: { createdAt: "desc" },
        include: {
          progress: { where: { userId: user.id } },
          _count: { select: { progress: true } },
        },
      },
    },
  });
  if (!course) notFound();

  const documents = await getCourseDocuments(courseId);

  return (
    <>
      <PageHeader
        title={course.title}
        description={course.description ?? undefined}
        action={
          canTeach ? (
            <div className="flex gap-2">
              <ButtonLink variant="secondary" href={`/courses/${courseId}/settings`}>
                Settings
              </ButtonLink>
            </div>
          ) : undefined
        }
      />

      <div className="mb-8 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
        <span>Owner: {course.owner.name ?? course.owner.email}</span>
        <span>·</span>
        {course.isPublished ? (
          <Badge tone="green">published</Badge>
        ) : (
          <Badge tone="amber">draft</Badge>
        )}
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          {/* learning modules */}
          <section>
            <h2 className="mb-4 text-lg font-medium">Learning modules</h2>
            {course.moduleInstances.length === 0 ? (
              <EmptyState
                title="No modules yet"
                description={
                  canTeach
                    ? "Generate a module from the indexed material."
                    : "Your teacher has not added any modules yet."
                }
              />
            ) : (
              <div className="space-y-3">
                {course.moduleInstances.map((instance) => {
                  const registered = (() => {
                    try {
                      return getModule(instance.moduleType);
                    } catch {
                      return null;
                    }
                  })();
                  const myProgress = instance.progress[0];
                  return (
                    <Link key={instance.id} href={`/modules/${instance.id}`} className="block">
                      <Card className="transition hover:border-neutral-400 dark:hover:border-neutral-600">
                        <div className="flex items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-medium">{instance.title}</h3>
                              <Badge>{registered?.name ?? instance.moduleType}</Badge>
                              {instance.status === "FAILED" && (
                                <Badge tone="red">failed</Badge>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-neutral-500">
                              {instance.sourceDocumentIds.length} source document(s) ·
                              created {formatDate(instance.createdAt)}
                              {canTeach && ` · ${instance._count.progress} learner(s) started`}
                            </p>
                          </div>
                          {myProgress?.score != null && (
                            <Badge tone={myProgress.score >= 80 ? "green" : "neutral"}>
                              {Math.round(myProgress.score)}%
                            </Badge>
                          )}
                        </div>
                      </Card>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          {canTeach && (
            <CreateModulePanel
              courseId={courseId}
              documents={documents.map((d) => ({
                id: d.id,
                title: d.title,
                chunkCount: d._count.chunks,
              }))}
              modules={listModules().map((m) => ({
                key: m.key,
                name: m.name,
                description: m.description,
                configFields: m.configFields,
              }))}
            />
          )}

          {/* knowledge base */}
          <section>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-medium">Knowledge base</h2>
              {documents.length > 0 && (
                <Link
                  href={`/courses/${courseId}/knowledge`}
                  className="text-sm text-neutral-500 underline hover:text-neutral-900 dark:hover:text-neutral-100"
                >
                  Browse & search
                </Link>
              )}
            </div>
            {documents.length === 0 ? (
              <EmptyState
                title="Nothing indexed yet"
                description={
                  canTeach
                    ? "Upload material, then run Process to build the knowledge base."
                    : "The course material has not been processed yet."
                }
              />
            ) : (
              <div className="space-y-3">
                {documents.map((doc) => (
                  <Card key={doc.id}>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-medium">{doc.title}</h3>
                        <p className="mt-1 line-clamp-2 text-sm text-neutral-500">
                          {doc.summary}
                        </p>
                        <p className="mt-2 text-xs text-neutral-500">
                          {doc._count.chunks} chunks · {doc._count.concepts} concepts ·
                          from {doc.sourceFile.originalName} · model {doc.model}
                        </p>
                      </div>
                      <Link
                        href={`/courses/${courseId}/knowledge/${doc.id}`}
                        className="shrink-0 text-sm underline"
                      >
                        Open
                      </Link>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* sidebar */}
        <div className="space-y-8">
          <SourceFilesPanel
            courseId={courseId}
            canTeach={canTeach}
            files={course.sourceFiles.map((f) => ({
              id: f.id,
              originalName: f.originalName,
              sizeBytes: f.sizeBytes,
              status: f.status,
              error: f.error,
              createdAt: f.createdAt.toISOString(),
            }))}
          />

          <section>
            <h2 className="mb-4 text-lg font-medium">People</h2>
            {canTeach ? (
              <EnrollmentPanel
                courseId={courseId}
                ownerId={course.ownerId}
                members={course.enrollments.map((e) => ({
                  userId: e.user.id,
                  name: e.user.name,
                  email: e.user.email,
                  courseRole: e.role,
                  platformRole: e.user.role,
                }))}
              />
            ) : (
              <Card>
                <p className="text-sm text-neutral-500">
                  {course.enrollments.length} people enrolled.
                </p>
              </Card>
            )}
          </section>

          {user.role === Role.ADMIN && (
            <Card className="text-xs text-neutral-500">
              Viewing as admin — access checks are bypassed for your role.
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
