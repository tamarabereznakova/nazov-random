import type { ComponentType } from "react";
import type { z } from "zod";
import type { ChunkHit } from "@/lib/knowledge";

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
  /** Vector search across the selected documents. */
  search(query: string, limit?: number): Promise<ChunkHit[]>;
  /** Even coverage across the selected documents. */
  sample(maxChunks?: number): Promise<ChunkHit[]>;
  /** AI-extracted concepts for the selected documents. */
  concepts(): Promise<
    { id: string; name: string; definition: string; importance: number }[]
  >;
  /** The signed-in learner's mastery (0-1) by concept id; a missing entry
   *  means the concept was never practised. */
  getMastery(): Promise<Record<string, number>>;
  /** Titles and summaries of the selected documents. */
  documents(): Promise<{ id: string; title: string; summary: string }[]>;
  ai: {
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
    }): Promise<z.output<T>>;
    /** Whether calls are served from fixtures right now. */
    mocked(): Promise<boolean>;
  };
}

export interface RendererProps<TPayload, TProgress> {
  payload: TPayload;
  progress: TProgress;
  /** Persists progress for the signed-in user. Validated server-side against
   *  the module's own progressSchema. */
  onProgress(next: TProgress): void;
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
  type: "number" | "text" | "select" | "checkbox";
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
> {
  /** Stable key stored on ModuleInstance.moduleType. Never rename. */
  key: string;
  name: string;
  description: string;
  /** lucide-react icon name. */
  icon: string;

  configSchema: z.ZodType<TConfig>;
  payloadSchema: z.ZodType<TPayload>;
  progressSchema: z.ZodType<TProgress>;

  /** Descriptors for the teacher-facing config form. */
  configFields: ConfigField[];
  /** Progress value for a learner who has not started. */
  initialProgress: TProgress;

  generate(ctx: GenerateContext, config: TConfig): Promise<TPayload>;
  Renderer: ComponentType<RendererProps<TPayload, TProgress>>;
  summarizeProgress(progress: TProgress, payload: TPayload): ProgressSummary;

  /**
   * Optional hook: per-concept mastery (0-1) derived from a just-saved
   * progress state. Concepts are matched by name against the payload. A
   * module that does not track per-topic performance omits this and mastery
   * is simply never written for it.
   */
  masteryFromProgress?(
    progress: TProgress,
    payload: TPayload,
  ): Map<string, number>;
}

/** Helper that preserves inference when declaring a module. */
export function defineModule<TConfig, TPayload, TProgress>(
  module: LearningModule<TConfig, TPayload, TProgress>,
): LearningModule<TConfig, TPayload, TProgress> {
  return module;
}
