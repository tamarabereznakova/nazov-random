"use server";

import { z } from "zod";
import { ai } from "@/lib/ai/client";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import { getCourseInsights, type CourseInsights } from "@/lib/insights";

const summarySchema = z.object({
  sentences: z.array(z.string().min(1)).min(1).max(4),
});

export type SummaryResult = { ok: true; sentences: string[] } | { ok: false; error: string };

/**
 * "Summarize it for me": the numbers on the insights page, turned into three
 * sentences of advice for the teacher. Only aggregates go to the model —
 * no student names, no answers, no code.
 */
export async function summarizeInsightsAction(courseId: string): Promise<SummaryResult> {
  try {
    await requireCourseAccess(courseId, "teach");
  } catch (err) {
    if (err instanceof ForbiddenError) return { ok: false, error: "Only the course's teachers can do this." };
    throw err;
  }

  const insights = await getCourseInsights(courseId);
  if (!hasData(insights)) {
    return { ok: false, error: "There isn't enough student activity yet to summarize." };
  }

  try {
    const result = await ai.structured({
      schemaName: "insights_summary",
      schema: summarySchema,
      temperature: 0.3,
      messages: [
        {
          role: "system",
          content: `You advise a university teacher. From the class statistics below, write exactly 3 short sentences: what the class struggles with most, the likely reason, and one concrete thing to revisit in the next lesson (start that one with "I recommend"). Use only the numbers given; mention concepts and tests by name. Write in the language the concept names are written in.`,
        },
        { role: "user", content: describe(insights) },
      ],
      mock: () => ({ sentences: mockSummary(insights) }),
    });
    return { ok: true, sentences: result.sentences.slice(0, 3) };
  } catch (err) {
    console.error("[insights] summary failed", err);
    return { ok: false, error: "The AI couldn't write a summary right now. Try again in a moment." };
  }
}

function hasData(i: CourseInsights): boolean {
  return i.weakConcepts.length + i.totalHints + i.failingTests.length + i.totalNotCovered > 0;
}

/** The statistics as plain text — aggregates only. */
function describe(i: CourseInsights): string {
  const lines = [`Students in the course: ${i.learners}`];
  if (i.weakConcepts.length) {
    lines.push(
      "Weakest concepts (average mastery, students below 50%):",
      ...i.weakConcepts.map((c) => `- ${c.name}: ${c.average}%, ${c.struggling} of ${c.students}`),
    );
  }
  if (i.hintsByConcept.length) {
    lines.push(
      "Tutor hints asked for, by concept (hints, students, students who needed the last hint):",
      ...i.hintsByConcept.map((h) => `- ${h.label}: ${h.hints}, ${h.students}, ${h.reachedLast}`),
    );
  }
  if (i.failingTests.length) {
    lines.push(
      "Most failing tests (students it failed for, still failing now):",
      ...i.failingTests.map((t) => `- ${t.module} / ${t.test}: ${t.students}, ${t.stillFailing}`),
    );
  }
  if (i.totalNotCovered) {
    lines.push(
      `Questions the course material could not answer: ${i.totalNotCovered}`,
      ...i.notCovered.slice(0, 5).map((q) => `- "${q.text}"`),
    );
  }
  return lines.join("\n");
}

function mockSummary(i: CourseInsights): string[] {
  const weakest = i.weakConcepts[0];
  const hinted = i.hintsByConcept[0];
  const test = i.failingTests[0];
  return [
    weakest
      ? `The class is weakest on "${weakest.name}": ${weakest.struggling} of ${weakest.students} students are below 50%.`
      : `${i.learners} students are enrolled; there is little mastery data yet.`,
    test
      ? `The test "${test.test}" in "${test.module}" tripped ${test.students} students, which points at edge cases.`
      : hinted
        ? `Students asked the tutor most often about "${hinted.label}" (${hinted.hints} hints).`
        : `No coding test is failing for many students.`,
    `I recommend revisiting ${weakest ? `"${weakest.name}"` : hinted ? `"${hinted.label}"` : "the hardest topic"} with one worked example at the start of the next lesson.`,
  ];
}
