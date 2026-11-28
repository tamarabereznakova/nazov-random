"use server";

import { revalidatePath } from "next/cache";
import { requireCourseAccess } from "@/lib/auth/guards";
import { setLeaderboardEnabled, setLeaderboardOptOut } from "@/lib/gamification/service";

/** A course's teachers switch the leaderboard on or off for their students. */
export async function setLeaderboardEnabledAction(courseId: string, enabled: boolean) {
  await requireCourseAccess(courseId, "teach");
  await setLeaderboardEnabled(courseId, enabled);
  revalidatePath(`/courses/${courseId}/leaderboard`);
  revalidatePath(`/courses/${courseId}`);
}

/**
 * A student hides themself from classmates' leaderboards. It is a personal
 * preference, so it applies in every course; the course id is only for access
 * checking and refreshing the page.
 */
export async function setLeaderboardOptOutAction(courseId: string, optOut: boolean) {
  const { user } = await requireCourseAccess(courseId, "view");
  await setLeaderboardOptOut(user.id, optOut);
  revalidatePath(`/courses/${courseId}/leaderboard`);
}
