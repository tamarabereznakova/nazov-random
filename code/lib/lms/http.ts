import { LtiError } from "./errors";

/** The browser cookie that binds a login to the browser that started it. */
export const STATE_COOKIE = "lti_state";

/**
 * Options for the state cookie.
 *
 * It must survive the platform's cross-site POST back to /api/lti/launch.
 * SameSite=Lax cookies are NOT sent on a cross-site POST, so a real platform on
 * another domain needs SameSite=None, and browsers only accept that together with
 * Secure, which means https. Plain http (local development) gets Lax, which works
 * when the platform and this app are on the same site (such as two localhost
 * ports). Anything else on http will fail the state check, on purpose.
 */
export function stateCookieOptions(origin: string) {
  const secure = origin.startsWith("https://");
  return {
    httpOnly: true,
    secure,
    sameSite: (secure ? "none" : "lax") as "none" | "lax",
    path: "/api/lti",
    maxAge: 600,
  };
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * A plain page for a launch that could not be completed. Only the message of an
 * LtiError is shown: those are written for people. Anything else becomes a
 * generic message, so a stack trace or a query can never reach a visitor. The
 * real error is logged.
 */
export function errorPage(err: unknown): Response {
  if (err instanceof LtiError && err.code === "disabled") {
    return new Response("Not found", { status: 404 });
  }

  const known = err instanceof LtiError;
  const status = known ? err.status : 500;
  const message = known ? err.message : "Something went wrong while opening this from Moodle.";
  console.warn(
    `[moodle] request refused (${known ? err.code : "unexpected"}): ${message}`,
    known && err.cause ? { cause: err.cause } : err,
  );

  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Could not open from Moodle</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.5;color:#222}h1{font-size:1.25rem}a{color:#06c}</style></head><body><h1>Could not open from Moodle</h1><p>${escapeHtml(message)}</p><p><a href="/sign-in">Go to sign in</a></p></body></html>`;
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
