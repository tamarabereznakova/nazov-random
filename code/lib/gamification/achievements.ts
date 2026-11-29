/**
 * Achievements as rule objects. Each one is a goal over a learner's totals, so
 * adding one is a single entry here and needs no migration — the database only
 * records who unlocked which code, and when. The goal is a number, so a locked
 * achievement can also show how close the learner is.
 */

export interface AchievementStats {
  totalXp: number;
  level: number;
  longestStreak: number;
  /** How many times each learning event type happened for this learner. */
  counts: Record<string, number>;
  /**
   * The same counts split by the type of module they happened in, keyed
   * module type → event type. For a module that reuses another's events: weak
   * spots practises with a quiz or a deck, so it reports quiz and card events.
   */
  countsByModule?: Record<string, Record<string, number>>;
}

/** Icon names the UI knows how to draw (see achievement-icon.tsx). */
export type AchievementIcon =
  | "sparkles"
  | "layers"
  | "target"
  | "message"
  | "book"
  | "scroll"
  | "clipboard"
  | "crosshair"
  | "code"
  | "flame"
  | "star";

/**
 * The groups the achievements page shows, in its order. A learning module's
 * group is keyed by the module's own key, so a test can check that every
 * module in the registry has achievements of its own.
 */
export const ACHIEVEMENT_CATEGORIES = [
  { key: "general", label: "Getting started" },
  { key: "flashcards", label: "Flashcards" },
  { key: "quiz", label: "Quizzes" },
  { key: "ask", label: "Ask" },
  { key: "explainer", label: "Explainers" },
  { key: "summary", label: "Summaries" },
  { key: "tasks", label: "Tasks" },
  { key: "coding", label: "Coding" },
  { key: "weakspots", label: "Weak spots" },
  { key: "streak", label: "Streaks" },
  { key: "level", label: "Levels" },
] as const;

export type AchievementCategory = (typeof ACHIEVEMENT_CATEGORIES)[number]["key"];

export interface Achievement {
  /** Stable, stored on UserAchievement. Never rename. */
  code: string;
  name: string;
  description: string;
  icon: AchievementIcon;
  category: AchievementCategory;
  /** The number `progress` has to reach. */
  goal: number;
  /** How far the learner is, in the goal's unit: cards, quizzes, days, levels… */
  progress(stats: AchievementStats): number;
}

const count = (stats: AchievementStats, type: string) => stats.counts[type] ?? 0;

/** Events of these types that happened in modules of one type. */
const countIn = (stats: AchievementStats, moduleType: string, ...types: string[]) =>
  types.reduce((sum, type) => sum + (stats.countsByModule?.[moduleType]?.[type] ?? 0), 0);

