import type { ComponentType } from "react";
import type { z } from "zod";
import type { ChunkHit } from "@/lib/knowledge";
import type { LearningEventDraft } from "@/lib/events/types";
import type { QuestionInbox } from "@/lib/questions/types";
import type { TaskSubmissions } from "@/lib/tasks/types";
import type { CodeRuns } from "@/lib/code/types";

/** The AI connector as a module sees it. */
export interface ModuleAi {
  chat(opts: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    temperature?: number;
  }): Promise<string>;
  structured<T extends z.ZodType>(opts: {
    messages: { role: "system" | "user" | "assistant"; content: string }[];
    schema: T;
    schemaName: string;
    temperature?: number;
    mock?: () => unknown;
    /**
     * Use the configured provider even when MOCK_AI is set in the environment,
     * falling back to `mock`. Mock mode switched on in the admin settings is
     * always respected.
     */
    preferReal?: boolean;
  }): Promise<z.output<T>>;
  /** Whether calls are served from fixtures right now. */
  mocked(): Promise<boolean>;
}

/**
 * Everything a module generator is allowed to touch.
 *
 * Deliberately narrow: a module gets retrieval and the AI connector, and
 * nothing else. It cannot reach the database, the session or the filesystem,
 * which is what makes adding a new module safe and fast.
 */
export interface GenerateContext {
  documentIds: string[];
  courseId: string;
  /** The user who created the module — for a private module, the student. */
  ownerId: string;
  /**
   * The owner's mastery (0–1) of the given concepts; concepts they never
   * practised are absent. Read-only: mastery is recorded from learning events.
   */
  mastery(conceptIds: string[]): Promise<Record<string, number>>;
  /** Vector search across the selected documents. */
  search(query: string, limit?: number): Promise<ChunkHit[]>;
  /** Even coverage across the selected documents. */
  sample(maxChunks?: number): Promise<ChunkHit[]>;
  /** AI-extracted concepts for the selected documents. */
  concepts(): Promise<
    { id: string; name: string; definition: string; importance: number }[]
  >;
  /** Titles and summaries of the selected documents. */
  documents(): Promise<{ id: string; title: string; summary: string }[]>;
  ai: ModuleAi;
}

/**
 * What a module's server-side action may touch: the run-time counterpart of
 * GenerateContext, and just as narrow. No database, no session — by the time
 * an action runs, the core has already decided who the learner is and whether
 * they may use this module.
 */
export interface ActionContext<TConfig = unknown, TPayload = unknown> {
  courseId: string;
  moduleInstanceId: string;
  /**
   * Whose data the call reads or writes. In a "write" action it is always the
   * signed-in learner. In a "read" action it is the module's owner when a
   * teacher opens a student's private module, read-only.
   */
  learnerId: string;
  /**
   * The signed-in viewer teaches this course (owner, co-teacher or admin).
   * A teacher may try a shared module, but some things make no sense for
   * them — Ask's "send this to my teacher", for one.
   */
  viewerCanTeach: boolean;
  config: TConfig;
  /** Latest generated content, or null when nothing was generated yet. */
  payload: TPayload | null;
  /** Vector search across this module's documents. */
  search(query: string, limit?: number): Promise<ChunkHit[]>;
  ai: ModuleAi;
  /** The course's question inbox, scoped to this learner and this module. */
  questions: QuestionInbox;
  /**
   * Hand-ins for a task module: the learner's own, and for the course's
   * teachers everyone's, with grading. Scoped to this module.
   */
  tasks: TaskSubmissions;
  /** A coding module's test runs: the learner's own, scoped to this module. */
  code: CodeRuns;
  /**
   * Reports something the learner did ("question_asked"). What it is worth —
   * XP, a streak day — is for the consumers to decide. "write" actions only.
   */
  emit(event: LearningEventDraft): void;
}

/** A server-side call a module's Renderer can make through `runAction`. */
export interface ModuleAction<TConfig, TPayload, TInput = unknown, TOutput = unknown> {
  /** "read" needs view access; "write" also needs the right to record
   *  progress, which a teacher reading a student's module does not have. */
  access: "read" | "write";
  /** Validated before `run` sees it — the browser is never trusted. */
  input: z.ZodType<TInput>;
  run(ctx: ActionContext<TConfig, TPayload>, input: TInput): Promise<TOutput>;
}

/**
 * Throw from an action for a problem the learner should read as-is ("you
 * have asked 25 questions today"). Any other error is logged on the server
 * and shown as a generic failure, so internals never reach the browser.
 */
export class ModuleActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleActionError";
  }
}

/**
 * Declares actions for one module, with each action's input type inferred
 * from its zod schema:
 *
 *   const action = actionsFor<AskConfig, AskPayload>();
 *   actions: { ask: action({ access: "write", input: schema, run: … }) }
 */
