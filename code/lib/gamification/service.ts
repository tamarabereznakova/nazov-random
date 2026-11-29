import { CourseRole, Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  NO_REWARDS,
  mergeRewards,
  type LearningEvent,
  type Rewards,
} from "@/lib/events/types";
import {
  APP_TIME_ZONE,
  localDateKey,
  startOfLocalDay,
  startOfLocalWeek,
} from "@/lib/time";
import {
  ACHIEVEMENTS,
  newlyEarned,
  progressTowards,
  type AchievementCategory,
  type AchievementIcon,
  type AchievementStats,
} from "./achievements";
import { pseudonymFor } from "./pseudonym";
import {
  cappedAmount,
  computeStreak,
  levelForXp,
  levelProgress,
  ruleFor,
  type LevelProgress,
  type Streak,
} from "./rules";

/**
 * Gamification: XP, levels, streaks, achievements and the course leaderboard.
 *
 * A service, not a learning module: it makes no content of its own and only
 * reacts to learning events (lib/events). Modules never call it, so a new
 * module earns XP without anyone touching this file.
 *
 * The XpEvent table is an append-only ledger and the single source of truth.
 * Totals, levels and streaks are computed from it when read, so they can never
 * drift from what was actually earned.
 */

// ------------------------------------------------------------- who plays

/**
 * Only students earn XP and appear on a leaderboard. A teacher clicking
 * through their own deck to check it, or an admin looking around, is not a
 * learner and must not be counted as one.
 */
export async function isLearner(userId: string, courseId: string): Promise<boolean> {
  const enrollment = await prisma.enrollment.findUnique({
    where: { userId_courseId: { userId, courseId } },
    select: {
      role: true,
      user: { select: { role: true } },
      course: { select: { ownerId: true } },
    },
  });
  return (
    enrollment !== null &&
    enrollment.role === CourseRole.STUDENT &&
    enrollment.course.ownerId !== userId &&
    enrollment.user.role !== Role.ADMIN
  );
}

// ------------------------------------------------------------- earning

/** Event-bus consumer: turns learning events into XP and achievements. */
export async function consumeForGamification(events: LearningEvent[]): Promise<Rewards> {
  // one save or action produces events for one learner in one course, but
  // nothing forces that, so group rather than assume
  const groups = new Map<string, LearningEvent[]>();
  for (const event of events) {
    const key = `${event.userId}|${event.courseId}`;
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }

  let rewards = NO_REWARDS;
  for (const group of groups.values()) {
    rewards = mergeRewards(rewards, await award(group));
  }
  return rewards;
}

