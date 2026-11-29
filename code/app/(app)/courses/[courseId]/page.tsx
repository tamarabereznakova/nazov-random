import Link from "next/link";
import { notFound } from "next/navigation";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getCourseDocuments } from "@/lib/knowledge";
import { getCourseGamification } from "@/lib/gamification/service";
import { countWaitingQuestions } from "@/lib/questions";
import { MessageCircleQuestion, TrendingDown, Trophy } from "lucide-react";
import { getModule, listModules } from "@/lib/modules/registry";
import { visibleModulesWhere } from "@/lib/modules/policy";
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
      _count: { select: { enrollments: true } },
    },
  });
  if (!course) notFound();

  // Names and emails of everyone enrolled go to teachers only. Students are
  // shown a head-count, so the data never leaves the database for them.
  const members = canTeach
    ? await prisma.enrollment.findMany({
        where: { courseId },
        include: { user: { select: { id: true, name: true, email: true, role: true } } },
        orderBy: { createdAt: "asc" },
      })
    : [];

  // IMPORTANT: this list is per-viewer. The page is rendered dynamically on
  // every request because it reads the session; never wrap this query in
  // unstable_cache / "use cache" and never add `export const revalidate`, or
  // one student's private modules could be served to another.
  const modules = await prisma.moduleInstance.findMany({
    where: { courseId, ...visibleModulesWhere({ viewerId: user.id, viewerCanTeach: canTeach }) },
    orderBy: { createdAt: "desc" },
    include: {
      progress: { where: { userId: user.id }, select: { score: true } },
      createdBy: { select: { id: true, name: true, email: true } },
    },
  });

  // Teachers also see how learners are doing. One query, scoped to this
  // course's modules, and only run for people allowed to see it.
  const allProgress = canTeach
    ? await prisma.moduleProgress.findMany({
        where: { moduleInstance: { courseId } },
        select: { moduleInstanceId: true, userId: true, score: true },
      })
    : [];

  const [documents, gamification, waitingQuestions] = await Promise.all([
    getCourseDocuments(courseId),
    getCourseGamification(courseId),
    canTeach ? countWaitingQuestions(courseId) : Promise.resolve(0),
  ]);

  // Only students are learners. A teacher clicking through their own deck to
  // check it is not "a learner who started" it.
  const learnerIds = new Set(
    members
      .filter(
        (m) => m.role === "STUDENT" && m.userId !== course.ownerId && m.user.role !== "ADMIN",
      )
      .map((m) => m.userId),
  );

  const shared = modules.filter((m) => m.visibility === "SHARED");
  const myPrivate = modules.filter(
    (m) => m.visibility === "PRIVATE" && m.createdById === user.id,
  );
  // can only be non-empty for teachers/admins: visibleModulesWhere already
  // removed these rows from everyone else's query
  const studentsPrivate = modules.filter(
    (m) => m.visibility === "PRIVATE" && m.createdById !== user.id,
  );

  return (
    <>
      <PageHeader
        title={course.title}
        description={course.description ?? undefined}
        action={
          <div className="flex flex-wrap justify-end gap-2">
            {(canTeach || gamification.leaderboardEnabled) && (
              <ButtonLink variant="secondary" href={`/courses/${courseId}/leaderboard`}>
                <Trophy className="h-4 w-4" /> Leaderboard
              </ButtonLink>
            )}
            {canTeach && (
              <ButtonLink variant="secondary" href={`/courses/${courseId}/questions`}>
                <MessageCircleQuestion className="h-4 w-4" /> Questions
                {waitingQuestions > 0 && <Badge tone="amber">{waitingQuestions} waiting</Badge>}
              </ButtonLink>
            )}
            {canTeach && (
              <ButtonLink variant="secondary" href={`/courses/${courseId}/insights`}>
                <TrendingDown className="h-4 w-4" /> Where the class gets stuck
              </ButtonLink>
            )}
            {canTeach && (
              <ButtonLink variant="secondary" href={`/courses/${courseId}/settings`}>
                Settings
              </ButtonLink>
            )}
          </div>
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
          {/* learning modules — three groups so ownership is visible, not implied */}
          <ModuleGroup
            title="My material"
            hint="Only you can see these."
            emptyText={
              canTeach
                ? undefined
                : "Create a flashcard deck or quiz from the course material below. Nobody else will see it."
            }
            items={myPrivate}
            canTeach={canTeach}
            allProgress={allProgress}
            learnerIds={learnerIds}
          />

          <ModuleGroup
            title="Class material"
            hint="Shared with everyone in the course."
            emptyText="Nothing has been shared with the class yet."
            items={shared}
            canTeach={canTeach}
            allProgress={allProgress}
            learnerIds={learnerIds}
          />

          {canTeach && (
            <ModuleGroup
              title="Students' material"
              hint="Private to each student. You can open it read-only."
              emptyText="No student has created any material yet."
              items={studentsPrivate}
              canTeach={canTeach}
              allProgress={allProgress}
              learnerIds={learnerIds}
              showOwner
            />
          )}

          {/* every member can create; what they create is private to students and
              shared when a teacher makes it */}
          <CreateModulePanel
            courseId={courseId}
            canTeach={canTeach}
            documents={documents.map((d) => ({
              id: d.id,
              title: d.title,
              chunkCount: d._count.chunks,
            }))}
            // personal modules (weak spots) are built from the creator's own
            // data, so teachers cannot make a class copy of them; tasks are
            // set by teachers, so students are not offered them
            modules={listModules()
              .filter((m) => (canTeach ? !m.personal : !m.forTeachers))
              .map((m) => ({
                key: m.key,
                name: m.name,
                description: m.description,
                configFields: m.configFields,
              }))}
          />

          {/* knowledge base */}
          <section>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-medium">{canTeach ? "Knowledge base" : "Course material"}</h2>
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
                        {canTeach ? (
                          <p className="mt-2 text-xs text-neutral-500">
                            {doc._count.chunks} chunks · {doc._count.concepts} concepts ·
                            from {doc.sourceFile.originalName} · model {doc.model}
                          </p>
                        ) : (
                          <p className="mt-2 text-xs text-neutral-600">
                            {doc._count.concepts} concepts to learn
                          </p>
                        )}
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
                members={members.map((e) => ({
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
                  {course._count.enrollments} people enrolled.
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

type ModuleRow = Awaited<
  ReturnType<typeof prisma.moduleInstance.findMany<{
    include: {
      progress: { select: { score: true } };
      createdBy: { select: { id: true; name: true; email: true } };
    };
  }>>
>[number];

function ModuleGroup({
  title,
  hint,
  emptyText,
  items,
  canTeach,
  allProgress,
  showOwner,
  learnerIds,
}: {
  title: string;
  hint: string;
  emptyText?: string;
  items: ModuleRow[];
  canTeach: boolean;
  allProgress: { moduleInstanceId: string; userId: string; score: number | null }[];
  showOwner?: boolean;
  /** Students of the course: only their progress counts as "learners started". */
  learnerIds: ReadonlySet<string>;
}) {
  // a group with nothing to show and nothing useful to say stays out of the way
  if (items.length === 0 && !emptyText) return null;

  return (
    <section>
      <div className="mb-4">
        <h2 className="text-lg font-medium">{title}</h2>
        <p className="text-xs text-neutral-500">{hint}</p>
      </div>

      {items.length === 0 ? (
        <EmptyState title={`No ${title.toLowerCase()} yet`} description={emptyText} />
      ) : (
        <div className="space-y-3">
          {items.map((instance) => {
            const registered = (() => {
              try {
                return getModule(instance.moduleType);
              } catch {
                return null;
              }
            })();

            const ownerName = instance.createdBy.name ?? instance.createdBy.email;
            const rows = allProgress.filter((r) => r.moduleInstanceId === instance.id);
            // a student's private module shows its owner's score; anything else
            // shows the viewer's own
            const score = showOwner
              ? rows.find((r) => r.userId === instance.createdById)?.score
              : instance.progress[0]?.score;

            return (
              <Link key={instance.id} href={`/modules/${instance.id}`} className="block">
                <Card className="transition hover:border-neutral-400 dark:hover:border-neutral-600">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium">{instance.title}</h3>
                        <Badge>{registered?.name ?? instance.moduleType}</Badge>
                        {instance.status === "FAILED" && <Badge tone="red">failed</Badge>}
                      </div>
                      <p className="mt-1 text-xs text-neutral-500">
                        {showOwner && `${ownerName} · `}
                        {instance.sourceDocumentIds.length} source document(s) · created{" "}
                        {formatDate(instance.createdAt)}
                        {canTeach &&
                          instance.visibility === "SHARED" &&
                          ` · ${rows.filter((r) => learnerIds.has(r.userId)).length} learner(s) started`}
                      </p>
                    </div>
                    {score != null && (
                      <Badge tone={score >= 80 ? "green" : "neutral"}>
                        {Math.round(score)}%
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
  );
}
