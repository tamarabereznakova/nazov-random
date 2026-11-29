import { defineModule } from "@/lib/modules/types";
import { generateSummary } from "./generate";
import { SummaryRenderer } from "./Renderer";
import {
  summaryConfigSchema,
  summaryPayloadSchema,
  summaryProgressSchema,
  type SummaryConfig,
  type SummaryPayload,
  type SummaryProgress,
} from "./schema";

export const summaryModule = defineModule<SummaryConfig, SummaryPayload, SummaryProgress>({
  key: "summary",
  name: "Summary",
  description:
    "A structured revision summary — key points, an outline and a glossary — generated from the course material.",
  icon: "BookOpen",

  configSchema: summaryConfigSchema,
  payloadSchema: summaryPayloadSchema,
  progressSchema: summaryProgressSchema,

  configFields: [
    {
      name: "length",
      label: "Length",
      type: "select",
      defaultValue: "full",
      options: [
        { value: "short", label: "Short — the essentials" },
        { value: "full", label: "Full — comprehensive" },
      ],
    },
    {
      name: "format",
      label: "Format",
      type: "select",
      defaultValue: "outline",
      options: [
        { value: "outline", label: "Structured outline" },
        { value: "bullets", label: "Flat bullet points" },
      ],
    },
  ],

  initialProgress: { viewed: false },

  generate: generateSummary,
  Renderer: SummaryRenderer,

  summarizeProgress(progress) {
    return progress.viewed
      ? { label: "Read", percent: 100 }
      : { label: "Not read yet", percent: 0 };
  },
});
