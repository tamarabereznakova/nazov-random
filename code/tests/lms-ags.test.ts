import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPair, jwtVerify } from "jose";
import {
  buildScoresUrl,
  clearTokenCache,
  getAccessToken,
  postScore,
  type HttpDeps,
} from "@/lib/lms/ags";
import { LtiError } from "@/lib/lms/errors";
import { fetchRoster, nextLink } from "@/lib/lms/nrps";

const TOKEN_URL = "https://moodle.example.edu/mod/lti/token.php";
const LINE_ITEM = "https://moodle.example.edu/mod/lti/services.php/2/lineitems/7/lineitem?type_id=3";
const PLATFORM = { clientId: "client-abc", tokenUrl: TOKEN_URL };

let publicKey: CryptoKey;
let key: { kid: string; privateKey: CryptoKey };

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  publicKey = pair.publicKey;
  key = { kid: "tool-1", privateKey: pair.privateKey };
});
beforeEach(() => clearTokenCache());

interface Call {
  url: string;
  init: RequestInit;
}

/** A fake platform. `scores` decides each reply to a score or roster request. */
function platform(scores: (call: Call, n: number) => Response | Promise<Response> | Error) {
  const calls: Call[] = [];
  let scoreCalls = 0;
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const call = { url, init };
    calls.push(call);
    if (url === TOKEN_URL) {
      return Response.json({ access_token: "tok-1", expires_in: 3600 });
    }
    scoreCalls++;
    const out = scores(call, scoreCalls);
    if (out instanceof Error) throw out;
    return out;
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const deps: HttpDeps = {
    fetchImpl,
    sleep: async (ms) => void sleeps.push(ms),
    allowInsecure: false,
  };
  return { calls, deps, sleeps, fetchImpl };
}

const score = (over: Partial<Parameters<typeof postScore>[0]> = {}) => ({
  platform: PLATFORM,
  lineItemUrl: LINE_ITEM,
  moodleUserId: "u-42",
  score: 66.666,
  earnedAt: new Date("2026-11-29T10:00:00Z"),
  key,
  ...over,
});

// ------------------------------------------------------------------ token

describe("getAccessToken", () => {
  it("authenticates with a signed assertion and the requested scope", async () => {
    const { deps, calls } = platform(() => new Response("{}"));
    await getAccessToken({ platform: PLATFORM, scopes: ["scope-b", "scope-a"], key }, deps);

    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get("grant_type")).toBe("client_credentials");
    expect(body.get("client_assertion_type")).toBe("urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    expect(body.get("scope")).toBe("scope-a scope-b");

    const { payload } = await jwtVerify(body.get("client_assertion")!, publicKey, {
      issuer: "client-abc",
      subject: "client-abc",
      audience: TOKEN_URL, // exactly as registered
    });
    expect(payload.jti).toBeTruthy();
  });

  it("refuses to follow redirects", async () => {
    const { deps, calls } = platform(() => new Response("{}"));
    await getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, deps);
    expect(calls[0].init.redirect).toBe("error");
  });

  it("reuses a token until it is about to expire", async () => {
    let t = 1_000_000;
    const { deps, fetchImpl } = platform(() => new Response("{}"));
    deps.now = () => t;
    await getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, deps);
    await getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, deps);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    t += 3_600_000; // past expiry
    await getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, deps);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not talk to an unsafe token URL", async () => {
    const { deps, fetchImpl } = platform(() => new Response("{}"));
    await expect(
      getAccessToken({ platform: { clientId: "c", tokenUrl: "http://169.254.169.254/token" }, scopes: ["s"], key }, deps),
    ).rejects.toThrow(LtiError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails clearly, without retrying, when the platform refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    await expect(
      getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, { fetchImpl, allowInsecure: false }),
    ).rejects.toThrow(/refused to issue a token/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects a response with no access token", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ nope: true })) as unknown as typeof fetch;
    await expect(
      getAccessToken({ platform: PLATFORM, scopes: ["s"], key }, { fetchImpl, allowInsecure: false }),
    ).rejects.toThrow(/not understood/);
  });
});

