import { localDateKey } from "@/lib/time";

/**
 * Due dates are calendar days ("YYYY-MM-DD"): a task is due at the end of
 * that day in the app's time zone, the same day boundary streaks use.
 */

/** Handed in after the due day ended. No due date: never late. */
export function isLate(dueDate: string | null, now: Date): boolean {
  return dueDate !== null && localDateKey(now) > dueDate;
}

/** Whole days from today to the due date: 0 today, negative once past. */
export function daysUntil(dueDate: string, now: Date): number {
  return Math.round((Date.parse(dueDate) - Date.parse(localDateKey(now))) / 86_400_000);
}

/** "Due today", "Due in 3 days", "Overdue by 1 day". */
export function dueLabel(dueDate: string, now: Date): string {
  const days = daysUntil(dueDate, now);
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days > 1) return `Due in ${days} days`;
  return days === -1 ? "Overdue by 1 day" : `Overdue by ${-days} days`;
}

/** "5 Dec 2026". A calendar day has no time zone, so it is printed as UTC. */
export function formatDueDate(dueDate: string): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${dueDate}T00:00:00Z`),
  );
}
