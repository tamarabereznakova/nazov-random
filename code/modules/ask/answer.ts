import { z } from "zod";
import type { ChunkHit } from "@/lib/knowledge";
import {
  hintEvidence,
  hintedConcepts,
  mockMaterialHint,
  nextHintLevel,
  socraticMaterialPrompt,
  socraticOutputSchema,
  withoutSolutionCode,
  type HintLevel,
} from "@/lib/ai/socratic";
import type { Citation, ThreadItem } from "@/lib/questions/types";
import { ModuleActionError, type ActionContext } from "@/lib/modules/types";
import { citedPassages, excerptOf, renumberMarkers } from "./citations";
import { MAX_QUESTIONS_PER_DAY, type AskConfig, type AskPayload } from "./schema";

/** How many passages the model gets to read per question. */
const PASSAGES = 6;
/** How many earlier exchanges are replayed so follow-ups make sense. */
const HISTORY = 2;

type DirectStyle = Exclude<AskConfig["answerStyle"], "socratic">;

const STYLE: Record<DirectStyle, string> = {
  short: "Answer in 2-4 sentences.",
  detailed: "Answer thoroughly, in a few short paragraphs.",
};

/** What the learner's bubble says when they ask for the next hint. */
export const NEXT_HINT_TEXT = "Give me the next hint, please.";

/** The system prompt a module's answer style uses. */
export function promptFor(style: AskConfig["answerStyle"]): string {
  return style === "socratic" ? socraticMaterialPrompt() : systemPrompt(style);
}

