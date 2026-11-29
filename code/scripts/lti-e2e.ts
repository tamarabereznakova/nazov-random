/**
 * End-to-end check of the Moodle (LTI 1.3) integration.
 *
 * Drives a RUNNING copy of the app over HTTP the way a browser would (cookies,
 * redirects, the auto-submitting form), against the fake Moodle in
 * scripts/lti-sim, and checks the database afterwards. It covers the working
 * paths and a long list of attacks.
 *
 * Start the app first, on a throwaway database, with the integration on:
 *
 *   DATABASE_URL=… MOODLE_ENABLED=1 MOODLE_ALLOW_INSECURE=1 \
 *     AUTH_URL=http://localhost:3003 npx next dev -p 3003
 *   DATABASE_URL=… npx tsx prisma/seed.ts
 *   DATABASE_URL=… TOOL_URL=http://localhost:3003 npx tsx scripts/lti-e2e.ts
 *
 * It REWRITES data for the simulated platform. Never point it at a database you
 * care about.
 */
import { PrismaClient } from "@prisma/client";
import { DEFAULT_ROLE_MAP } from "@/lib/lms/roles";
import { retryFailedGrades, sendGrade, syncRoster } from "@/lib/lms/service";
import { saveProgress } from "@/lib/modules/service";
import { PERSONAS, startSimPlatform, type MintOptions, type Persona } from "./lti-sim/platform";

const TOOL = process.env.TOOL_URL ?? "http://localhost:3003";
const SIM_PORT = Number(process.env.SIM_PORT ?? 4010);
const prisma = new PrismaClient();

// ------------------------------------------------------------------ tiny test kit

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`   ✓ ${label}`);
  else {
    failures++;
    console.log(`   ✗ ${label}${detail !== undefined ? `\n       got: ${JSON.stringify(detail)}` : ""}`);
  }
}
const section = (title: string) => console.log(`\n— ${title}`);

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

// ------------------------------------------------------------------ a browser, roughly

class Browser {
  jar = new Map<string, string>();

  private cookieHeader() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  private ingest(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1);
      if (value === "" || attrs.some((a) => /max-age=0/i.test(a))) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }
  async fetch(url: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...init.headers };
    if (this.jar.size) headers.cookie = this.cookieHeader();
    const res = await fetch(url, { ...init, headers, redirect: "manual" });
    this.ingest(res);
    return res;
  }
  /** GET, following redirects like a browser. */
  async get(url: string, max = 8) {
    let current = url;
    for (let i = 0; i < max; i++) {
      const res = await this.fetch(current);
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        current = new URL(loc, current).href;
        continue;
      }
      return { res, url: current, text: await res.text() };
    }
    throw new Error("too many redirects");
  }
}

const unescapeHtml = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
function parseAutoPost(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
    out[m[1]] = unescapeHtml(m[2]);
  }
  return out;
}

// ------------------------------------------------------------------ the launch flow

interface LaunchOptions {
  module?: string | null;
  context?: string | null;
  resourceLinkId?: string;
  /** Mint the token ourselves instead of asking the simulator's auth endpoint. */
  mint?: Partial<MintOptions>;
  headers?: Record<string, string>;
  /** Use this browser for the launch POST (default: the one that logged in). */
  postWith?: Browser;
}

let sim: Awaited<ReturnType<typeof startSimPlatform>>;

