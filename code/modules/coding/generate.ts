import { z } from "zod";
import { looksSlovak } from "@/lib/ai/socratic";
import { runProgram } from "@/lib/code/runner";
import { RUN_TIMEOUT_MS } from "@/lib/code/types";
import type { GenerateContext } from "@/lib/modules/types";
import {
  codeTestSchema,
  codingPayloadSchema,
  type CodeTest,
  type CodingConfig,
  type CodingPayload,
} from "./schema";

const SYSTEM = `You write one short programming exercise in Python for a university course, with automated tests.

The program reads its input from standard input and prints its answer to standard output — nothing else (no prompts like "Enter a number:").

Write:
- "title": a short title.
- "instructions": what to write, what the input looks like and what to print, with one small example. 2-5 short paragraphs, plain text.
- "starterCode": a starting point the student completes: the input and output lines already written, and the function to implement left with a TODO and a placeholder return. It must NOT solve the task.
- "tests": 3-4 tests. Each has a short "name", the exact "input" (stdin), the exact "expected" output, and the "concept" it checks. Include one edge case (empty input, a single item, …).
- "referenceSolution": a complete, correct program that passes every test.

Follow the teacher's request when one is given, even if the material does not cover it. Otherwise base the exercise on the material. Write titles and instructions in the language of the material.`;

const draftSchema = z.object({
  title: z.string().min(1),
  instructions: z.string().min(1),
  starterCode: z.string().min(1),
  tests: z.array(codeTestSchema).min(1).max(6),
  referenceSolution: z.string().min(1),
});

export async function generateCoding(
  ctx: GenerateContext,
  config: CodingConfig,
): Promise<CodingPayload> {
  const chunks = await ctx.sample(10);
  const material = chunks
    .map((c) => `--- ${c.documentTitle} [${c.headingPath.join(" > ")}]\n${c.content}`)
    .join("\n\n")
    .slice(0, 12_000);
  const slovak = looksSlovak(material) || looksSlovak(config.brief ?? "");

  const draft = await ctx.ai.structured({
    schemaName: "coding_exercise",
    schema: draftSchema,
    temperature: 0.4,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          config.brief ? `Teacher's request: ${config.brief}` : "No specific request from the teacher.",
          material ? `Course material:\n"""\n${material}\n"""` : "No course material selected.",
        ].join("\n\n"),
      },
    ],
    mock: () => evenSumExercise(slovak),
  });

  const tests = await checkedTests(draft.tests, draft.referenceSolution);

  return codingPayloadSchema.parse({
    language: "python",
    title: draft.title,
    instructions: draft.instructions,
    starterCode: draft.starterCode,
    tests,
    referenceSolution: draft.referenceSolution,
    sourceChunkIds: chunks.map((c) => c.id),
  });
}

/**
 * Model-written expected outputs are often slightly off (arithmetic, a
 * trailing space). When the runner is available, every test is run against
 * the reference solution and its real output becomes the expected one; a test
 * the reference cannot pass at all (it crashes or hangs) is dropped. The
 * teacher sees the result, tests and reference included, before students do.
 */
async function checkedTests(tests: CodeTest[], reference: string): Promise<CodeTest[]> {
  const runs = await Promise.all(
    tests.map((t) => runProgram({ code: reference, stdin: t.input, timeoutMs: RUN_TIMEOUT_MS })),
  );
  if (runs.some((r) => !r.ok)) return tests; // no runner: keep the draft as written

  const checked = tests.flatMap((test, i) => {
    const run = runs[i];
    if (!run.ok || run.timedOut || run.exitCode !== 0) return [];
    return [{ ...test, expected: run.stdout.trimEnd() }];
  });
  if (checked.length < 2) {
    throw new Error(
      "The drafted exercise's own solution did not pass its tests. Generate it again.",
    );
  }
  return checked;
}

/** The offline fixture: a classic first exercise, in the material's language. */
export function evenSumExercise(slovak: boolean): z.infer<typeof draftSchema> {
  const reference = `import sys


def sum_even(numbers):
    return sum(n for n in numbers if n % 2 == 0)


numbers = [int(x) for x in sys.stdin.read().split()]
print(sum_even(numbers))
`;
  if (slovak) {
    return {
      title: "Súčet párnych čísel v zozname",
      instructions:
        "Napíš funkciu sucet_parnych(cisla), ktorá vráti súčet všetkých párnych čísel v zozname.\n\nProgram dostane na vstupe čísla oddelené medzerou a vypíše jedno číslo — ich súčet párnych. Načítanie vstupu a výpis už sú v kóde, doplň len funkciu.\n\nPríklad: pre vstup 1 2 3 4 program vypíše 6.\n\nNezabudni na prázdny zoznam: súčet ničoho je 0.",
      starterCode: `import sys


def sucet_parnych(cisla):
    # TODO: sčítaj len párne čísla
    return None


cisla = [int(x) for x in sys.stdin.read().split()]
print(sucet_parnych(cisla))
`,
      tests: [
        { name: "Bežný zoznam", input: "1 2 3 4", expected: "6", concept: "cyklus for" },
        { name: "Len nepárne", input: "1 3 5", expected: "0", concept: "podmienka if" },
        { name: "Prázdny zoznam", input: "", expected: "0", concept: "prázdny zoznam" },
      ],
      referenceSolution: reference.replace(/sum_even/g, "sucet_parnych").replace(/numbers/g, "cisla"),
    };
  }
  return {
    title: "Sum of the even numbers in a list",
    instructions:
      "Write a function sum_even(numbers) that returns the sum of all even numbers in the list.\n\nThe program reads numbers separated by spaces and prints one number: the sum of the even ones. Reading the input and printing are already written; only complete the function.\n\nExample: for the input 1 2 3 4 the program prints 6.\n\nDon't forget the empty list: the sum of nothing is 0.",
    starterCode: `import sys


def sum_even(numbers):
    # TODO: add up only the even numbers
    return None


numbers = [int(x) for x in sys.stdin.read().split()]
print(sum_even(numbers))
`,
    tests: [
      { name: "A normal list", input: "1 2 3 4", expected: "6", concept: "for loop" },
      { name: "Only odd numbers", input: "1 3 5", expected: "0", concept: "if condition" },
      { name: "Empty list", input: "", expected: "0", concept: "empty list" },
    ],
    referenceSolution: reference,
  };
}
