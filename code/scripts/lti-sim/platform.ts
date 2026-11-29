/**
 * A fake Moodle, for developing and testing the LTI 1.3 integration without one.
 *
 * It plays the PLATFORM side of the protocol: it publishes a key set, answers the
 * OIDC authorization request by posting a signed launch token back to the tool,
 * issues access tokens only to a tool that proves itself with a valid signed
 * assertion, and records the scores it receives into a gradebook.
 *
 * It is deliberately independent of the code under test: the LTI claim URIs below
 * are written out literally instead of imported from lib/lms, so a typo in the
 * app's constants cannot be silently mirrored here and still pass.
 *
 * Development only. It signs whatever persona is asked for, with no login.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import {
  SignJWT,
  calculateJwkThumbprint,
  createRemoteJWKSet,
  exportJWK,
  generateKeyPair,
  jwtVerify,
  type JWK,
} from "jose";

const NS = "https://purl.imsglobal.org/spec";
const C = {
  messageType: `${NS}/lti/claim/message_type`,
  version: `${NS}/lti/claim/version`,
  deploymentId: `${NS}/lti/claim/deployment_id`,
  targetLinkUri: `${NS}/lti/claim/target_link_uri`,
  resourceLink: `${NS}/lti/claim/resource_link`,
  roles: `${NS}/lti/claim/roles`,
  context: `${NS}/lti/claim/context`,
  custom: `${NS}/lti/claim/custom`,
  ags: `${NS}/lti-ags/claim/endpoint`,
  nrps: `${NS}/lti-nrps/claim/namesroleservice`,
};
const SCOPE_SCORE = `${NS}/lti-ags/scope/score`;
const SCOPE_NRPS = `${NS}/lti-nrps/scope/contextmembership.readonly`;

const ROLE = {
  instructor: "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor",
  learner: "http://purl.imsglobal.org/vocab/lis/v2/membership#Learner",
  admin: "http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator",
};

export interface Persona {
  key: string;
  sub: string;
  name: string;
  /** Deliberately attacker-friendly in some personas: the app must ignore it. */
  email: string;
  roles: string[];
}

export const PERSONAS: Record<string, Persona> = {
  instructor: {
    key: "instructor",
    sub: "sim-instructor-1",
    name: "Ingrid Instructor",
    email: "ingrid@moodle.sim",
    roles: [ROLE.instructor],
  },
  learner: {
    key: "learner",
    sub: "sim-learner-1",
    name: "Leo Learner",
    email: "leo@moodle.sim",
    roles: [ROLE.learner],
  },
  learner2: {
    key: "learner2",
    sub: "sim-learner-2",
    name: "Lena Learner",
    email: "lena@moodle.sim",
    roles: [ROLE.learner],
  },
  admin: {
    key: "admin",
    sub: "sim-admin-1",
    name: "Adam Administrator",
    email: "adam@moodle.sim",
    roles: [ROLE.admin],
  },
  // a Moodle user who sets their email to a real local account's address
  impostor: {
    key: "impostor",
    sub: "sim-impostor-1",
    name: "Mallory",
    email: "admin@example.com",
    roles: [ROLE.instructor],
  },
};

export interface MintOptions {
  persona: Persona;
  nonce: string;
  contextId?: string | null;
  contextTitle?: string;
  resourceLinkId?: string;
  module?: string | null;
  lineItemPath?: string;
  /** Extra or replacement claims. */
  overrides?: Record<string, unknown>;
  /** Claims to remove. */
  drop?: string[];
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
  /** Sign with some other key, to simulate a forged token. */
  signWith?: CryptoKey;
  deploymentId?: string;
}

export interface ScoreRecord {
  lineItem: string;
  userId: string;
  scoreGiven: number;
  scoreMaximum: number;
  timestamp: string;
}

export interface SimOptions {
  port: number;
  /** Where the tool (the app) lives, e.g. http://localhost:3000. */
  toolUrl: string;
  clientId?: string;
  deploymentId?: string;
}

export interface SimPlatform {
  issuer: string;
  clientId: string;
  deploymentId: string;
  urls: { auth: string; token: string; jwks: string };
  /** Every score the gradebook has accepted, in order. */
  scores: ScoreRecord[];
  tokensIssued: () => number;
  /** Make the next `count` score requests fail with `status`. */
  failScores(count: number, status: number): void;
  /** How many of those injected failures have not been used up yet. */
  pendingFailures(): number;
  mintIdToken(options: MintOptions): Promise<string>;
  close(): Promise<void>;
}