function systemPrompt(style: DirectStyle): string {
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

function checkDailyLimit(count: number) {
  if (count >= MAX_QUESTIONS_PER_DAY) {
    throw new ModuleActionError(
      `You have asked ${MAX_QUESTIONS_PER_DAY} questions here today — that's the daily limit. Come back tomorrow!`,
    );
  }
}

/**
 * The "ask" action: retrieve, answer from the retrieved passages only (or, in
 * Socratic mode, give a hint), store the exchange in the learner's thread, and
 * report it as a learning event.
 */
export async function askTheMaterial(
  ctx: ActionContext<AskConfig, AskPayload>,
  question: string,
): Promise<ThreadItem> {
  checkDailyLimit(await ctx.questions.countToday());

  const thread = await ctx.questions.thread();
  const history = thread.slice(-HISTORY);

  // A short follow-up ("and the second stage?") retrieves poorly on its own,
  // so it is searched together with the previous question.
  const previous = history.at(-1)?.text;
  const query =
    previous && question.split(/\s+/).length < 8 ? `${previous}\n${question}` : question;
  const hits = await ctx.search(query, PASSAGES);

  if (hits.length === 0) {
    const item = await ctx.questions.record({
      text: question,
      aiAnswer:
        "I couldn't find anything about this in your course material. Your teacher can help with this one.",
      citations: [],
      answerable: false,
    });
    ctx.emit({ type: "question_asked", key: item.id });
    return item;
  }

  if (ctx.config.answerStyle === "socratic") {
    const hint = await tutorFromPassages(ctx, { question, hits, history, thread });
    const item = await ctx.questions.record({ text: question, ...hint });
    ctx.emit({ type: "question_asked", key: item.id });
    emitHint(ctx, item);
    return item;
  }

  const { answer, citations, answerable } = await answerFromPassages(
    ctx,
    ctx.config.answerStyle,
    question,
    hits,
    history,
  );
  const item = await ctx.questions.record({ text: question, aiAnswer: answer, citations, answerable });
  ctx.emit({ type: "question_asked", key: item.id });
  return item;
}

/**
 * "Give me the next hint": one rung up the ladder on the concept of one of
 * the learner's own tutored questions. The level comes from the stored
 * thread, so asking again and again still ends at hint 3 — never the answer.
 */
export async function nextHint(
  ctx: ActionContext<AskConfig, AskPayload>,
  questionId: string,
): Promise<ThreadItem> {
  checkDailyLimit(await ctx.questions.countToday());

  const thread = await ctx.questions.thread();
  const asked = thread.find((q) => q.id === questionId);
  if (!asked?.concept || !asked.hintLevel) {
    throw new ModuleActionError("There's no hint to continue here. Ask your question again.");
  }
  const level = nextHintLevel(thread, asked.concept);

  // the learner's own words, not "give me the next hint"
  const original =
    thread.find((q) => q.concept === asked.concept && q.text !== NEXT_HINT_TEXT)?.text ??
    asked.text;
  const hits = await ctx.search(original, PASSAGES);
  if (hits.length === 0) {
    throw new ModuleActionError("I couldn't find this in your course material any more.");
  }

  const hint = await tutorFromPassages(ctx, {
    question: original,
    hits,
    history: thread.slice(-HISTORY),
    thread,
    forced: { concept: asked.concept, level },
  });
  const item = await ctx.questions.record({ text: NEXT_HINT_TEXT, ...hint });
  emitHint(ctx, item);
  return item;
}

/** A hint is a learning event: weak spots and the teacher's insights read it. */
function emitHint(ctx: ActionContext<AskConfig, AskPayload>, item: ThreadItem) {
  if (!item.hintLevel || !item.concept) return;
  ctx.emit({
    type: "hint_requested",
    key: item.id,
    evidence: hintEvidence(item.concept, item.hintLevel as HintLevel),
  });
}

/**
 * The Socratic tutor over the retrieved passages. The model names the
 * concept; the level is then decided from the thread (nextHintLevel), not by
 * the model and not by the learner. When the model gave a different rung than
 * the thread calls for, it is asked once more for exactly that rung.
 */
async function tutorFromPassages(
  ctx: ActionContext<AskConfig, AskPayload>,
  opts: {
    question: string;
    hits: ChunkHit[];
    history: ThreadItem[];
    thread: ThreadItem[];
    /** "next hint": the concept and the level are already known. */
    forced?: { concept: string; level: HintLevel };
  },
): Promise<{
  aiAnswer: string;
  citations: Citation[];
  answerable: boolean;
  hintLevel: number | null;
  concept: string | null;
}> {
  const { question, hits, history, thread, forced } = opts;
  const passages = numberedPassages(hits);

  const call = (target: { concept: string; level: HintLevel } | null) =>
    ctx.ai.structured({
      schemaName: "socratic_hint",
      schema: socraticOutputSchema,
      temperature: 0.3,
      messages: [
        { role: "system", content: socraticMaterialPrompt() },
        ...history.flatMap((h) => [
          { role: "user" as const, content: h.text },
          { role: "assistant" as const, content: h.aiAnswer },
        ]),
        {
          role: "user",
          content: [
            `Student's question: ${question}`,
            `Concepts already hinted at in this conversation:\n${hintedConcepts(thread)}`,
            target
              ? `Give hint level ${target.level} on the concept "${target.concept}" (reuse that exact concept name).`
              : "If this is about a concept already hinted at, give the next level on it and reuse its name; otherwise give level 1.",
            `Course material:\n${passages}`,
          ].join("\n\n"),
        },
      ],
      mock: () => {
        const concept = target?.concept ?? hits[0].headingPath.at(-1) ?? hits[0].documentTitle;
        const level = target?.level ?? nextHintLevel(thread, concept);
        return {
          hint: mockMaterialHint({
            level,
            concept,
            excerpt: excerptOf(hits[0].content, 160),
            question,
          }),
          concept,
          hintLevel: level,
          sources: [1],
          answerable: true,
        };
      },
    });

  let result = await call(forced ?? null);
  const concept = forced?.concept ?? result.concept.trim();
  const level = forced?.level ?? nextHintLevel(thread, concept);
  if (result.answerable && result.hintLevel !== level) {
    result = await call({ concept, level });
  }

  const cited = result.answerable ? citedPassages(result.hint, result.sources, hits.length) : [];
  return {
    aiAnswer: renumberMarkers(withoutSolutionCode(result.hint), cited),
    answerable: result.answerable,
    citations: toCitations(cited, hits),
    hintLevel: result.answerable ? level : null,
    concept: result.answerable ? concept : null,
  };
}

function numberedPassages(hits: ChunkHit[]): string {
  return hits
    .map((h, i) => {
      const where = [h.documentTitle, ...h.headingPath].join(" > ");
      return `[${i + 1}] (${where})\n${h.content}`;
    })
    .join("\n\n");
}

function toCitations(cited: number[], hits: ChunkHit[]): Citation[] {
  return cited.map((n) => {
    const hit = hits[n - 1];
    return {
      chunkId: hit.id,
      documentTitle: hit.documentTitle,
      headingPath: hit.headingPath,
      excerpt: excerptOf(hit.content),
    };
  });
}

async function answerFromPassages(
  ctx: ActionContext<AskConfig, AskPayload>,
  style: DirectStyle,
  question: string,
  hits: ChunkHit[],
  history: ThreadItem[],
): Promise<{ answer: string; citations: Citation[]; answerable: boolean }> {
  const result = await ctx.ai.structured({
    schemaName: "ask_answer",
    schema: modelOutputSchema,
    temperature: 0.2,
    messages: [
      { role: "system", content: systemPrompt(style) },
      // earlier exchanges, so "can you say that more simply?" has a referent
      ...history.flatMap((h) => [
        { role: "user" as const, content: h.text },
        { role: "assistant" as const, content: h.aiAnswer },
      ]),
      {
        role: "user",
        content: `Question: ${question}\n\nCourse material:\n${numberedPassages(hits)}`,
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
    citations: toCitations(cited, hits),
  };
}
