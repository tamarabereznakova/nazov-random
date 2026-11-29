import { describe, expect, it } from "vitest";
import { customModuleId, parseRoleMap, syntheticEmail } from "@/lib/lms/identity";
import { isInternalPath } from "@/lib/lms/redirect";

describe("syntheticEmail", () => {
  it("is stable for the same platform and person", () => {
    expect(syntheticEmail("plat-1", "u-42")).toBe(syntheticEmail("plat-1", "u-42"));
  });

  it("differs by person and by platform", () => {
    expect(syntheticEmail("plat-1", "u-42")).not.toBe(syntheticEmail("plat-1", "u-43"));
    expect(syntheticEmail("plat-1", "u-42")).not.toBe(syntheticEmail("plat-2", "u-42"));
  });

  it("cannot collide with a real mailbox: it uses the reserved .invalid domain", () => {
    expect(syntheticEmail("plat-1", "u-42")).toMatch(/^lti-[0-9a-f]{24}@lti\.invalid$/);
  });

  it("never embeds what the platform said about the person", () => {
    // a platform user who sets their email/id to "admin@example.com" must not be
    // able to steer the local address
    const email = syntheticEmail("plat-1", "admin@example.com");
    expect(email).not.toContain("admin");
    expect(email).not.toContain("example.com");
  });

  it("keeps ids that differ only by a separator character apart", () => {
    expect(syntheticEmail("a", "bc")).not.toBe(syntheticEmail("ab", "c"));
  });
});

describe("parseRoleMap", () => {
  it("accepts a valid stored map", () => {
    expect(parseRoleMap({ Instructor: "TEACHER" })).toEqual({ map: { Instructor: "TEACHER" }, valid: true });
  });

  it("falls back to the LEAST privileged map when the stored one is invalid", () => {
    for (const bad of [{ Administrator: "SUPERUSER" }, "ADMIN", null, undefined, 42, [], { "": "TEACHER" }]) {
      const parsed = parseRoleMap(bad);
      expect(parsed.valid).toBe(false);
      // an empty map means every launch maps to STUDENT, never to something higher
      expect(parsed.map).toEqual({});
    }
  });
});

describe("customModuleId", () => {
  it("accepts an id of the shape the app generates", () => {
    expect(customModuleId({ module: "cmx0xyd3q00019klrdvdhy02k" })).toBe("cmx0xyd3q00019klrdvdhy02k");
    expect(customModuleId({ module: "  cmx0xyd3q00019klrdvdhy02k  " })).toBe("cmx0xyd3q00019klrdvdhy02k");
  });

  it.each([
    ["missing", {}],
    ["empty", { module: "" }],
    ["too short", { module: "abc" }],
    ["too long", { module: "a".repeat(65) }],
    ["with slashes", { module: "../../etc/passwd" }],
    ["with spaces", { module: "abc def ghi jkl" }],
    ["with a query", { module: "abcdefgh?x=1" }],
    ["an injection attempt", { module: "x'; DROP TABLE \"User\"; --" }],
  ])("rejects an id that is %s", (_label, custom) => {
    expect(customModuleId(custom)).toBeNull();
  });
});

describe("isInternalPath", () => {
  it.each(["/dashboard", "/courses/abc123", "/modules/cmx0xyd3q00019klrdvdhy02k", "/courses/a?tab=b"])(
    "accepts %s",
    (path) => expect(isInternalPath(path)).toBe(true),
  );

  it.each([
    ["an empty string", ""],
    ["a protocol-relative URL", "//evil.example"],
    ["a backslash trick browsers read as //", "/\\evil.example"],
    ["a full URL", "https://evil.example/phish"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["a data: URL", "data:text/html,<script>1</script>"],
    ["a relative path", "courses/abc"],
    ["a path with a newline", "/ok\nLocation: https://evil.example"],
    ["a path with a tab", "/ok\t/x"],
    ["a path with a space", "/a b"],
    ["a path with a null byte", "/a\u0000b"],
    ["a backslash path", "\\\\evil.example"],
    ["an over-long path", "/" + "a".repeat(600)],
  ])("rejects %s", (_label, path) => {
    expect(isInternalPath(path)).toBe(false);
  });
});
