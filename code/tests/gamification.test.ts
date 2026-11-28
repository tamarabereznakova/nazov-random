import { describe, expect, it } from "vitest";
import {
  DEFAULT_XP_RULE,
  XP_RULES,
  cappedAmount,
  computeStreak,
  levelForXp,
  levelProgress,
  ruleFor,
  xpForLevel,
} from "@/lib/gamification/rules";
import { ACHIEVEMENTS, newlyEarned, type AchievementStats } from "@/lib/gamification/achievements";
import { pseudonymFor } from "@/lib/gamification/pseudonym";
import { addDays, localDateKey, startOfLocalDay, startOfLocalWeek } from "@/lib/time";
import { formatDate } from "@/lib/utils";
import { toLearningEvents } from "@/lib/events/build";
import { hasRewards, mergeRewards, NO_REWARDS } from "@/lib/events/types";

describe("levels", () => {
  it("start at 1 and get further apart", () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(49)).toBe(1);
    expect(levelForXp(50)).toBe(2);
    expect(levelForXp(199)).toBe(2);
    expect(levelForXp(200)).toBe(3);
    expect(levelForXp(800)).toBe(5);
  });

  it("xpForLevel is the inverse of levelForXp at every boundary", () => {
    for (let level = 1; level <= 20; level++) {
      expect(levelForXp(xpForLevel(level))).toBe(level);
      if (level > 1) expect(levelForXp(xpForLevel(level) - 1)).toBe(level - 1);
    }
  });

  it("reports progress inside the current level", () => {
    expect(levelProgress(125)).toEqual({ level: 2, intoLevel: 75, levelSize: 150, percent: 50 });
  });
});

describe("XP rules", () => {
  it("caps an event type at its daily limit", () => {
    const rule = { xp: 3, dailyCap: 15 };
    expect(cappedAmount(rule, 0)).toBe(3);
    expect(cappedAmount(rule, 13)).toBe(2);
    expect(cappedAmount(rule, 15)).toBe(0);
    expect(cappedAmount(rule, 99)).toBe(0);
  });

  it("gives events from unknown modules the default rule", () => {
    expect(ruleFor("summary_viewed")).toBe(DEFAULT_XP_RULE);
    expect(ruleFor("quiz_submitted")).toBe(XP_RULES.quiz_submitted);
  });

  it("pays the same for every card review, known or not", () => {
    // there is one card event type, so honesty never costs XP
    expect(Object.keys(XP_RULES).filter((t) => t.startsWith("card_"))).toEqual(["card_reviewed"]);
  });
});

describe("streaks", () => {
  const today = "2026-11-28";

  it("counts consecutive days ending today", () => {
    const s = computeStreak(["2026-11-26", "2026-11-27", "2026-11-28"], today);
    expect(s).toEqual({ current: 3, longest: 3, activeToday: true });
  });

  it("keeps yesterday's streak alive until today is over", () => {
    const s = computeStreak(["2026-11-26", "2026-11-27"], today);
    expect(s).toEqual({ current: 2, longest: 2, activeToday: false });
  });

  it("drops to zero after a missed day but remembers the longest", () => {
    const s = computeStreak(["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-26"], today);
    expect(s.current).toBe(0);
    expect(s.longest).toBe(3);
  });

  it("ignores duplicates and order, and crosses month ends", () => {
    const s = computeStreak(["2026-12-01", "2026-11-30", "2026-11-30", "2026-11-29"], "2026-12-01");
    expect(s).toEqual({ current: 3, longest: 3, activeToday: true });
  });
});

