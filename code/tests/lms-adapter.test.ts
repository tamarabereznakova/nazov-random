import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { LmsPlatform } from "@prisma/client";

// lib/env validates at import time, so the environment must exist first.
beforeAll(() => {
  process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
  process.env.AUTH_SECRET ??= "test-secret-for-unit-tests";
});
afterEach(() => vi.restoreAllMocks());

const platform = { id: "p1", name: "Test Moodle" } as LmsPlatform;
const load = async () => import("@/lib/lms/adapter");

describe("logging adapter (MOODLE_ADAPTER=log)", () => {
  it("cannot start a launch, so it can never be a way in without verification", async () => {
    const { loggingAdapter } = await load();
    await expect(
      loggingAdapter.launch({ platform, idToken: "anything", expectedNonceHash: "x" }),
    ).rejects.toMatchObject({ code: "unsupported" });
  });

  it("logs a grade instead of sending it, and makes no network request", async () => {
    const { loggingAdapter } = await load();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    await loggingAdapter.passbackGrade({
      platform,
      lineItemUrl: "https://moodle.example.edu/li/1",
      moodleUserId: "u-1",
      score: 88,
      earnedAt: new Date(),
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(expect.stringContaining("would send 88"));
  });

  it("has no roster", async () => {
    const { loggingAdapter } = await load();
    expect(await loggingAdapter.syncRoster(platform, "https://x.example.edu/m")).toEqual([]);
  });
});

describe("mapRoles", () => {
  it("reads role URIs as the platform sends them", async () => {
    const { lti13Adapter } = await load();
    const map = { Instructor: "TEACHER", Learner: "STUDENT", Administrator: "ADMIN" } as const;

    expect(lti13Adapter.mapRoles(["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"], map)).toEqual({
      platformRole: "STUDENT",
      courseRole: "STUDENT",
    });
    expect(lti13Adapter.mapRoles(["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"], map)).toEqual({
      platformRole: "TEACHER",
      courseRole: "TEACHER",
    });
  });

  it("treats a teaching assistant as the instructor it is a sub-role of", async () => {
    const { lti13Adapter } = await load();
    const result = lti13Adapter.mapRoles(
      ["http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant"],
      { Instructor: "TEACHER" },
    );
    expect(result.courseRole).toBe("TEACHER");
  });

  it("gives an unknown role nothing", async () => {
    const { lti13Adapter } = await load();
    expect(lti13Adapter.mapRoles(["http://x/#Mentor"], { Instructor: "TEACHER" })).toEqual({
      platformRole: "STUDENT",
      courseRole: "STUDENT",
    });
  });
});
