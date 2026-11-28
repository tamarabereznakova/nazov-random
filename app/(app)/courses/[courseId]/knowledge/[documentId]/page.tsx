import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getConcepts, getDocumentOutline } from "@/lib/knowledge";
import { Badge, Card, PageHeader } from "@/components/ui";

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ courseId: string; documentId: string }>;
}) {
  const { courseId, documentId } = await params;

  try {
    await requireCourseAccess(courseId, "view");
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const doc = await prisma.knowledgeDocument.findFirst({
    where: { id: documentId, sourceFile: { courseId } },
    include: { sourceFile: { select: { id: true, originalName: true } } },
  });
  if (!doc) notFound();

  const [chunks, concepts] = await Promise.all([
    getDocumentOutline(documentId),
    getConcepts([documentId]),
  ]);

  return (
    <>
      <Link
        href={`/courses/${courseId}/knowledge`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" /> Knowledge base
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

      <div className="mb-8 flex flex-wrap gap-2 text-xs text-neutral-500">
        <Badge>{doc.language}</Badge>
        <Badge>pipeline {doc.pipelineVersion}</Badge>
        <Badge>model {doc.model}</Badge>
        <Badge>{chunks.length} chunks</Badge>
        <Badge>~{doc.tokenCount} tokens</Badge>
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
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

        <section>
          <h2 className="mb-4 text-lg font-medium">Concepts</h2>
          <div className="space-y-2">
            {concepts.map((concept) => (
              <Card key={concept.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-medium">{concept.name}</h3>
                  <Badge tone={concept.importance >= 4 ? "blue" : "neutral"}>
                    {concept.importance}/5
                  </Badge>
                </div>
                <p className="mt-1 text-sm text-neutral-500">{concept.definition}</p>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
