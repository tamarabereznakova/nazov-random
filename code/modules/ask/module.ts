import { z } from "zod";
import { actionsFor, defineModule, ModuleActionError } from "@/lib/modules/types";
import { askTheMaterial, nextHint } from "./answer";
import { generateAsk } from "./generate";
import { AskRenderer } from "./Renderer";
import {
  askConfigSchema,
  askInputSchema,
  askPayloadSchema,
  askProgressSchema,
  escalateInputSchema,
  nextHintInputSchema,
  type AskConfig,
  type AskPayload,
  type AskProgress,
} from "./schema";

/**
 * Ask: students ask follow-up questions and get answers drawn only from the
 * course material, with sources. Anything the material does not cover can be
 * sent on to the teacher, who answers it from the course's Questions page.
 *
 * Unlike flashcards or a quiz, the content is the live conversation, so the
 * module does its work in `actions` rather than in `generate`.
 */
const action = actionsFor<AskConfig, AskPayload>();

export const askModule = defineModule<AskConfig, AskPayload, AskProgress>({
  key: "ask",
  name: "Ask",
  description:
    "Ask questions about the material and get answers with sources. Anything it can't answer can go to the teacher.",
  icon: "MessageCircleQuestion",

  configSchema: askConfigSchema,
  payloadSchema: askPayloadSchema,
  progressSchema: askProgressSchema,

  configFields: [
    {
      name: "answerStyle",
      label: "Answers",
      type: "select",
      defaultValue: "short",
      options: [
        { value: "short", label: "Short and to the point" },
        { value: "detailed", label: "Detailed explanations" },
        { value: "socratic", label: "Socratic (hints, never the answer)" },
      ],
    },
    {
      name: "allowEscalation",
      label: "Let students send questions to the teacher",
      type: "checkbox",
      defaultValue: true,
    },
  ],

  initialProgress: {},

  generate: generateAsk,
  Renderer: AskRenderer,

  // never called: Ask saves no progress (see askProgressSchema)
  summarizeProgress: () => ({ label: "", percent: 0 }),

  // the conversation so far, rendered with the page — no spinner, and no
  // server action fired from an effect while the page is still loading
  loadInitialData: async (ctx) => ({
    items: await ctx.questions.thread(),
    // teachers get a way to the questions students send them
    questionsHref: ctx.viewerCanTeach ? `/courses/${ctx.courseId}/questions` : undefined,
  }),

  actions: {
    /** The learner's conversation so far. Read access, so a teacher can read
     *  a student's private Ask module too. */
    thread: action({
      access: "read",
      input: z.object({}),
      run: async (ctx) => ({ items: await ctx.questions.thread() }),
    }),

    ask: action({
      access: "write",
      input: askInputSchema,
      run: async (ctx, { question }) => ({ item: await askTheMaterial(ctx, question) }),
    }),

    /** Socratic mode: the next rung of the hint ladder on the same concept. */
    nextHint: action({
      access: "write",
      input: nextHintInputSchema,
      run: async (ctx, { questionId }) => ({ item: await nextHint(ctx, questionId) }),
    }),

    escalate: action({
      access: "write",
      input: escalateInputSchema,
      run: async (ctx, { questionId }) => {
        // a teacher trying the module has no teacher to send it to (and the
        // Questions page shows students' questions only)
        if (ctx.viewerCanTeach) {
          throw new ModuleActionError(
            "You teach this course, so there's no teacher to send this to. Questions students send you arrive on the course's Questions page.",
          );
        }
        if (!ctx.config.allowEscalation) {
          throw new ModuleActionError(
            "Sending questions to the teacher is switched off for this module.",
          );
        }
        return { item: await ctx.questions.escalate(questionId) };
      },
    }),
  },
});
