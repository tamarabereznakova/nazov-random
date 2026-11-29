import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { embeddingColumnDimensions } from "./dimensions";
import { SecretDecryptError, decryptSecret } from "./secret";

/**
 * Resolves the AI provider settings actually in force.
 *
 * Precedence is database over environment, per field. The environment stays
 * the floor so a fresh deployment works with no database row, and an admin can
 * override any single field without having to restate the others.
 */

export const CONFIG_ID = "singleton";

export interface ResolvedAiSettings {
  baseUrl: string | null;
  apiKey: string;
  chatModel: string;
  embeddingModel: string;
  /** True when calls should be served from offline fixtures. */
  mocked: boolean;
  /** Where each value came from, for the admin UI. */
  source: {
    baseUrl: "db" | "env" | "default";
    apiKey: "db" | "env" | "none";
    chatModel: "db" | "env";
    embeddingModel: "db" | "env";
    mockMode: "db" | "env";
  };
  /** Set when a stored key exists but AUTH_SECRET can no longer decrypt it. */
  keyError?: string;
}

// A short in-process cache: every chat/embed call resolves settings, and an
// admin save is rare. invalidateAiSettings() makes a save take effect at once
// rather than after the TTL.
const CACHE_TTL_MS = 30_000;
let cache: { value: ResolvedAiSettings; at: number } | null = null;

export function invalidateAiSettings(): void {
  cache = null;
}

export async function getAiSettings(): Promise<ResolvedAiSettings> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;

  const row = await prisma.aiConfig
    .findUnique({ where: { id: CONFIG_ID } })
    .catch(() => null); // never let a settings read take the app down

  let apiKey = env.OPENAI_API_KEY;
  let apiKeySource: ResolvedAiSettings["source"]["apiKey"] =
    env.OPENAI_API_KEY.length > 0 ? "env" : "none";
  let keyError: string | undefined;

  if (row?.apiKeyCipher) {
    try {
      apiKey = decryptSecret(row.apiKeyCipher);
      apiKeySource = "db";
    } catch (err) {
      // fall back to the environment rather than hard-failing every AI call
      keyError =
        err instanceof SecretDecryptError ? err.message : "Stored API key is unreadable";
    }
  }

  const envBaseUrl = env.OPENAI_BASE_URL || env.BASE_URL;

  const resolved: ResolvedAiSettings = {
    baseUrl: row?.baseUrl ?? (envBaseUrl || null),
    apiKey,
    chatModel: row?.chatModel ?? env.OPENAI_CHAT_MODEL,
    embeddingModel: row?.embeddingModel ?? env.OPENAI_EMBEDDING_MODEL,
    mocked: (row?.mockMode ?? env.MOCK_AI) || apiKey.length === 0,
    source: {
      baseUrl: row?.baseUrl ? "db" : envBaseUrl ? "env" : "default",
      apiKey: apiKeySource,
      chatModel: row?.chatModel ? "db" : "env",
      embeddingModel: row?.embeddingModel ? "db" : "env",
      mockMode: row?.mockMode !== undefined && row !== null ? "db" : "env",
    },
    keyError,
  };

  cache = { value: resolved, at: Date.now() };
  return resolved;
}

/** Shape handed to the admin UI. Never includes the key itself. */
export interface AiSettingsView {
  baseUrl: string;
  apiKeyHint: string | null;
  apiKeyConfigured: boolean;
  apiKeySource: ResolvedAiSettings["source"]["apiKey"];
  chatModel: string;
  embeddingModel: string;
  mockMode: boolean;
  effectiveMocked: boolean;
  verifiedDimensions: number | null;
  /** Width of the database's embedding column; embedding models must match it. */
  columnDimensions: number | null;
  verifiedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  keyError?: string;
  envDefaults: { chatModel: string; embeddingModel: string; hasEnvKey: boolean };
}

export async function getAiSettingsView(): Promise<AiSettingsView> {
  const [row, resolved, columnDimensions] = await Promise.all([
    prisma.aiConfig.findUnique({
      where: { id: CONFIG_ID },
      include: { updatedBy: { select: { name: true, email: true } } },
    }),
    getAiSettings(),
    embeddingColumnDimensions(),
  ]);

  return {
    baseUrl: row?.baseUrl ?? "",
    apiKeyHint: row?.apiKeyHint ?? null,
    apiKeyConfigured: resolved.apiKey.length > 0,
    apiKeySource: resolved.source.apiKey,
    chatModel: resolved.chatModel,
    embeddingModel: resolved.embeddingModel,
    mockMode: row?.mockMode ?? env.MOCK_AI,
    effectiveMocked: resolved.mocked,
    verifiedDimensions: row?.verifiedDimensions ?? null,
    columnDimensions,
    verifiedAt: row?.verifiedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt?.toISOString() ?? null,
    updatedBy: row?.updatedBy?.name ?? row?.updatedBy?.email ?? null,
    keyError: resolved.keyError,
    envDefaults: {
      chatModel: env.OPENAI_CHAT_MODEL,
      embeddingModel: env.OPENAI_EMBEDDING_MODEL,
      hasEnvKey: env.OPENAI_API_KEY.length > 0,
    },
  };
}
