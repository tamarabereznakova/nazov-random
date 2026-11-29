import { beforeAll, describe, expect, it } from "vitest";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  jwtVerify,
  type JWK,
} from "jose";
import { CLAIM, parseLaunchClaims } from "@/lib/lms/claims";
import { hashToken, randomToken, safeEqual } from "@/lib/lms/crypto";
import { LtiError } from "@/lib/lms/errors";
import { signClientAssertion, verifyLaunchToken } from "@/lib/lms/jwt";
import {
  DEFAULT_ROLE_MAP,
  ltiRoleNames,
  mapCourseRole,
  mapPlatformRole,
  roleMapSchema,
} from "@/lib/lms/roles";
import { assertSafeUrl, isPrivateHost } from "@/lib/lms/url-safety";

// ------------------------------------------------------------------ URL safety

describe("assertSafeUrl", () => {
  const strict = { allowInsecure: false };

  it("accepts https URLs to public hosts", () => {
    expect(assertSafeUrl("https://moodle.example.edu/mod/lti/certs.php", strict).hostname).toBe(
      "moodle.example.edu",
    );
  });

  it("refuses plain http by default", () => {
    expect(() => assertSafeUrl("http://moodle.example.edu/x", strict)).toThrow(LtiError);
  });

  it.each([
    "https://localhost/x",
    "https://foo.localhost/x",
    "https://127.0.0.1/x",
    "https://127.9.9.9/x",
    "https://10.0.0.5/x",
    "https://172.16.0.1/x",
    "https://172.31.255.255/x",
    "https://192.168.1.1/x",
    "https://169.254.169.254/latest/meta-data", // cloud metadata service
    "https://100.64.0.1/x", // carrier-grade NAT
    "https://0.0.0.0/x",
    "https://[::1]/x",
    "https://[fc00::1]/x",
    "https://[fd12:3456::1]/x",
    "https://[fe80::1]/x",
    "https://[::ffff:10.0.0.1]/x", // IPv4-mapped private
    "https://[::ffff:169.254.169.254]/x", // mapped cloud metadata address
    "https://[64:ff9b::a00:1]/x", // NAT64 wrapping 10.0.0.1
    "https://db.internal/x",
    "https://printer.local/x",
  ])("refuses a private or local address: %s", (url) => {
    expect(() => assertSafeUrl(url, strict)).toThrow(/private|local|https/i);
  });

  it("lets a public IPv4 address through even when written as IPv6", () => {
    expect(isPrivateHost("[::ffff:8.8.8.8]")).toBe(false); // 8.8.8.8
    expect(isPrivateHost("[::ffff:808:808]")).toBe(false);
  });

  it("does not mistake neighbouring public ranges for private ones", () => {
    for (const host of ["172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "11.0.0.1", "192.169.0.1"]) {
      expect(isPrivateHost(host)).toBe(false);
    }
  });

  it("refuses credentials embedded in the URL", () => {
    expect(() => assertSafeUrl("https://user:pass@moodle.example.edu/", strict)).toThrow(/credentials/);
    expect(() => assertSafeUrl("https://user@moodle.example.edu/", strict)).toThrow(/credentials/);
  });

  it("refuses non-http schemes and garbage", () => {
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "ftp://x.example.com/", "not a url", ""]) {
      expect(() => assertSafeUrl(bad, { allowInsecure: true })).toThrow(LtiError);
    }
  });

  it("allows http and private addresses only when explicitly relaxed", () => {
    const relaxed = { allowInsecure: true };
    expect(assertSafeUrl("http://localhost:8080/certs", relaxed).port).toBe("8080");
    expect(() => assertSafeUrl("http://10.1.2.3/x", relaxed)).not.toThrow();
  });
});

// ------------------------------------------------------------------ roles

describe("ltiRoleNames", () => {
  it("reads the name from a role URI", () => {
    expect(ltiRoleNames(["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"])).toEqual(["Instructor"]);
    expect(ltiRoleNames(["http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator"])).toEqual(["Administrator"]);
    expect(ltiRoleNames(["urn:lti:role:ims/lis/Learner"])).toEqual(["Learner"]);
    expect(ltiRoleNames(["Instructor"])).toEqual(["Instructor"]);
  });

  it("gives a sub-role and its principal role", () => {
    const names = ltiRoleNames(["http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant"]);
    expect(names).toEqual(expect.arrayContaining(["TeachingAssistant", "Instructor"]));
  });

  it("ignores blanks and de-duplicates", () => {
    expect(ltiRoleNames(["", "  ", "a#X", "b#X"])).toEqual(["X"]);
  });
});