describe("local days", () => {
  const zone = "Europe/Bratislava";

  it("puts 00:30 local on the new day, though it is still yesterday in UTC", () => {
    // 2026-11-27T23:30Z is 00:30 on the 28th in Bratislava (UTC+1)
    expect(localDateKey(new Date("2026-11-27T23:30:00Z"), zone)).toBe("2026-11-28");
  });

  it("finds local midnight in winter and in summer", () => {
    expect(startOfLocalDay(new Date("2026-11-28T15:00:00Z"), zone).toISOString()).toBe(
      "2026-11-27T23:00:00.000Z",
    );
    expect(startOfLocalDay(new Date("2026-07-15T15:00:00Z"), zone).toISOString()).toBe(
      "2026-07-14T22:00:00.000Z",
    );
  });

  it("starts the week on Monday at local midnight", () => {
    // Saturday 28 Nov 2026 -> Monday 23 Nov, 00:00 local
    expect(startOfLocalWeek(new Date("2026-11-28T15:00:00Z"), zone).toISOString()).toBe(
      "2026-11-22T23:00:00.000Z",
    );
  });

  it("formats dates in the app's zone, so server and browser print the same text", () => {
    // 15:39 UTC is 16:39 in Bratislava; a zone-less format would print 15:39 on
    // a UTC server and 16:39 in the browser, and React hydration would fail
    expect(formatDate("2026-11-28T15:39:00Z")).toBe("28 Nov 2026, 16:39");
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("learning events", () => {
  const context = { userId: "u1", courseId: "c1", moduleInstanceId: "m1" };
  const at = new Date("2026-11-28T10:00:00Z");

  it("scopes refIds to the module, so the same key in two decks is two things", () => {
    const [event] = toLearningEvents([{ type: "deck_completed", key: "deck" }], context, at);
    expect(event.refId).toBe("m1:deck");
    expect(event).toMatchObject({ userId: "u1", courseId: "c1", moduleInstanceId: "m1" });
  });

  it("adds the local date to daily events, so they can count again tomorrow", () => {
    const [event] = toLearningEvents(
      [{ type: "card_reviewed", key: "card-3", repeat: "daily" }],
      context,
      at,
    );
    expect(event.refId).toMatch(/^m1:card-3:\d{4}-\d{2}-\d{2}$/);
  });

  it("merges rewards and knows when there is nothing to show", () => {
    expect(hasRewards(NO_REWARDS)).toBe(false);
    const merged = mergeRewards(
      { xp: 2, achievements: [] },
      { xp: 3, achievements: [{ code: "x", name: "X", description: "d" }] },
    );
    expect(merged.xp).toBe(5);
    expect(hasRewards(merged)).toBe(true);
  });
});

describe("achievements", () => {
  const base: AchievementStats = { totalXp: 0, level: 1, longestStreak: 0, counts: {} };

  it("have unique codes", () => {
    const codes = ACHIEVEMENTS.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("unlock from the stats and are never awarded twice", () => {
    const stats = { ...base, totalXp: 20, counts: { question_asked: 5 } };
    const first = newlyEarned(stats, new Set()).map((a) => a.code);
    expect(first).toEqual(expect.arrayContaining(["first_steps", "curious_mind"]));
    expect(newlyEarned(stats, new Set(first))).toEqual([]);
  });

  it("need the real thing — 4 questions are not 5", () => {
    const codes = newlyEarned({ ...base, totalXp: 12, counts: { question_asked: 4 } }, new Set()).map(
      (a) => a.code,
    );
    expect(codes).not.toContain("curious_mind");
  });
});

describe("pseudonyms", () => {
  it("are stable for a student in a course", () => {
    expect(pseudonymFor("user-1", "course-1")).toBe(pseudonymFor("user-1", "course-1"));
    expect(pseudonymFor("user-1", "course-1")).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it("differ between courses, so a student cannot be followed across classes", () => {
    const names = new Set(
      ["c1", "c2", "c3", "c4", "c5"].map((course) => pseudonymFor("user-1", course)),
    );
    expect(names.size).toBeGreaterThan(1);
  });

  it("spread students over many names", () => {
    const names = new Set(
      Array.from({ length: 30 }, (_, i) => pseudonymFor(`student-${i}`, "course-1")),
    );
    expect(names.size).toBeGreaterThan(25);
  });
});
