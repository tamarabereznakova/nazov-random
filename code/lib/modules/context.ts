import { ai } from "@/lib/ai/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/guards";
import {
  getConcepts,
  getDocuments,
  getRepresentativeChunks,
  searchChunks,
} from "@/lib/knowledge";
import type { GenerateContext } from "./types";

/** Builds the sandbox handed to a module's generate(). */
export function createGenerateContext(opts: {
  courseId: string;
  documentIds: string[];
}): GenerateContext {
  const { courseId, documentIds } = opts;

  return {
    courseId,
    documentIds,
    search: (query, limit) => searchChunks({ query, documentIds, limit }),
    sample: (maxChunks) => getRepresentativeChunks({ documentIds, maxChunks }),
    async concepts() {
      const rows = await getConcepts(documentIds);
      return rows.map((c) => ({
        id: c.id,
        name: c.name,
        definition: c.definition,
        importance: c.importance,
      }));
    },
    async documents() {
      const rows = await getDocuments(documentIds);
      return rows.map((d) => ({ id: d.id, title: d.title, summary: d.summary }));
    },
    async getMastery() {
      const user = await requireUser();
      const rows = await prisma.topicMastery.findMany({
        where: { userId: user.id, conceptId: { in: (await getConcepts(documentIds)).map((c) => c.id) } },
        select: { conceptId: true, score: true },
      });
      return Object.fromEntries(rows.map((r) => [r.conceptId, r.score]));
    },
    ai: {
      mocked: () => ai.isMocked(),
      chat: (o) => ai.chat(o),
      structured: (o) => ai.structured(o),
    },
  };
}
