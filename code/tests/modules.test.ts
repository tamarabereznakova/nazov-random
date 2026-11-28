import { describe, expect, it } from "vitest";
import { flashcardsModule } from "@/modules/flashcards/module";
import { quizModule } from "@/modules/quiz/module";
import { summaryModule } from "@/modules/summary/module";
import type { LearningModule } from "@/lib/modules/types";

// Registry is not imported here: it pulls in the Prisma client and the OpenAI
// connector. The contract is what matters, so the modules are checked directly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MODULES: LearningModule<any, any, any>[] = [flashcardsModule, quizModule, summaryModule];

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
    expect(summaryModule.summarizeProgress({ viewed: false })).toEqual({
      label: "Not read yet",
      percent: 0,
    });
    expect(summaryModule.summarizeProgress({ viewed: true })).toEqual({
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

  it.each(MODULES.map((m) => [m.key, m] as const))(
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
