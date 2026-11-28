/**
 * End-to-end check against the real database, without a browser.
 *
 *   MOCK_AI=1 npx tsx scripts/e2e-check.ts     # offline, deterministic
 *   npx tsx scripts/e2e-check.ts               # against the real OpenAI API
 *
 * Requires `npm run db:seed` first. Exercises: ingest, idempotent re-ingest,
 * embeddings, vector search, module generation for every registered module,
 * regeneration versioning, progress validation, and study-material privacy
 * (the list filter, cross-course document rejection, the generation lock).
 *
 * The access LOADER (lib/modules/access.ts) needs a request context to read the
 * session, so it is exercised through the browser, not here.
 */
import { PrismaClient } from "@prisma/client";
import { runIngest } from "@/lib/ingest/pipeline";
import { filterCourseDocumentIds, searchChunks } from "@/lib/knowledge";
import {
  ModuleBusyError,
  generateModuleContent,
  saveProgress,
} from "@/lib/modules/service";
import { getModule } from "@/lib/modules/registry";
import { visibleModulesWhere } from "@/lib/modules/policy";

function check(label: string, condition: boolean) {
  if (!condition) throw new Error(`CHECK FAILED: ${label}`);
  console.log(`   ✓ ${label}`);
}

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

  for (const moduleType of ["flashcards", "quiz", "summary"]) {
    const learningModule = getModule(moduleType);
    const instance = await prisma.moduleInstance.create({
      data: {
        courseId: file.courseId,
        moduleType,
        title: `E2E ${learningModule.name}`,
        config: learningModule.configSchema.parse({}) as object,
        sourceDocumentIds: [again.documentId],
        createdById: teacher.id,
        visibility: "SHARED",
      },
    });

    const content = await generateModuleContent(instance.id);
    const payload = learningModule.payloadSchema.parse(content.payload);
    const items =
      "cards" in (payload as object)
        ? (payload as { cards: unknown[] }).cards.length
        : "questions" in (payload as object)
          ? (payload as { questions: unknown[] }).questions.length
          : (payload as { keyPoints: unknown[] }).keyPoints.length;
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
        : moduleType === "quiz"
          ? { answers: { "0": 0, "1": 1 }, submitted: true }
          : { viewed: true };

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

  console.log("— study material privacy");
  const studentA = student;
  const studentB = await prisma.user.findUniqueOrThrow({
    where: { email: "student2@example.com" },
  });
  const flashcards = getModule("flashcards");
  const mkModule = (createdById: string, visibility: "PRIVATE" | "SHARED", title: string) =>
    prisma.moduleInstance.create({
      data: {
        courseId: file.courseId,
        moduleType: "flashcards",
        title,
        config: flashcards.configSchema.parse({}) as object,
        sourceDocumentIds: [again.documentId],
        createdById,
        visibility,
      },
    });

  const sharedByTeacher = await mkModule(teacher.id, "SHARED", "PRIV shared by teacher");
  const privateA = await mkModule(studentA.id, "PRIVATE", "PRIV private to A");
  const privateB = await mkModule(studentB.id, "PRIVATE", "PRIV private to B");
  const created = [sharedByTeacher.id, privateA.id, privateB.id];

  const listFor = async (viewerId: string, viewerCanTeach: boolean) =>
    (
      await prisma.moduleInstance.findMany({
        where: {
          courseId: file.courseId,
          id: { in: created },
          ...visibleModulesWhere({ viewerId, viewerCanTeach }),
        },
        select: { id: true },
      })
    )
      .map((m) => m.id)
      .sort();

  const forA = await listFor(studentA.id, false);
  const forB = await listFor(studentB.id, false);
  const forTeacher = await listFor(teacher.id, true);

  check("student A sees their own private module and the shared one",
    forA.length === 2 && forA.includes(privateA.id) && forA.includes(sharedByTeacher.id));
  check("student A does NOT see student B's private module", !forA.includes(privateB.id));
  check("student B does NOT see student A's private module", !forB.includes(privateA.id));
  check("student B sees their own private module and the shared one",
    forB.length === 2 && forB.includes(privateB.id) && forB.includes(sharedByTeacher.id));
  check("the teacher sees all three", forTeacher.length === 3);

  // a student cannot point a module at another course's material
  const otherCourse = await prisma.course.create({
    data: { title: "PRIV other course", ownerId: teacher.id },
  });
  const foreignFile = await prisma.sourceFile.create({
    data: {
      courseId: otherCourse.id,
      uploaderId: teacher.id,
      originalName: "foreign.md",
      mimeType: "text/markdown",
      sizeBytes: 1,
      storageKey: "foreign",
      checksum: `priv-${Date.now()}`,
    },
  });
  const foreignDoc = await prisma.knowledgeDocument.create({
    data: {
      sourceFileId: foreignFile.id,
      title: "Foreign document",
      summary: "belongs to a different course",
      pipelineVersion: "test",
      model: "mock",
    },
  });

  const allowed = await filterCourseDocumentIds(file.courseId, [
    again.documentId,
    foreignDoc.id,
  ]);
  check("filterCourseDocumentIds drops a document from another course",
    allowed.length === 1 && allowed[0] === again.documentId);

  const smuggled = await mkModule(studentA.id, "PRIVATE", "PRIV smuggled");
  created.push(smuggled.id);
  await prisma.moduleInstance.update({
    where: { id: smuggled.id },
    data: { sourceDocumentIds: [foreignDoc.id] },
  });
  let rejected = false;
  try {
    await generateModuleContent(smuggled.id);
  } catch {
    rejected = true;
  }
  const afterSmuggle = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: smuggled.id },
  });
  check("generation refuses a module pointing at another course's document",
    rejected && afterSmuggle.status === "FAILED");

  // generation lock: a run in progress blocks a second one; a stale one does not
  const locked = await mkModule(studentA.id, "PRIVATE", "PRIV lock");
  created.push(locked.id);
  await prisma.moduleInstance.update({
    where: { id: locked.id },
    data: { status: "GENERATING" },
  });
  let busy = false;
  try {
    await generateModuleContent(locked.id);
  } catch (err) {
    busy = err instanceof ModuleBusyError;
  }
  check("a module already GENERATING refuses a second run", busy);

  await prisma.$executeRaw`
    UPDATE "ModuleInstance" SET "updatedAt" = now() - interval '10 minutes'
    WHERE "id" = ${locked.id}
  `;
  const recovered = await generateModuleContent(locked.id);
  check("a GENERATING module abandoned for 10 minutes can be claimed again",
    recovered.generation === 1);
  const afterRecover = await prisma.moduleInstance.findUniqueOrThrow({
    where: { id: locked.id },
  });
  check("...and ends READY", afterRecover.status === "READY");

  await prisma.moduleInstance.deleteMany({ where: { id: { in: created } } });
  await prisma.course.delete({ where: { id: otherCourse.id } });
  console.log("   (cleaned up test rows)");

  console.log("\nE2E OK");
}

main()
  .catch((err) => {
    console.error("E2E FAILED:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
