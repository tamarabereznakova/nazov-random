/**
 * Calendar-day helpers for features that count "days": streaks, daily XP caps,
 * "this week" on the leaderboard, the daily question limit.
 *
 * Timestamps are stored in UTC, but a learner's day ends at their local
 * midnight, not at 00:00 UTC. A Slovak student studying at 00:30 should be on
 * the new day's streak, not yesterday's. All "day" logic therefore goes through
 * one configured time zone.
 *
 * Deliberately free of env.ts and Prisma so it can be unit-tested and imported
 * anywhere.
 */

/**
 * Override with NEXT_PUBLIC_APP_TIME_ZONE (an IANA name, e.g. "Europe/Prague").
 * NEXT_PUBLIC_ because dates are also formatted in the browser: the server and
 * the client must use the same zone, or the same instant prints as two
 * different times and React's hydration fails. Next inlines it at build time.
 */
export const APP_TIME_ZONE = process.env.NEXT_PUBLIC_APP_TIME_ZONE || "Europe/Bratislava";

/** "YYYY-MM-DD" of `date` as read off a wall clock in `timeZone`. */
export function localDateKey(date: Date, timeZone: string = APP_TIME_ZONE): string {
  // en-CA formats dates as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Moves a "YYYY-MM-DD" key by whole days. Pure calendar arithmetic. */
export function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The instant local midnight began for the day containing `date`. */
export function startOfLocalDay(date: Date, timeZone: string = APP_TIME_ZONE): Date {
  const [y, m, d] = localDateKey(date, timeZone).split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  // the zone's offset at (roughly) that midnight, so DST days come out right
  return new Date(utcMidnight - zoneOffsetMs(new Date(utcMidnight), timeZone));
}

/** Monday 00:00 local time of the week containing `date`. */
export function startOfLocalWeek(date: Date, timeZone: string = APP_TIME_ZONE): Date {
  const key = localDateKey(date, timeZone);
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const monday = addDays(key, -((weekday + 6) % 7));
  const [my, mm, md] = monday.split("-").map(Number);
  // noon UTC is safely inside the same local date in every European zone
  return startOfLocalDay(new Date(Date.UTC(my, mm - 1, md, 12)), timeZone);
}

/** How far `timeZone` is ahead of UTC at `date`, in milliseconds. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);

  const wallClockAsUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return wallClockAsUtc - Math.floor(date.getTime() / 1000) * 1000;
}
