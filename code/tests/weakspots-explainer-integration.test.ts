import { describe, expect, it } from "vitest";
import type { GenerateContext } from "@/lib/modules/types";
import { planConceptChanges } from "@/lib/ingest/concepts";
import { conceptNameKey, evidenceTarget, nextMastery } from "@/lib/mastery/rules";
import { explainerModule } from "@/modules/explainer/module";
import { generateWeakspots } from "@/modules/weakspots/generate";
import { weakspotsModule } from "@/modules/weakspots/module";
import {
  FRESH_QUIZ_PROGRESS,
  asFlashcardsProgress,
  asQuizProgress,
  type WeakspotsPayload,
} from "@/modules/weakspots/schema";

describe("mastery rules", () => {
  it("reads evidence from correct, else from a score", () => {
    expect(evidenceTarget({ correct: true })).toBe(1);
    expect(evidenceTarget({ correct: false, score: 90 })).toBe(0);
    expect(evidenceTarget({ score: 75 })).toBe(0.75);
    expect(evidenceTarget({})).toBeNull();
  });

  it("moves part of the way, so one answer never decides a topic", () => {
    expect(nextMastery(0, 1)).toBeCloseTo(0.35);
    expect(nextMastery(0.35, 1)).toBeCloseTo(0.5775);
    expect(nextMastery(0.8, 0)).toBeCloseTo(0.52);
  });

  it("stays between 0 and 1", () => {
    expect(nextMastery(1, 5)).toBe(1);
    expect(nextMastery(0, -3)).toBe(0);
  });

  it("matches concept names loosely", () => {
    expect(conceptNameKey("  Calvin   Cycle ")).toBe(conceptNameKey("calvin cycle"));
  });
});

const quizPractice: WeakspotsPayload = {
  topics: [
    { conceptId: "c1", name: "Calvin cycle", mastery: 0 },
    { conceptId: "c2", name: "Limiting factors", mastery: 0.2 },
  ],
  practice: {
    questions: [
      { question: "q1", options: ["a", "b"], correctIndex: 1, explanation: "why", sourceChunkIds: [] },
      { question: "q2", options: ["a", "b"], correctIndex: 0, explanation: "why", sourceChunkIds: [] },
    ],
  },
};

