import { describe, expect, it } from "vitest";
import { deckQueue, markCard } from "@/modules/flashcards/deck";
import type { FlashcardsProgress } from "@/modules/flashcards/schema";

const fresh: FlashcardsProgress = { lastIndex: 0, known: [], unknown: [] };

/** Plays the deck: marks whatever card is on screen, `answers` in turn. */
function play(total: number, answers: boolean[], start = fresh) {
  let progress = start;
  const shown: number[] = [];
  for (const known of answers) {
    const card = deckQueue(progress, total)[0];
    if (card === undefined) break;
    shown.push(card);
    progress = markCard(progress, card, known);
  }
  return { shown, progress, queue: deckQueue(progress, total) };
}

describe("flashcards deck", () => {
  it("shows every card once, in order, without skipping any", () => {
    expect(play(5, [true, true, true, true, true]).shown).toEqual([0, 1, 2, 3, 4]);
    expect(play(5, [false, false, false, false, false]).shown).toEqual([0, 1, 2, 3, 4]);
  });

  it("brings a card to review again back after the unseen ones", () => {
    const { shown, queue } = play(4, [false, true]);
    expect(shown).toEqual([0, 1]);
    expect(queue).toEqual([2, 3, 0]);
  });

  it("sends a card marked review again twice behind the others, not straight back", () => {
    // all three marked "again", then the first one comes back and is marked
    // "again" once more: next up is the second, not the same card again
    const { shown, queue } = play(3, [false, false, false, false]);
    expect(shown).toEqual([0, 1, 2, 0]);
    expect(queue).toEqual([1, 2, 0]);
  });

  it("keeps cycling cards to review until they are known", () => {
    const { shown, queue, progress } = play(2, [false, false, false, true, true]);
    expect(shown).toEqual([0, 1, 0, 1, 0]);
    expect(queue).toEqual([]);
    expect(progress.known.sort()).toEqual([0, 1]);
    expect(progress.unknown).toEqual([]);
  });

  it("keeps the last card left coming back until it is known", () => {
    const { shown, queue } = play(1, [false, false, false]);
    expect(shown).toEqual([0, 0, 0]);
    expect(queue).toEqual([0]);
  });

  it("resumes where the learner stopped, from the saved progress alone", () => {
    const saved: FlashcardsProgress = { lastIndex: 1, known: [0], unknown: [1] };
    expect(deckQueue(saved, 4)).toEqual([2, 3, 1]);
  });

  it("ignores cards outside the deck and repeats in saved progress", () => {
    const odd: FlashcardsProgress = { lastIndex: 0, known: [9], unknown: [1, 1, 7, -1] };
    expect(deckQueue(odd, 3)).toEqual([0, 2, 1]);
  });

  it("records the card just marked, so the deck's events can see it", () => {
    expect(markCard(fresh, 2, false)).toEqual({ lastIndex: 2, known: [], unknown: [2] });
    expect(markCard({ lastIndex: 2, known: [], unknown: [2, 0] }, 2, true)).toEqual({
      lastIndex: 2,
      known: [2],
      unknown: [0],
    });
  });
});
