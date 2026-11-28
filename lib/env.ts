import { z } from "zod";

/**
 * Validated environment. Imported for its side effect at process start so a
 * misconfigured deployment fails immediately instead of at the first request.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(1),

  OPENAI_API_KEY: z.string().default(""),
  OPENAI_CHAT_MODEL: z.string().default("gpt-4o-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  MOCK_AI: z
    .string()
    .default("0")
    .transform((v) => v === "1" || v.toLowerCase() === "true"),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default("./storage"),

  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("\n");
  throw new Error(`Invalid environment variables:\n${issues}`);
}

export const env = parsed.data;

/** True when model calls should be served from deterministic fixtures. */
export const isMockAi = env.MOCK_AI || env.OPENAI_API_KEY.length === 0;

/** Embedding dimension — must match the vector(n) column in schema.prisma. */
export const EMBEDDING_DIMENSIONS = 1536;
