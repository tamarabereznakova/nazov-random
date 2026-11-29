/**
 * End-to-end check against the real database, without a browser.
 *
 *   MOCK_AI=1 npx tsx scripts/e2e-check.ts     # offline, deterministic
 *   npx tsx scripts/e2e-check.ts               # against the real OpenAI API
 *
 * Requires `npm run db:seed` first. Exercises: ingest, idempotent re-ingest,
 * embeddings, vector search, module generation for every registered module,
 * regeneration versioning, progress validation (including the generation lock
 * that stops stale pages writing into replaced content, and the reset that
 * regeneration gives every learner), study-material privacy
 * (the list filter, cross-course document rejection, the generation lock),
 * modules surviving a re-process, the Ask module end to end (answer, sources,
 * escalation, teacher reply, access rules), gamification (XP once only, no
 * XP for teachers, rewards, stats, leaderboard privacy) and tasks (hand-in with
 * an AI first look, who may grade, a grade reaching the learner as XP).
 *
 * The access LOADER (lib/modules/access.ts) needs a request context to read the
 * session, so it is exercised through the browser, not here.
 */
import { PrismaClient } from "@prisma/client";
import { runIngest } from "@/lib/ingest/pipeline";
import { filterCourseDocumentIds, searchChunks } from "@/lib/knowledge";
import {
  ModuleBusyError,
  StaleContentError,
  generateModuleContent,
  loadModuleInitialData,
  runModuleAction,
  saveProgress,
} from "@/lib/modules/service";
import { getModule } from "@/lib/modules/registry";
import { visibleModulesWhere } from "@/lib/modules/policy";
import { answerQuestion, countWaitingQuestions, getCourseQuestions } from "@/lib/questions";
import type { ThreadItem } from "@/lib/questions/types";
import {
  getLeaderboard,
  getLearnerStats,
  listAchievements,
  setLeaderboardOptOut,
} from "@/lib/gamification/service";
import { pseudonymFor } from "@/lib/gamification/pseudonym";

function check(label: string, condition: boolean) {
  if (!condition) throw new Error(`CHECK FAILED: ${label}`);
  console.log(`   ✓ ${label}`);
}

const prisma = new PrismaClient();

