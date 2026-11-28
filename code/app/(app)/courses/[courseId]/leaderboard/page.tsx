import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, EyeOff, Trophy, Zap } from "lucide-react";
import { prisma } from "@/lib/db";
import { ForbiddenError, requireCourseAccess } from "@/lib/auth/guards";
import {
  getLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardRow,
} from "@/lib/gamification/service";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { cn } from "@/lib/utils";
import { LeaderboardEnabledToggle, LeaderboardOptOutToggle } from "./leaderboard-settings";

/**
 * A course's leaderboard. Rendered on the server and per viewer: students see
 * classmates only by pseudonym, so real names never leave the database for
 * them. Never cache this page — what it shows depends on who is looking.
 */
export default async function LeaderboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { courseId } = await params;
  const period: LeaderboardPeriod = (await searchParams).period === "all" ? "all" : "week";

  let access;
  try {
    access = await requireCourseAccess(courseId, "view");
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }
  const { user, canTeach } = access;

  const [course, board] = await Promise.all([
    prisma.course.findUnique({ where: { id: courseId }, select: { title: true } }),
    getLeaderboard({ courseId, period, viewerId: user.id, viewerCanTeach: canTeach }),
  ]);
  if (!course) notFound();

  return (
    <div className="max-w-3xl">
      <Link
        href={`/courses/${courseId}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> {course.title}
      </Link>

      <PageHeader
        title="Leaderboard"
        description="XP earned in this course by reviewing cards, taking quizzes and asking questions."
      />

      {!board.enabled && !canTeach ? (
        <EmptyState
          title="The leaderboard is switched off"
          description="Your teacher turned it off for this course. You still earn XP and achievements — see them on your dashboard."
        />
      ) : (
        <>
          {canTeach && !board.enabled && (
            <Card className="mb-6 border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30">
              <p className="text-sm text-amber-900 dark:text-amber-200">
                Students can&apos;t see this leaderboard right now — it is switched off below.
              </p>
            </Card>
          )}

          <nav className="mb-4 flex gap-2" aria-label="Time period">
            <PeriodTab courseId={courseId} period="week" current={period} label="This week" />
            <PeriodTab courseId={courseId} period="all" current={period} label="All time" />
          </nav>

          {board.rows.length === 0 ? (
            <EmptyState
              title={period === "week" ? "Nobody has earned XP this week yet" : "Nobody has earned XP yet"}
              description="Review a flashcard deck, take a quiz or ask a question to get on the board."
            />
          ) : (
            <Card className="p-0">
              <ol>
                {board.rows.map((row) => (
                  <Row key={`${row.rank}-${row.displayName}`} row={row} showPseudonym={canTeach} />
                ))}
                {board.viewerRow && (
                  <>
                    <li
                      aria-hidden
                      className="px-5 py-1 text-center text-neutral-500 dark:text-neutral-400"
                    >
                      ⋯
                    </li>
                    <Row row={board.viewerRow} showPseudonym={canTeach} />
                  </>
                )}
              </ol>
            </Card>
          )}
        </>
      )}

      <Card className="mt-6 space-y-3">
        {canTeach ? (
          <>
            <LeaderboardEnabledToggle courseId={courseId} enabled={board.enabled} />
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              Students see each other under friendly pseudonyms like &ldquo;Swift Otter&rdquo;,
              never by real name. You see real names. Teachers never earn XP and are not
              listed.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-700 dark:text-neutral-300">
              Classmates see you under a pseudonym, never your real name.
            </p>
            <LeaderboardOptOutToggle courseId={courseId} optedOut={board.viewerOptedOut} />
          </>
        )}
      </Card>
    </div>
  );
}

function PeriodTab({
  courseId,
  period,
  current,
  label,
}: {
  courseId: string;
  period: LeaderboardPeriod;
  current: LeaderboardPeriod;
  label: string;
}) {
  const active = period === current;
  return (
    <Link
      href={`/courses/${courseId}/leaderboard?period=${period}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-full px-4 py-1.5 text-sm font-medium transition",
        active
          ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
          : "border border-neutral-300 text-neutral-800 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800",
      )}
    >
      {label}
    </Link>
  );
}

const MEDALS = ["text-amber-500", "text-neutral-400", "text-orange-700"];

function Row({ row, showPseudonym }: { row: LeaderboardRow; showPseudonym: boolean }) {
  return (
    <li
      className={cn(
        "flex items-center gap-4 border-b border-neutral-200 px-5 py-3 last:border-b-0 dark:border-neutral-800",
        row.isViewer && "bg-amber-50 dark:bg-amber-950/30",
      )}
    >
      <span className="flex w-8 shrink-0 justify-center font-semibold text-neutral-800 dark:text-neutral-200">
        {row.rank <= 3 ? (
          <Trophy className={cn("h-5 w-5", MEDALS[row.rank - 1])} aria-label={`Rank ${row.rank}`} />
        ) : (
          row.rank
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-neutral-900 dark:text-neutral-100">
          {row.displayName}
        </span>
        {showPseudonym && row.pseudonym && (
          <span className="block text-xs text-neutral-700 dark:text-neutral-300">
            shown to classmates as {row.pseudonym}
          </span>
        )}
      </span>
      {row.hidden && (
        <Badge>
          <EyeOff className="mr-1 h-3 w-3" aria-hidden /> hidden from classmates
        </Badge>
      )}
      <span className="flex shrink-0 items-center gap-1 font-semibold text-neutral-900 dark:text-neutral-100">
        <Zap className="h-4 w-4 text-amber-500" aria-hidden /> {row.xp}
        <span className="sr-only">XP</span>
      </span>
    </li>
  );
}
