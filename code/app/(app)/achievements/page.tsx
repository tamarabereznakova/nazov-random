import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth/guards";
import { ACHIEVEMENT_CATEGORIES } from "@/lib/gamification/achievements";
import { getLearnerStats, listAchievements } from "@/lib/gamification/service";
import { AchievementCard } from "@/components/achievement-card";
import { EmptyState, PageHeader } from "@/components/ui";

/**
 * Every achievement, grouped by what it is about — one group per learning
 * module, plus streaks and levels — so the list stays easy to read however
 * many there are. The dashboard shows only a summary and links here.
 */
export default async function AchievementsPage() {
  const user = await requireUser({ redirectTo: "/sign-in" });
  const [stats, achievements] = await Promise.all([
    getLearnerStats(user.id),
    listAchievements(user.id),
  ]);

  const back = (
    <Link
      href="/dashboard"
      className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
    >
      <ArrowLeft className="h-4 w-4" /> Dashboard
    </Link>
  );

  // teachers and admins earn no XP, so they have no achievements either
  if (!stats) {
    return (
      <>
        {back}
        <PageHeader title="Achievements" />
        <EmptyState
          title="Achievements are for students"
          description="They are earned by studying in a course you are enrolled in as a student."
        />
      </>
    );
  }

  const unlocked = achievements.filter((a) => a.unlocked).length;
  const percent = Math.round((unlocked / Math.max(achievements.length, 1)) * 100);

  return (
    <>
      {back}
      <PageHeader
        title="Achievements"
        description={`${unlocked} of ${achievements.length} unlocked. Locked ones show how close you are.`}
      />

      <div
        className="mb-8 h-2 rounded-full bg-neutral-100 dark:bg-neutral-800"
        role="progressbar"
        aria-label="Achievements unlocked"
        aria-valuenow={unlocked}
        aria-valuemin={0}
        aria-valuemax={achievements.length}
      >
        <div
          className="h-2 rounded-full bg-amber-400"
          style={{ width: `${Math.max(percent, unlocked > 0 ? 2 : 0)}%` }}
        />
      </div>

      <div className="space-y-8">
        {ACHIEVEMENT_CATEGORIES.map(({ key, label }) => {
          const group = achievements.filter((a) => a.category === key);
          if (group.length === 0) return null;
          const done = group.filter((a) => a.unlocked).length;
          return (
            <section key={key} aria-labelledby={`achievements-${key}`}>
              <h2
                id={`achievements-${key}`}
                className="mb-3 flex items-baseline gap-2 text-sm font-medium text-neutral-800 dark:text-neutral-200"
              >
                {label}
                <span className="text-xs font-normal text-neutral-600 dark:text-neutral-400">
                  {done} of {group.length}
                </span>
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {group.map((a) => (
                  <AchievementCard key={a.code} achievement={a} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