// ------------------------------------------------------------------ URLs

describe("buildScoresUrl", () => {
  it("appends /scores to the path and keeps the query string", () => {
    expect(buildScoresUrl(LINE_ITEM)).toBe(
      "https://moodle.example.edu/mod/lti/services.php/2/lineitems/7/lineitem/scores?type_id=3",
    );
  });

  it("copes with a trailing slash and no query", () => {
    expect(buildScoresUrl("https://m.example.edu/li/5/")).toBe("https://m.example.edu/li/5/scores");
    expect(buildScoresUrl("https://m.example.edu/li/5")).toBe("https://m.example.edu/li/5/scores");
  });
});

// ------------------------------------------------------------------ score

describe("postScore", () => {
  it("sends a well-formed, fully graded score with the right headers", async () => {
    const { deps, calls } = platform(() => new Response(null, { status: 200 }));
    await postScore(score(), deps);

    const post = calls.find((c) => c.url.includes("/scores"))!;
    expect(post.url).toBe(
      "https://moodle.example.edu/mod/lti/services.php/2/lineitems/7/lineitem/scores?type_id=3",
    );
    expect((post.init.headers as Record<string, string>).Authorization).toBe("Bearer tok-1");
    expect((post.init.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/vnd.ims.lis.v1.score+json",
    );
    expect(post.init.redirect).toBe("error");
    expect(JSON.parse(String(post.init.body))).toEqual({
      userId: "u-42",
      scoreGiven: 66.67, // rounded to two places
      scoreMaximum: 100,
      activityProgress: "Completed",
      gradingProgress: "FullyGraded",
      timestamp: "2026-11-29T10:00:00.000Z", // when it was EARNED, not when it was sent
    });
  });

  it("retries a transient failure with backoff and then succeeds", async () => {
    const { deps, sleeps } = platform((_c, n) => new Response(null, { status: n < 3 ? 503 : 200 }));
    await expect(postScore(score(), deps)).resolves.toBeUndefined();
    expect(sleeps).toEqual([500, 1000]);
  });

  it("gives up after three transient failures, with a clear error", async () => {
    const { deps, sleeps } = platform(() => new Response(null, { status: 503 }));
    const err = await postScore(score(), deps).catch((e: LtiError) => e);
    expect(err).toBeInstanceOf(LtiError);
    expect((err as LtiError).code).toBe("delivery");
    expect((err as LtiError).message).toMatch(/could not be reached/);
    expect(sleeps).toEqual([500, 1000]); // two waits between three attempts
  });

  it("retries when the platform cannot be reached at all", async () => {
    const { deps } = platform((_c, n) => (n < 2 ? new TypeError("fetch failed") : new Response(null)));
    await expect(postScore(score(), deps)).resolves.toBeUndefined();
  });

  it("retries a rate limit", async () => {
    const { deps } = platform((_c, n) => new Response(null, { status: n < 2 ? 429 : 200 }));
    await expect(postScore(score(), deps)).resolves.toBeUndefined();
  });

  it.each([400, 403, 404, 409, 422])("does NOT retry a permanent %i", async (status) => {
    const { deps, sleeps, calls } = platform(() => new Response(null, { status }));
    await expect(postScore(score(), deps)).rejects.toThrow(new RegExp(`HTTP ${status}`));
    expect(sleeps).toEqual([]);
    expect(calls.filter((c) => c.url.includes("/scores"))).toHaveLength(1);
  });

  it("gets a fresh token after a 401 instead of failing", async () => {
    const { deps, calls } = platform((_c, n) => new Response(null, { status: n === 1 ? 401 : 200 }));
    await expect(postScore(score(), deps)).resolves.toBeUndefined();
    expect(calls.filter((c) => c.url === TOKEN_URL)).toHaveLength(2);
  });

  it("refuses an unsafe grade column URL before any request is made", async () => {
    const { deps, fetchImpl } = platform(() => new Response(null));
    await expect(postScore(score({ lineItemUrl: "https://10.0.0.5/lineitem/1" }), deps)).rejects.toThrow(LtiError);
    await expect(postScore(score({ lineItemUrl: "http://moodle.example.edu/li/1" }), deps)).rejects.toThrow(LtiError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ roster

describe("nextLink", () => {
  it("finds the next page", () => {
    expect(nextLink('<https://m.example.edu/m?p=2>; rel="next", <https://m.example.edu/m?p=1>; rel="prev"')).toBe(
      "https://m.example.edu/m?p=2",
    );
    expect(nextLink('<https://m.example.edu/m?p=1>; rel="prev"')).toBeNull();
    expect(nextLink(null)).toBeNull();
  });
});

describe("fetchRoster", () => {
  const MEMBERS_URL = "https://moodle.example.edu/mod/lti/services.php/CourseSection/5/bindings/1/memberships";
  const member = (id: string, extra: Record<string, unknown> = {}) => ({
    user_id: id,
    roles: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
    name: `Person ${id}`,
    status: "Active",
    ...extra,
  });
  const roster = (pages: { members: unknown[]; next?: string }[]) =>
    platform((call) => {
      const idx = Number(new URL(call.url).searchParams.get("page") ?? 0);
      const page = pages[idx];
      return new Response(JSON.stringify({ members: page.members }), {
        headers: page.next ? { link: `<${page.next}>; rel="next"` } : {},
      });
    });
  const run = (deps: HttpDeps) =>
    fetchRoster({ platform: PLATFORM, membershipsUrl: MEMBERS_URL, key }, deps);

  it("reads members, mapping their roles, and skips inactive ones", async () => {
    const { deps } = roster([{ members: [member("1"), member("2", { status: "Inactive" }), member("3")] }]);
    const result = await run(deps);
    expect(result.map((m) => m.moodleUserId)).toEqual(["1", "3"]);
    expect(result[0].roleNames).toEqual(["Learner"]);
    expect(result[0].name).toBe("Person 1");
  });

  it("follows pagination on the same host", async () => {
    const { deps } = roster([
      { members: [member("1")], next: `${MEMBERS_URL}?page=1` },
      { members: [member("2")] },
    ]);
    expect((await run(deps)).map((m) => m.moodleUserId)).toEqual(["1", "2"]);
  });

  it("refuses a next page on another host", async () => {
    const { deps } = roster([{ members: [member("1")], next: "https://evil.example.com/steal?page=1" }]);
    await expect(run(deps)).rejects.toThrow(/different host/);
  });

  it("refuses a next page that points at a private address", async () => {
    const { deps } = roster([{ members: [member("1")], next: "https://10.0.0.5/internal" }]);
    await expect(run(deps)).rejects.toThrow(LtiError);
  });

  it("stops after a bounded number of pages even if the platform loops forever", async () => {
    const { deps, fetchImpl } = platform(
      () =>
        new Response(JSON.stringify({ members: [member("1")] }), {
          headers: { link: `<${MEMBERS_URL}>; rel="next"` },
        }),
    );
    const result = await run(deps);
    expect(result.length).toBeLessThanOrEqual(20);
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeLessThanOrEqual(21);
  });

  it("rejects a response that is not a roster", async () => {
    const { deps } = platform(() => Response.json({ unexpected: true }));
    await expect(run(deps)).rejects.toThrow(/not understood/);
  });

  it("refuses an unsafe roster URL", async () => {
    const { deps, fetchImpl } = roster([{ members: [] }]);
    await expect(
      fetchRoster({ platform: PLATFORM, membershipsUrl: "http://localhost/members", key }, deps),
    ).rejects.toThrow(LtiError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
