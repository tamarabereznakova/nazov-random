import { z } from "zod";
import type { GenerateContext } from "@/lib/modules/types";
import {
  explainerPayloadSchema,
  type ExplainerConfig,
  type ExplainerPayload,
  type ExplainerSection,
} from "./schema";

const SYSTEM = `You explain study material to a student, one concept at a time.

Rules:
- Use ONLY the sources given for each concept. Never add facts, figures, names or
  claims that the sources do not support. If the sources say little, say less.
- Write each explanation so it stands alone: no "according to the text".
- Cite every section with the labels of the sources you actually used (for example
  "S2"). Use only labels that appear in the material. Put the labels ONLY in the
  "sources" field. Never write them inside the body.
- Put examples ONLY in the "examples" field. Never write them inside the body.
  An example illustrates what the sources already say with a concrete everyday
  situation; it must not introduce new facts, figures or claims.
- Format the body as Markdown using only paragraphs, short bullet lists, **bold**
  for key terms and \`code\` for symbols. No headings, links or tables.`;

const LEVEL_GUIDANCE: Record<ExplainerConfig["level"], string> = {
  simple:
    "Depth: simple. Plain language for a first encounter, roughly 60-120 words per section. Define any term before using it and prefer a concrete picture over jargon.",
  standard:
    "Depth: standard. A clear, accurate explanation using the correct terminology, roughly 120-220 words per section.",
  deep:
    "Depth: deep. A thorough explanation of how and why: mechanism, conditions, edge cases and how the concept connects to the others in the material, roughly 220-400 words per section.",
};

/**
 * Citation markers such as "(S1, S2)" or "[S3]". The prompt asks the model to keep
 * labels out of the body, and models sometimes write them there regardless, which
 * would show internal labels to a student. Removed after the fact.
 */
const CITATION_MARKER = /\s*[([]\s*S\d+(?:\s*[,;]\s*S\d+)*\s*[)\]]/gi;

export function stripCitationMarkers(text: string): string {
  return text.replace(CITATION_MARKER, "").replace(/[ \t]+\n/g, "\n").trim();
}

/** Chunks retrieved per concept: enough to ground a section, few enough that
 *  five concepts still fit comfortably in one prompt. */
const CHUNKS_PER_CONCEPT = 3;

/**
 * What the model returns. It deliberately has no ids: it cites short labels
 * (S1, S2…) and names concepts by label (C1, C2…), and those are mapped back to
 * real chunk and concept ids here. The model is never trusted to produce an id.
 * No `.default()`: those become `default` keywords in the JSON Schema sent to
 * the provider, and none of the other modules rely on them.
 */
const modelOutputSchema = z.object({
  sections: z
    .array(
      z.object({
        conceptRef: z.string().describe('The concept label, for example "C1"'),
        title: z.string().min(1),
        body: z.string().min(1).describe("Markdown explanation"),
        examples: z.array(z.string()).describe("Worked examples; empty if none"),
        sources: z.array(z.string()).describe('Source labels used, for example ["S1","S3"]'),
      }),
    )
    .min(1),
});

type Concept = Awaited<ReturnType<GenerateContext["concepts"]>>[number];
type Chunk = Awaited<ReturnType<GenerateContext["search"]>>[number];

interface ConceptBlock {
  ref: string;
  concept: Concept;
  chunks: { label: string; chunk: Chunk }[];
}