async function award(events: LearningEvent[]): Promise<Rewards> {
  const { userId, courseId } = events[0];
  if (!(await isLearner(userId, courseId))) return NO_REWARDS;

  const xpBefore = await totalXp(userId);
  const todayStart = startOfLocalDay(new Date());

  let gained = 0;
  let recorded = 0;
  for (const event of events) {
    const earnedToday = await prisma.xpEvent.aggregate({
      where: { userId, type: event.type, createdAt: { gte: todayStart } },
      _sum: { amount: true },
    });
    const amount = cappedAmount(ruleFor(event.type), earnedToday._sum.amount ?? 0);

    // ON CONFLICT DO NOTHING on (userId, type, refId): something that already
    // earned is skipped atomically, so replays, reloads and double clicks earn
    // nothing twice — and, unlike catching a unique-constraint error, the
    // normal case logs nothing.
    const { count } = await prisma.xpEvent.createMany({
      data: [
        {
          userId,
          courseId,
          moduleInstanceId: event.moduleInstanceId,
          type: event.type,
          refId: event.refId,
          amount,
          createdAt: event.at,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) continue;
    gained += amount;
    recorded++;
  }
  if (recorded === 0) return NO_REWARDS;

  const stats = await achievementStats(userId);
  const already = new Set(
    (
      await prisma.userAchievement.findMany({ where: { userId }, select: { code: true } })
    ).map((a) => a.code),
  );
  const unlocked = newlyEarned(stats, already);
  if (unlocked.length > 0) {
    await prisma.userAchievement.createMany({
      data: unlocked.map((a) => ({ userId, code: a.code, courseId })),
      skipDuplicates: true,
    });
  }

  const levelBefore = levelForXp(xpBefore);
  return {
    xp: gained,
    levelUp: stats.level > levelBefore ? { from: levelBefore, to: stats.level } : undefined,
    achievements: unlocked.map(({ code, name, description }) => ({ code, name, description })),
  };
}

async function totalXp(userId: string): Promise<number> {
  const sum = await prisma.xpEvent.aggregate({ where: { userId }, _sum: { amount: true } });
  return sum._sum.amount ?? 0;
}

/** Local calendar days ("YYYY-MM-DD") on which the user earned anything. */
async function activeDays(userId: string): Promise<string[]> {
  // createdAt is stored as UTC without a zone; read it as UTC, then shift it
  // to the app's zone, so a day ends at local midnight
  const rows = await prisma.$queryRaw<{ day: string }[]>`
    SELECT DISTINCT
      to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${APP_TIME_ZONE}, 'YYYY-MM-DD') AS "day"
    FROM "XpEvent"
    WHERE "userId" = ${userId}
  `;
  return rows.map((r) => r.day);
}

async function achievementStats(userId: string): Promise<AchievementStats> {
  const [xp, byType, byModule, days] = await Promise.all([
    totalXp(userId),
    prisma.xpEvent.groupBy({ by: ["type"], where: { userId }, _count: { _all: true } }),
    // XpEvent keeps the module id as a plain column, so this is a join by hand;
    // events from a module deleted since then no longer count here
    prisma.$queryRaw<{ moduleType: string; type: string; count: number }[]>`
      SELECT m."moduleType" AS "moduleType", x."type" AS "type", COUNT(*)::int AS "count"
      FROM "XpEvent" x
      JOIN "ModuleInstance" m ON m."id" = x."moduleInstanceId"
      WHERE x."userId" = ${userId}
      GROUP BY m."moduleType", x."type"
    `,
    activeDays(userId),
  ]);

  const countsByModule: Record<string, Record<string, number>> = {};
  for (const row of byModule) {
    countsByModule[row.moduleType] = { ...countsByModule[row.moduleType], [row.type]: row.count };
  }

  return {
    totalXp: xp,
    level: levelForXp(xp),
    longestStreak: computeStreak(days, localDateKey(new Date())).longest,
    counts: Object.fromEntries(byType.map((r) => [r.type, r._count._all])),
    countsByModule,
  };
}

// ------------------------------------------------------------- reading

export interface LearnerStats {
  totalXp: number;
  level: LevelProgress;
  streak: Streak;
}

/**
 * Stats for the header badge and the dashboard. Null for anyone who is not a
 * student in any course — teachers and admins get no XP widget at all.
 */
export async function getLearnerStats(userId: string): Promise<LearnerStats | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      _count: { select: { enrollments: { where: { role: CourseRole.STUDENT } } } },
    },
  });
  if (!user || user.role === Role.ADMIN || user._count.enrollments === 0) return null;

  const [xp, days] = await Promise.all([totalXp(userId), activeDays(userId)]);
  return {
    totalXp: xp,
    level: levelProgress(xp),
    streak: computeStreak(days, localDateKey(new Date())),
  };
}

export interface AchievementView {
  code: string;
  name: string;
  description: string;
  icon: AchievementIcon;
  category: AchievementCategory;
  /**
   * Recorded, or already reached: one added after the learner qualified is
   * recorded with their next activity, but shows as theirs straight away.
   */
  unlocked: boolean;
  /** When it was recorded; null while locked, or reached but not recorded yet. */
  earnedAt: Date | null;
  /** Progress towards the goal, capped at it. */
  current: number;
  goal: number;
}

/** Every achievement: unlocked ones with their date, locked ones with progress. */
export async function listAchievements(userId: string): Promise<AchievementView[]> {
  const [earned, stats] = await Promise.all([
    prisma.userAchievement.findMany({
      where: { userId },
      select: { code: true, earnedAt: true },
    }),
    achievementStats(userId),
  ]);
  const earnedAt = new Map(earned.map((e) => [e.code, e.earnedAt]));
  return ACHIEVEMENTS.map((a) => {
    const progress = progressTowards(a, stats);
    const recorded = earnedAt.get(a.code) ?? null;
    return {
      code: a.code,
      name: a.name,
      description: a.description,
      icon: a.icon,
      category: a.category,
      unlocked: recorded !== null || progress.reached,
      earnedAt: recorded,
      current: recorded ? progress.goal : progress.current,
      goal: progress.goal,
    };
  });
}

// ------------------------------------------------------------- settings

export async function getCourseGamification(courseId: string) {
  const row = await prisma.courseGamification.findUnique({ where: { courseId } });
  return { leaderboardEnabled: row?.leaderboardEnabled ?? true };
}

export async function setLeaderboardEnabled(courseId: string, enabled: boolean) {
  await prisma.courseGamification.upsert({
    where: { courseId },
    create: { courseId, leaderboardEnabled: enabled },
    update: { leaderboardEnabled: enabled },
  });
}

