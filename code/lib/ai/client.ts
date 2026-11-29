import OpenAI from "openai";
import { z } from "zod";
import { getAiSettings, type ResolvedAiSettings } from "./settings";
import { FALLBACK_EMBEDDING_DIMENSIONS, embeddingColumnDimensions } from "./dimensions";
import { mockChat, mockEmbedding, type MockHint } from "./mock";
import { classifyModels, type ModelCatalog } from "./catalog";

/**
 * The single gateway for every model call in the app.
 *
 * Everything cross-cutting lives here and nowhere else: provider settings,
 * retries, timeouts, token accounting and mock mode. Feature code imports
 * `ai` and never the OpenAI SDK, so the provider stays swappable.
 *
 * Settings are resolved per call (database over environment), so an admin
 * changing the key or model takes effect without a redeploy. The SDK client
 * itself is cached per settings fingerprint, since constructing one allocates
 * an HTTP agent.
 */

export class AiError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AiError";
  }
}

let cached: { fingerprint: string; client: OpenAI } | null = null;

/**
 * Whether a `preferReal` request may bypass mock mode: there is a key to
 * authenticate with, and mock mode is not the admin's own choice. MOCK_AI in
 * the environment is a deployment default that a module may override; the
 * admin page's switch promises "no provider calls" and is always respected.
 */
export function canBypassMock(settings: ResolvedAiSettings): boolean {
  return settings.apiKey.length > 0 && settings.source.mockMode !== "db";
}

/** The real provider call behind ai.structured(), with retry and validation. */
async function callStructured<T extends z.ZodType>(
  opts: {
    messages: ChatMessage[];
    schema: T;
    schemaName: string;
    model?: string;
    temperature?: number;
  },
  settings: ResolvedAiSettings,
): Promise<z.output<T>> {
  const model = opts.model ?? settings.chatModel;
  const jsonSchema = z.toJSONSchema(opts.schema, { target: "draft-7" });

  const raw = await withRetry("structured", async () => {
    const res = await clientFor(settings).chat.completions.create({
      model,
      temperature: opts.temperature ?? 0.2,
      response_format: {
        type: "json_schema",
        json_schema: { name: opts.schemaName, schema: jsonSchema, strict: false },
      },
      messages: opts.messages,
    });
    logUsage(`structured:${opts.schemaName}`, model, res.usage);
    return res.choices[0]?.message?.content ?? "";
  });

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (err) {
    throw new AiError(`structured("${opts.schemaName}") returned invalid JSON`, err);
  }

  const result = opts.schema.safeParse(parsedJson);
  if (!result.success) {
    throw new AiError(
      `structured("${opts.schemaName}") did not match its schema: ${result.error.message}`,
    );
  }
  return result.data;
}

function clientFor(settings: ResolvedAiSettings): OpenAI {
  const fingerprint = `${settings.baseUrl ?? ""}|${settings.apiKey}`;
  if (cached?.fingerprint === fingerprint) return cached.client;

  const client = new OpenAI({
    apiKey: settings.apiKey,
    baseURL: settings.baseUrl ?? undefined,
    timeout: 120_000,
    maxRetries: 0, // retries are handled below, so backoff and logging are ours
  });
  cached = { fingerprint, client };
  return client;
}

// The model list changes rarely and the admin page would otherwise call the
// provider on every render. Keyed by settings fingerprint so switching
// provider or key refetches rather than showing the previous provider's list.
const CATALOG_TTL_MS = 10 * 60_000;
let catalogCache: { fingerprint: string; at: number; value: ModelCatalog } | null = null;

export function invalidateModelCatalog(): void {
  catalogCache = null;
}

const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);

async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  let made = 0;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    made = attempt;
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const retryable = status === undefined || RETRYABLE_STATUS.has(status);
      if (!retryable || attempt === attempts) break;
      const backoffMs = Math.min(500 * 2 ** (attempt - 1), 8_000) + Math.random() * 250;
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  // report what actually happened: a non-retryable error (a 400, say) stops on
  // the first try, and saying "after 4 attempts" there sends people looking for
  // a flaky network instead of a bad request
  throw new AiError(
    `${label} failed after ${made} attempt${made === 1 ? "" : "s"}`,
    describe(lastError),
  );
}

/** Provider errors can carry the request body; keep only what is safe to log. */
function describe(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: number }).status;
    return status ? `${status}: ${err.message}` : err.message;
  }
  return String(err);
}

