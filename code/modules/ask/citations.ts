/**
 * Citation bookkeeping for answers. Pure, so it is unit-tested on its own.
 *
 * The model sees every retrieved passage numbered [1]..[n] but cites only a
 * few. The learner is shown just the cited ones, numbered 1, 2, 3 — so the
 * markers in the answer text have to be renumbered to match.
 */

const MARKER = /\[(\d+)\]/g;

/**
 * The passages an answer relies on, as 1-based numbers in the order they are
 * first cited in the text, followed by any the model listed but did not put
 * inline. Numbers outside 1..passageCount are dropped.
 */
export function citedPassages(
  answer: string,
  listed: number[],
  passageCount: number,
  max = 4,
): number[] {
  const inText = [...answer.matchAll(MARKER)].map((m) => Number(m[1]));
  const ordered = [...inText, ...listed].filter(
    (n) => Number.isInteger(n) && n >= 1 && n <= passageCount,
  );
  return [...new Set(ordered)].slice(0, max);
}

/**
 * Rewrites "[5]" to the passage's position among the cited ones ("[2]"), and
 * removes markers that point at nothing the learner will see.
 */
export function renumberMarkers(answer: string, cited: number[]): string {
  const position = new Map(cited.map((n, i) => [n, i + 1]));
  return answer
    .replace(MARKER, (_match, n: string) => {
      const p = position.get(Number(n));
      return p ? `[${p}]` : "";
    })
    .replace(/[ \t]+([.,;:!?])/g, "$1") // a removed marker can strand a space
    .trim();
}

/** A passage shortened to whole words, for showing as a source. */
export function excerptOf(text: string, maxChars = 320): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), maxChars * 0.6))}…`;
}
