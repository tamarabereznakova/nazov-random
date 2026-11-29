import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getCourseDocuments } from "@/lib/knowledge";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { KnowledgeSearch } from "./knowledge-search";

export default async function KnowledgePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  let canTeach: boolean;
  try {
    ({ canTeach } = await requireCourseAccess(courseId, "view"));
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const [course, documents] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { title: true } }),
    getCourseDocuments(courseId),
  ]);
  if (!course) notFound();

  return (
    <>
      <Link
        href={`/courses/${courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" /> {course.title}
      </Link>

      <PageHeader
        title={canTeach ? "Knowledge base" : "Course material"}
        description={
          canTeach
            ? "Everything the AI pipeline extracted from this course's material."
            : "Search the course material, or open a document to study it."
        }
      />

      <div className="mb-10">
        <KnowledgeSearch courseId={courseId} />
      </div>

      <h2 className="mb-4 text-lg font-medium">Documents</h2>
      {documents.length === 0 ? (
        <EmptyState title="Nothing indexed yet" />
      ) : (
        <div className="space-y-3">
          {documents.map((doc) => (
            <Card key={doc.id}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-medium">{doc.title}</h3>
                  <p className="mt-1 text-sm text-neutral-500">{doc.summary}</p>
                  {canTeach ? (
                    <p className="mt-2 text-xs text-neutral-500">
                      {doc._count.chunks} chunks · {doc._count.concepts} concepts ·{" "}
                      {doc.language} · pipeline {doc.pipelineVersion} · model {doc.model}
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-neutral-600">{doc._count.concepts} concepts</p>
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
    </>
  );
}
