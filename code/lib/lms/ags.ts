import { z } from "zod";
import { AGS_SCOPE } from "./claims";
import { LtiError } from "./errors";
import { signClientAssertion, type ToolSigningKey } from "./jwt";
import { assertSafeUrl } from "./url-safety";

/**
 * LTI Assignment and Grade Services: sending a score to the platform's gradebook.
 *
 * Two steps. First the tool proves who it is to the platform's token endpoint
 * with a signed assertion and receives a short-lived access token. Then it posts
 * the score to the gradebook column (the "line item") with that token.
 *
 * Everything that touches the network goes through `HttpDeps`, so retries,
 * timeouts and failures are tested without a network.
 */

export interface HttpDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** MOODLE_ALLOW_INSECURE. */
  allowInsecure: boolean;
  /** Epoch milliseconds, for token expiry. */
  now?: () => number;
}

export interface PlatformAuth {
  clientId: string;
  tokenUrl: string;
}

const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A failure worth retrying (network error, 408/429, 5xx). */
class TransientError extends Error {}

const isTransientStatus = (status: number) =>
  status === 408 || status === 429 || (status >= 500 && status <= 599);

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
});

// Access tokens are valid for minutes; asking for a new one per grade would
// double the traffic to the platform for nothing.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export function clearTokenCache(): void {
  tokenCache.clear();
}

export async function getAccessToken(
  opts: { platform: PlatformAuth; scopes: string[]; key: ToolSigningKey },
  deps: HttpDeps,
): Promise<string> {
  const now = deps.now ?? Date.now;
  const scope = [...opts.scopes].sort().join(" ");
  const cacheKey = `${opts.platform.tokenUrl}|${opts.platform.clientId}|${scope}`;

  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt - 30_000 > now()) return cached.token;

  const tokenUrl = assertSafeUrl(opts.platform.tokenUrl, {
    allowInsecure: deps.allowInsecure,
    what: "platform token URL",
  });
  const assertion = await signClientAssertion({
    clientId: opts.platform.clientId,
    // the platform checks `aud` against its token endpoint exactly as registered
    tokenUrl: opts.platform.tokenUrl,
    key: opts.key,
  });

  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: assertion,
        scope,
      }),
      // a redirect could point this request at an address the check never saw
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new TransientError("token request failed", { cause: err });
  }

  if (!res.ok) {
    if (isTransientStatus(res.status)) throw new TransientError(`token endpoint HTTP ${res.status}`);
    throw new LtiError("delivery", `The platform refused to issue a token (HTTP ${res.status}).`, 502);
  }

  const parsed = tokenResponseSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new LtiError("delivery", "The platform's token response was not understood.", 502);
  }
  tokenCache.set(cacheKey, {
    token: parsed.data.access_token,
    expiresAt: now() + (parsed.data.expires_in ?? 60) * 1000,
  });
  return parsed.data.access_token;
}

/**
 * The scores endpoint for a gradebook column: the line item URL with `/scores`
 * appended to its PATH. Moodle's line item URLs carry a query string, so
 * appending to the whole string would put `/scores` inside the query.
 */
export function buildScoresUrl(lineItemUrl: string): string {
  const url = new URL(lineItemUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/scores`;
  return url.toString();
}

export interface ScoreInput {
  platform: PlatformAuth;
  lineItemUrl: string;
  /** The platform's id for the person (their `sub`). */
  moodleUserId: string;
  /** 0-100. */
  score: number;
  /** When the score was earned. The platform ignores a score older than the one
   *  it already holds, so a delayed retry cannot overwrite a newer grade. */
  earnedAt: Date;
  key: ToolSigningKey;
}

/**
 * Sends a score. Retries transient failures with backoff (500ms, then 1s) and
 * gives up at once on a permanent refusal. Throws LtiError("delivery") on failure.
 */
export async function postScore(input: ScoreInput, deps: HttpDeps): Promise<void> {
  const sleep = deps.sleep ?? defaultSleep;
  const scoresUrl = buildScoresUrl(
    assertSafeUrl(input.lineItemUrl, { allowInsecure: deps.allowInsecure, what: "grade column URL" }).href,
  );

  const body = JSON.stringify({
    userId: input.moodleUserId,
    scoreGiven: Math.round(input.score * 100) / 100,
    scoreMaximum: 100,
    activityProgress: "Completed",
    gradingProgress: "FullyGraded",
    timestamp: input.earnedAt.toISOString(),
  });

  const attempt = async () => {
    const token = await getAccessToken(
      { platform: input.platform, scopes: [AGS_SCOPE.score], key: input.key },
      deps,
    );
    let res: Response;
    try {
      res = await (deps.fetchImpl ?? fetch)(scoresUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/vnd.ims.lis.v1.score+json",
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new TransientError("score request failed", { cause: err });
    }
    if (res.ok) return;

    if (res.status === 401) {
      // the cached token may have been revoked; get a fresh one on the retry
      tokenCache.clear();
      throw new TransientError("platform rejected the access token");
    }
    if (isTransientStatus(res.status)) throw new TransientError(`score endpoint HTTP ${res.status}`);
    throw new LtiError("delivery", `The platform rejected the grade (HTTP ${res.status}).`, 502);
  };

  for (let n = 1; ; n++) {
    try {
      await attempt();
      return;
    } catch (err) {
      if (err instanceof LtiError) throw err; // permanent: retrying cannot help
      if (n >= MAX_ATTEMPTS) {
        throw new LtiError(
          "delivery",
          "The platform could not be reached to send the grade.",
          502,
          err,
        );
      }
      await sleep(500 * 2 ** (n - 1));
    }
  }
}
