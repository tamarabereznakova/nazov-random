import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { requireCourseAccess } from "@/lib/auth/guards";
import { getModule, hasModule } from "@/lib/modules/registry";
import { getLatestContent, getProgress } from "@/lib/modules/service";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ModuleHost } from "./module-host";
import { TeacherControls } from "./teacher-controls";

/**
 * Generic host for every module type: loads the instance, its latest content
 * and the viewer's progress, then hands them to the module's own renderer.
 * Adding a module type requires no change to this file.
 */
export default async function ModulePage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}) {
  const { instanceId } = await params;

  const instance = await prisma.moduleInstance.findUnique({
    where: { id: instanceId },
    include: { course: { select: { id: true, title: true } } },
  });
  if (!instance) notFound();

  const { user, canTeach } = await requireCourseAccess(instance.courseId, "view");

  if (!hasModule(instance.moduleType)) {
    return (
      <EmptyState
        title="Unknown module type"
        description={`This instance was created with module type "${instance.moduleType}", which is no longer registered.`}
      />
    );
  }

  const learningModule = getModule(instance.moduleType);
  const [content, progressRow] = await Promise.all([
    getLatestContent(instance.id),
    getProgress(instance.id, user.id),
  ]);

  const payload = content ? learningModule.payloadSchema.safeParse(content.payload) : null;
  const progress = progressRow
    ? learningModule.progressSchema.safeParse(progressRow.state)
    : null;

  return (
    <>
      <Link
        href={`/courses/${instance.courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" /> {instance.course.title}
      </Link>

      <PageHeader
        title={instance.title}
        description={`${learningModule.name} · ${learningModule.description}`}
        action={
          <div className="flex items-center gap-2">
            <Badge
              tone={
                instance.status === "READY"
                  ? "green"
                  : instance.status === "FAILED"
                    ? "red"
                    : "amber"
              }
            >
              {instance.status.toLowerCase()}
            </Badge>
            {content && <Badge>v{content.generation}</Badge>}
          </div>
        }
      />

      {instance.error && (
        <Card className="mb-6 border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30">
          <p className="text-sm text-red-800 dark:text-red-300">{instance.error}</p>
        </Card>
      )}

      {canTeach && (
        <div className="mb-6">
          <TeacherControls instanceId={instance.id} />
        </div>
      )}

      {!content ? (
        <EmptyState
          title="No content generated yet"
          description={
            canTeach
              ? "Use Regenerate above to build this module from the course knowledge base."
              : "Your teacher has not generated this module's content yet."
          }
        />
      ) : !payload?.success ? (
        <EmptyState
          title="Stored content does not match this module's schema"
          description="The module was probably updated after this content was generated. Regenerate it."
        />
      ) : (
        <ModuleHost
          moduleInstanceId={instance.id}
          moduleType={instance.moduleType}
          payload={payload.data}
          initialProgress={
            progress?.success ? progress.data : learningModule.initialProgress
          }
        />
      )}
    </>
  );
}
