import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleHelp, FlaskConical, Lightbulb, TrendingDown } from "lucide-react";
import type { ReactNode } from "react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getCourseInsights, type HintGroup } from "@/lib/insights";
import { Card, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { SummaryButton } from "./summary-button";

/**
 * "Where the class gets stuck": the weakest concepts, where students ask the
 * tutor for hints, the coding tests that fail most, and the questions the
 * material could not answer. Teachers only; counts students only.
 */
export default async function InsightsPage({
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

  const [course, insights] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { title: true } }),
    getCourseInsights(courseId),
  ]);
  if (!course) notFound();

  const { weakConcepts, hintsByConcept, hintsByModule, hintShare, failingTests, notCovered } =
    insights;

  return (
    <>
      <Link
        href={`/courses/${courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> {course.title}
      </Link>

      <PageHeader
        title="Where the class gets stuck"
        description={`What ${insights.learners} ${insights.learners === 1 ? "student" : "students"} struggle with — from their mastery, the hints they ask the tutor for, the tests their code fails and the questions the material can't answer.`}
      />

      <Card className="mb-6">
        <h2 className="text-lg font-semibold text-ink">Difficult parts at a glance</h2>
        <p className="mt-1 mb-5 text-sm text-muted">
          Share of the class who needed hint 3 — the last one — by topic.
        </p>
        {hintShare.length === 0 ? (
          <p className="text-sm text-muted italic">No hints asked for yet.</p>
        ) : (
          <ul className="space-y-4">
            {hintShare.map((t) => (
              <li key={t.topic} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-4">
                <span className="truncate font-semibold text-ink" title={t.topic}>
                  {t.topic}
                </span>
                <div>
                  <Bar percent={t.neededLast} tone={t.neededLast >= 30 ? "warn" : "ok"} />
                  <p className="mt-1 text-xs text-muted">{t.askedAny} % asked for a hint</p>
                </div>
                <span className="w-16 text-right font-display text-2xl font-semibold text-ink tabular-nums">
                  {t.neededLast} %
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6 border-t border-brand-100 pt-5">
          <SummaryButton courseId={courseId} />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          icon={<TrendingDown className="h-5 w-5 text-reward-700" />}
          title="Weakest concepts"
          note="Average mastery of the students who practised each concept."
          empty={weakConcepts.length === 0 && "No mastery data yet — it grows as students practise."}
        >
          <ul className="space-y-3">
            {weakConcepts.map((c) => (
              <li key={c.name}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-semibold text-ink">{c.name}</span>
                  <span className="shrink-0 text-muted">
                    {c.average}% · <strong className="text-ink">{c.struggling}</strong> of {c.students} below 50%
                  </span>
                </div>
                <Bar percent={c.average} tone={c.average < 50 ? "warn" : "ok"} />
              </li>
            ))}
          </ul>
        </Section>

        <Section
          icon={<Lightbulb className="h-5 w-5 text-hint" />}
          title="Where they ask for hints"
          note={`${insights.totalHints} hints from the Socratic tutor. "Needed hint 3" means a student climbed the whole ladder.`}
          empty={insights.totalHints === 0 && "No hints asked for yet."}
        >
          <HintTable title="By concept" rows={hintsByConcept} />
          <div className="mt-5">
            <HintTable title="By module" rows={hintsByModule} />
          </div>
        </Section>

        <Section
          icon={<FlaskConical className="h-5 w-5 text-red-600" />}
          title="Most failing tests"
          note="Tests of coding exercises, by how many students they tripped."
          empty={failingTests.length === 0 && "No failing tests yet."}
        >
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted uppercase">
              <tr>
                <th className="py-1 pr-3">Test</th>
                <th className="py-1 pr-3 text-right">Students</th>
                <th className="py-1 text-right">Still failing</th>
              </tr>
            </thead>
            <tbody>
              {failingTests.map((t) => (
                <tr key={`${t.module}-${t.test}`} className="border-t border-brand-100">
                  <td className="py-2 pr-3">
                    <span className="font-semibold text-ink">{t.test}</span>
                    <span className="block text-xs text-muted">{t.module}</span>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{t.students}</td>
                  <td className="py-2 text-right tabular-nums">{t.stillFailing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section
          icon={<CircleHelp className="h-5 w-5 text-brand-600" />}
          title="Questions the material can't answer"
          note={`${insights.totalNotCovered} so far — a hint at what the material is missing.`}
          empty={notCovered.length === 0 && "Every question so far was covered by the material."}
        >
          <ul className="space-y-2">
            {notCovered.map((q, i) => (
              <li key={i} className="rounded-2xl bg-brand-50 p-3 text-sm">
                <p className="text-ink">“{q.text}”</p>
                <p className="mt-1 text-xs text-muted">
                  {q.module} · {formatDate(new Date(q.createdAt))}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}

function Section({
  icon,
  title,
  note,
  empty,
  children,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  empty: string | false;
  children: ReactNode;
}) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
        {icon} {title}
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted">{note}</p>
      {empty ? <p className="text-sm text-muted italic">{empty}</p> : children}
    </Card>
  );
}

function Bar({ percent, tone }: { percent: number; tone: "warn" | "ok" }) {
  return (
    <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-brand-100" aria-hidden>
      <div
        className={tone === "warn" ? "h-full rounded-full bg-reward" : "h-full rounded-full bg-brand-400"}
        style={{ width: `${Math.max(3, Math.min(100, percent))}%` }}
      />
    </div>
  );
}

function HintTable({ title, rows }: { title: string; rows: HintGroup[] }) {
  const most = Math.max(1, ...rows.map((r) => r.hints));
  return (
    <div>
      <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{title}</p>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-semibold text-ink">{r.label}</span>
              <span className="shrink-0 text-muted">
                {r.hints} {r.hints === 1 ? "hint" : "hints"} · {r.students}{" "}
                {r.students === 1 ? "student" : "students"}
                {r.reachedLast > 0 && (
                  <>
                    {" "}· <strong className="text-reward-700">{r.reachedLast} needed hint 3</strong>
                  </>
                )}
              </span>
            </div>
            <Bar percent={(100 * r.hints) / most} tone="ok" />
          </li>
        ))}
      </ul>
    </div>
  );
}