export async function setLeaderboardOptOut(userId: string, optOut: boolean) {
  await prisma.gamificationProfile.upsert({
    where: { userId },
    create: { userId, leaderboardOptOut: optOut },
    update: { leaderboardOptOut: optOut },
  });
}

// ------------------------------------------------------------- leaderboard

export type LeaderboardPeriod = "week" | "all";

export interface LeaderboardRow {
  rank: number;
  /** What this viewer may see: a pseudonym for classmates, the real name for
   *  teachers, and "You (…)" for oneself. */
  displayName: string;
  /** Teachers only — the name classmates see. */
  pseudonym?: string;
  xp: number;
  isViewer: boolean;
  /** Opted out of the public board; only visible to teachers and themself. */
  hidden: boolean;
}

export interface Leaderboard {
  enabled: boolean;
  period: LeaderboardPeriod;
  rows: LeaderboardRow[];
  /** The viewer's own row, when they are outside the top rows. */
  viewerRow: LeaderboardRow | null;
  viewerOptedOut: boolean;
  learnerCount: number;
}

const TOP_ROWS = 10;

/**
 * A course's leaderboard as one viewer may see it.
 *
 * Students see classmates only by pseudonym, and never see classmates who
 * opted out. Teachers see real names, everyone, and the board even when it is
 * switched off for students.
 */
export async function getLeaderboard(opts: {
  courseId: string;
  period: LeaderboardPeriod;
  viewerId: string;
  viewerCanTeach: boolean;
}): Promise<Leaderboard> {
  const { courseId, period, viewerId, viewerCanTeach } = opts;

  const [{ leaderboardEnabled }, course] = await Promise.all([
    getCourseGamification(courseId),
    prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { ownerId: true } }),
  ]);

  // the same definition of "learner" as isLearner(), as a query
  const learners = await prisma.enrollment.findMany({
    where: {
      courseId,
      role: CourseRole.STUDENT,
      userId: { not: course.ownerId },
      user: { role: { not: Role.ADMIN } },
    },
    select: {
      userId: true,
      user: {
        select: {
          name: true,
          email: true,
          gamificationProfile: { select: { leaderboardOptOut: true } },
        },
      },
    },
  });

  const viewerOptedOut =
    learners.find((l) => l.userId === viewerId)?.user.gamificationProfile?.leaderboardOptOut ??
    false;

  if (!leaderboardEnabled && !viewerCanTeach) {
    return {
      enabled: false,
      period,
      rows: [],
      viewerRow: null,
      viewerOptedOut,
      learnerCount: learners.length,
    };
  }

  const since = period === "week" ? startOfLocalWeek(new Date()) : undefined;
  const totals = await prisma.xpEvent.groupBy({
    by: ["userId"],
    where: {
      courseId,
      userId: { in: learners.map((l) => l.userId) },
      ...(since ? { createdAt: { gte: since } } : {}),
    },
    _sum: { amount: true },
  });
  const xpByUser = new Map(totals.map((t) => [t.userId, t._sum.amount ?? 0]));

  const entries = learners
    .map((l) => ({
      userId: l.userId,
      realName: l.user.name ?? l.user.email,
      pseudonym: pseudonymFor(l.userId, courseId),
      optedOut: l.user.gamificationProfile?.leaderboardOptOut ?? false,
      xp: xpByUser.get(l.userId) ?? 0,
    }))
    // classmates who opted out are invisible to students
    .filter((e) => viewerCanTeach || e.userId === viewerId || !e.optedOut)
    // nobody is listed for doing nothing — except the viewer, who should
    // always be able to find themself
    .filter((e) => e.xp > 0 || e.userId === viewerId)
    // ties are ordered by pseudonym, never by real name, so the order itself
    // cannot hint at who is who
    .sort((a, b) => b.xp - a.xp || a.pseudonym.localeCompare(b.pseudonym));

  const rows: LeaderboardRow[] = entries.map((e) => {
    const isViewer = e.userId === viewerId;
    return {
      // ties share a rank: 1, 2, 2, 4
      rank: 1 + entries.filter((other) => other.xp > e.xp).length,
      displayName: viewerCanTeach
        ? e.realName
        : isViewer
          ? `You (${e.pseudonym})`
          : e.pseudonym,
      pseudonym: viewerCanTeach ? e.pseudonym : undefined,
      xp: e.xp,
      isViewer,
      hidden: e.optedOut,
    };
  });

  const top = rows.slice(0, TOP_ROWS);
  return {
    enabled: leaderboardEnabled,
    period,
    rows: top,
    viewerRow: top.some((r) => r.isViewer) ? null : (rows.find((r) => r.isViewer) ?? null),
    viewerOptedOut,
    learnerCount: learners.length,
  };
}