describe("mapPlatformRole", () => {
  it("maps the three roles as specified", () => {
    expect(mapPlatformRole(["Learner"], DEFAULT_ROLE_MAP)).toBe("STUDENT");
    expect(mapPlatformRole(["Instructor"], DEFAULT_ROLE_MAP)).toBe("TEACHER");
    expect(mapPlatformRole(["Administrator"], DEFAULT_ROLE_MAP)).toBe("ADMIN");
  });

  it("takes the most privileged role when there are several", () => {
    expect(mapPlatformRole(["Learner", "Instructor"], DEFAULT_ROLE_MAP)).toBe("TEACHER");
    expect(mapPlatformRole(["Instructor", "Administrator", "Learner"], DEFAULT_ROLE_MAP)).toBe("ADMIN");
  });

  it("grants nothing for a role it does not know", () => {
    expect(mapPlatformRole(["Mentor", "ContentDeveloper"], DEFAULT_ROLE_MAP)).toBe("STUDENT");
    expect(mapPlatformRole([], DEFAULT_ROLE_MAP)).toBe("STUDENT");
  });

  it("honours a custom map, including demoting Administrator", () => {
    const safer = { ...DEFAULT_ROLE_MAP, Administrator: "TEACHER" as const, TeachingAssistant: "TEACHER" as const };
    expect(mapPlatformRole(["Administrator"], safer)).toBe("TEACHER");
    expect(mapPlatformRole(["TeachingAssistant"], safer)).toBe("TEACHER");
  });

  it("cannot be tricked by role names that exist on every object", () => {
    // a plain `map[name]` would return a function / object for these
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(mapPlatformRole([name], DEFAULT_ROLE_MAP)).toBe("STUDENT");
    }
  });
});

describe("mapCourseRole", () => {
  it("makes instructors and administrators teachers of the course, others students", () => {
    expect(mapCourseRole(["Instructor"], DEFAULT_ROLE_MAP)).toBe("TEACHER");
    expect(mapCourseRole(["Administrator"], DEFAULT_ROLE_MAP)).toBe("TEACHER");
    expect(mapCourseRole(["Learner"], DEFAULT_ROLE_MAP)).toBe("STUDENT");
    expect(mapCourseRole(["Unknown"], DEFAULT_ROLE_MAP)).toBe("STUDENT");
  });
});

describe("roleMapSchema", () => {
  it("accepts a valid map and rejects unknown target roles", () => {
    expect(roleMapSchema.safeParse({ Instructor: "TEACHER" }).success).toBe(true);
    expect(roleMapSchema.safeParse({ Instructor: "SUPERUSER" }).success).toBe(false);
    expect(roleMapSchema.safeParse({ "": "TEACHER" }).success).toBe(false);
  });
});

// ------------------------------------------------------------------ claims

const validPayload = (over: Record<string, unknown> = {}) => ({
  sub: "u-42",
  name: "Ada Learner",
  [CLAIM.messageType]: "LtiResourceLinkRequest",
  [CLAIM.version]: "1.3.0",
  [CLAIM.deploymentId]: "dep-1",
  [CLAIM.resourceLink]: { id: "rl-9" },
  [CLAIM.roles]: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
  [CLAIM.context]: { id: "course-7", label: "BIO101", title: "Introduction to Biology" },
  ...over,
});

