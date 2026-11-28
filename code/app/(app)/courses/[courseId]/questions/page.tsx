import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Hand, MessageCircleQuestion } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import {
  getCourseQuestions,
  topicsFromQuestions,
  type CourseQuestion,
} from "@/lib/questions";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { AnswerForm } from "./answer-form";

/**
 * The teacher's view of what students ask: questions waiting for an answer,
 * the topics students get stuck on, and everything asked recently.
 */
export default async function QuestionsPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  try {
    await requireCourseAccess(courseId, "teach");
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const [course, questions] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { title: true } }),
    getCourseQuestions(courseId),
  ]);
  if (!course) notFound();

  // oldest first: whoever has waited longest gets answered first
  const waiting = questions.filter((q) => q.status === "ESCALATED").reverse();
  const others = questions.filter((q) => q.status !== "ESCALATED");
  const topics = topicsFromQuestions(questions);
  const notCovered = questions.filter((q) => !q.answerable).length;

  return (
    <>
      <Link
        href={`/courses/${courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> {course.title}
      </Link>

      <PageHeader
        title="Student questions"
        description="What students ask in this course's Ask modules, and the questions they passed on to you."
      />

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <Stat label="Questions asked" value={questions.length} />
        <Stat label="Waiting for you" value={waiting.length} highlight={waiting.length > 0} />
        <Stat label="Not covered by the material" value={notCovered} />
      </div>

      {questions.length === 0 ? (
        <EmptyState
          title="No questions yet"
          description="Create an Ask module for the class. Questions students ask there show up here."
        />
      ) : (
        <div className="grid gap-8 lg:grid-cols-3">
          <div className="space-y-8 lg:col-span-2">
            <section>
              <h2 className="mb-1 flex items-center gap-2 text-lg font-medium">
                <Hand className="h-5 w-5 text-amber-600 dark:text-amber-400" /> Waiting for your
                answer
              </h2>
              <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-300">
                Students asked for you on these. Your answer appears in their conversation.
              </p>
              {waiting.length === 0 ? (
                <Card>
                  <p className="text-sm text-neutral-700 dark:text-neutral-300">
                    All caught up — nobody is waiting for you.
                  </p>
                </Card>
              ) : (
                <div className="space-y-4">
                  {waiting.map((q) => (
                    <QuestionCard key={q.id} question={q} courseId={courseId} />
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 className="mb-1 text-lg font-medium">Recent questions</h2>
              <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-300">
                Answered by the AI. Add your own answer to any of them if it needs a better
                one.
              </p>
              <div className="space-y-3">
                {others.slice(0, 30).map((q) => (
                  <QuestionCard key={q.id} question={q} courseId={courseId} compact />
                ))}
              </div>
            </section>
          </div>

          <aside>
            <h2 className="mb-1 text-lg font-medium">Where students get stuck</h2>
            <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-300">
              Questions grouped by the part of the material they were about.
            </p>
            <Card className="space-y-4">
              {topics.map((t) => (
                <div key={t.topic}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {t.topic}
                    </span>
                    <span className="shrink-0 text-neutral-700 dark:text-neutral-300">
                      {t.questions} {t.questions === 1 ? "question" : "questions"}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-full bg-neutral-100 dark:bg-neutral-800">
                    <div
                      className="h-2 rounded-full bg-blue-500"
                      style={{ width: `${(t.questions / topics[0].questions) * 100}%` }}
                    />
                  </div>
                  {(t.unanswered > 0 || t.escalated > 0) && (
                    <p className="mt-1 text-xs text-neutral-700 dark:text-neutral-300">
                      {[
                        t.unanswered > 0 && `${t.unanswered} not covered by the material`,
                        t.escalated > 0 && `${t.escalated} sent to you`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
              ))}
            </Card>
          </aside>
        </div>
      )}
    </>
  );
}

function Stat({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <Card className={highlight ? "border-amber-300 dark:border-amber-800" : undefined}>
      <p className="text-sm text-neutral-600 dark:text-neutral-300">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </Card>
  );
}

function QuestionCard({
  question: q,
  courseId,
  compact,
}: {
  question: CourseQuestion;
  courseId: string;
  compact?: boolean;
}) {
  return (
    <Card className={compact ? "p-4" : undefined}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-700 dark:text-neutral-300">
        <span className="font-medium text-neutral-900 dark:text-neutral-100">{q.studentName}</span>
        <span>·</span>
        <Link href={`/modules/${q.module.id}`} className="underline hover:text-neutral-950 dark:hover:text-white">
          {q.module.title}
        </Link>
        <span>·</span>
        <span>{formatDate(q.createdAt)}</span>
        {q.status === "TEACHER_ANSWERED" && <Badge tone="green">answered</Badge>}
        {!q.answerable && <Badge tone="amber">not in the material</Badge>}
      </div>

      <p className="mt-2 flex items-start gap-2 font-medium text-neutral-900 dark:text-neutral-100">
        <MessageCircleQuestion className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        {q.text}
      </p>

      <details className="mt-2" open={!compact && !q.answerable}>
        <summary className="cursor-pointer text-sm text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white">
          What the AI answered
        </summary>
        <p className="mt-2 rounded-lg bg-neutral-50 p-3 text-sm whitespace-pre-wrap text-neutral-800 dark:bg-neutral-800/70 dark:text-neutral-200">
          {q.aiAnswer}
        </p>
      </details>

      {q.status === "TEACHER_ANSWERED" && q.teacherAnswer && (
        <p className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm whitespace-pre-wrap text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50">
          <span className="mb-1 block text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            {q.answeredByName ?? "A teacher"} answered
          </span>
          {q.teacherAnswer}
        </p>
      )}

      {compact ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200">
            {q.teacherAnswer ? "Edit your answer" : "Add your answer"}
          </summary>
          <div className="mt-2">
            <AnswerForm courseId={courseId} questionId={q.id} initialAnswer={q.teacherAnswer} />
          </div>
        </details>
      ) : (
        <div className="mt-4">
          <AnswerForm courseId={courseId} questionId={q.id} initialAnswer={q.teacherAnswer} />
        </div>
      )}
    </Card>
  );
}
