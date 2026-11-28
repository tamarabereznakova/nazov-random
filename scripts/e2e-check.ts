/**
 * End-to-end check against the real database, without a browser.
 *
 *   MOCK_AI=1 npx tsx scripts/e2e-check.ts     # offline, deterministic
 *   npx tsx scripts/e2e-check.ts               # against the real OpenAI API
 *
 * Requires `npm run db:seed` first. Exercises: ingest, idempotent re-ingest,
 * embeddings, vector search, module generation for every registered module,
 * regeneration versioning, and progress validation.
 */
import { PrismaClient } from "@prisma/client";
import { runIngest } from "@/lib/ingest/pipeline";
import { searchChunks } from "@/lib/knowledge";
import { generateModuleContent, saveProgress } from "@/lib/modules/service";
import { getModule } from "@/lib/modules/registry";

const prisma = new PrismaClient();

async function main() {
  const file = await prisma.sourceFile.findFirstOrThrow({
    where: { originalName: "photosynthesis.md" },
  });

  console.log("— ingest");
  const result = await runIngest(file.id);
  console.log("  ", result);

  const chunks = await prisma.knowledgeChunk.findMany({
    where: { documentId: result.documentId },
    orderBy: { ordinal: "asc" },
    select: { id: true, ordinal: true, headingPath: true, tokenCount: true },
  });
  console.log("   headingPaths:", chunks.map((c) => c.headingPath.join(" > ")));

  const withVector = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*) AS n FROM "KnowledgeChunk"
    WHERE "documentId" = ${result.documentId} AND "embedding" IS NOT NULL
  `;
  console.log(`   chunks with embedding: ${withVector[0].n}/${chunks.length}`);

  console.log("— re-ingest (idempotency)");
  const again = await runIngest(file.id);
  const chunkCountAfter = await prisma.knowledgeChunk.count({
    where: { documentId: again.documentId },
  });
  const docCount = await prisma.knowledgeDocument.count({
    where: { sourceFileId: file.id },
  });
  console.log(`   documents for file: ${docCount}, chunks: ${chunkCountAfter}`);

  console.log("— vector search");
  const hits = await searchChunks({
    query: "what happens in the Calvin cycle?",
    courseId: file.courseId,
    limit: 3,
  });
  hits.forEach((h) =>
    console.log(`   d=${h.distance.toFixed(4)} [${h.headingPath.join(" > ")}]`),
  );

  console.log("— module generation");
  const teacher = await prisma.user.findUniqueOrThrow({
    where: { email: "teacher@example.com" },
  });
  const student = await prisma.user.findUniqueOrThrow({
    where: { email: "student@example.com" },
  });

  for (const moduleType of ["flashcards", "quiz"]) {
    const learningModule = getModule(moduleType);
    const instance = await prisma.moduleInstance.create({
      data: {
        courseId: file.courseId,
        moduleType,
        title: `E2E ${learningModule.name}`,
        config: learningModule.configSchema.parse({}) as object,
        sourceDocumentIds: [again.documentId],
        createdById: teacher.id,
      },
    });

    const content = await generateModuleContent(instance.id);
    const payload = learningModule.payloadSchema.parse(content.payload);
    const items =
      "cards" in (payload as object)
        ? (payload as { cards: unknown[] }).cards.length
        : (payload as { questions: unknown[] }).questions.length;
    console.log(`   ${moduleType}: generation ${content.generation}, ${items} items`);

    // regenerate — must not destroy the previous generation
    const second = await generateModuleContent(instance.id);
    const generations = await prisma.moduleContent.count({
      where: { moduleInstanceId: instance.id },
    });
    console.log(
      `   ${moduleType}: regenerated to v${second.generation}, ${generations} generations kept`,
    );

    // student progress round-trip
    const progressState =
      moduleType === "flashcards"
        ? { lastIndex: 2, known: [0, 1], unknown: [2] }
        : { answers: { "0": 0, "1": 1 }, submitted: true };

    await saveProgress({
      moduleInstanceId: instance.id,
      userId: student.id,
      moduleType,
      state: progressState,
    });
    const saved = await prisma.moduleProgress.findUniqueOrThrow({
      where: {
        moduleInstanceId_userId: { moduleInstanceId: instance.id, userId: student.id },
      },
    });
    console.log(`   ${moduleType}: progress saved, score=${saved.score}`);

    // invalid progress must be rejected by the module's own schema
    try {
      await saveProgress({
        moduleInstanceId: instance.id,
        userId: student.id,
        moduleType,
        state: { nonsense: true, known: "not-an-array" },
      });
      console.log(`   ${moduleType}: !! invalid progress was accepted`);
    } catch {
      console.log(`   ${moduleType}: invalid progress rejected ✓`);
    }

    await prisma.moduleInstance.delete({ where: { id: instance.id } });
  }

  console.log("\nE2E OK");
}

main()
  .catch((err) => {
    console.error("E2E FAILED:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