// Grouped by what they are about, easy first, so each group reads as a path
// rather than a list of unrelated badges.
export const ACHIEVEMENTS: Achievement[] = [
  {
    code: "first_steps",
    name: "First steps",
    description: "Earn your first XP.",
    icon: "sparkles",
    category: "general",
    goal: 1,
    progress: (s) => (s.totalXp > 0 ? 1 : 0),
  },
  {
    code: "deck_master",
    name: "Deck master",
    description: "Know every card in a flashcard deck.",
    icon: "layers",
    category: "flashcards",
    goal: 1,
    progress: (s) => count(s, "deck_completed"),
  },
  {
    code: "card_sharp",
    name: "Card sharp",
    description: "Review 100 flashcards.",
    icon: "layers",
    category: "flashcards",
    goal: 100,
    progress: (s) => count(s, "card_reviewed"),
  },
  {
    code: "deck_collector",
    name: "Deck collector",
    description: "Know every card in 5 flashcard decks.",
    icon: "layers",
    category: "flashcards",
    goal: 5,
    progress: (s) => count(s, "deck_completed"),
  },
  {
    code: "quiz_ace",
    name: "Quiz ace",
    description: "Score 90% or more on a quiz.",
    icon: "target",
    category: "quiz",
    goal: 1,
    progress: (s) => count(s, "quiz_mastered"),
  },
  {
    code: "quiz_champion",
    name: "Quiz champion",
    description: "Score 90% or more on 5 quizzes.",
    icon: "target",
    category: "quiz",
    goal: 5,
    progress: (s) => count(s, "quiz_mastered"),
  },
  {
    code: "quiz_marathon",
    name: "Quiz marathon",
    description: "Submit 10 quizzes, whatever the score.",
    icon: "target",
    category: "quiz",
    goal: 10,
    progress: (s) => count(s, "quiz_submitted"),
  },
  {
    code: "curious_mind",
    name: "Curious mind",
    description: "Ask 5 questions about your course material.",
    icon: "message",
    category: "ask",
    goal: 5,
    progress: (s) => count(s, "question_asked"),
  },
  {
    code: "deep_thinker",
    name: "Deep thinker",
    description: "Ask 25 questions about your course material.",
    icon: "message",
    category: "ask",
    goal: 25,
    progress: (s) => count(s, "question_asked"),
  },
  {
    code: "bookworm",
    name: "Bookworm",
    description: "Read 20 sections of an explainer.",
    icon: "book",
    category: "explainer",
    goal: 20,
    progress: (s) => count(s, "section_read"),
  },
  {
    code: "page_turner",
    name: "Page turner",
    description: "Read 50 sections of an explainer.",
    icon: "book",
    category: "explainer",
    goal: 50,
    progress: (s) => count(s, "section_read"),
  },
  {
    code: "big_picture",
    name: "Big picture",
    description: "Read a summary of your course material.",
    icon: "scroll",
    category: "summary",
    goal: 1,
    progress: (s) => count(s, "summary_read"),
  },
  {
    code: "revision_ready",
    name: "Revision ready",
    description: "Read 5 summaries.",
    icon: "scroll",
    category: "summary",
    goal: 5,
    progress: (s) => count(s, "summary_read"),
  },
  {
    code: "first_task",
    name: "Assignment done",
    description: "Hand in your first task.",
    icon: "clipboard",
    category: "tasks",
    goal: 1,
    progress: (s) => count(s, "task_submitted"),
  },
  {
    code: "hard_worker",
    name: "Hard worker",
    description: "Hand in 5 tasks.",
    icon: "clipboard",
    category: "tasks",
    goal: 5,
    progress: (s) => count(s, "task_submitted"),
  },
  {
    // only a teacher's grade counts: the AI's first look is never a grade
    code: "top_marks",
    name: "Top marks",
    description: "Get 90% or more on a task from your teacher.",
    icon: "clipboard",
    category: "tasks",
    goal: 1,
    progress: (s) => count(s, "task_mastered"),
  },
  {
    // the server decides when tests pass (CodeRun), and each exercise counts once
    code: "all_green",
    name: "All green",
    description: "Make every test of a coding exercise pass.",
    icon: "code",
    category: "coding",
    goal: 1,
    progress: (s) => count(s, "code_passed"),
  },
  {
    code: "bug_squasher",
    name: "Bug squasher",
    description: "Get all tests green in 3 coding exercises.",
    icon: "code",
    category: "coding",
    goal: 3,
    progress: (s) => count(s, "code_passed"),
  },
  {
    // a weak-spots practice is a quiz or a deck: finishing it is submitting
    // the quiz or knowing every card. One goal only, because a quiz counts
    // once per module and weak spots is one module regenerated as you improve.
    code: "weak_spot_hunter",
    name: "Weak spot hunter",
    description: "Finish a weak-spots practice.",
    icon: "crosshair",
    category: "weakspots",
    goal: 1,
    progress: (s) => countIn(s, "weakspots", "quiz_submitted", "deck_completed"),
  },
  {
    code: "on_a_roll",
    name: "On a roll",
    description: "Study 3 days in a row.",
    icon: "flame",
    category: "streak",
    goal: 3,
    progress: (s) => s.longestStreak,
  },
  {
    code: "week_warrior",
    name: "Week warrior",
    description: "Study 7 days in a row.",
    icon: "flame",
    category: "streak",
    goal: 7,
    progress: (s) => s.longestStreak,
  },
  {
    code: "unstoppable",
    name: "Unstoppable",
    description: "Study 30 days in a row.",
    icon: "flame",
    category: "streak",
    goal: 30,
    progress: (s) => s.longestStreak,
  },
  {
    code: "rising_star",
    name: "Rising star",
    description: "Reach level 5.",
    icon: "star",
    category: "level",
    goal: 5,
    progress: (s) => s.level,
  },
  {
    code: "shooting_star",
    name: "Shooting star",
    description: "Reach level 10.",
    icon: "star",
    category: "level",
    goal: 10,
    progress: (s) => s.level,
  },
];

/** How far towards an achievement, capped at its goal, and whether it is reached. */
export function progressTowards(
  achievement: Achievement,
  stats: AchievementStats,
): { current: number; goal: number; reached: boolean } {
  const value = achievement.progress(stats);
  return {
    current: Math.min(Math.max(value, 0), achievement.goal),
    goal: achievement.goal,
    reached: value >= achievement.goal,
  };
}

/** Achievements the stats qualify for that are not yet in `alreadyEarned`. */
export function newlyEarned(
  stats: AchievementStats,
  alreadyEarned: ReadonlySet<string>,
): Achievement[] {
  return ACHIEVEMENTS.filter(
    (a) => !alreadyEarned.has(a.code) && progressTowards(a, stats).reached,
  );
}