export async function generateExplainer(
  ctx: GenerateContext,
  config: ExplainerConfig,
): Promise<ExplainerPayload> {
  const concepts = await ctx.concepts();
  if (concepts.length === 0) {
    throw new Error(
      "The selected documents have no extracted concepts yet. Run ingestion first.",
    );
  }

  const picked = await pickConcepts(ctx, concepts, config);

  // ---- per-concept retrieval, one label space for the whole prompt
  const labelByChunkId = new Map<string, string>();
  const chunkById = new Map<string, Chunk>();
  const labelFor = (chunk: Chunk) => {
    let label = labelByChunkId.get(chunk.id);
    if (!label) {
      label = `S${labelByChunkId.size + 1}`;
      labelByChunkId.set(chunk.id, label);
      chunkById.set(chunk.id, chunk);
    }
    return label;
  };

  // Searches run one after another, not in parallel: each is an embedding call,
  // and the provider limits how many may be in flight at once.
  let fallback: Chunk[] | null = null;
  const blocks: ConceptBlock[] = [];
  for (const [i, concept] of picked.entries()) {
    let hits = await ctx.search(`${concept.name}: ${concept.definition}`, CHUNKS_PER_CONCEPT);
    if (hits.length === 0) {
      // Vector search returns nothing when chunks have no embeddings yet (for
      // example right after a re-embedding migration). Spread across the
      // documents instead of failing, so the module still works.
      fallback ??= await ctx.sample(CHUNKS_PER_CONCEPT * 2);
      hits = fallback.slice(0, CHUNKS_PER_CONCEPT);
    }
    blocks.push({
      ref: `C${i + 1}`,
      concept,
      chunks: hits.map((chunk) => ({ label: labelFor(chunk), chunk })),
    });
  }

  if (chunkById.size === 0) {
    throw new Error(
      "The selected documents have no indexed content yet. Run ingestion first.",
    );
  }

  const material = blocks
    .map((b) => {
      const sources = b.chunks
        .map(({ label, chunk }) => {
          const where = [chunk.documentTitle, ...chunk.headingPath].join(" › ");
          return `[${label}] (${where})\n${chunk.content}`;
        })
        .join("\n\n");
      return `[${b.ref}] Concept: ${b.concept.name}\nExtracted definition: ${b.concept.definition}\n\nSources:\n${sources}`;
    })
    .join("\n\n=====\n\n");

  const result = await ctx.ai.structured({
    schemaName: "explainer",
    schema: modelOutputSchema,
    temperature: 0.3,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          LEVEL_GUIDANCE[config.level],
          config.includeExamples
            ? "Include one or two short examples per section where the sources support them."
            : "Do not include examples; return an empty examples list.",
          `Write exactly one section for each of the ${blocks.length} concept(s) below, in order.`,
          `\nMaterial:\n"""\n${material.slice(0, 30_000)}\n"""`,
        ].join("\n"),
      },
    ],
    mock: () => ({
      sections: blocks.map((b) => ({
        conceptRef: b.ref,
        title: b.concept.name,
        body: `[MOCK_AI] ${b.concept.definition}\n\n- First point about **${b.concept.name}**.\n- Second point drawn from the course material.`,
        examples: config.includeExamples ? [`[MOCK_AI] An example of ${b.concept.name}.`] : [],
        sources: b.chunks.slice(0, 2).map((c) => c.label),
      })),
    }),
  });

  // ---- map the model's labels back to real ids, and never trust them
  const blockByRef = new Map(blocks.map((b) => [b.ref.toLowerCase(), b]));
  const chunkIdByLabel = new Map([...labelByChunkId].map(([id, label]) => [label.toLowerCase(), id]));
  const allChunkIds = [...labelByChunkId.keys()];

  const sections: ExplainerSection[] = [];
  const seenConcepts = new Set<string>();

  for (const raw of result.sections) {
    if (sections.length >= blocks.length) break;

    const block = blockByRef.get(raw.conceptRef.trim().toLowerCase());
    // the model sometimes writes the same concept twice; keep the first
    if (block) {
      if (seenConcepts.has(block.ref)) continue;
      seenConcepts.add(block.ref);
    }

    const body = stripCitationMarkers(raw.body);
    const title = raw.title.trim();
    if (!body || !title) continue;

    let sourceChunkIds = [
      ...new Set(
        raw.sources
          .map((label) => chunkIdByLabel.get(label.trim().toLowerCase()))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (sourceChunkIds.length === 0) {
      // Citations are required. If every label the model gave was invented, fall
      // back to the passages this concept's section was actually written from.
      sourceChunkIds = block
        ? block.chunks.map((c) => c.chunk.id)
        : allChunkIds.slice(0, 2);
    }

    sections.push({
      conceptId: block?.concept.id,
      title,
      body,
      examples: config.includeExamples
        ? raw.examples.map(stripCitationMarkers).filter(Boolean).slice(0, 3)
        : [],
      sourceChunkIds,
    });
  }

  if (sections.length === 0) {
    throw new Error("The model returned no usable explanation sections. Try again.");
  }

  return explainerPayloadSchema.parse({ sections });
}

/**
 * Which concepts get a section: the most important ones, or, with a focus,
 * those that the focus (or the passages it retrieves) actually mentions.
 */
async function pickConcepts(
  ctx: GenerateContext,
  concepts: Concept[],
  config: ExplainerConfig,
): Promise<Concept[]> {
  const byImportance = [...concepts].sort((a, b) => b.importance - a.importance);

  if (!config.focus) return byImportance.slice(0, config.maxSections);

  const hits = await ctx.search(config.focus, 8);
  const haystack = [config.focus, ...hits.map((h) => h.content)].join(" ").toLowerCase();
  const matched = byImportance.filter((c) => haystack.includes(c.name.toLowerCase()));

  // a focus that mentions no known concept still produces something useful
  return (matched.length > 0 ? matched : byImportance).slice(0, config.maxSections);
}
