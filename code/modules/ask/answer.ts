import { z } from "zod";
import type { ChunkHit } from "@/lib/knowledge";
import type { Citation, ThreadItem } from "@/lib/questions/types";
import { ModuleActionError, type ActionContext } from "@/lib/modules/types";
import { citedPassages, excerptOf, renumberMarkers } from "./citations";
import { MAX_QUESTIONS_PER_DAY, type AskConfig, type AskPayload } from "./schema";

/** How many passages the model gets to read per question. */
const PASSAGES = 6;
/** How many earlier exchanges are replayed so follow-ups make sense. */
const HISTORY = 2;

const STYLE: Record<AskConfig["answerStyle"], string> = {
  short: "Answer in 2-4 sentences.",
  detailed: "Answer thoroughly, in a few short paragraphs.",
};

function systemPrompt(style: AskConfig["answerStyle"]): string {
  return `You are a patient study helper. A student asks about their course, and you answer using ONLY the numbered passages from their course material.

Rules:
- If the passages answer the question: ${STYLE[style]} Use plain language a student understands.
- Put the number of each passage you relied on right after the sentence it supports, like [1] or [2][3].
- If the passages do not contain the answer, say so kindly in one or two sentences, set "answerable" to false, and do not guess or use outside knowledge.
- Answer in the language the question is written in.
- Say "your course material", never "passages" or "chunks".`;
}

const modelOutputSchema = z.object({
  answer: z.string().min(1),
  /** 1-based passage numbers the answer relied on. */
  sources: z.array(z.number().int()).default([]),
  /** Whether the passages actually answer the question. */
  answerable: z.boolean(),
});

/**
 * The "ask" action: retrieve, answer from the retrieved passages only, store
 * the exchange in the learner's thread, and report it as a learning event.
 */
export async function askTheMaterial(
  ctx: ActionContext<AskConfig, AskPayload>,
  question: string,
): Promise<ThreadItem> {
  if ((await ctx.questions.countToday()) >= MAX_QUESTIONS_PER_DAY) {
    throw new ModuleActionError(
      `You have asked ${MAX_QUESTIONS_PER_DAY} questions here today — that's the daily limit. Come back tomorrow!`,
    );
  }

  const history = (await ctx.questions.thread()).slice(-HISTORY);

  // A short follow-up ("and the second stage?") retrieves poorly on its own,
  // so it is searched together with the previous question.
  const previous = history.at(-1)?.text;
  const query =
    previous && question.split(/\s+/).length < 8 ? `${previous}\n${question}` : question;
  const hits = await ctx.search(query, PASSAGES);

  const { answer, citations, answerable } =
    hits.length === 0
      ? {
          answer:
            "I couldn't find anything about this in your course material. Your teacher can help with this one.",
          citations: [],
          answerable: false,
        }
      : await answerFromPassages(ctx, question, hits, history);

  const item = await ctx.questions.record({ text: question, aiAnswer: answer, citations, answerable });
  ctx.emit({ type: "question_asked", key: item.id });
  return item;
}

async function answerFromPassages(
  ctx: ActionContext<AskConfig, AskPayload>,
  question: string,
  hits: ChunkHit[],
  history: ThreadItem[],
): Promise<{ answer: string; citations: Citation[]; answerable: boolean }> {
  const passages = hits
    .map((h, i) => {
      const where = [h.documentTitle, ...h.headingPath].join(" > ");
      return `[${i + 1}] (${where})\n${h.content}`;
    })
    .join("\n\n");

  const result = await ctx.ai.structured({
    schemaName: "ask_answer",
    schema: modelOutputSchema,
    temperature: 0.2,
    messages: [
      { role: "system", content: systemPrompt(ctx.config.answerStyle) },
      // earlier exchanges, so "can you say that more simply?" has a referent
      ...history.flatMap((h) => [
        { role: "user" as const, content: h.text },
        { role: "assistant" as const, content: h.aiAnswer },
      ]),
      {
        role: "user",
        content: `Question: ${question}\n\nCourse material:\n${passages}`,
      },
    ],
    mock: () => ({
      answer: `[MOCK_AI] This is an offline placeholder, not a real answer. The closest part of your material says: "${excerptOf(hits[0].content, 220)}" [1]`,
      sources: [1],
      answerable: true,
    }),
  });

  // An answer the model says the material does not support gets no sources:
  // showing passages next to "I don't know" would look like they back it up.
  // It also files the question under "not covered" in the teacher's view.
  const cited = result.answerable
    ? citedPassages(result.answer, result.sources, hits.length)
    : [];

  return {
    answer: renumberMarkers(result.answer, cited),
    answerable: result.answerable,
    citations: cited.map((n) => {
      const hit = hits[n - 1];
      return {
        chunkId: hit.id,
        documentTitle: hit.documentTitle,
        headingPath: hit.headingPath,
        excerpt: excerptOf(hit.content),
      };
    }),
  };
}