export function actionsFor<TConfig, TPayload>() {
  return function action<TSchema extends z.ZodType, TOutput>(def: {
    access: "read" | "write";
    input: TSchema;
    run(ctx: ActionContext<TConfig, TPayload>, input: z.output<TSchema>): Promise<TOutput>;
  }): ModuleAction<TConfig, TPayload, z.output<TSchema>, TOutput> {
    return def as ModuleAction<TConfig, TPayload, z.output<TSchema>, TOutput>;
  };
}

export interface RendererProps<TPayload, TProgress> {
  payload: TPayload;
  progress: TProgress;
  /** Persists progress for the signed-in user. Validated server-side against
   *  the module's own progressSchema. */
  onProgress(next: TProgress): void;
  /**
   * Calls one of the module's declared `actions` on the server and resolves
   * with its result. Rejects with an Error whose message is fit to show.
   * For changes made by the learner — not for loading data on mount; use
   * `initialData` for that.
   *
   * Always set by the module host. Optional so that a module can show another
   * module's Renderer inside its own (weakspots shows a deck or a quiz) without
   * having to know about server actions.
   */
  runAction?(name: string, input?: unknown): Promise<unknown>;
  /** What the module's `loadInitialData` returned, already on first paint. */
  initialData?: unknown;
  /**
   * Who is looking. `canTeach` is true for the course's teachers and admins,
   * so a module can show them a teacher's view instead of a student's.
   * Undefined means: render as for a learner.
   */
  viewer?: { canTeach: boolean };
  readOnly?: boolean;
}

export interface ProgressSummary {
  label: string;
  /** 0-100 */
  percent: number;
}

/** A field descriptor the generic config form renders. */
export interface ConfigField {
  name: string;
  label: string;
  /** "date" sends "YYYY-MM-DD", or nothing when left empty. */
  type: "number" | "text" | "select" | "checkbox" | "date";
  defaultValue?: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  help?: string;
}

export interface LearningModule<
  TConfig = unknown,
  TPayload = unknown,
  TProgress = unknown,
  TClientPayload = TPayload,
> {
  /** Stable key stored on ModuleInstance.moduleType. Never rename. */
  key: string;
  name: string;
  description: string;
  /** lucide-react icon name. */
  icon: string;
  /**
   * Built from its creator's own learning data (weak spots reads their
   * mastery). Only students can create one: a teacher's copy shared with the
   * class would show every student the teacher's data.
   */
  personal?: boolean;
  /**
   * Set by teachers for their class (a task, an assignment). Only the
   * course's teachers can create one; students never see it offered.
   */
  forTeachers?: boolean;

  configSchema: z.ZodType<TConfig>;
  payloadSchema: z.ZodType<TPayload>;
  progressSchema: z.ZodType<TProgress>;

  /** Descriptors for the teacher-facing config form. */
  configFields: ConfigField[];
  /** Progress value for a learner who has not started. */
  initialProgress: TProgress;

  generate(ctx: GenerateContext, config: TConfig): Promise<TPayload>;
  Renderer: ComponentType<RendererProps<TClientPayload, TProgress>>;
  summarizeProgress(progress: TProgress, payload: TPayload): ProgressSummary;

  /**
   * What the browser may see of the payload, given the learner's progress.
   * Runs on the server. Leave it out when the whole payload is safe to send —
   * most modules. The quiz uses it to keep its answer key on the server until
   * the learner has submitted.
   */
  clientPayload?(
    payload: TPayload,
    progress: TProgress,
    viewer: { canTeach: boolean },
  ): TClientPayload;

  /**
   * Learning events implied by a progress change ("card 3 was reviewed", "the
   * quiz was submitted"). Pure. Runs on the server against the stored payload,
   * so a client cannot claim more than its saved progress shows. Gamification
   * and any future consumer listen to these; the module never knows about them.
   */
  events?(change: {
    previous: TProgress | null;
    next: TProgress;
    payload: TPayload;
  }): LearningEventDraft[];

  /** Server-side calls the Renderer can make through `runAction`. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actions?: Record<string, ModuleAction<TConfig, TPayload, any, any>>;

  /**
   * Data the Renderer needs on first paint (the Ask conversation so far),
   * loaded on the server by the host page with the same read-only context as
   * a "read" action. It arrives as the Renderer's `initialData` prop.
   *
   * Use this rather than calling an action from an effect on mount: server
   * actions are meant for changes, and one fired during the first load can
   * run before the router is ready and never resolve.
   */
  loadInitialData?(ctx: ActionContext<TConfig, TPayload>): Promise<unknown>;
}

/** Helper that preserves inference when declaring a module. */
export function defineModule<TConfig, TPayload, TProgress, TClientPayload = TPayload>(
  module: LearningModule<TConfig, TPayload, TProgress, TClientPayload>,
): LearningModule<TConfig, TPayload, TProgress, TClientPayload> {
  return module;
}
