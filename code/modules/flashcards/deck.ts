import type { FlashcardsProgress } from "./schema";

/**
 * The order cards come up in: cards not seen yet in deck order, then the ones
 * marked "review again", the one waiting longest first. Known cards drop out.
 *
 * The card on screen is always the first of these. The queue is worked out
 * from the saved progress alone — no position kept beside it — so no card is
 * ever skipped when the queue changes, and a reload resumes where the learner
 * stopped.
 */
export function deckQueue(progress: FlashcardsProgress, total: number): number[] {
  const inDeck = (i: number) => i >= 0 && i < total;
  const known = new Set(progress.known);
  const again = [...new Set(progress.unknown)].filter((i) => inDeck(i) && !known.has(i));
  const seen = new Set([...known, ...again]);
  const unseen = Array.from({ length: total }, (_, i) => i).filter((i) => !seen.has(i));
  return [...unseen, ...again];
}

/**
 * Marks a card known, or sends it to the back of the queue to review again —
 * every time, so a card marked "review again" twice comes back behind the
 * others rather than straight away.
 */
export function markCard(
  progress: FlashcardsProgress,
  index: number,
  known: boolean,
): FlashcardsProgress {
  const unknown = progress.unknown.filter((i) => i !== index);
  return {
    lastIndex: index,
    known: known
      ? [...new Set([...progress.known, index])]
      : progress.known.filter((i) => i !== index),
    unknown: known ? unknown : [...unknown, index],
  };
}