describe("parseLaunchClaims", () => {
  const expected = { deploymentId: "dep-1" };

  it("reduces a valid launch to what the app uses", () => {
    const claims = parseLaunchClaims(
      validPayload({
        [CLAIM.custom]: { module: "mod123", n: 5, nested: { a: 1 } },
        [CLAIM.ags]: { scope: ["s1"], lineitem: "https://m.example.edu/li/1" },
        [CLAIM.nrps]: { context_memberships_url: "https://m.example.edu/members" },
      }),
      expected,
    );
    expect(claims).toMatchObject({
      sub: "u-42",
      name: "Ada Learner",
      roleNames: ["Learner"],
      resourceLinkId: "rl-9",
      context: { id: "course-7", title: "Introduction to Biology" },
      ags: { lineItemUrl: "https://m.example.edu/li/1", scopes: ["s1"] },
      membershipsUrl: "https://m.example.edu/members",
    });
  });

  it("keeps only string custom parameters", () => {
    const claims = parseLaunchClaims(
      validPayload({ [CLAIM.custom]: { module: "x", n: 5, nested: { a: 1 } } }),
      expected,
    );
    expect(claims.custom).toEqual({ module: "x" });
  });

  it("allows a launch with no course context", () => {
    const payload = validPayload();
    delete (payload as Record<string, unknown>)[CLAIM.context];
    expect(parseLaunchClaims(payload, expected).context).toBeNull();
  });

  it("builds a name from given and family names when there is no full name", () => {
    const payload = validPayload({ name: undefined, given_name: "Ada", family_name: "Lovelace" });
    expect(parseLaunchClaims(payload, expected).name).toBe("Ada Lovelace");
  });

  it("refuses launch types it does not handle", () => {
    expect(() =>
      parseLaunchClaims(validPayload({ [CLAIM.messageType]: "LtiDeepLinkingRequest" }), expected),
    ).toThrow(/not supported/i);
  });

  it("refuses another LTI version", () => {
    expect(() => parseLaunchClaims(validPayload({ [CLAIM.version]: "1.1" }), expected)).toThrow(/1\.3\.0/);
  });

  it("refuses a launch from a different deployment", () => {
    expect(() => parseLaunchClaims(validPayload({ [CLAIM.deploymentId]: "other" }), expected)).toThrow(
      /different deployment/,
    );
  });

  it.each([
    ["no subject", { sub: undefined }],
    ["an empty subject", { sub: "" }],
    ["no resource link", { [CLAIM.resourceLink]: undefined }],
    ["no roles", { [CLAIM.roles]: undefined }],
    ["roles of the wrong type", { [CLAIM.roles]: "Instructor" }],
  ])("refuses a launch with %s", (_label, over) => {
    expect(() => parseLaunchClaims(validPayload(over), expected)).toThrow(LtiError);
  });
});

// ------------------------------------------------------------------ crypto

