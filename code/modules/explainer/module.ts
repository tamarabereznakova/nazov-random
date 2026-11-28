import { defineModule } from "@/lib/modules/types";
import { generateExplainer } from "./generate";
import { ExplainerRenderer } from "./Renderer";
import {
  explainerConfigSchema,
  explainerPayloadSchema,
  explainerProgressSchema,
  type ExplainerConfig,
  type ExplainerPayload,
  type ExplainerProgress,
} from "./schema";

export const explainerModule = defineModule<
  ExplainerConfig,
  ExplainerPayload,
  ExplainerProgress
>({
  key: "explainer",
  name: "Explainer",
  description:
    "Concept-by-concept explanations written from the course material, at the depth you choose, with examples and a read-aloud button.",
  icon: "Lightbulb",

  configSchema: explainerConfigSchema,
  payloadSchema: explainerPayloadSchema,
  progressSchema: explainerProgressSchema,

  configFields: [
    {
      name: "level",
      label: "Depth",
      type: "select",
      defaultValue: "standard",
      options: [
        { value: "simple", label: "Simple — plain language, first encounter" },
        { value: "standard", label: "Standard — clear and accurate" },
        { value: "deep", label: "Deep — mechanisms and connections" },
      ],
    },
    {
      name: "maxSections",
      label: "Concepts to explain",
      type: "number",
      defaultValue: 5,
      min: 1,
      max: 10,
      help: "The most important concepts in the selected documents come first.",
    },
    {
      name: "includeExamples",
      label: "Include examples",
      type: "checkbox",
      defaultValue: true,
    },
    {
      name: "focus",
      label: "Focus (optional)",
      type: "text",
      help: 'Narrow it to one topic, e.g. "Calvin cycle".',
    },
  ],

  initialProgress: { sectionsRead: [], lastSection: 0 },

  generate: generateExplainer,
  Renderer: ExplainerRenderer,

  summarizeProgress(progress, payload) {
    const total = payload.sections.length || 1;
    // count each valid section once; an index beyond the content (the module
    // was regenerated with fewer sections) must not push the figure past 100%
    const read = new Set(progress.sectionsRead.filter((i) => i < payload.sections.length)).size;
    return {
      label: `${read}/${total} sections read`,
      percent: Math.round((read / total) * 100),
    };
  },
});
