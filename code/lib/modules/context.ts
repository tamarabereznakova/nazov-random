import { ai } from "@/lib/ai/client";
import {
  getConcepts,
  getDocuments,
  getRepresentativeChunks,
  searchChunks,
} from "@/lib/knowledge";
import type { LearningEventDraft } from "@/lib/events/types";
import { masteryFor } from "@/lib/mastery";
import { scopedInbox } from "@/lib/questions";
import { scopedSubmissions } from "@/lib/tasks";
import { scopedCodeRuns } from "@/lib/code";
import type { ActionContext, GenerateContext, ModuleAi } from "./types";

/** The AI connector, narrowed to what modules may use. */
const moduleAi: ModuleAi = {
  mocked: () => ai.isMocked(),
  chat: (o) => ai.chat(o),
  structured: (o) => ai.structured(o),
};

/** Builds the sandbox handed to a module's generate(). */
export function createGenerateContext(opts: {
  courseId: string;
  documentIds: string[];
  ownerId: string;
}): GenerateContext {
  const { courseId, documentIds, ownerId } = opts;

  return {
    courseId,
    documentIds,
    ownerId,
    // the owner's, never the signed-in viewer's: an admin regenerating a
    // student's weak spots must still get the student's weak spots
    mastery: (conceptIds) => masteryFor(ownerId, conceptIds),
    search: (query, limit) => searchChunks({ query, documentIds, limit }),
    sample: (maxChunks) => getRepresentativeChunks({ documentIds, maxChunks }),
    async concepts() {
      const rows = await getConcepts(documentIds);
      return rows.map((c) => ({
        id: c.id,
        name: c.name,
        definition: c.definition,
        importance: c.importance,
      }));
    },
    async documents() {
      const rows = await getDocuments(documentIds);
      return rows.map((d) => ({ id: d.id, title: d.title, summary: d.summary }));
    },
    ai: moduleAi,
  };
}

/**
 * Builds the sandbox handed to a module action, plus the list its `emit`
 * fills. The caller (runModuleAction) has already authorized the viewer and
 * filtered `documentIds` to the module's course; this only wires things up.
 */
export function createActionContext<TConfig, TPayload>(opts: {
  courseId: string;
  moduleInstanceId: string;
  documentIds: string[];
  learnerId: string;
  viewerCanTeach: boolean;
  writable: boolean;
  config: TConfig;
  payload: TPayload | null;
}): { ctx: ActionContext<TConfig, TPayload>; emitted: LearningEventDraft[] } {
  const emitted: LearningEventDraft[] = [];

  const ctx: ActionContext<TConfig, TPayload> = {
    courseId: opts.courseId,
    moduleInstanceId: opts.moduleInstanceId,
    learnerId: opts.learnerId,
    viewerCanTeach: opts.viewerCanTeach,
    config: opts.config,
    payload: opts.payload,
    search: (query, limit) =>
      searchChunks({ query, documentIds: opts.documentIds, limit }),
    ai: moduleAi,
    questions: scopedInbox({
      courseId: opts.courseId,
      moduleInstanceId: opts.moduleInstanceId,
      learnerId: opts.learnerId,
      writable: opts.writable,
    }),
    tasks: scopedSubmissions({
      courseId: opts.courseId,
      moduleInstanceId: opts.moduleInstanceId,
      learnerId: opts.learnerId,
      viewerCanTeach: opts.viewerCanTeach,
      writable: opts.writable,
    }),
    code: scopedCodeRuns({
      courseId: opts.courseId,
      moduleInstanceId: opts.moduleInstanceId,
      learnerId: opts.learnerId,
      writable: opts.writable,
    }),
    emit(event) {
      // a read-only viewer (a teacher reading a student's module) must never
      // earn — or cost — the student anything
      if (!opts.writable) throw new Error("emit() is only available to write actions");
      emitted.push(event);
    },
  };

  return { ctx, emitted };
}
