/**
 * Friendly stand-in names for the leaderboard ("Swift Otter").
 *
 * Students never see each other's real names anywhere else in the app — the
 * course page only gives them a head-count — so the leaderboard must not be the
 * one place that leaks them. Each student gets a stable pseudonym per course:
 * the same in every visit, different between courses, so it cannot be used to
 * follow someone across classes.
 */

const ADJECTIVES = [
  "Brave", "Bright", "Calm", "Cheerful", "Clever", "Curious", "Daring", "Eager",
  "Friendly", "Gentle", "Happy", "Jolly", "Keen", "Kind", "Lively", "Lucky",
  "Merry", "Mighty", "Nimble", "Patient", "Plucky", "Quick", "Quiet", "Sharp",
  "Steady", "Sunny", "Swift", "Wise", "Witty", "Zesty",
];

const ANIMALS = [
  "Badger", "Beaver", "Bison", "Crane", "Dolphin", "Eagle", "Falcon", "Fox",
  "Gecko", "Hare", "Hedgehog", "Heron", "Ibex", "Koala", "Lynx", "Marten",
  "Moose", "Otter", "Owl", "Panda", "Penguin", "Puffin", "Raven", "Robin",
  "Seal", "Squirrel", "Stork", "Tiger", "Turtle", "Wolf",
];

/** 32-bit FNV-1a: tiny, deterministic, and fine for picking from a list. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function pseudonymFor(userId: string, courseId: string): string {
  const h = hash(`${courseId}:${userId}`);
  const adjective = ADJECTIVES[h % ADJECTIVES.length];
  const animal = ANIMALS[Math.floor(h / ADJECTIVES.length) % ANIMALS.length];
  return `${adjective} ${animal}`;
}
