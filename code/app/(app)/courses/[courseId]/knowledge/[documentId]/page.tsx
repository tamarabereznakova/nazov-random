import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getConcepts, getDocumentOutline } from "@/lib/knowledge";
import { Badge, Card, PageHeader } from "@/components/ui";
import { StudyButtons } from "./study-buttons";

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ courseId: string; documentId: string }>;
}) {
  const { courseId, documentId } = await params;

  let canTeach: boolean;
  try {
    ({ canTeach } = await requireCourseAccess(courseId, "view"));
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const doc = await prisma.knowledgeDocument.findFirst({
    where: { id: documentId, sourceFile: { courseId } },
    include: { sourceFile: { select: { id: true, originalName: true } } },
  });
  if (!doc) notFound();

  // chunks, tokens, pipeline and model are how the knowledge base works —
  // useful to the teacher who built it, noise to a student
  const [chunks, concepts] = await Promise.all([
    canTeach ? getDocumentOutline(documentId) : Promise.resolve([]),
    getConcepts([documentId]),
  ]);

  return (
    <>
      <Link
        href={`/courses/${courseId}/knowledge`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" /> {canTeach ? "Knowledge base" : "Course material"}
      </Link>

      <PageHeader
        title={doc.title}
        description={doc.summary}
        action={
          <a
            href={`/api/sources/${doc.sourceFile.id}/download`}
            className="text-sm underline"
          >
            Original file
          </a>
        }
      />

      {canTeach ? (
        <div className="mb-8 flex flex-wrap gap-2 text-xs text-neutral-500">
          <Badge>{doc.language}</Badge>
          <Badge>pipeline {doc.pipelineVersion}</Badge>
          <Badge>model {doc.model}</Badge>
          <Badge>{chunks.length} chunks</Badge>
          <Badge>~{doc.tokenCount} tokens</Badge>
        </div>
      ) : (
        <Card className="mb-8">
          <h2 className="mb-1 text-lg font-semibold text-ink">Study this</h2>
          <p className="mb-4 text-sm text-muted">
            Make your own explainer, flashcards or quiz from this material, or work through it
            with the tutor. Only you will see them.
          </p>
          <StudyButtons courseId={courseId} documentId={doc.id} documentTitle={doc.title} />
        </Card>
      )}

      <div className="grid gap-8 lg:grid-cols-3">
        {canTeach && (
        <section className="lg:col-span-2">
          <h2 className="mb-4 text-lg font-medium">Chunks</h2>
          <div className="space-y-3">
            {chunks.map((chunk) => (
              <Card key={chunk.id} className="p-4">
                <div className="mb-2 flex items-center justify-between gap-3 text-xs text-neutral-500">
                  <span>
                    #{chunk.ordinal}
                    {chunk.headingPath.length > 0 &&
                      ` · ${chunk.headingPath.join(" › ")}`}
                  </span>
                  <span>~{chunk.tokenCount} tokens</span>
                </div>
                <p className="text-sm whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
                  {chunk.content}
                </p>
              </Card>
            ))}
          </div>
        </section>
        )}

        <section className={canTeach ? undefined : "lg:col-span-3"}>
          <h2 className="mb-4 text-lg font-medium">Concepts</h2>
          <div className={canTeach ? "space-y-2" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-3"}>
            {concepts.map((concept) => (
              <Card key={concept.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-medium">{concept.name}</h3>
                  {canTeach && (
                    <Badge tone={concept.importance >= 4 ? "blue" : "neutral"}>
                      {concept.importance}/5
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-neutral-600">{concept.definition}</p>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
