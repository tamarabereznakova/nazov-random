/**
 * Every way a Moodle launch or grade call can be refused, with the HTTP status
 * it maps to. Messages are written to be shown to the person who hit them, so
 * they say what to do next and never include internals or the offending token.
 */
export type LtiErrorCode =
  | "disabled"
  | "unknown_platform"
  | "bad_request"
  | "bad_state"
  | "bad_token"
  | "bad_claims"
  | "unsupported"
  | "course_not_ready"
  | "unsafe_url"
  | "delivery";

export class LtiError extends Error {
  constructor(
    readonly code: LtiErrorCode,
    message: string,
    readonly status: number = 400,
    /** The underlying error, for the server log. Never shown to a person. */
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "LtiError";
  }
}
