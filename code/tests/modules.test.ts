import { describe, expect, it } from "vitest";
import { askModule } from "@/modules/ask/module";
import { explainerModule } from "@/modules/explainer/module";
import { weakspotsModule } from "@/modules/weakspots/module";
import { flashcardsModule } from "@/modules/flashcards/module";
import { quizModule } from "@/modules/quiz/module";
import { summaryModule } from "@/modules/summary/module";
import type { LearningModule } from "@/lib/modules/types";

// Registry is not imported here: it pulls in the Prisma client and the OpenAI
// connector. The contract is what matters, so the modules are checked directly.
// weakspots can be listed now that its generate() stays inside the sandbox
// (it used to import Prisma and the session, which cannot load in a test).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MODULES: LearningModule<any, any, any>[] = [
  flashcardsModule,
  quizModule,
  askModule,
  explainerModule,
  weakspotsModule,
  summaryModule,
];

/** Modules that keep progress in the browser (Ask keeps it on the server). */
const WITH_PROGRESS_FIELDS = MODULES.filter(
  (m) => Object.keys(m.initialProgress as Record<string, unknown>).length > 0,
);

describe("module contract", () => {
  it.each(MODULES.map((m) => [m.key, m] as const))(
    "%s declares a complete contract",
    (_key, module) => {
      expect(module.key).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(module.name.length).toBeGreaterThan(0);
      expect(module.description.length).toBeGreaterThan(0);
      expect(typeof module.generate).toBe("function");
      expect(module.Renderer).toBeTruthy();
    },
  );

  it.each(MODULES.map((m) => [m.key, m] as const))(
    "%s accepts its own initialProgress",
    (_key, module) => {
      expect(() => module.progressSchema.parse(module.initialProgress)).not.toThrow();
    },
  );

  it.each(MODULES.map((m) => [m.key, m] as const))(
    "%s config schema fills defaults from an empty form",
    (_key, module) => {
      const parsed = module.configSchema.safeParse({});
      expect(parsed.success).toBe(true);
    },
  );

  it.each(MODULES.map((m) => [m.key, m] as const))(
    "%s config fields all exist in the config schema",
    (_key, module) => {
      const values: Record<string, unknown> = {};
      for (const field of module.configFields) {
        if (field.defaultValue !== undefined) values[field.name] = field.defaultValue;
      }
      expect(module.configSchema.safeParse(values).success).toBe(true);
    },
  );

  it("exposes unique keys", () => {
    const keys = MODULES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("flashcards", () => {
  it("rejects a payload with no cards", () => {
    expect(flashcardsModule.payloadSchema.safeParse({ cards: [] }).success).toBe(false);
  });

  it("summarizes progress as a percentage of known cards", () => {
    const payload = {
      cards: Array.from({ length: 4 }, (_, i) => ({
        front: `q${i}`,
        back: `a${i}`,
        sourceChunkIds: [],
      })),
    };
    const summary = flashcardsModule.summarizeProgress(
      { lastIndex: 1, known: [0, 1], unknown: [2] },
      payload,
    );
    expect(summary.percent).toBe(50);
    expect(summary.label).toBe("2/4 known");
  });

  it("clamps count to the allowed range", () => {
    expect(flashcardsModule.configSchema.safeParse({ count: 500 }).success).toBe(false);
    expect(flashcardsModule.configSchema.parse({ count: "20" })).toMatchObject({
      count: 20,
    });
  });
});

describe("quiz", () => {
  it("scores only submitted attempts", () => {
    const payload = {
      questions: [
        { question: "q1", options: ["a", "b"], correctIndex: 0, sourceChunkIds: [] },
        { question: "q2", options: ["a", "b"], correctIndex: 1, sourceChunkIds: [] },
      ],
    };

    const inProgress = quizModule.summarizeProgress(
      { answers: { "0": 0 }, submitted: false },
      payload,
    );
    expect(inProgress.label).toBe("1/2 answered");

    const submitted = quizModule.summarizeProgress(
      { answers: { "0": 0, "1": 0 }, submitted: true },
      payload,
    );
    expect(submitted.label).toBe("Scored 1/2");
    expect(submitted.percent).toBe(50);
  });

  it("requires at least two options per question", () => {
    expect(
      quizModule.payloadSchema.safeParse({
        questions: [{ question: "q", options: ["only"], correctIndex: 0 }],
      }).success,
    ).toBe(false);
  });
});

describe("summary", () => {
  it("rejects an empty key-points list", () => {
    expect(
      summaryModule.payloadSchema.safeParse({ title: "t", keyPoints: [] }).success,
    ).toBe(false);
  });

  it("marks a summary read once it has been viewed", () => {
    // the contract's second argument is the payload; summary ignores it
    const payload = {
      title: "Photosynthesis",
      keyPoints: ["Light is captured in chloroplasts."],
      outline: [],
      glossary: [],
      sourceChunkIds: [],
    };
    expect(summaryModule.summarizeProgress({ viewed: false }, payload)).toEqual({
      label: "Not read yet",
      percent: 0,
    });
    expect(summaryModule.summarizeProgress({ viewed: true }, payload)).toEqual({
      label: "Read",
      percent: 100,
    });
  });

  it("accepts a bullets-only payload with no outline or glossary", () => {
    const parsed = summaryModule.payloadSchema.safeParse({
      title: "Photosynthesis",
      keyPoints: ["Light is captured in chloroplasts."],
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects progress with unknown keys", () => {
    expect(summaryModule.progressSchema.safeParse({ viewed: true, extra: 1 }).success).toBe(
      false,
    );
  });
});

describe("progress validation", () => {
  // A module's progressSchema is the only thing standing between a client and
  // the stored state, so unknown keys must be rejected rather than stripped:
  // silently parsing junk to an empty value would wipe a learner's progress.
  it.each(MODULES.map((m) => [m.key, m] as const))(
    "%s rejects progress with unknown keys",
    (_key, module) => {
      expect(
        module.progressSchema.safeParse({ nonsense: true }).success,
      ).toBe(false);
    },
  );

  it.each(WITH_PROGRESS_FIELDS.map((m) => [m.key, m] as const))(
    "%s rejects progress with wrong field types",
    (_key, module) => {
      const bad = Object.fromEntries(
        Object.keys(module.initialProgress as Record<string, unknown>).map((k) => [
          k,
          Symbol.iterator.toString(),
        ]),
      );
      expect(module.progressSchema.safeParse(bad).success).toBe(false);
    },
  );
});

describe("learning events", () => {
  const deck = {
    cards: Array.from({ length: 3 }, (_, i) => ({
      front: `q${i}`,
      back: `a${i}`,
      sourceChunkIds: [],
    })),
  };
  const events = flashcardsModule.events!;

  it("a card reviewed either way counts — knowing it pays no more than not", () => {
    const known = events({
      previous: { lastIndex: 0, known: [], unknown: [] },
      next: { lastIndex: 1, known: [1], unknown: [] },
      payload: deck,
    });
    const reviewAgain = events({
      previous: { lastIndex: 0, known: [], unknown: [] },
      next: { lastIndex: 1, known: [], unknown: [1] },
      payload: deck,
    });
    // same XP either way: one event type, same key, same repeat
    const xpShape = (e: { type: string; key: string; repeat?: string }) => ({
      type: e.type,
      key: e.key,
      repeat: e.repeat,
    });
    expect(known.map(xpShape)).toEqual([
      { type: "card_reviewed", key: "card-1", repeat: "daily" },
    ]);
    expect(reviewAgain.map(xpShape)).toEqual(known.map(xpShape));
  });

  it("a reviewed card is mastery evidence for its concept — honestly", () => {
    const deckWithConcepts = {
      cards: [{ front: "q", back: "a", conceptName: "Calvin cycle", sourceChunkIds: [] }],
    };
    const [knew] = events({
      previous: null,
      next: { lastIndex: 0, known: [0], unknown: [] },
      payload: deckWithConcepts,
    });
    const [didNot] = events({
      previous: null,
      next: { lastIndex: 0, known: [], unknown: [0] },
      payload: deckWithConcepts,
    });
    expect(knew.evidence).toEqual([{ conceptNames: ["Calvin cycle"], correct: true }]);
    expect(didNot.evidence).toEqual([{ conceptNames: ["Calvin cycle"], correct: false }]);
  });

  it("a card without a concept says nothing about mastery", () => {
    const [event] = events({
      previous: null,
      next: { lastIndex: 0, known: [0], unknown: [] },
      payload: deck,
    });
    expect(event.evidence).toBeUndefined();
  });

  it("a submitted quiz is evidence per tagged question, right or wrong", () => {
    const tagged = {
      questions: [
        { question: "q1", options: ["a", "b"], correctIndex: 0, conceptName: "RuBisCO", sourceChunkIds: [] },
        { question: "q2", options: ["a", "b"], correctIndex: 1, conceptName: "Calvin cycle", sourceChunkIds: [] },
        { question: "q3", options: ["a", "b"], correctIndex: 1, sourceChunkIds: [] },
      ],
    };
    const [submitted] = quizModule.events!({
      previous: { answers: { "0": 0, "1": 0, "2": 1 }, submitted: false },
      next: { answers: { "0": 0, "1": 0, "2": 1 }, submitted: true },
      payload: tagged,
    });
    // the untagged third question adds nothing; XP is still one event
    expect(submitted.evidence).toEqual([
      { conceptNames: ["RuBisCO"], correct: true },
      { conceptNames: ["Calvin cycle"], correct: false },
    ]);
  });

  it("'Start over' is not a review", () => {
    expect(
      events({
        previous: { lastIndex: 2, known: [0, 1], unknown: [2] },
        next: { lastIndex: 0, known: [], unknown: [] },
        payload: deck,
      }),
    ).toEqual([]);
  });

  it("completing the deck counts once, when the last card becomes known", () => {
    const done = events({
      previous: { lastIndex: 1, known: [0, 1], unknown: [] },
      next: { lastIndex: 2, known: [0, 1, 2], unknown: [] },
      payload: deck,
    });
    expect(done.map((e) => e.type)).toEqual(["card_reviewed", "deck_completed"]);

    const again = events({
      previous: { lastIndex: 2, known: [0, 1, 2], unknown: [] },
      next: { lastIndex: 2, known: [0, 1, 2], unknown: [] },
      payload: deck,
    });
    expect(again).toEqual([]);
  });

  const quiz = {
    questions: [
      { question: "q1", options: ["a", "b"], correctIndex: 0, explanation: "e1", sourceChunkIds: [] },
      { question: "q2", options: ["a", "b"], correctIndex: 1, explanation: "e2", sourceChunkIds: [] },
    ],
  };

  it("a quiz counts when submitted, with its score — not on every click", () => {
    const quizEvents = quizModule.events!;
    expect(
      quizEvents({
        previous: { answers: {}, submitted: false },
        next: { answers: { "0": 0 }, submitted: false },
        payload: quiz,
      }),
    ).toEqual([]);

    const submitted = quizEvents({
      previous: { answers: { "0": 0, "1": 1 }, submitted: false },
      next: { answers: { "0": 0, "1": 1 }, submitted: true },
      payload: quiz,
    });
    expect(submitted).toEqual([
      { type: "quiz_submitted", key: "submitted", score: 100 },
      { type: "quiz_mastered", key: "mastered", score: 100 },
    ]);
  });
});

describe("quiz answer key", () => {
  const payload = {
    questions: [
      { question: "q1", options: ["a", "b"], correctIndex: 1, explanation: "why", sourceChunkIds: [] },
    ],
  };
  const clientPayload = quizModule.clientPayload!;

  it("stays on the server until the learner submits", () => {
    const before = clientPayload(payload, { answers: {}, submitted: false }, { canTeach: false });
    expect(JSON.stringify(before)).not.toContain("correctIndex");
    expect(JSON.stringify(before)).not.toContain("why");
    expect(before.questions[0].options).toEqual(["a", "b"]);
  });

  it("is revealed after submitting, and always shown to teachers", () => {
    expect(
      clientPayload(payload, { answers: { "0": 0 }, submitted: true }, { canTeach: false })
        .questions[0].correctIndex,
    ).toBe(1);
    expect(
      clientPayload(payload, { answers: {}, submitted: false }, { canTeach: true }).questions[0]
        .correctIndex,
    ).toBe(1);
  });
});
