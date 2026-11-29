import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError } from "@/lib/auth/guards";
import { moodleEnabled } from "@/lib/lms/config";
import { loadModuleForViewer } from "@/lib/modules/access";
import { getModule, hasModule } from "@/lib/modules/registry";
import {
  getLatestContent,
  getProgress,
  loadModuleInitialData,
} from "@/lib/modules/service";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ModuleHost } from "./module-host";
import { ModuleControls } from "./module-controls";
import { ModuleMoodlePanel } from "./moodle-panel";

/**
 * Generic host for every module type: loads the instance, its latest content
 * and the relevant progress, then hands them to the module's own renderer.
 * Adding a module type requires no change to this file.
 *
 * Access goes through loadModuleForViewer, so "no such module", "not in your
 * course" and "someone else's private module" are the same 404 — the page
 * cannot be used to probe which ids exist.
 */
export default async function ModulePage({
  params,
}: {
  params: Promise<{ instanceId: string }>;
}) {
  const { instanceId } = await params;

  let loaded;
  try {
    loaded = await loadModuleForViewer(instanceId);
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }
  const { instance, isOwner, canTeach, canManage, canRecordProgress, progressUserId } =
    loaded;

  if (!hasModule(instance.moduleType)) {
    return (
      <EmptyState
        title="Unknown module type"
        description={`This instance was created with module type "${instance.moduleType}", which is no longer registered.`}
      />
    );
  }

  const learningModule = getModule(instance.moduleType);
  const [content, progressRow, initialData] = await Promise.all([
    getLatestContent(instance.id),
    getProgress(instance.id, progressUserId),
    // e.g. the Ask conversation so far — read on the server so the first paint
    // already has it, instead of the browser fetching it after load
    loadModuleInitialData({ instance, learnerId: progressUserId, viewerCanTeach: canTeach }),
  ]);

  const payload = content ? learningModule.payloadSchema.safeParse(content.payload) : null;
  const progress = progressRow
    ? learningModule.progressSchema.safeParse(progressRow.state)
    : null;
  const progressValue = progress?.success ? progress.data : learningModule.initialProgress;

  // Moodle placements are only for modules shared with the class, and only
  // someone who manages the module sees or changes how they report scores.
  const showMoodle = moodleEnabled() && canManage && instance.visibility === "SHARED";
  const placements = showMoodle
    ? (
        await prisma.lmsResourceLink.findMany({
          where: { moduleInstanceId: instance.id },
          orderBy: { createdAt: "asc" },
          include: { platform: { select: { name: true } } },
        })
      ).map((p) => ({
        id: p.id,
        platform: p.platform.name,
        moodleCourseId: p.moodleCourseId,
        hasGradeColumn: Boolean(p.lineItemUrl),
        sendGrades: p.sendGrades,
        scoreMode: p.scoreMode,
      }))
    : [];

  const ownerName = instance.createdBy.name ?? instance.createdBy.email;
  // someone looking at a student's private module: a teacher, or an admin
  const viewingSomeoneElses = instance.visibility === "PRIVATE" && !isOwner;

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
            <Badge tone={instance.visibility === "SHARED" ? "blue" : "neutral"}>
              {instance.visibility === "SHARED"
                ? "shared with class"
                : isOwner
                  ? "private to you"
                  : "private"}
            </Badge>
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

      {viewingSomeoneElses && (
        <Card className="mb-6 border-blue-200 bg-blue-50 dark:border-blue-900/60 dark:bg-blue-950/30">
          <p className="flex items-start gap-2 text-sm text-blue-900 dark:text-blue-200">
            <Eye className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              This is <strong>{ownerName}</strong>&apos;s private module. You are viewing
              it read-only, with their progress shown. Only they can change it.
            </span>
          </p>
        </Card>
      )}

      {instance.error && (
        <Card className="mb-6 border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30">
          <p className="text-sm text-red-800 dark:text-red-300">{instance.error}</p>
        </Card>
      )}

      {canManage && (
        <div className="mb-6">
          <ModuleControls
            instanceId={instance.id}
            ownerName={isOwner ? undefined : ownerName}
          />
        </div>
      )}

      {showMoodle && (
        <div className="mb-6">
          <ModuleMoodlePanel moduleInstanceId={instance.id} placements={placements} />
        </div>
      )}

      {!content ? (
        <EmptyState
          title="No content generated yet"
          description={
            canManage
              ? "Use Regenerate above to build this module from the course knowledge base."
              : "This module's content has not been generated yet."
          }
        />
      ) : !payload?.success ? (
        <EmptyState
          title="Stored content does not match this module's schema"
          description={
            canManage
              ? "The module was probably updated after this content was generated. Regenerate it."
              : "The module was probably updated after this content was generated. Its owner needs to regenerate it."
          }
        />
      ) : (
        <ModuleHost
          // a new generation is new content: start the client state afresh
          key={content.id}
          moduleInstanceId={instance.id}
          moduleType={instance.moduleType}
          generation={content.generation}
          // only what the browser may see — the quiz keeps its answer key on
          // the server until the learner submits
          payload={
            learningModule.clientPayload
              ? learningModule.clientPayload(payload.data, progressValue, { canTeach })
              : payload.data
          }
          initialProgress={progressValue}
          initialData={initialData}
          canTeach={canTeach}
          readOnly={!canRecordProgress}
        />
      )}
    </>
  );
}
