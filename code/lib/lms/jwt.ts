import {
  SignJWT,
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import { LtiError } from "./errors";
import { randomToken } from "./crypto";
import { assertSafeUrl } from "./url-safety";

/** Resolves the platform's signing key for a token. Injectable so tests can use
 *  a local key set instead of the network. */
export type KeyResolver = JWTVerifyGetKey;

// jose caches fetched keys inside each resolver, so one resolver per URL is
// reused rather than rebuilt (and re-fetched) on every launch.
const remoteSets = new Map<string, KeyResolver>();

export function remoteKeyResolver(jwksUrl: string, allowInsecure: boolean): KeyResolver {
  const url = assertSafeUrl(jwksUrl, { allowInsecure, what: "platform key set URL" });
  let resolver = remoteSets.get(url.href);
  if (!resolver) {
    resolver = createRemoteJWKSet(url, {
      timeoutDuration: 5_000,
      // do not refetch more than once in 30s when an unknown key id shows up, so
      // a stream of forged tokens cannot turn this server into a request cannon
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
    remoteSets.set(url.href, resolver);
  }
  return resolver;
}

/** Shown for EVERY way a launch can fail verification, so none can be told apart. */
export const UNVERIFIED_MESSAGE = "The launch could not be verified. Open the activity from Moodle again.";

export interface VerifyLaunchOptions {
  idToken: string;
  /** The platform's registered issuer: the token's `iss` must equal it. */
  issuer: string;
  /** This tool's client id on that platform: the token's `aud` must include it. */
  clientId: string;
  keyResolver: KeyResolver;
  /** For tests. */
  currentDate?: Date;
}

/**
 * Verifies a launch token's signature and standard claims, and returns its
 * payload. Nonce, deployment and the LTI-specific claims are checked by the
 * caller; this establishes only that the platform really issued this token for
 * this tool, recently.
 *
 * What is enforced here, and why:
 *  - algorithm pinned to RS256. Without a pin, a token signed with HS256 using
 *    the platform's PUBLIC key as the secret, or `alg: none`, can be accepted.
 *  - `iss` equals the registered issuer; `aud` includes our client id; when there
 *    are several audiences, `azp` must name us (as the LTI spec requires).
 *  - `exp`, `iat`, `sub` and `nonce` must be present. A token older than 10
 *    minutes is refused even if its own `exp` is far away.
 *
 * Any failure throws the same message: telling a caller WHICH check failed would
 * help someone probing for a weaker one. The real reason goes to the log through
 * `cause`.
 */
export async function verifyLaunchToken(opts: VerifyLaunchOptions): Promise<JWTPayload> {
  const refuse = (cause?: unknown): never => {
    throw new LtiError("bad_token", UNVERIFIED_MESSAGE, 401, cause);
  };

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(opts.idToken, opts.keyResolver, {
      issuer: opts.issuer,
      audience: opts.clientId,
      algorithms: ["RS256"],
      clockTolerance: 60,
      maxTokenAge: "10 minutes",
      requiredClaims: ["iss", "aud", "exp", "iat", "sub", "nonce"],
      currentDate: opts.currentDate,
    }));
  } catch (err) {
    return refuse(err);
  }

  if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== opts.clientId) {
    return refuse(new Error("multiple audiences without a matching azp"));
  }
  return payload;
}

export interface ToolSigningKey {
  kid: string;
  privateKey: CryptoKey;
}

/**
 * The client assertion this tool presents to the platform's token endpoint: a
 * short-lived JWT signed with the tool's private key. This is how the tool
 * proves who it is when it asks for permission to send grades.
 */
export async function signClientAssertion(opts: {
  clientId: string;
  tokenUrl: string;
  key: ToolSigningKey;
}): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: opts.key.kid, typ: "JWT" })
    .setIssuer(opts.clientId)
    .setSubject(opts.clientId)
    .setAudience(opts.tokenUrl)
    .setJti(randomToken(16)) // one-time id: the platform can refuse a replay
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(opts.key.privateKey);
}
