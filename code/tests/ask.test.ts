import { describe, expect, it, vi } from "vitest";
import { ModuleActionError, type ActionContext } from "@/lib/modules/types";
import { citedPassages, excerptOf, renumberMarkers } from "@/modules/ask/citations";
import { askModule } from "@/modules/ask/module";
import {
  MAX_QUESTION_LENGTH,
  askInputSchema,
  type AskConfig,
  type AskPayload,
} from "@/modules/ask/schema";
import { NOT_COVERED, topicsFromQuestions } from "@/lib/questions/topics";

describe("citations", () => {
  it("lists cited passages in the order the answer cites them", () => {
    expect(citedPassages("Light splits water [3]. Then the Calvin cycle [1][3].", [], 6)).toEqual([
      3, 1,
    ]);
  });

  it("adds passages the model listed without citing inline, and drops impossible ones", () => {
    expect(citedPassages("See [2] and [9].", [4, 0, 2], 6)).toEqual([2, 4]);
  });

  it("renumbers markers to match the sources the learner sees", () => {
    const cited = citedPassages("A [5]. B [2]. C [5].", [], 6);
    expect(renumberMarkers("A [5]. B [2]. C [5].", cited)).toBe("A [1]. B [2]. C [1].");
  });

  it("removes markers that point at nothing shown, without stranding spaces", () => {
    expect(renumberMarkers("Glucose is made [7].", [])).toBe("Glucose is made.");
  });

  it("cuts long excerpts at a word boundary", () => {
    const excerpt = excerptOf("word ".repeat(200), 50);
    expect(excerpt.length).toBeLessThanOrEqual(51);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt).not.toMatch(/wor…$/);
  });
});

describe("ask module", () => {
  it("rejects empty and overlong questions", () => {
    expect(askInputSchema.safeParse({ question: "  " }).success).toBe(false);
    expect(
      askInputSchema.safeParse({ question: "x".repeat(MAX_QUESTION_LENGTH + 1) }).success,
    ).toBe(false);
    expect(askInputSchema.parse({ question: "  What is RuBisCO?  " }).question).toBe(
      "What is RuBisCO?",
    );
  });

  it("keeps no client progress — the thread lives on the server", () => {
    expect(askModule.progressSchema.safeParse({}).success).toBe(true);
    expect(
      askModule.progressSchema.safeParse({ thread: [{ aiAnswer: "forged" }] }).success,
    ).toBe(false);
  });

  it("lets only write actions change anything", () => {
    const actions = askModule.actions!;
    expect(actions.thread.access).toBe("read");
    expect(actions.ask.access).toBe("write");
    expect(actions.escalate.access).toBe("write");
  });

  it("does not let a teacher 'ask the teacher' — there is no one to send it to", async () => {
    const escalate = vi.fn();
    const ctx = {
      viewerCanTeach: true,
      config: { allowEscalation: true, answerStyle: "short" },
      questions: { escalate },
    } as unknown as ActionContext<AskConfig, AskPayload>;

    await expect(
      askModule.actions!.escalate.run(ctx, { questionId: "q1" }),
    ).rejects.toBeInstanceOf(ModuleActionError);
    expect(escalate).not.toHaveBeenCalled();
  });

  it("gives a teacher, and only a teacher, the way to the Questions page", async () => {
    const ctx = (viewerCanTeach: boolean) =>
      ({
        viewerCanTeach,
        courseId: "c1",
        questions: { thread: async () => [] },
      }) as unknown as ActionContext<AskConfig, AskPayload>;

    expect(await askModule.loadInitialData!(ctx(true))).toEqual({
      items: [],
      questionsHref: "/courses/c1/questions",
    });
    expect(await askModule.loadInitialData!(ctx(false))).toEqual({
      items: [],
      questionsHref: undefined,
    });
  });

  it("defaults to short answers with escalation on", () => {
    expect(askModule.configSchema.parse({})).toEqual({
      allowEscalation: true,
      answerStyle: "short",
    });
  });
});

describe("where students get stuck", () => {
  const cite = (heading: string) => ({
    chunkId: "c",
    documentTitle: "photosynthesis",
    headingPath: ["Photosynthesis", heading],
    excerpt: "…",
  });

  it("groups questions by the section they were about, busiest first", () => {
    const topics = topicsFromQuestions([
      { citations: [cite("The Calvin cycle")], answerable: true, escalatedAt: null },
      { citations: [cite("The Calvin cycle")], answerable: true, escalatedAt: "2026-11-28" },
      { citations: [cite("Limiting factors")], answerable: true, escalatedAt: null },
      { citations: [], answerable: false, escalatedAt: null },
    ]);
    expect(topics[0]).toEqual({
      topic: "The Calvin cycle",
      questions: 2,
      unanswered: 0,
      escalated: 1,
    });
    expect(topics.find((t) => t.topic === NOT_COVERED)?.unanswered).toBe(1);
  });
});