async function startLogin(browser: Browser, persona: Persona, o: LaunchOptions = {}) {
  const hint = JSON.stringify({
    module: o.module ?? null,
    context: o.context ?? "course-1",
    resourceLink: o.resourceLinkId,
  });
  const res = await browser.fetch(`${TOOL}/api/lti/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      iss: sim.issuer,
      login_hint: persona.sub,
      target_link_uri: `${TOOL}/api/lti/launch`,
      client_id: sim.clientId,
      lti_deployment_id: sim.deploymentId,
      lti_message_hint: hint,
    }),
  });
  const location = res.headers.get("location") ?? "";
  const auth = location ? new URL(location) : null;
  return { res, authUrl: location, state: auth?.searchParams.get("state") ?? "", nonce: auth?.searchParams.get("nonce") ?? "" };
}

async function launch(persona: Persona, o: LaunchOptions = {}) {
  const browser = new Browser();
  const login = await startLogin(browser, persona, o);

  let idToken: string;
  if (o.mint) {
    idToken = await sim.mintIdToken({
      persona,
      nonce: login.nonce,
      module: o.module ?? null,
      contextId: o.context === undefined ? "course-1" : o.context,
      resourceLinkId: o.resourceLinkId,
      ...o.mint,
    });
  } else {
    const auth = await browser.fetch(login.authUrl);
    const form = parseAutoPost(await auth.text());
    idToken = form.id_token;
  }

  const poster = o.postWith ?? browser;
  const res = await poster.fetch(`${TOOL}/api/lti/launch`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...o.headers },
    body: new URLSearchParams({ id_token: idToken, state: login.state }),
  });
  const text = res.status >= 300 && res.status < 400 ? "" : await res.text();
  return { browser, res, status: res.status, location: res.headers.get("location") ?? "", text, idToken, state: login.state, login };
}

/** Where a successful launch ends up, after following redirects as the signed-in browser. */
async function landing(l: Awaited<ReturnType<typeof launch>>) {
  const loc = new URL(l.location, TOOL);
  const page = await l.browser.get(loc.href);
  return { path: new URL(page.url).pathname, status: page.res.status };
}

const sessionUser = async (b: Browser) => {
  const { text } = await b.get(`${TOOL}/api/auth/session`);
  try {
    return JSON.parse(text)?.user ?? null;
  } catch {
    return null;
  }
};

// ------------------------------------------------------------------ the run

async function main() {
  sim = await startSimPlatform({ port: SIM_PORT, toolUrl: TOOL });
  console.log(`tool: ${TOOL}   simulated moodle: ${sim.issuer}`);

  // ---- start clean: forget everything about earlier runs
  const old = await prisma.lmsPlatform.findFirst({ where: { issuer: sim.issuer } });
  if (old) {
    const links = await prisma.lmsUserLink.findMany({ where: { platformId: old.id }, select: { userId: true } });
    await prisma.lmsPlatform.delete({ where: { id: old.id } });
    await prisma.user.deleteMany({ where: { id: { in: links.map((l) => l.userId) } } });
  }
  const platform = await prisma.lmsPlatform.create({
    data: {
      name: "Simulated Moodle",
      issuer: sim.issuer,
      clientId: sim.clientId,
      deploymentId: sim.deploymentId,
      authUrl: sim.urls.auth,
      tokenUrl: sim.urls.token,
      jwksUrl: sim.urls.jwks,
      roleMap: DEFAULT_ROLE_MAP,
    },
  });
  const seededAdmin = await prisma.user.findUnique({ where: { email: "admin@example.com" } });
  if (!seededAdmin) throw new Error("Run `npx tsx prisma/seed.ts` against this database first.");

  // ================================================================ the keys
  section("tool key set");
  {
    const res = await fetch(`${TOOL}/api/lti/jwks`);
    const body = (await res.json()) as { keys: Record<string, unknown>[] };
    const key = body.keys?.[0] ?? {};
    check("published at /api/lti/jwks", res.status === 200 && body.keys.length === 1);
    check("is an RSA signing key with an id", key.kty === "RSA" && key.alg === "RS256" && typeof key.kid === "string");
    check("contains NO private parameters", !("d" in key) && !("p" in key) && !("q" in key) && !("dq" in key) && !("dp" in key) && !("qi" in key));
  }

  // ================================================================ instructor, first launch
  section("instructor opens the activity for the first time");
  const instructor = PERSONAS.instructor;
  const first = await launch(instructor);
  check("launch redirects (302/303)", first.status === 302 || first.status === 303, first.status);
  const firstLanding = await landing(first);
  check("lands on the new course page, signed in", /^\/courses\/[^/]+$/.test(firstLanding.path) && firstLanding.status === 200, firstLanding);
  const who = await sessionUser(first.browser);
  check("a normal Auth.js session exists", who?.name === "Ingrid Instructor", who);

  const instructorLink = await prisma.lmsUserLink.findUnique({
    where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: instructor.sub } },
    include: { user: true },
  });
  const iu = instructorLink!.user;
  check("account created with the TEACHER role", iu.role === "TEACHER", iu.role);
  check("account has a synthetic email and no password", /^lti-[0-9a-f]{24}@lti\.invalid$/.test(iu.email) && iu.hashedPassword === null, iu.email);
  check("the email Moodle reported was NOT used", !iu.email.includes("moodle.sim"));

  const courseLink = await prisma.lmsCourseLink.findUnique({
    where: { platformId_moodleCourseId: { platformId: platform.id, moodleCourseId: "course-1" } },
    include: { course: true },
  });
  check("course created and linked", courseLink?.course.title === "Simulated Biology", courseLink?.course.title);
  check("instructor owns it and is enrolled as a teacher", courseLink?.course.ownerId === iu.id &&
    (await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: iu.id, courseId: courseLink!.courseId } } }))?.role === "TEACHER");
  check("roster URL remembered from the launch", Boolean(courseLink?.membershipsUrl));
  const courseId = courseLink!.courseId;

  // a shared quiz in that course, which the activity will point at
  const quiz = await prisma.moduleInstance.create({
    data: {
      courseId,
      moduleType: "quiz",
      title: "E2E quiz",
      config: { questionCount: 2, optionCount: 2, explanations: false },
      sourceDocumentIds: [],
      createdById: iu.id,
      visibility: "SHARED",
      status: "READY",
    },
  });
  await prisma.moduleContent.create({
    data: {
      moduleInstanceId: quiz.id,
      generation: 1,
      model: "e2e",
      payload: {
        questions: [
          { question: "Q1", options: ["right", "wrong"], correctIndex: 0, sourceChunkIds: [] },
          { question: "Q2", options: ["wrong", "right"], correctIndex: 1, sourceChunkIds: [] },
        ],
      },
    },
  });
  const privateQuiz = await prisma.moduleInstance.create({
    data: { courseId, moduleType: "quiz", title: "Private quiz", config: {}, sourceDocumentIds: [], createdById: iu.id, visibility: "PRIVATE", status: "READY" },
  });

  // ================================================================ placing a module
  section("instructor places the quiz on the activity");
  const placed = await launch(instructor, { module: quiz.id });
  const placedLanding = await landing(placed);
  check("lands on the module", placedLanding.path === `/modules/${quiz.id}` && placedLanding.status === 200, placedLanding);
  const placement = await prisma.lmsResourceLink.findUnique({
    where: { platformId_resourceLinkId: { platformId: platform.id, resourceLinkId: "rl-1" } },
  });
  check("placement links the module to the gradebook column", placement?.moduleInstanceId === quiz.id && placement.lineItemUrl === `${sim.issuer}/lineitems/1/lineitem?type_id=1`, placement);
  check("grades are sent by default", placement?.sendGrades === true && placement.scoreMode === "LATEST");

  // ================================================================ learner
  section("a learner opens the same activity");
  const learner = PERSONAS.learner;
  const learned = await launch(learner, { module: quiz.id });
  const learnLanding = await landing(learned);
  check("lands on the module they can open", learnLanding.path === `/modules/${quiz.id}` && learnLanding.status === 200, learnLanding);
  const lu = (await prisma.lmsUserLink.findUnique({
    where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: learner.sub } },
    include: { user: true },
  }))!.user;
  check("account created as a STUDENT", lu.role === "STUDENT", lu.role);
  check("enrolled in the course as a student", (await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: lu.id, courseId } } }))?.role === "STUDENT");
  check("a learner's launch did NOT change the placement", (await prisma.lmsResourceLink.count({ where: { moduleInstanceId: quiz.id } })) === 1);

  // ================================================================ grades
  const submit = (userId: string, answers: Record<string, number>, submitted = true) =>
    saveProgress({ moduleInstanceId: quiz.id, courseId, userId, moduleType: "quiz", generation: 1, state: { answers, submitted } });
  const syncs = () => prisma.lmsGradeSync.findMany({ where: { userId: lu.id }, orderBy: { createdAt: "asc" } });

  section("grade passback");
  await submit(lu.id, { "0": 0, "1": 1 });
  const got = await waitFor(async () => (sim.scores.length >= 1 ? sim.scores : null));
  check("the gradebook received a score", got !== null);
  check("it is 100/100 for the right person", sim.scores[0]?.scoreGiven === 100 && sim.scores[0]?.scoreMaximum === 100 && sim.scores[0]?.userId === learner.sub, sim.scores[0]);
  check("it went to the placement's grade column", sim.scores[0]?.lineItem === "/lineitems/1/lineitem?type_id=1", sim.scores[0]?.lineItem);
  check("the tool authenticated with a signed assertion first", sim.tokensIssued() >= 1);
  const rows = await waitFor(async () => { const r = await syncs(); return r.length && r.every((x) => x.status === "SENT") ? r : null; });
  check("the outbox row is marked SENT", rows?.length === 1 && rows[0].status === "SENT" && rows[0].sentAt !== null, rows);

  section("retake replaces the grade (latest mode)");
  await submit(lu.id, {}, false);
  await submit(lu.id, { "0": 1, "1": 0 }); // both wrong
  await waitFor(async () => (sim.scores.length >= 2 ? true : null));
  check("the new, lower score was sent", sim.scores[1]?.scoreGiven === 0, sim.scores.map((s) => s.scoreGiven));

  section("best-score mode ignores a lower retake");
  await prisma.lmsResourceLink.update({ where: { id: placement!.id }, data: { scoreMode: "BEST" } });
  const before = (await syncs()).length;
  await submit(lu.id, {}, false);
  await submit(lu.id, { "0": 0, "1": 0 }); // one right = 50
  await new Promise((r) => setTimeout(r, 800));
  check("a score below the best already sent is not queued", (await syncs()).length === before, (await syncs()).length);
  await prisma.lmsResourceLink.update({ where: { id: placement!.id }, data: { scoreMode: "LATEST" } });

  section("a failing platform: retried, then recorded, then recoverable");
  const sentBefore = sim.scores.length;
  sim.failScores(3, 503);
  await submit(lu.id, {}, false);
  await submit(lu.id, { "0": 0, "1": 1 });
  const failed = await waitFor(async () => (await syncs()).find((s) => s.status === "FAILED") ?? null, 12000);
  // the reason matters: an unsafe-URL refusal would also produce FAILED, and must not pass for this
  check("after retries the grade is recorded as FAILED because the platform was unreachable",
    failed !== null && /could not be reached/.test(failed.lastError ?? ""), failed?.lastError);
  // each retry consumes one injected failure, so zero left means exactly three tries were made
  check("the tool tried three times before giving up", sim.pendingFailures() === 0, sim.pendingFailures());
  check("nothing reached the gradebook meanwhile", sim.scores.length === sentBefore);
  const retried = await retryFailedGrades();
  check("retrying delivers it", retried.sent >= 1, retried);
  check("the gradebook now has it", sim.scores.length === sentBefore + 1 && sim.scores.at(-1)?.scoreGiven === 100, sim.scores.map((s) => s.scoreGiven));

  section("only students are graded");
  const teacherCount = await prisma.lmsGradeSync.count({ where: { userId: iu.id } });
  await submit(iu.id, { "0": 0, "1": 1 });
  await new Promise((r) => setTimeout(r, 600));
  check("a teacher trying the quiz sends nothing", (await prisma.lmsGradeSync.count({ where: { userId: iu.id } })) === teacherCount);

  section("an older grade cannot overwrite a newer one");
  {
    // deliver a stale row after a newer one: the platform must refuse, and we must
    // record that rather than pretend it worked
    const stale = await prisma.lmsGradeSync.create({
      data: { resourceLinkId: placement!.id, userId: lu.id, score: 12, createdAt: new Date(Date.now() - 3_600_000) },
    });
    const { deliverGrade } = await import("@/lib/lms/service");
    const outcome = await deliverGrade(stale.id);
    check("the platform refused the stale score and it is recorded as failed", outcome === "failed", outcome);
    check("the gradebook was not changed", sim.scores.at(-1)?.scoreGiven === 100);
  }

  // ================================================================ attacks
  section("attacks on the launch");

  // replay of a launch that already succeeded
  {
    const l = await launch(PERSONAS.learner2, { module: quiz.id });
    check("(control) a normal launch works", l.status === 302 || l.status === 303, l.status);
    const replayBrowser = new Browser();
    replayBrowser.jar.set("lti_state", l.state); // even with the right cookie
    const again = await replayBrowser.fetch(`${TOOL}/api/lti/launch`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: l.idToken, state: l.state }),
    });
    check("replaying the same launch is refused (state is single-use)", again.status === 400, again.status);
  }

  // login CSRF: a launch captured from one browser, delivered to another
  {
    const attacker = new Browser();
    const login = await startLogin(attacker, PERSONAS.learner);
    const form = parseAutoPost(await (await attacker.fetch(login.authUrl)).text());
    const victim = new Browser(); // never started this login: has no state cookie
    const res = await victim.fetch(`${TOOL}/api/lti/launch`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: form.id_token, state: login.state }),
    });
    check("a launch delivered to a different browser is refused (login CSRF)", res.status === 400, res.status);
    check("…and no session was created", (await sessionUser(victim)) === null);
    // the attacker's own state is still unused, so it must not have been consumed by the refusal
  }

  // a cookie from a DIFFERENT login does not authorize this state
  {
    const a = new Browser();
    const b = new Browser();
    const la = await startLogin(a, PERSONAS.learner);
    await startLogin(b, PERSONAS.learner); // b gets its own, different, state cookie
    const form = parseAutoPost(await (await a.fetch(la.authUrl)).text());
    const res = await b.fetch(`${TOOL}/api/lti/launch`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: form.id_token, state: la.state }),
    });
    check("a state cookie from another login does not match", res.status === 400, res.status);
  }

  const refused = (l: Awaited<ReturnType<typeof launch>>, status: number, label: string) =>
    check(label, l.status === status && !l.location, { status: l.status, location: l.location });

  const forgedKey = (await import("jose")).generateKeyPair("RS256").then((k) => k.privateKey);
  refused(await launch(PERSONAS.learner, { mint: { nonce: "not-the-nonce-we-issued" } }), 401, "a token with the wrong nonce is refused");
  refused(await launch(PERSONAS.learner, { mint: { signWith: await forgedKey } }), 401, "a token signed with an unknown key is refused");
  refused(await launch(PERSONAS.learner, { mint: { aud: "some-other-tool" } }), 401, "a token for another tool is refused");
  refused(await launch(PERSONAS.learner, { mint: { iss: "https://evil.example.com" } }), 401, "a token from another issuer is refused");
  refused(await launch(PERSONAS.learner, { mint: { iat: Math.floor(Date.now() / 1000) - 7200, exp: Math.floor(Date.now() / 1000) - 3600 } }), 401, "an expired token is refused");
  refused(await launch(PERSONAS.learner, { mint: { iat: Math.floor(Date.now() / 1000) - 1200 } }), 401, "a token issued 20 minutes ago is refused");
  refused(await launch(PERSONAS.learner, { mint: { deploymentId: "another-deployment" } }), 400, "a token from another deployment is refused");
  refused(await launch(PERSONAS.learner, { mint: { overrides: { "https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiDeepLinkingRequest" } } }), 400, "an unsupported launch type is refused");
  refused(await launch(PERSONAS.learner, { mint: { drop: ["https://purl.imsglobal.org/spec/lti/claim/roles"] } }), 400, "a launch with no roles is refused");
  refused(await launch(PERSONAS.learner, { headers: { "sec-fetch-dest": "iframe" } }), 400, "a launch inside a frame is refused with an explanation");
  {
    const l = await launch(PERSONAS.learner, { headers: { "sec-fetch-dest": "iframe" } });
    check("…and the page says what to do", /New window/.test(l.text), l.text.slice(0, 120));
  }
  {
    const l = await launch(PERSONAS.learner, { mint: { signWith: await forgedKey } });
    check("error pages never reveal internals", !/jose|stack|at \w+ \(|JWS|signature/i.test(l.text), l.text);
  }

  section("attacks on login initiation");
  {
    const b = new Browser();
    const post = (fields: Record<string, string>) =>
      b.fetch(`${TOOL}/api/lti/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
    check("an unregistered issuer is refused", (await post({ iss: "https://evil.example.com", login_hint: "x" })).status === 403);
    check("an unregistered client id is refused", (await post({ iss: sim.issuer, login_hint: "x", client_id: "not-ours" })).status === 403);
    check("a request with no login_hint is refused", (await post({ iss: sim.issuer })).status === 400);
    check("a different deployment id is refused", (await post({ iss: sim.issuer, login_hint: "x", lti_deployment_id: "nope" })).status === 400);
    check("a disabled platform is refused", await (async () => {
      await prisma.lmsPlatform.update({ where: { id: platform.id }, data: { enabled: false } });
      const status = (await post({ iss: sim.issuer, login_hint: "x" })).status;
      await prisma.lmsPlatform.update({ where: { id: platform.id }, data: { enabled: true } });
      return status === 403;
    })());
    const ok = await post({ iss: sim.issuer, login_hint: PERSONAS.learner.sub, client_id: sim.clientId });
    const loc = new URL(ok.headers.get("location") ?? "http://x");
    check("a valid login goes to the registered authorization endpoint", `${loc.origin}${loc.pathname}` === sim.urls.auth);
    check("…asking for an id_token posted back to the tool", loc.searchParams.get("response_type") === "id_token" && loc.searchParams.get("response_mode") === "form_post" && loc.searchParams.get("redirect_uri") === `${TOOL}/api/lti/launch`);
    check("…with a fresh state and nonce", (loc.searchParams.get("state")?.length ?? 0) >= 40 && (loc.searchParams.get("nonce")?.length ?? 0) >= 40);
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith("lti_state="));
    check("state is bound to the browser in an HttpOnly cookie", Boolean(cookie) && /httponly/i.test(cookie!), cookie);
  }

  section("account takeover and privilege");
  {
    const before = await prisma.user.findUnique({ where: { id: seededAdmin.id } });
    const mallory = await launch(PERSONAS.impostor, { context: "course-takeover" });
    check("(an impostor whose Moodle email is admin@example.com) launches fine…", mallory.status === 302 || mallory.status === 303, mallory.status);
    const after = await prisma.user.findUnique({ where: { id: seededAdmin.id } });
    const malloryUser = (await prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: PERSONAS.impostor.sub } },
      include: { user: true },
    }))?.user;
    check("…but gets a NEW account, not the real admin's", malloryUser !== undefined && malloryUser.id !== seededAdmin.id, malloryUser?.email);
    check("the real admin account is untouched", after?.role === "ADMIN" && after?.name === before?.name && after?.hashedPassword === before?.hashedPassword);
    check("the real admin has no Moodle link", (await prisma.lmsUserLink.count({ where: { userId: seededAdmin.id } })) === 0);
    check("the impostor is NOT an admin", malloryUser?.role === "TEACHER", malloryUser?.role);
    const sess = await sessionUser(mallory.browser);
    check("their session is theirs", sess?.id === malloryUser?.id && sess?.role === "TEACHER", sess);
  }
  {
    // the real Moodle admin gets ADMIN, and loses it when a later launch no longer says so
    const adminLaunch = await launch(PERSONAS.admin, { context: "course-admin" });
    const adminUser = (await prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: PERSONAS.admin.sub } },
      include: { user: true },
    }))!.user;
    check("a Moodle administrator maps to ADMIN, as configured", adminUser.role === "ADMIN" && adminLaunch.status < 400, adminUser.role);

    await launch(PERSONAS.admin, {
      context: "course-admin",
      mint: { overrides: { "https://purl.imsglobal.org/spec/lti/claim/roles": ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"] } },
    });
    const demoted = await prisma.user.findUnique({ where: { id: adminUser.id } });
    check("a launch that no longer says Administrator takes ADMIN away", demoted?.role === "STUDENT", demoted?.role);
  }
  {
    // an unknown role never grants anything
    await launch(PERSONAS.learner2, {
      mint: { overrides: { "https://purl.imsglobal.org/spec/lti/claim/roles": ["http://purl.imsglobal.org/vocab/lis/v2/membership#Mentor"] } },
    });
    const u = (await prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: PERSONAS.learner2.sub } },
      include: { user: true },
    }))!.user;
    check("an unknown Moodle role maps to the least privilege (STUDENT)", u.role === "STUDENT", u.role);
  }

  section("course and module linking rules");
  {
    const stranger = await launch(PERSONAS.learner, { context: "course-nobody-set-up" });
    check("a learner cannot create a course by opening an unlinked one", stranger.status === 409 && /not been set up/.test(stranger.text), { s: stranger.status });
    check("…and nothing was created for it", (await prisma.lmsCourseLink.count({ where: { moodleCourseId: "course-nobody-set-up" } })) === 0);
  }
  {
    const before = await prisma.lmsResourceLink.count();
    const hostile = await launch(instructor, { module: "//evil.example.com", resourceLinkId: "rl-hostile" });
    const where = await landing(hostile);
    check("a hostile module parameter cannot redirect off the site", where.path === `/courses/${courseId}`, where);
    check("…and creates no placement", (await prisma.lmsResourceLink.count()) === before);
  }
  {
    const l = await launch(instructor, { module: privateQuiz.id, resourceLinkId: "rl-private" });
    const where = await landing(l);
    check("a PRIVATE module is never placed in a gradebook", (await prisma.lmsResourceLink.count({ where: { resourceLinkId: "rl-private" } })) === 0 && where.path === `/courses/${courseId}`, where);
  }
  {
    const otherCourse = await prisma.course.create({ data: { title: "Other course", ownerId: iu.id } });
    const foreign = await prisma.moduleInstance.create({
      data: { courseId: otherCourse.id, moduleType: "quiz", title: "Foreign", config: {}, sourceDocumentIds: [], createdById: iu.id, visibility: "SHARED", status: "READY" },
    });
    const l = await launch(instructor, { module: foreign.id, resourceLinkId: "rl-foreign" });
    check("a module from ANOTHER course cannot be placed here", (await prisma.lmsResourceLink.count({ where: { resourceLinkId: "rl-foreign" } })) === 0 && l.status < 400);
  }
  {
    const l = await launch(PERSONAS.learner, { module: quiz.id, resourceLinkId: "rl-by-learner" });
    check("a learner cannot create a placement", (await prisma.lmsResourceLink.count({ where: { resourceLinkId: "rl-by-learner" } })) === 0 && l.status < 400);
  }

  section("an owner who becomes a student does not keep control");
  {
    // a second instructor exists, so ownership can move
    await launch(PERSONAS.impostor, { context: "course-1" });
    const second = (await prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: PERSONAS.impostor.sub } },
    }))!.userId;
    check("(setup) a second instructor is enrolled as a teacher", (await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: second, courseId } } }))?.role === "TEACHER");

    await launch(instructor, {
      context: "course-1",
      mint: { overrides: { "https://purl.imsglobal.org/spec/lti/claim/roles": ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"] } },
    });
    const course = await prisma.course.findUnique({ where: { id: courseId } });
    check("ownership moved to the other instructor", course?.ownerId === second, course?.ownerId);
    check("the demoted owner is now only a student here", (await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: iu.id, courseId } } }))?.role === "STUDENT");
  }
  {
    // sole instructor demoted: refuse rather than leave a student in charge
    await launch(instructor, { context: "course-sole" });
    const refusedLaunch = await launch(instructor, {
      context: "course-sole",
      mint: { overrides: { "https://purl.imsglobal.org/spec/lti/claim/roles": ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"] } },
    });
    check("a sole instructor demoted to student is refused, not left in charge", refusedLaunch.status === 409, refusedLaunch.status);
  }

  // ================================================================ roster
  section("roster sync");
  {
    // the instructor has been demoted above; put the course back to a known shape
    const r = await syncRoster(courseId);
    check("read both pages of the roster", r.courses === 1 && r.enrolled >= 3, r);
    check("a member who never launched now has an account", Boolean(await prisma.lmsUserLink.findFirst({ where: { moodleUserId: PERSONAS.learner2.sub } })));
    const inactive = await prisma.lmsUserLink.findUnique({
      where: { platformId_moodleUserId: { platformId: platform.id, moodleUserId: PERSONAS.admin.sub } },
    });
    check("an inactive member is not enrolled by the sync",
      !inactive || !(await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: inactive.userId, courseId } } })));
  }

  // ================================================================ direct API
  section("public API");
  {
    const out = await sendGrade(lu.id, quiz.id, 77.777);
    check("sendGrade queues and delivers, and reports it", out.sent === 1, out);
    check("…rounded to two places", sim.scores.at(-1)?.scoreGiven === 77.78, sim.scores.at(-1));
  }

  console.log(failures === 0 ? "\nLTI E2E OK" : `\nLTI E2E FAILED: ${failures} check(s)`);
  await sim.close();
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("LTI E2E CRASHED:", err);
  await sim?.close().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  process.exit(2);
});