describe("weak spots", () => {
  it("reads progress as the shape its practice needs — the quiz used to crash", () => {
    // the module's initial progress is flashcards-shaped; a quiz practice got
    // it as-is and called Object.keys(progress.answers) on undefined
    const initial = weakspotsModule.initialProgress;
    expect(asQuizProgress(initial)).toBeNull();
    expect(asQuizProgress(initial) ?? FRESH_QUIZ_PROGRESS).toEqual({ answers: {}, submitted: false });
    expect(asFlashcardsProgress(initial)).toEqual(initial);
  });

  it("keeps a quiz practice's answer key on the server until it is submitted", () => {
    const clientPayload = weakspotsModule.clientPayload!;
    const before = clientPayload(quizPractice, weakspotsModule.initialProgress, { canTeach: false });
    expect(JSON.stringify(before)).not.toContain("correctIndex");
    expect(before.topics).toEqual(quizPractice.topics);

    const after = clientPayload(
      quizPractice,
      { answers: { "0": 1, "1": 0 }, submitted: true },
      { canTeach: false },
    );
    expect(JSON.stringify(after)).toContain("correctIndex");
  });

  it("is personal, so teachers cannot make a class copy", () => {
    expect(weakspotsModule.personal).toBe(true);
  });

  it("counts a submitted practice quiz per tagged question", () => {
    const tagged: WeakspotsPayload = {
      ...quizPractice,
      practice: {
        questions: [
          { question: "q1", options: ["a", "b"], correctIndex: 1, conceptName: "Calvin cycle", sourceChunkIds: [] },
          { question: "q2", options: ["a", "b"], correctIndex: 0, conceptName: "Limiting factors", sourceChunkIds: [] },
        ],
      },
    };
    const events = weakspotsModule.events!({
      previous: { answers: { "0": 1, "1": 1 }, submitted: false },
      next: { answers: { "0": 1, "1": 1 }, submitted: true },
      payload: tagged,
    });
    const submitted = events.find((e) => e.type === "quiz_submitted");
    expect(submitted?.evidence).toEqual([
      { conceptNames: ["Calvin cycle"], correct: true },
      { conceptNames: ["Limiting factors"], correct: false },
    ]);
  });

  it("falls back to the score for all weak topics when questions are untagged", () => {
    const events = weakspotsModule.events!({
      previous: { answers: { "0": 1, "1": 0 }, submitted: false },
      next: { answers: { "0": 1, "1": 0 }, submitted: true },
      payload: quizPractice,
    });
    const submitted = events.find((e) => e.type === "quiz_submitted");
    expect(submitted?.score).toBe(100);
    expect(submitted?.evidence).toEqual([{ conceptIds: ["c1", "c2"], score: 100 }]);
  });

  it("reads mastery through the sandbox, for the module's owner", async () => {
    const asked: string[][] = [];
    const ctx = {
      ownerId: "student-1",
      concepts: async () => [
        { id: "c1", name: "Calvin cycle", definition: "d", importance: 5 },
        { id: "c2", name: "Limiting factors", definition: "d", importance: 4 },
      ],
      mastery: async (ids: string[]) => {
        asked.push(ids);
        return { c1: 0.9 };
      },
      search: async () => [],
      sample: async () => [],
    } as unknown as GenerateContext;

    // no material behind the topics, so generation stops — after ranking
    await expect(generateWeakspots(ctx, { maxTopics: 1, practiceType: "flashcards" })).rejects.toThrow();
    expect(asked).toEqual([["c1", "c2"]]);
  });
});

describe("re-processing keeps concepts (and the mastery that hangs off them)", () => {
  const fields = (name: string) => ({ name, definition: `${name} is…`, importance: 3 });

  it("updates surviving concepts in place, creates new ones, deletes vanished ones", () => {
    const plan = planConceptChanges(
      [
        { id: "a", name: "Calvin cycle" },
        { id: "b", name: "Limiting factors" },
        { id: "c", name: "Because" },
      ],
      [fields("calvin  cycle"), fields("Limiting factors"), fields("RuBisCO")],
    );
    expect(plan.updates.map((u) => u.id)).toEqual(["a", "b"]);
    expect(plan.creates.map((c) => c.name)).toEqual(["RuBisCO"]);
    expect(plan.deleteIds).toEqual(["c"]);
  });

  it("never reuses one row for two incoming concepts", () => {
    const plan = planConceptChanges(
      [{ id: "a", name: "ATP" }],
      [fields("ATP"), fields("atp")],
    );
    expect(plan.updates.map((u) => u.id)).toEqual(["a"]);
    expect(plan.creates).toHaveLength(1);
    expect(plan.deleteIds).toEqual([]);
  });
});

describe("explainer events", () => {
  const payload = {
    sections: [0, 1, 2].map((i) => ({
      title: `s${i}`,
      body: "b",
      examples: [],
      sourceChunkIds: ["x"],
    })),
  };

  it("counts each section once, the first time it is read", () => {
    const events = explainerModule.events!({
      previous: { sectionsRead: [0], lastSection: 0 },
      next: { sectionsRead: [0, 2], lastSection: 2 },
      payload,
    });
    expect(events).toEqual([{ type: "section_read", key: "section-2" }]);
  });

  it("ignores indexes beyond the content and says nothing about mastery", () => {
    const events = explainerModule.events!({
      previous: null,
      next: { sectionsRead: [1, 7], lastSection: 1 },
      payload,
    });
    expect(events).toEqual([{ type: "section_read", key: "section-1" }]);
    expect(events.every((e) => !("evidence" in e))).toBe(true);
  });
});
