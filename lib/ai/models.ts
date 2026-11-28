import { env } from "@/lib/env";

export const MODELS = {
  chat: env.OPENAI_CHAT_MODEL,
  embedding: env.OPENAI_EMBEDDING_MODEL,
} as const;

/** Bumped whenever the ingestion pipeline changes shape, so stored
 *  KnowledgeDocuments record which version produced them. */
export const PIPELINE_VERSION = "1.0.0";
