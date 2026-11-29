import { z } from "zod";

/**
 * Validated environment. Imported for its side effect at process start so a
 * misconfigured deployment fails immediately instead of at the first request.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(1),

  OPENAI_API_KEY: z.string().default(""),
  // OpenAI-compatible provider endpoint. Empty means the SDK default
  // (https://api.openai.com/v1). BASE_URL is accepted as an alias.
  OPENAI_BASE_URL: z.string().default(""),
  BASE_URL: z.string().default(""),
  OPENAI_CHAT_MODEL: z.string().default("gpt-4o-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  MOCK_AI: z
    .string()
    .default("0")
    .transform((v) => v === "1" || v.toLowerCase() === "true"),

  // Moodle / LTI 1.3. Off unless switched on: with it off every /api/lti route
  // answers 404 and no launch can be made.
  MOODLE_ENABLED: z
    .string()
    .default("0")
    .transform((v) => v === "1" || v.toLowerCase() === "true"),
  // "lti" talks to real platforms; "log" only logs grades instead of sending them.
  MOODLE_ADAPTER: z.enum(["lti", "log"]).default("lti"),
  // Development / internal networks only: allow http:// and private or loopback
  // addresses for platform URLs. Off by default, because this server fetches URLs
  // that come from the platform and must not be steerable at its own network.
  MOODLE_ALLOW_INSECURE: z
    .string()
    .default("0")
    .transform((v) => v === "1" || v.toLowerCase() === "true"),
  // Public origin of this app, e.g. https://app.example.com. Falls back to the
  // request's own origin when empty. Compose passes "" when it is unset.
  AUTH_URL: z.string().default(""),

  // Piston-compatible code runner for the coding module. Empty = no runner,
  // and "Run tests" says so instead of failing.
  CODE_RUNNER_URL: z.string().default(""),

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
