/**
 * Classification of a provider's model list.
 *
 * The OpenAI /models endpoint returns ids and nothing about what a model can
 * do, and OpenAI-compatible providers return their own naming entirely. So
 * this is a heuristic over names, and it is deliberately permissive: the
 * admin can always type a model the list does not offer.
 */

/** Names that are clearly not chat or embedding models. */
const NON_TEXT = [
  /whisper/i,
  /\btts\b/i,
  /dall-?e/i,
  /moderation/i,
  /audio/i,
  /transcribe/i,
  /realtime/i,
  /image/i,
  /video/i,
  /sora/i,
  /\bomni-moderation\b/i,
];

const EMBEDDING = [/embed/i, /\bbge\b/i, /\bgte\b/i, /minilm/i, /e5-/i];

export interface ModelCatalog {
  chat: string[];
  embedding: string[];
  /** Everything the provider returned, so nothing is hidden from the admin. */
  all: string[];
}

export function classifyModels(ids: string[]): ModelCatalog {
  const all = [...new Set(ids)].sort((a, b) => a.localeCompare(b));

  const embedding = all.filter((id) => EMBEDDING.some((re) => re.test(id)));
  const chat = all.filter(
    (id) =>
      !EMBEDDING.some((re) => re.test(id)) && !NON_TEXT.some((re) => re.test(id)),
  );

  return { chat, embedding, all };
}