const html = (res: ServerResponse, body: string, status = 200) => {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(body);
};
const json = (res: ServerResponse, body: unknown, status = 200, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startSimPlatform(options: SimOptions): Promise<SimPlatform> {
  const issuer = `http://localhost:${options.port}`;
  const clientId = options.clientId ?? "sim-client";
  const deploymentId = options.deploymentId ?? "sim-deployment-1";
  const toolLaunch = `${options.toolUrl}/api/lti/launch`;
  const toolLogin = `${options.toolUrl}/api/lti/login`;
  const tokenUrl = `${issuer}/token`;

  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  // The key id comes from the key itself, as on a real platform: a new key is a
  // new id, so the tool's key cache can never hold a stale key under the same id.
  const raw = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(raw);
  const jwk: JWK = { ...raw, kid, alg: "RS256", use: "sig" };

  const toolKeys = createRemoteJWKSet(new URL(`${options.toolUrl}/api/lti/jwks`), {
    cooldownDuration: 0,
  });

  const scores: ScoreRecord[] = [];
  const issuedTokens = new Set<string>();
  const seenJti = new Set<string>();
  let tokenCount = 0;
  let failing = { count: 0, status: 500 };
  const latestByUser = new Map<string, number>();

  async function mintIdToken(o: MintOptions): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const lineItemPath = o.lineItemPath ?? "/lineitems/1/lineitem?type_id=1";
    const claims: Record<string, unknown> = {
      sub: o.persona.sub,
      name: o.persona.name,
      email: o.persona.email,
      nonce: o.nonce,
      [C.messageType]: "LtiResourceLinkRequest",
      [C.version]: "1.3.0",
      [C.deploymentId]: o.deploymentId ?? deploymentId,
      [C.targetLinkUri]: toolLaunch,
      [C.resourceLink]: { id: o.resourceLinkId ?? "rl-1", title: "Study module" },
      [C.roles]: o.persona.roles,
      [C.custom]: o.module ? { module: o.module } : {},
      [C.ags]: {
        scope: [SCOPE_SCORE],
        lineitems: `${issuer}/lineitems`,
        lineitem: `${issuer}${lineItemPath}`,
      },
      [C.nrps]: {
        context_memberships_url: `${issuer}/memberships`,
        service_versions: ["2.0"],
      },
      ...(o.contextId === null
        ? {}
        : {
            [C.context]: {
              id: o.contextId ?? "course-1",
              label: "BIO-SIM",
              title: o.contextTitle ?? "Simulated Biology",
              type: ["CourseSection"],
            },
          }),
      ...o.overrides,
    };
    for (const name of o.drop ?? []) delete claims[name];

    return new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
      .setIssuer(o.iss ?? issuer)
      .setAudience(o.aud ?? clientId)
      .setIssuedAt(o.iat ?? now)
      .setExpirationTime(o.exp ?? now + 300)
      .sign(o.signWith ?? privateKey);
  }

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", issuer);

      // -------- the key set the tool uses to verify our launch tokens
      if (url.pathname === "/jwks") return json(res, { keys: [jwk] });

      // -------- a page to start a launch from, like clicking an activity in Moodle
      if (url.pathname === "/") {
        const moduleId = url.searchParams.get("module") ?? "";
        const context = url.searchParams.get("context") ?? "course-1";
        const hint = JSON.stringify({ module: moduleId || null, context });
        const forms = Object.values(PERSONAS)
          .map(
            (p) => `<form method="post" action="${esc(toolLogin)}" style="display:inline-block;margin:.25rem">
  <input type="hidden" name="iss" value="${esc(issuer)}">
  <input type="hidden" name="login_hint" value="${esc(p.sub)}">
  <input type="hidden" name="target_link_uri" value="${esc(toolLaunch)}">
  <input type="hidden" name="client_id" value="${esc(clientId)}">
  <input type="hidden" name="lti_deployment_id" value="${esc(deploymentId)}">
  <input type="hidden" name="lti_message_hint" value="${esc(hint)}">
  <button>Open as ${esc(p.name)} <small>(${esc(p.key)})</small></button></form>`,
          )
          .join("\n");
        return html(
          res,
          `<!doctype html><meta charset="utf-8"><title>Simulated Moodle</title>
<body style="font-family:system-ui;max-width:42rem;margin:3rem auto;line-height:1.5">
<h1>Simulated Moodle</h1>
<p>A stand-in for a Moodle site, for trying the LTI 1.3 launch. Course: <b>${esc(context)}</b>,
module placed on this activity: <b>${esc(moduleId || "none (set ?module=ID)")}</b>.</p>
${forms}
<h2>Gradebook</h2><pre id="g">loading…</pre>
<script>fetch('/gradebook').then(r=>r.json()).then(j=>g.textContent=JSON.stringify(j,null,2))</script></body>`,
        );
      }

      if (url.pathname === "/gradebook") return json(res, { scores });

      // -------- OIDC authorization endpoint: answer by posting a signed token
      if (url.pathname === "/auth") {
        const q = url.searchParams;
        if (q.get("client_id") !== clientId) return html(res, "unknown client_id", 400);
        if (q.get("redirect_uri") !== toolLaunch) return html(res, "unregistered redirect_uri", 400);
        const persona = Object.values(PERSONAS).find((p) => p.sub === q.get("login_hint"));
        if (!persona) return html(res, "unknown login_hint", 400);

        let hint: { module?: string | null; context?: string; resourceLink?: string } = {};
        try {
          hint = JSON.parse(q.get("lti_message_hint") ?? "{}");
        } catch {
          /* no hint */
        }
        const idToken = await mintIdToken({
          persona,
          nonce: q.get("nonce") ?? "",
          module: hint.module ?? null,
          contextId: hint.context ?? "course-1",
          resourceLinkId: hint.resourceLink,
        });
        return html(
          res,
          `<!doctype html><body onload="document.forms[0].submit()">
<form method="post" action="${esc(toolLaunch)}">
<input type="hidden" name="id_token" value="${esc(idToken)}">
<input type="hidden" name="state" value="${esc(q.get("state") ?? "")}">
<noscript><button>Continue</button></noscript></form></body>`,
        );
      }

      // -------- token endpoint: tool must prove itself with a signed assertion
      if (url.pathname === "/token" && req.method === "POST") {
        const form = new URLSearchParams(await readBody(req));
        if (form.get("grant_type") !== "client_credentials") return json(res, { error: "unsupported_grant_type" }, 400);
        if (form.get("client_assertion_type") !== "urn:ietf:params:oauth:client-assertion-type:jwt-bearer") {
          return json(res, { error: "invalid_client" }, 401);
        }
        try {
          const { payload } = await jwtVerify(form.get("client_assertion") ?? "", toolKeys, {
            issuer: clientId,
            subject: clientId,
            audience: tokenUrl,
            algorithms: ["RS256"],
          });
          if (!payload.jti || seenJti.has(payload.jti)) return json(res, { error: "invalid_client", detail: "replayed assertion" }, 401);
          seenJti.add(payload.jti);
        } catch (err) {
          return json(res, { error: "invalid_client", detail: String(err) }, 401);
        }
        const scope = (form.get("scope") ?? "").split(" ").filter(Boolean);
        if (!scope.every((s) => s === SCOPE_SCORE || s === SCOPE_NRPS)) return json(res, { error: "invalid_scope" }, 400);

        const token = randomBytes(24).toString("hex");
        issuedTokens.add(token);
        tokenCount++;
        return json(res, { access_token: token, token_type: "Bearer", expires_in: 3600, scope: scope.join(" ") });
      }

      // -------- gradebook: accepts scores only with a token we issued
      if (url.pathname.endsWith("/scores") && req.method === "POST") {
        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
        if (!bearer || !issuedTokens.has(bearer)) return json(res, { error: "unauthorized" }, 401);
        if (failing.count > 0) {
          failing.count--;
          return json(res, { error: "injected failure" }, failing.status);
        }
        if (!(req.headers["content-type"] ?? "").startsWith("application/vnd.ims.lis.v1.score+json")) {
          return json(res, { error: "wrong content type" }, 415);
        }
        const body = JSON.parse(await readBody(req));
        if (
          typeof body.userId !== "string" ||
          typeof body.scoreGiven !== "number" ||
          typeof body.scoreMaximum !== "number" ||
          typeof body.timestamp !== "string"
        ) {
          return json(res, { error: "malformed score" }, 422);
        }
        // AGS rule: a score older than the one already held must not replace it
        const at = Date.parse(body.timestamp);
        if ((latestByUser.get(body.userId) ?? 0) > at) return json(res, { error: "older than current" }, 409);
        latestByUser.set(body.userId, at);

        scores.push({
          lineItem: url.pathname.replace(/\/scores$/, "") + url.search,
          userId: body.userId,
          scoreGiven: body.scoreGiven,
          scoreMaximum: body.scoreMaximum,
          timestamp: body.timestamp,
        });
        return json(res, {});
      }

      // -------- roster (NRPS), two pages so pagination is exercised
      if (url.pathname === "/memberships") {
        const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
        if (!bearer || !issuedTokens.has(bearer)) return json(res, { error: "unauthorized" }, 401);
        const page = Number(url.searchParams.get("page") ?? 0);
        const member = (p: Persona, status = "Active") => ({
          user_id: p.sub,
          roles: p.roles,
          name: p.name,
          status,
        });
        const members =
          page === 0
            ? [member(PERSONAS.instructor), member(PERSONAS.learner)]
            : [member(PERSONAS.learner2), member(PERSONAS.admin, "Inactive")];
        return json(
          res,
          { id: `${issuer}/memberships`, members },
          200,
          page === 0 ? { Link: `<${issuer}/memberships?page=1>; rel="next"` } : {},
        );
      }

      html(res, "not found", 404);
    } catch (err) {
      console.error("[sim] error", err);
      json(res, { error: "sim failure" }, 500);
    }
  });

  await new Promise<void>((resolve) => server.listen(options.port, resolve));

  return {
    issuer,
    clientId,
    deploymentId,
    urls: { auth: `${issuer}/auth`, token: tokenUrl, jwks: `${issuer}/jwks` },
    scores,
    tokensIssued: () => tokenCount,
    failScores(count, status) {
      failing = { count, status };
    },
    pendingFailures: () => failing.count,
    mintIdToken,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
