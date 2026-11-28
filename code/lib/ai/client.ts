import OpenAI from "openai";
import { z } from "zod";
import { env, isMockAi } from "@/lib/env";
import { MODELS } from "./models";
import { mockChat, mockEmbedding, type MockHint } from "./mock";

/**
 * The single gateway for every model call in the app.
 *
 * Everything cross-cutting lives here and nowhere else: model selection,
 * retries, timeouts, token accounting and mock mode. Feature code imports
 * `ai` and never the OpenAI SDK, so the provider stays swappable.
 */

let client: OpenAI | null = null;
function openai(): OpenAI {
  if (!client) {
    client = new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 120_000, maxRetries: 0 });
  }
  return client;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AiError";
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);

async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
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
  throw new AiError(`${label} failed after ${attempts} attempt(s)`, lastError);
}

function logUsage(label: string, usage?: { total_tokens?: number }) {
  if (usage?.total_tokens) {
    console.info(`[ai] ${label} model=${MODELS.chat} tokens=${usage.total_tokens}`);
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const ai = {
  get mocked() {
    return isMockAi;
  },

  /** Plain text completion. */
  async chat(opts: {
    messages: ChatMessage[];
    model?: string;
    temperature?: number;
  }): Promise<string> {
    if (isMockAi) return mockChat(opts.messages.map((m) => m.content).join("\n"));

    return withRetry("chat", async () => {
      const res = await openai().chat.completions.create({
        model: opts.model ?? MODELS.chat,
        temperature: opts.temperature ?? 0.3,
        messages: opts.messages,
      });
      logUsage("chat", res.usage);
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
  }): Promise<z.output<T>> {
    if (isMockAi) {
      if (!opts.mock) {
        throw new AiError(
          `structured("${opts.schemaName}") called in mock mode without a mock fixture`,
        );
      }
      return opts.schema.parse(opts.mock());
    }

    const jsonSchema = z.toJSONSchema(opts.schema, { target: "draft-7" });

    const raw = await withRetry("structured", async () => {
      const res = await openai().chat.completions.create({
        model: opts.model ?? MODELS.chat,
        temperature: opts.temperature ?? 0.2,
        response_format: {
          type: "json_schema",
          json_schema: { name: opts.schemaName, schema: jsonSchema, strict: false },
        },
        messages: opts.messages,
      });
      logUsage(`structured:${opts.schemaName}`, res.usage);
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
  },

  /** Batched embeddings. Order of the output matches the input. */
  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (isMockAi) return texts.map(mockEmbedding);

    const BATCH = 64;
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH);
      const res = await withRetry("embed", () =>
        openai().embeddings.create({ model: MODELS.embedding, input: batch }),
      );
      out.push(...res.data.map((d) => d.embedding));
    }
    return out;
  },
};