function logUsage(label: string, model: string, usage?: { total_tokens?: number }) {
  if (usage?.total_tokens) {
    console.info(`[ai] ${label} model=${model} tokens=${usage.total_tokens}`);
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const ai = {
  /** Whether calls are currently served from fixtures. */
  async isMocked(): Promise<boolean> {
    return (await getAiSettings()).mocked;
  },

  async settings(): Promise<ResolvedAiSettings> {
    return getAiSettings();
  },

  /** Plain text completion. */
  async chat(opts: {
    messages: ChatMessage[];
    model?: string;
    temperature?: number;
  }): Promise<string> {
    const settings = await getAiSettings();
    if (settings.mocked) return mockChat(opts.messages.map((m) => m.content).join("\n"));

    const model = opts.model ?? settings.chatModel;
    return withRetry("chat", async () => {
      const res = await clientFor(settings).chat.completions.create({
        model,
        temperature: opts.temperature ?? 0.3,
        messages: opts.messages,
      });
      logUsage("chat", model, res.usage);
      return res.choices[0]?.message?.content ?? "";
    });
  },

  /**
   * Completion constrained to a Zod schema. The schema is the contract: the
   * model is asked for JSON, and the result is parsed before it is returned,
   * so callers never handle malformed output.
   */
  async structured<T extends z.ZodType>(opts: {
    messages: ChatMessage[];
    schema: T;
    schemaName: string;
    model?: string;
    temperature?: number;
    mock?: MockHint;
    /**
     * Ask the configured provider anyway when mock mode is on only because
     * of MOCK_AI in the environment (never when an admin switched it on), and
     * fall back to the fixture if that call fails. A real answer beats a
     * placeholder. Without mock mode this changes nothing.
     */
    preferReal?: boolean;
  }): Promise<z.output<T>> {
    const settings = await getAiSettings();
    // mock mode, but this call wants the real provider and may have it
    const bypassMock =
      settings.mocked &&
      opts.preferReal === true &&
      opts.mock !== undefined &&
      canBypassMock(settings);

    if (settings.mocked && !bypassMock) {
      if (!opts.mock) {
        throw new AiError(
          `structured("${opts.schemaName}") called in mock mode without a mock fixture`,
        );
      }
      return opts.schema.parse(opts.mock());
    }

    try {
      return await callStructured(opts, settings);
    } catch (err) {
      // Only a call that bypassed mock mode may fall back to its fixture. In
      // real mode a failure must surface: placeholder text saved as if it were
      // real content is worse than a failed generation the teacher can retry.
      if (bypassMock && opts.mock) {
        console.error(
          `[ai] structured("${opts.schemaName}") failed, using the mock fixture`,
          err,
        );
        return opts.schema.parse(opts.mock());
      }
      throw err;
    }
  },

  /**
   * Models the provider advertises, classified into chat and embedding.
   *
   * Returns empty lists in mock mode or when the provider has no /models
   * endpoint — some OpenAI-compatible servers do not implement it — so the
   * caller must treat an empty catalog as "type it yourself", not an error.
   */
  async models(opts?: { refresh?: boolean }): Promise<ModelCatalog> {
    const settings = await getAiSettings();
    if (settings.mocked) return { chat: [], embedding: [], all: [] };

    const fingerprint = `${settings.baseUrl ?? ""}|${settings.apiKey}`;
    if (
      !opts?.refresh &&
      catalogCache?.fingerprint === fingerprint &&
      Date.now() - catalogCache.at < CATALOG_TTL_MS
    ) {
      return catalogCache.value;
    }

    const page = await withRetry("models", () => clientFor(settings).models.list());
    const value = classifyModels(page.data.map((m) => m.id));

    catalogCache = { fingerprint, at: Date.now(), value };
    return value;
  },

  /** Batched embeddings. Order of the output matches the input. */
  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const settings = await getAiSettings();
    const columnDims = await embeddingColumnDimensions();
    if (settings.mocked) {
      return texts.map((t) => mockEmbedding(t, columnDims ?? FALLBACK_EMBEDDING_DIMENSIONS));
    }

    const BATCH = 64;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH);
      const res = await withRetry("embed", () =>
        clientFor(settings).embeddings.create({
          model: settings.embeddingModel,
          input: batch,
        }),
      );
      out.push(...res.data.map((d) => d.embedding));
    }

    // The vector column is a fixed width, so a model returning a different
    // dimension would fail at insert time with an opaque Postgres error.
    // Fail here instead, naming the cause. The width comes from the database
    // itself, so this can never disagree with the column.
    const width = out[0]?.length;
    if (width !== undefined && columnDims !== null && width !== columnDims) {
      throw new AiError(
        `Embedding model "${settings.embeddingModel}" returned ${width} dimensions, but the database column is vector(${columnDims}). Pick a model that returns ${columnDims} dimensions, or migrate the column and re-embed everything.`,
      );
    }

    return out;
  },
};
