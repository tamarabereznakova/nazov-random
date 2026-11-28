import { Prisma, SourceFileStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ai } from "@/lib/ai/client";
import { PIPELINE_VERSION } from "@/lib/ai/models";
import { storage } from "@/lib/storage";
import { toVectorLiteral } from "@/lib/db/vector";
import { chunkBlocks, estimateTokens } from "./chunker";
import { planConceptChanges } from "./concepts";
import { extractDocumentInsight } from "./extract";
import { parserFor } from "./parsers";

/** How much of the document is sent to the extraction call. */
const EXCERPT_CHAR_LIMIT = 24_000;

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  conceptCount: number;
}

/**
 * Turns one SourceFile (input data database) into a KnowledgeDocument with
 * chunks, embeddings and concepts (knowledge database).
 *
 * Plain async function on purpose: today it is awaited from a route handler,
 * and moving it behind a queue later is a change at the call site only.
 * Idempotent — re-running replaces all derived rows for the file.
 */
export async function runIngest(sourceFileId: string): Promise<IngestResult> {
  const file = await prisma.sourceFile.findUniqueOrThrow({ where: { id: sourceFileId } });

  await prisma.sourceFile.update({
    where: { id: file.id },
    data: { status: SourceFileStatus.PARSING, error: null },
  });

  try {
    const parser = parserFor(file.mimeType, file.originalName);
    if (!parser) {
      throw new Error(`No parser for ${file.originalName} (${file.mimeType})`);
    }

    // 1. fetch + 2. parse + 3. normalize
    const bytes = await storage().get(file.storageKey);
    const parsed = await parser.parse(bytes);
    if (parsed.blocks.length === 0) {
      throw new Error("Parsed document contained no readable text");
    }

    // 4. chunk
    const chunks = chunkBlocks(parsed.blocks);
    if (chunks.length === 0) throw new Error("Chunking produced no chunks");

    // 5. embed
    const embeddings = await ai.embed(chunks.map((c) => c.content));

    // recorded on the document so it is always clear what produced it
    const aiSettings = await ai.settings();

    // 6. extract insight
    const plainText = parsed.blocks.map((b) => b.text).join("\n\n");
    const insight = await extractDocumentInsight({
      fileName: file.originalName,
      excerpt: plainText.slice(0, EXCERPT_CHAR_LIMIT),
    });

    // 7. persist — all derived rows swapped atomically
    const documentId = await prisma.$transaction(
      async (tx) => {
        const fields = {
          title: insight.title || parsed.title || file.originalName,
          summary: insight.summary,
          language: insight.language,
          pipelineVersion: PIPELINE_VERSION,
          model: aiSettings.mocked ? "mock" : aiSettings.chatModel,
          tokenCount: estimateTokens(plainText),
        };
        const concepts = insight.concepts.map((c) => ({
          name: c.name,
          definition: c.definition,
          importance: c.importance,
        }));

        // Re-processing keeps the document's id and replaces what hangs off it.
        // Modules store document ids (ModuleInstance.sourceDocumentIds), so
        // deleting and recreating the row would orphan every deck, quiz and Ask
        // module built from this file — their next Regenerate would fail.
        const existing = await tx.knowledgeDocument.findUnique({
          where: { sourceFileId: file.id },
          select: { id: true },
        });

        let docId: string;
        if (existing) {
          await tx.knowledgeChunk.deleteMany({ where: { documentId: existing.id } });
          await tx.knowledgeDocument.update({ where: { id: existing.id }, data: fields });

          // Concepts are matched by name rather than replaced wholesale:
          // students' mastery hangs off concept ids and is deleted with them.
          const plan = planConceptChanges(
            await tx.concept.findMany({
              where: { documentId: existing.id },
              select: { id: true, name: true },
            }),
            concepts,
          );
          for (const { id, data } of plan.updates) {
            await tx.concept.update({ where: { id }, data });
          }
          if (plan.creates.length > 0) {
            await tx.concept.createMany({
              data: plan.creates.map((c) => ({ ...c, documentId: existing.id })),
            });
          }
          if (plan.deleteIds.length > 0) {
            await tx.concept.deleteMany({ where: { id: { in: plan.deleteIds } } });
          }
          docId = existing.id;
        } else {
          const created = await tx.knowledgeDocument.create({
            data: { sourceFileId: file.id, ...fields, concepts: { create: concepts } },
            select: { id: true },
          });
          docId = created.id;
        }

        for (const [i, chunk] of chunks.entries()) {
          const created = await tx.knowledgeChunk.create({
            data: {
              documentId: docId,
              ordinal: chunk.ordinal,
              content: chunk.content,
              tokenCount: chunk.tokenCount,
              headingPath: chunk.headingPath,
            },
            select: { id: true },
          });

          // vectors cannot be bound through the Prisma query API
          await tx.$executeRaw`
            UPDATE "KnowledgeChunk"
            SET "embedding" = ${toVectorLiteral(embeddings[i])}::vector
            WHERE "id" = ${created.id}
          `;
        }

        return docId;
      },
      // Two statements per chunk: a long document easily outlives Prisma's
      // default 5 s interactive-transaction timeout and would roll back.
      { maxWait: 10_000, timeout: 120_000 },
    );

    await prisma.sourceFile.update({
      where: { id: file.id },
      data: { status: SourceFileStatus.PARSED, error: null },
    });

    return {
      documentId,
      chunkCount: chunks.length,
      conceptCount: insight.concepts.length,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.sourceFile.update({
      where: { id: file.id },
      data: { status: SourceFileStatus.FAILED, error: message.slice(0, 1000) },
    });
    throw err;
  }
}

export { Prisma };