describe("token helpers", () => {
  it("produces unguessable, distinct tokens", () => {
    const a = randomToken();
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).not.toBe(randomToken());
  });

  it("hashes deterministically and never returns the input", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
    expect(hashToken("abc")).not.toBe(hashToken("abd"));
    expect(hashToken("secret")).not.toContain("secret");
  });

  it("compares in a way that tolerates different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

// ------------------------------------------------------------------ JWT

const ISSUER = "https://moodle.example.edu";
const CLIENT_ID = "client-abc";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("verifyLaunchToken", () => {
  let platformKey: CryptoKey;
  let otherKey: CryptoKey;
  let resolver: ReturnType<typeof createLocalJWKSet>;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256", { extractable: true });
    platformKey = pair.privateKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "platform-1", alg: "RS256", use: "sig" };
    resolver = createLocalJWKSet({ keys: [jwk] });
    otherKey = (await generateKeyPair("RS256", { extractable: true })).privateKey;
  });

  const now = () => Math.floor(Date.now() / 1000);

  const sign = (
    over: { claims?: Record<string, unknown>; key?: CryptoKey; kid?: string; iat?: number; exp?: number; iss?: string; aud?: string | string[] } = {},
  ) => {
    const jwt = new SignJWT({ sub: "u-1", nonce: "n-1", ...over.claims })
      .setProtectedHeader({ alg: "RS256", kid: over.kid ?? "platform-1" })
      .setIssuer(over.iss ?? ISSUER)
      .setAudience(over.aud ?? CLIENT_ID)
      .setIssuedAt(over.iat ?? now())
      .setExpirationTime(over.exp ?? now() + 300);
    return jwt.sign(over.key ?? platformKey);
  };

  const verify = (idToken: string) =>
    verifyLaunchToken({ idToken, issuer: ISSUER, clientId: CLIENT_ID, keyResolver: resolver });

  it("accepts a token the platform really issued for this tool", async () => {
    const payload = await verify(await sign());
    expect(payload.sub).toBe("u-1");
    expect(payload.nonce).toBe("n-1");
  });

  it("refuses a token signed with a different key", async () => {
    await expect(verify(await sign({ key: otherKey }))).rejects.toThrow(LtiError);
  });

  it("refuses a token with a key id the platform does not publish", async () => {
    await expect(verify(await sign({ kid: "unknown-key" }))).rejects.toThrow(LtiError);
  });

  it("refuses a token that has been altered after signing", async () => {
    const [h, , s] = (await sign()).split(".");
    const forged = `${h}.${b64({ sub: "admin", nonce: "n-1", iss: ISSUER, aud: CLIENT_ID, iat: now(), exp: now() + 300 })}.${s}`;
    await expect(verify(forged)).rejects.toThrow(LtiError);
  });

  it("refuses the wrong issuer", async () => {
    await expect(verify(await sign({ iss: "https://evil.example.com" }))).rejects.toThrow(LtiError);
  });

  it("refuses a token meant for another tool", async () => {
    await expect(verify(await sign({ aud: "someone-else" }))).rejects.toThrow(LtiError);
  });

  it("refuses an expired token", async () => {
    await expect(verify(await sign({ iat: now() - 7200, exp: now() - 3600 }))).rejects.toThrow(LtiError);
  });

  it("refuses an old token even when its own expiry is far away", async () => {
    // replay window: issued 20 minutes ago, "valid" for another hour
    await expect(verify(await sign({ iat: now() - 1200, exp: now() + 3600 }))).rejects.toThrow(LtiError);
  });

  it("refuses a token with no nonce or no subject", async () => {
    await expect(verify(await sign({ claims: { nonce: undefined } }))).rejects.toThrow(LtiError);
    await expect(verify(await sign({ claims: { sub: undefined } }))).rejects.toThrow(LtiError);
  });

  it("refuses algorithm confusion: HS256 signed with a shared secret", async () => {
    const token = await new SignJWT({ sub: "u-1", nonce: "n-1" })
      .setProtectedHeader({ alg: "HS256", kid: "platform-1" })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("any-secret-the-attacker-chooses"));
    await expect(verify(token)).rejects.toThrow(LtiError);
  });

  it("refuses an unsigned token (alg none)", async () => {
    const unsigned = `${b64({ alg: "none", typ: "JWT" })}.${b64({
      sub: "admin",
      nonce: "n-1",
      iss: ISSUER,
      aud: CLIENT_ID,
      iat: now(),
      exp: now() + 300,
    })}.`;
    await expect(verify(unsigned)).rejects.toThrow(LtiError);
  });

  it("refuses several audiences unless the authorized party is this tool", async () => {
    await expect(verify(await sign({ aud: [CLIENT_ID, "another"] }))).rejects.toThrow(LtiError);
    const ok = await verify(await sign({ aud: [CLIENT_ID, "another"], claims: { azp: CLIENT_ID } }));
    expect(ok.azp).toBe(CLIENT_ID);
    await expect(
      verify(await sign({ aud: [CLIENT_ID, "another"], claims: { azp: "another" } })),
    ).rejects.toThrow(LtiError);
  });

  it("gives the same message whatever went wrong, so it cannot be probed", async () => {
    const messages = new Set<string>();
    for (const token of [
      await sign({ key: otherKey }),
      await sign({ iss: "https://evil.example.com" }),
      await sign({ aud: "someone-else" }),
      await sign({ iat: now() - 7200, exp: now() - 3600 }),
      "garbage",
    ]) {
      await verify(token).catch((e: LtiError) => messages.add(e.message));
    }
    expect(messages.size).toBe(1);
  });

  it("keeps the real reason for the server log", async () => {
    const err = await verify(await sign({ aud: "someone-else" })).catch((e: LtiError) => e);
    expect((err as LtiError).cause).toBeDefined();
    expect((err as LtiError).status).toBe(401);
  });
});

describe("signClientAssertion", () => {
  it("produces a short-lived one-time token the platform can verify", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
    const key = { kid: "tool-key-1", privateKey };
    const args = { clientId: CLIENT_ID, tokenUrl: "https://moodle.example.edu/token", key };

    const a = await signClientAssertion(args);
    const b = await signClientAssertion(args);

    const { payload, protectedHeader } = await jwtVerify(a, publicKey, {
      issuer: CLIENT_ID,
      subject: CLIENT_ID,
      audience: args.tokenUrl,
      algorithms: ["RS256"],
    });
    expect(protectedHeader.kid).toBe("tool-key-1");
    expect(payload.jti).toBeTruthy();
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(300);

    const second = await jwtVerify(b, publicKey, { audience: args.tokenUrl });
    expect(second.payload.jti).not.toBe(payload.jti); // never reusable
  });
});
