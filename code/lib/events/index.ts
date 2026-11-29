import { consumeForGamification } from "@/lib/gamification/service";
import { consumeForMoodle } from "@/lib/lms/service";
import { consumeForMastery } from "@/lib/mastery";
import { NO_REWARDS, mergeRewards, type LearningEvent, type Rewards } from "./types";

export { toLearningEvents } from "./build";

/**
 * The learning-event bus.
 *
 * Consumers are listed explicitly, like modules in the registry: no
 * subscribe-at-import magic, so it is obvious what runs and in what order, and
 * nothing depends on which file happened to be imported first. Adding a
 * consumer (weak spots, Moodle grade passback) is one line here.
 */
const CONSUMERS: ((events: LearningEvent[]) => Promise<Rewards>)[] = [
  consumeForGamification,
  // topic mastery, which the weak-spots module reads
  consumeForMastery,
  // grades back to the Moodle gradebook; does nothing unless MOODLE_ENABLED
  consumeForMoodle,
];

/**
 * Hands events to every consumer and collects what the learner earned.
 *
 * A failing consumer is logged and skipped: points are a bonus, and a hiccup
 * in gamification must never make a learner's progress fail to save.
 */
export async function publishLearningEvents(events: LearningEvent[]): Promise<Rewards> {
  if (events.length === 0) return NO_REWARDS;

  let rewards = NO_REWARDS;
  for (const consume of CONSUMERS) {
    try {
      rewards = mergeRewards(rewards, await consume(events));
    } catch (err) {
      console.error("[events] consumer failed", err);
    }
  }
  return rewards;
}
