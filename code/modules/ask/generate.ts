import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import { askPayloadSchema, type AskConfig, type AskPayload } from "./schema";

const SYSTEM = `You help students get started asking questions about their course material.

Write:
- "intro": one short, friendly sentence saying what the material covers. No "this document".
- "starterQuestions": 4 questions a student might genuinely ask about it — concrete,
  different from each other, answerable from the material, each under 90 characters.
Write in the language of the material.`;

const modelOutputSchema = z.object({
  intro: z.string().min(1),
  starterQuestions: z.array(z.string().min(1)).min(1).max(6),
});

/**
 * Generation for Ask is light: the real content is the live conversation.
 * This only prepares an introduction and a few starter questions, so the
 * empty screen invites a first question instead of staring back.
 */
export async function generateAsk(
  ctx: GenerateContext,
  config: AskConfig,
): Promise<AskPayload> {
  const [documents, chunks] = await Promise.all([ctx.documents(), ctx.sample(12)]);

  if (chunks.length === 0) {
    throw new Error(
      "The selected documents have no indexed content yet. Run ingestion first.",
    );
  }

  const material = chunks
    .map((c) => {
      const heading = c.headingPath.length ? ` [${c.headingPath.join(" > ")}]` : "";
      return `--- ${c.documentTitle}${heading}\n${c.content}`;
    })
    .join("\n\n");

  const titles = documents.map((d) => d.title).join(", ") || "your course material";

  const result = await ctx.ai.structured({
    schemaName: "ask_starters",
    schema: modelOutputSchema,
    temperature: 0.5,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `Documents: ${titles}\n\nMaterial:\n"""\n${material.slice(0, 16_000)}\n"""`,
      },
    ],
    mock: () => ({
      intro: `Ask anything about ${titles}. Answers come from your course material.`,
      starterQuestions: mockStarters(chunks.map((c) => c.headingPath.at(-1))),
    }),
  });

  return askPayloadSchema.parse({
    intro: result.intro,
    starterQuestions: result.starterQuestions.slice(0, 4),
    allowEscalation: config.allowEscalation,
    socratic: config.answerStyle === "socratic",
  });
}

/** Offline starters built from the material's own section headings. */
function mockStarters(headings: (string | undefined)[]): string[] {
  const unique = [...new Set(headings.filter((h): h is string => Boolean(h)))];
  const questions = unique
    .slice(0, 4)
    .map((h) => `Can you explain ${h.replace(/^The /, "the ")}?`);
  return questions.length > 0 ? questions : ["What is this material about?"];
}
