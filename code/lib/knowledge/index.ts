import { prisma } from "@/lib/db";
import { ai } from "@/lib/ai/client";
import { toVectorLiteral } from "@/lib/db/vector";

/**
 * The only way anything reads the knowledge database.
 *
 * Module generators and UI code call these functions and never touch
 * KnowledgeChunk rows directly, so retrieval can be improved (reranking,
 * hybrid keyword+vector search) in one place.
 */

export interface ChunkHit {
  id: string;
  documentId: string;
  documentTitle: string;
  ordinal: number;
  content: string;
  headingPath: string[];
  /** 0 = identical, 2 = opposite (pgvector cosine distance). */
  distance: number;
}

/** Vector similarity search, scoped to a course or an explicit document set. */
export async function searchChunks(opts: {
  query: string;
  courseId?: string;
  documentIds?: string[];
  limit?: number;
}): Promise<ChunkHit[]> {
  const limit = opts.limit ?? 8;
  const [embedding] = await ai.embed([opts.query]);
  if (!embedding) return [];

  const documentIds = opts.documentIds ?? (await documentIdsForCourse(opts.courseId));
  if (documentIds.length === 0) return [];

  return prisma.$queryRaw<ChunkHit[]>`
    SELECT
      c."id",
      c."documentId",
      d."title"       AS "documentTitle",
      c."ordinal",
      c."content",
      c."headingPath",
      (c."embedding" <=> ${toVectorLiteral(embedding)}::vector) AS "distance"
    FROM "KnowledgeChunk" c
    JOIN "KnowledgeDocument" d ON d."id" = c."documentId"
    WHERE c."documentId" = ANY(${documentIds}::text[])
      AND c."embedding" IS NOT NULL
    ORDER BY c."embedding" <=> ${toVectorLiteral(embedding)}::vector
    LIMIT ${limit}
  `;
}

async function documentIdsForCourse(courseId?: string): Promise<string[]> {
  if (!courseId) return [];
  const docs = await prisma.knowledgeDocument.findMany({
    where: { sourceFile: { courseId } },
    select: { id: true },
  });
  return docs.map((d) => d.id);
}

export async function getConcepts(documentIds: string[]) {
  if (documentIds.length === 0) return [];
  return prisma.concept.findMany({
    where: { documentId: { in: documentIds } },
    orderBy: [{ importance: "desc" }, { name: "asc" }],
  });
}

export async function getDocuments(documentIds: string[]) {
  if (documentIds.length === 0) return [];
  return prisma.knowledgeDocument.findMany({
    where: { id: { in: documentIds } },
    include: { sourceFile: { select: { originalName: true, courseId: true } } },
  });
}

export async function getDocumentOutline(documentId: string) {
  const chunks = await prisma.knowledgeChunk.findMany({
    where: { documentId },
    orderBy: { ordinal: "asc" },
    select: { id: true, ordinal: true, headingPath: true, tokenCount: true, content: true },
  });
  return chunks;
}

export async function getCourseDocuments(courseId: string) {
  return prisma.knowledgeDocument.findMany({
    where: { sourceFile: { courseId } },
    orderBy: { createdAt: "desc" },
    include: {
      sourceFile: { select: { id: true, originalName: true, status: true } },
      _count: { select: { chunks: true, concepts: true } },
    },
  });
}

/**
 * Representative text for a set of documents, used by module generators that
 * need broad coverage rather than an answer to a specific question.
 * Spreads evenly across each document instead of taking only the opening.
 */
export async function getRepresentativeChunks(opts: {
  documentIds: string[];
  maxChunks?: number;
}): Promise<ChunkHit[]> {
  const maxChunks = opts.maxChunks ?? 24;
  if (opts.documentIds.length === 0) return [];

  const perDocument = Math.max(1, Math.floor(maxChunks / opts.documentIds.length));
  const hits: ChunkHit[] = [];

  for (const documentId of opts.documentIds) {
    const all = await prisma.knowledgeChunk.findMany({
      where: { documentId },
      orderBy: { ordinal: "asc" },
      include: { document: { select: { title: true } } },
    });
    if (all.length === 0) continue;

    const step = Math.max(1, Math.floor(all.length / perDocument));
    for (let i = 0; i < all.length && hits.length < maxChunks; i += step) {
      const c = all[i];
      hits.push({
        id: c.id,
        documentId: c.documentId,
        documentTitle: c.document.title,
        ordinal: c.ordinal,
        content: c.content,
        headingPath: c.headingPath,
        distance: 0,
      });
    }
  }
  return hits;
}

/**
 * Returns the subset of `documentIds` that actually belong to `courseId`.
 *
 * Module generation trusts the document ids stored on an instance, so every
 * path that stores or consumes them must pass through here. Without it, a
 * crafted form post could point a module in one course at another course's
 * material.
 */
export async function filterCourseDocumentIds(
  courseId: string,
  documentIds: string[],
): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const rows = await prisma.knowledgeDocument.findMany({
    where: { id: { in: documentIds }, sourceFile: { courseId } },
    select: { id: true },
  });
  const allowed = new Set(rows.map((r) => r.id));
  return [...new Set(documentIds)].filter((id) => allowed.has(id));
}
