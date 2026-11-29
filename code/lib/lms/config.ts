import { env } from "@/lib/env";
import { LtiError } from "./errors";

/** Is the Moodle integration switched on (MOODLE_ENABLED)? */
export function moodleEnabled(): boolean {
  return env.MOODLE_ENABLED;
}

/**
 * Called at the top of every /api/lti route. With the flag off the routes answer
 * 404, so a deployment that does not use Moodle exposes no login surface at all.
 */
export function requireMoodleEnabled(): void {
  if (!env.MOODLE_ENABLED) {
    throw new LtiError("disabled", "Not found.", 404);
  }
}

/** Whether http and private addresses are tolerated (development only). */
export function allowInsecure(): boolean {
  return env.MOODLE_ALLOW_INSECURE;
}

/**
 * This app's public origin. AUTH_URL when set (needed behind a proxy that
 * rewrites the Host header), otherwise the origin the request arrived on.
 */
export function toolOrigin(requestUrl: string): string {
  if (env.AUTH_URL) return new URL(env.AUTH_URL).origin;
  return new URL(requestUrl).origin;
}

/** The three URLs a Moodle administrator pastes into the tool configuration. */
export function toolUrls(origin: string) {
  return {
    login: `${origin}/api/lti/login`,
    launch: `${origin}/api/lti/launch`,
    jwks: `${origin}/api/lti/jwks`,
  };
}
