import { askModule } from "@/modules/ask/module";
import { codingModule } from "@/modules/coding/module";
import { flashcardsModule } from "@/modules/flashcards/module";
import { explainerModule } from "@/modules/explainer/module";
import { quizModule } from "@/modules/quiz/module";
import { summaryModule } from "@/modules/summary/module";
import { tasksModule } from "@/modules/tasks/module";
import type { LearningModule } from "./types";
import { weakspotsModule } from "@/modules/weakspots/module";

/**
 * Every available module, registered explicitly.
 *
 * Explicit imports over filesystem globbing: the registry stays type-safe,
 * tree-shakeable and obvious. Adding a module is one folder plus one line
 * here — nothing else in lib/ or app/ changes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MODULES: LearningModule<any, any, any>[] = [
  flashcardsModule,
  quizModule,
  askModule,
  explainerModule,
  weakspotsModule,
  summaryModule,
  tasksModule,
  codingModule,
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function listModules(): LearningModule<any, any, any>[] {
  return MODULES;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getModule(key: string): LearningModule<any, any, any> {
  const found = MODULES.find((m) => m.key === key);
  if (!found) throw new Error(`Unknown module type: ${key}`);
  return found;
}

export function hasModule(key: string): boolean {
  return MODULES.some((m) => m.key === key);
}
