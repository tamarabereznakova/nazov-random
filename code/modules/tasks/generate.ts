import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import {
  rubricCriterionSchema,
  tasksPayloadSchema,
  type RubricCriterion,
  type TasksConfig,
  type TasksPayload,
} from "./schema";

const SYSTEM = `You write a coursework task (an assignment) for students from course material.

Rules:
- The task must be doable from the supplied material; never require facts it does not contain.
- Follow the teacher's request. If the material does not cover it, set the closest task the material does support, keeping the kind of work the teacher asked for.
- Instructions speak to the student ("you"), are concrete, and say exactly what to produce.
- Prefer tasks that make students apply or explain the material, not copy it.
- Deliverables list each thing the student hands in, as short checklist items.
- The rubric has 3-5 criteria whose points add up to 100; each says what a full-marks answer does.
- Students hand in text, so never ask for drawings, files or videos.`;

const modelOutputSchema = z.object({
  title: z.string().min(1).describe("Short title of the task"),
  instructions: z
    .string()
    .min(1)
    .describe("2-4 short paragraphs of plain text, separated by blank lines"),
  deliverables: z.array(z.string().min(1)).min(1).max(6),
  rubric: z.array(rubricCriterionSchema).min(2).max(6),
});

function mockTask(config: TasksConfig): z.input<typeof modelOutputSchema> {
  return {
    title: "[MOCK_AI] Task",
    instructions: config.brief
      ? `[MOCK_AI] ${config.brief}`
      : "[MOCK_AI] Explain the main idea of the material in your own words, and add an example of your own.",
    deliverables: [
      "[MOCK_AI] A written answer of 150-300 words",
      "[MOCK_AI] One example of your own",
    ],
    rubric: [
      { criterion: "Accuracy", description: "[MOCK_AI] Everything matches the material.", points: 40 },
      { criterion: "Understanding", description: "[MOCK_AI] Explains why, not just what.", points: 40 },
      { criterion: "Clarity", description: "[MOCK_AI] Clear and well organised.", points: 20 },
    ],
  };
}

/**
 * Scales rubric points to add up to exactly 100, so a grade reads as a
 * percentage whatever the model returned. Largest remainders get the leftover
 * points; every criterion keeps at least one.
 */
export function normalizeRubric(rubric: RubricCriterion[]): RubricCriterion[] {
  const total = rubric.reduce((sum, c) => sum + c.points, 0);
  if (total === 100 || total <= 0) return rubric;

  const exact = rubric.map((c) => (c.points / total) * 100);
  const points = exact.map((x) => Math.max(1, Math.floor(x)));
  const byRemainder = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest)
    .map(({ i }) => i);

  let missing = 100 - points.reduce((sum, p) => sum + p, 0);
  for (let k = 0; missing > 0; k = (k + 1) % byRemainder.length, missing--) {
    points[byRemainder[k]]++;
  }
  // only the at-least-one floor can overshoot: take it back from the largest
  for (; missing < 0; missing++) points[points.indexOf(Math.max(...points))]--;

  return rubric.map((c, i) => ({ ...c, points: points[i] }));
}

export async function generateTask(
  ctx: GenerateContext,
  config: TasksConfig,
): Promise<TasksPayload> {
  const [documents, chunks] = await Promise.all([
    ctx.documents(),
    // a brief names the topic, so search for it; otherwise cover the material
    config.brief ? ctx.search(config.brief, 12) : ctx.sample(16),
  ]);

  if (chunks.length === 0) {
    throw new Error("The selected documents have no indexed content yet. Run ingestion first.");
  }

  const material = chunks.map((c) => `--- ${c.documentTitle}\n${c.content}`).join("\n\n");

  const result = await ctx.ai.structured({
    schemaName: "task",
    schema: modelOutputSchema,
    temperature: 0.4,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          `Documents: ${documents.map((d) => d.title).join(", ") || "(untitled)"}`,
          config.brief
            ? `The teacher wants this task: ${config.brief}`
            : "Choose one central topic of the material and set a task that makes students apply it.",
          config.criteria ? `The rubric should weigh: ${config.criteria}` : "",
          `\nMaterial:\n"""\n${material.slice(0, 24_000)}\n"""`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ],
    mock: () => mockTask(config),
  });

  return tasksPayloadSchema.parse({
    title: result.title,
    instructions: result.instructions,
    deliverables: result.deliverables,
    rubric: normalizeRubric(result.rubric),
    dueDate: config.dueDate ?? null,
    aiFeedback: config.aiFeedback,
    sourceChunkIds: chunks.slice(0, 5).map((c) => c.id),
  });
}
