"use client";

import { createElement, type ComponentType } from "react";
import { AskRenderer } from "@/modules/ask/Renderer";
import { CodingRenderer } from "@/modules/coding/Renderer";
import { FlashcardsRenderer } from "@/modules/flashcards/Renderer";
import { ExplainerRenderer } from "@/modules/explainer/Renderer";
import { QuizRenderer } from "@/modules/quiz/Renderer";
import { WeakspotsRenderer } from "@/modules/weakspots/Renderer";
import { SummaryRenderer } from "@/modules/summary/Renderer";
import { TasksRenderer } from "@/modules/tasks/Renderer";

/**
 * Client-side half of the registry.
 *
 * Renderers live here rather than in registry.ts because registry.ts pulls in
 * each module's generate() — and with it the OpenAI connector and Prisma,
 * which must never reach the browser bundle.
 *
 * Adding a module means: one folder, one line in registry.ts, one line here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const RENDERERS: Record<string, ComponentType<any>> = {
  flashcards: FlashcardsRenderer,
  quiz: QuizRenderer,
  ask: AskRenderer,
  explainer: ExplainerRenderer,
  weakspots: WeakspotsRenderer,
  summary: SummaryRenderer,
  tasks: TasksRenderer,
  coding: CodingRenderer,
};

export interface ModuleRendererProps {
  moduleType: string;
  payload: unknown;
  progress: unknown;
  onProgress(next: unknown): void;
  runAction(name: string, input?: unknown): Promise<unknown>;
  initialData?: unknown;
  viewer?: { canTeach: boolean };
  readOnly?: boolean;
}

/**
 * Renders whichever module the instance declares.
 *
 * createElement rather than JSX: the component is looked up from a
 * module-scope constant, so its identity is stable across renders, but a
 * capitalised local in JSX trips the static-components lint rule.
 */
export function ModuleRenderer({ moduleType, ...props }: ModuleRendererProps) {
  const renderer = RENDERERS[moduleType];

  if (!renderer) {
    return (
      <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
        No renderer is registered for module type &quot;{moduleType}&quot;.
      </p>
    );
  }

  return createElement(renderer, props);
}

export function hasRenderer(moduleType: string): boolean {
  return moduleType in RENDERERS;
}