async function main() {
  const startedAt = new Date();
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
  check("re-ingest keeps the same document (modules store its id)", again.documentId === result.documentId);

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
      courseId: file.courseId,
      userId: student.id,
      moduleType,
      generation: second.generation,
      state: progressState,
    });
    const saved = await prisma.moduleProgress.findUniqueOrThrow({
      where: {
        moduleInstanceId_userId: { moduleInstanceId: instance.id, userId: student.id },
      },
    });
    console.log(`   ${moduleType}: progress saved, score=${saved.score}`);

    // a page left open on the replaced content must not write into the new
    // one — a hard check: accepting it would bring the original bug back
    let staleRejected = false;
    try {
      await saveProgress({
        moduleInstanceId: instance.id,
        courseId: file.courseId,
        userId: student.id,
        moduleType,
        generation: content.generation,
        state: progressState,
      });
    } catch (err) {
      if (!(err instanceof StaleContentError)) throw err;
      staleRejected = true;
    }
    check(`${moduleType}: progress for replaced content is rejected`, staleRejected);

    // invalid progress must be rejected by the module's own schema
    try {
      await saveProgress({
        moduleInstanceId: instance.id,
        courseId: file.courseId,
        userId: student.id,
        moduleType,
        generation: second.generation,
        state: { nonsense: true, known: "not-an-array" },
      });
      console.log(`   ${moduleType}: !! invalid progress was accepted`);
    } catch {
      console.log(`   ${moduleType}: invalid progress rejected ✓`);
    }

    // regenerating starts everyone on the new version afresh: old answers
    // would otherwise show a quiz nobody took as already submitted
    const third = await generateModuleContent(instance.id);
    const leftover = await prisma.moduleProgress.count({
      where: { moduleInstanceId: instance.id },
    });
    check(
      `${moduleType}: regenerating clears the progress made on the old version`,
      third.generation === second.generation + 1 && leftover === 0,
    );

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

  // A throwaway student for everything below, so XP and questions never land
  // on the seeded demo accounts. Deleting it at the end cascades to all of it.
  const learner = await prisma.user.create({
    data: {
      email: `e2e-learner-${Date.now()}@example.com`,
      name: "E2E Learner",
      role: "STUDENT",
      enrollments: { create: { courseId: file.courseId, role: "STUDENT" } },
    },
  });
  const sharedModule = async (moduleType: string, title: string) => {
    const instance = await prisma.moduleInstance.create({
      data: {
        courseId: file.courseId,
        moduleType,
        title,
        config: getModule(moduleType).configSchema.parse({}) as object,
        sourceDocumentIds: [again.documentId],
        createdById: teacher.id,
        visibility: "SHARED",
      },
    });
    const content = await generateModuleContent(instance.id);
    return { instance, content };
  };
  const extra: string[] = [];

  console.log("— re-processing keeps modules working");
  {
    const { instance } = await sharedModule("flashcards", "E2E survives re-ingest");
    extra.push(instance.id);
    const third = await runIngest(file.id);
    check("re-processing keeps the knowledge document's id", third.documentId === result.documentId);
    const regenerated = await generateModuleContent(instance.id);
    check("a module built before re-processing still regenerates", regenerated.generation === 2);
  }

  console.log("— ask");
  const { instance: askInstance, content: askContent } = await sharedModule("ask", "E2E Ask");
  extra.push(askInstance.id);
  check(
    "ask prepares starter questions",
    getModule("ask").payloadSchema.parse(askContent.payload).starterQuestions.length > 0,
  );

  const act = (learnerId: string, name: string, input: unknown, writable = true) =>
    runModuleAction({ instance: askInstance, learnerId, writable, name, input, viewerCanTeach: false });

  const asked = await act(learner.id, "ask", { question: "What happens in the Calvin cycle?" });
  const item = (asked.result as { item: ThreadItem }).item;
  check("a question gets an answer and is stored", item.aiAnswer.length > 0 && item.status === "AI_ANSWERED");
  check("the answer carries its sources", item.citations.length > 0);
  check("asking earns XP", asked.rewards.xp === 3);

  const thread = (await act(learner.id, "thread", {})).result as { items: ThreadItem[] };
  check("the thread returns the question", thread.items.some((q) => q.id === item.id));
  const initial = (await loadModuleInitialData({
    instance: askInstance,
    learnerId: learner.id,
    viewerCanTeach: false,
  })) as {
    items: ThreadItem[];
  };
  check(
    "the page gets the conversation server-side, for first paint",
    initial.items.some((q) => q.id === item.id),
  );

  const refused = async (run: () => Promise<unknown>) =>
    run().then(
      () => false,
      () => true,
    );
  check(
    "a read-only viewer cannot ask in the learner's name",
    await refused(() => act(learner.id, "ask", { question: "Is this allowed?" }, false)),
  );
  check("an empty question is rejected", await refused(() => act(learner.id, "ask", { question: " " })));
  check(
    "a student cannot escalate someone else's question",
    await refused(() => act(student.id, "escalate", { questionId: item.id })),
  );
  check(
    "a teacher trying the module cannot 'ask the teacher'",
    await refused(() =>
      runModuleAction({
        instance: askInstance,
        learnerId: teacher.id,
        viewerCanTeach: true,
        writable: true,
        name: "escalate",
        input: { questionId: item.id },
      }),
    ),
  );

  const escalated = (await act(learner.id, "escalate", { questionId: item.id })).result as {
    item: ThreadItem;
  };
  check("a question can be sent to the teacher", escalated.item.status === "ESCALATED");
  check("the teacher's inbox counts it", (await countWaitingQuestions(file.courseId)) >= 1);
  check(
    "the inbox lists it under the student",
    (await getCourseQuestions(file.courseId)).some(
      (q) => q.id === item.id && q.studentName === "E2E Learner",
    ),
  );

  await answerQuestion({
    courseId: file.courseId,
    questionId: item.id,
    teacherId: teacher.id,
    answer: "Good question — it fixes CO2 into sugar.",
  });
  const afterAnswer = ((await act(learner.id, "thread", {})).result as { items: ThreadItem[] })
    .items.find((q) => q.id === item.id);
  check(
    "the teacher's answer reaches the student's thread",
    afterAnswer?.status === "TEACHER_ANSWERED" && afterAnswer.teacherAnswer?.startsWith("Good") === true,
  );

  console.log("— gamification");
  const { instance: deck, content: deckContent } = await sharedModule("flashcards", "E2E XP deck");
  const deckGeneration = deckContent.generation;
  extra.push(deck.id);
  const review = (userId: string, state: object) =>
    saveProgress({
      moduleInstanceId: deck.id,
      courseId: file.courseId,
      userId,
      moduleType: "flashcards",
      generation: deckGeneration,
      state,
    });

  check("reviewing a card earns XP", (await review(learner.id, { lastIndex: 0, known: [0], unknown: [] })).rewards.xp === 1);
  check(
    "reviewing the same card again today earns nothing more",
    (await review(learner.id, { lastIndex: 0, known: [], unknown: [0] })).rewards.xp === 0,
  );
  const teacherXpBefore = await prisma.xpEvent.count({ where: { userId: teacher.id } });
  await review(teacher.id, { lastIndex: 0, known: [0], unknown: [] });
  check(
    "a teacher clicking through a deck earns nothing",
    (await prisma.xpEvent.count({ where: { userId: teacher.id } })) === teacherXpBefore,
  );

  const { instance: quizInstance, content: quizContent } = await sharedModule("quiz", "E2E XP quiz");
  extra.push(quizInstance.id);
  const quizPayload = getModule("quiz").payloadSchema.parse(quizContent.payload) as {
    questions: { correctIndex: number }[];
  };
  const perfect = await saveProgress({
    moduleInstanceId: quizInstance.id,
    courseId: file.courseId,
    userId: learner.id,
    moduleType: "quiz",
    generation: quizContent.generation,
    state: {
      answers: Object.fromEntries(quizPayload.questions.map((q, i) => [String(i), q.correctIndex])),
      submitted: true,
    },
  });
  check("a perfect quiz earns submit + mastery XP", perfect.rewards.xp === 20);
  check("…and unlocks Quiz ace", perfect.rewards.achievements.some((a) => a.code === "quiz_ace"));

  const stats = await getLearnerStats(learner.id);
  check(
    "stats come from the ledger: 24 XP, a 1-day streak",
    stats?.totalXp === 24 && stats.streak.current === 1 && stats.streak.activeToday,
  );
  check(
    "first XP unlocked First steps",
    (await listAchievements(learner.id)).some((a) => a.code === "first_steps" && a.earnedAt),
  );

  const alias = pseudonymFor(learner.id, file.courseId);
  const board = (viewerId: string, viewerCanTeach: boolean) =>
    getLeaderboard({ courseId: file.courseId, period: "week", viewerId, viewerCanTeach });

  const classmateBoard = await board(student.id, false);
  check(
    "classmates see a pseudonym, never the real name",
    classmateBoard.rows.some((r) => r.displayName === alias && r.xp === 24) &&
      !classmateBoard.rows.some((r) => r.displayName.includes("E2E Learner")),
  );
  const teacherBoard = await board(teacher.id, true);
  check("the teacher sees the real name", teacherBoard.rows.some((r) => r.displayName === "E2E Learner"));
  check("teachers are never on the board", !teacherBoard.rows.some((r) => r.displayName === teacher.name));

  await setLeaderboardOptOut(learner.id, true);
  check(
    "opting out hides a student from classmates",
    !(await board(student.id, false)).rows.some((r) => r.displayName === alias),
  );
  check(
    "…while they still see themself, marked hidden",
    (await board(learner.id, false)).rows.some((r) => r.isViewer && r.hidden),
  );

  console.log("— tasks");
  {
    const { instance: taskInstance, content: taskContent } = await sharedModule("tasks", "E2E Task");
    extra.push(taskInstance.id);
    const taskPayload = getModule("tasks").payloadSchema.parse(taskContent.payload) as {
      rubric: { points: number }[];
    };
    check(
      "a task comes with a rubric out of 100",
      taskPayload.rubric.reduce((sum, c) => sum + c.points, 0) === 100,
    );

    type Submission = { id: string; attempts: number; aiReview: unknown };
    const task = (who: { id: string; teaches: boolean }, name: string, input: unknown) =>
      runModuleAction({
        instance: taskInstance,
        learnerId: who.id,
        writable: true,
        name,
        input,
        viewerCanTeach: who.teaches,
      });
    const asLearner = { id: learner.id, teaches: false };
    const asTeacher = { id: teacher.id, teaches: true };

    const handedIn = await task(asLearner, "submit", { text: "Osmosis moves water across a membrane." });
    const first = (handedIn.result as { submission: Submission }).submission;
    check("a learner hands in and gets an AI first look", first.aiReview !== null);
    check("handing in earns XP", handedIn.rewards.xp === 15);
    check(
      "…and unlocks Assignment done",
      handedIn.rewards.achievements.some((a) => a.code === "first_task"),
    );
    const again = await task(asLearner, "submit", {
      text: "Osmosis moves water across a semi-permeable membrane.",
    });
    check(
      "handing in again replaces the answer and pays nothing more",
      (again.result as { submission: Submission }).submission.attempts === 2 &&
        again.rewards.xp === 0,
    );

    check(
      "a student cannot grade",
      await refused(() => task(asLearner, "grade", { submissionId: first.id, grade: 100 })),
    );
    check("a teacher cannot hand in", await refused(() => task(asTeacher, "submit", { text: "x" })));

    const teacherView = (await loadModuleInitialData({
      instance: taskInstance,
      learnerId: teacher.id,
      viewerCanTeach: true,
    })) as { view: string; submissions: { learner?: { name: string } }[] };
    check(
      "the teacher sees the hand-in with the learner's name",
      teacherView.view === "teacher" &&
        teacherView.submissions.some((s) => s.learner?.name === "E2E Learner"),
    );

    const graded = await task(asTeacher, "grade", {
      submissionId: first.id,
      grade: 95,
      feedback: "Clear and correct.",
    });
    check("grading earns the teacher nothing", graded.rewards.xp === 0);
    const row = await prisma.taskSubmission.findUniqueOrThrow({ where: { id: first.id } });
    check("the grade is stored, with who gave it", row.grade === 95 && row.gradedById === teacher.id);
    const topMarks = await prisma.xpEvent.findFirst({
      where: { userId: learner.id, type: "task_mastered" },
    });
    check(
      "top marks pay the learner, dated when they handed in (not a streak day)",
      topMarks?.amount === 10 && topMarks.createdAt.getTime() === row.submittedAt.getTime(),
    );
    check(
      "…and unlock Top marks",
      (await listAchievements(learner.id)).some((a) => a.code === "top_marks" && a.earnedAt),
    );
    check(
      "a graded answer can no longer be changed",
      await refused(() => task(asLearner, "submit", { text: "Changed my mind." })),
    );
  }

  await prisma.moduleInstance.deleteMany({ where: { id: { in: extra } } });
  await prisma.user.delete({ where: { id: learner.id } });
  // the generation/progress section above saves progress as the seeded
  // student, which now earns XP; take back whatever this run gave them
  await prisma.xpEvent.deleteMany({ where: { userId: student.id, createdAt: { gte: startedAt } } });
  await prisma.userAchievement.deleteMany({
    where: { userId: student.id, earnedAt: { gte: startedAt } },
  });
  console.log("   (cleaned up test rows)");

  console.log("\nE2E OK");
}

main()
  .catch((err) => {
    console.error("E2E FAILED:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
