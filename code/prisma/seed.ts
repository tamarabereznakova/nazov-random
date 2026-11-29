/**
 * Demo data: the course the hackathon demo is told around.
 *
 *   "Python: Základy programovania" — a teacher, six students, two processed
 *   Slovak materials, and four ready modules: flashcards, a quiz, Ask in
 *   Socratic mode and a coding exercise with tests. Five of the students
 *   already have some history (mastery, hints, failing tests, a question the
 *   material can't answer), so "Where the class gets stuck" is not empty.
 *   Sam (student@example.com) is left fresh for the live demo.
 *
 *   npm run db:seed                       (or: docker compose run --rm seed)
 *
 * The materials go through the real pipeline (chunks and embeddings from the
 * configured AI provider, or offline fixtures under MOCK_AI). Titles, summaries
 * and concepts are then set from the curated list below, so the demo reads the
 * same whichever provider ran. Re-running is safe: users and modules are
 * upserted, the seeded students' history is replaced, Sam's is never touched.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  CourseRole,
  ModuleStatus,
  ModuleVisibility,
  PrismaClient,
  Role,
  SourceFileStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { runIngest } from "@/lib/ingest/pipeline";
import { askPayloadSchema } from "@/modules/ask/schema";
import { evenSumExercise } from "@/modules/coding/generate";
import { helpText } from "@/modules/coding/judge";
import { codingPayloadSchema } from "@/modules/coding/schema";
import { flashcardsPayloadSchema } from "@/modules/flashcards/schema";
import { quizPayloadSchema } from "@/modules/quiz/schema";

const prisma = new PrismaClient();

const PASSWORD = "password123";
const STORAGE_DIR = process.env.STORAGE_LOCAL_DIR ?? "./storage";
const COURSE_ID = "seed-course-python";

// ------------------------------------------------------------ materials

const LOOPS_MD = `# Cykly a zoznamy

Zoznam (list) je usporiadaná postupnosť hodnôt. V Pythone ho zapíšeme do hranatých
zátvoriek: \`cisla = [3, 8, 1, 4]\`. Prvky číslujeme od nuly, takže \`cisla[0]\` je 3
a \`len(cisla)\` vráti počet prvkov, tu 4.

## Cyklus for

Cyklus \`for\` prejde postupne všetky prvky zoznamu. V každom kroku je premenná cyklu
nastavená na ďalší prvok:

    for c in cisla:
        print(c)

Cyklus sa skončí sám, keď prejde posledný prvok. Netreba počítať indexy ani kontrolovať
koniec zoznamu.

## Cyklus while

Cyklus \`while\` opakuje telo, kým platí podmienka. Musíme sa postarať, aby podmienka
raz prestala platiť — inak cyklus nikdy neskončí (nekonečný cyklus):

    i = 0
    while i < len(cisla):
        print(cisla[i])
        i = i + 1

Ak zabudneme na riadok \`i = i + 1\`, podmienka \`i < len(cisla)\` platí stále.

## Podmienka v cykle

Príkaz \`if\` vnútri cyklu vyberie len niektoré prvky. Párne čísla spoznáme podľa
zvyšku po delení dvoma — operátor modulo \`%\`: \`c % 2 == 0\` platí práve pre párne c.

## Akumulátor

Keď chceme z mnohých hodnôt vypočítať jednu (súčet, počet, maximum), použijeme
akumulátor: premennú, ktorú nastavíme pred cyklom na začiatočnú hodnotu a v cykle ju
postupne meníme. Pri súčte začíname od 0, pri súčine od 1:

    sucet = 0
    for c in cisla:
        sucet = sucet + c

Začiatočná hodnota je dôležitá: je to zároveň výsledok, keď cyklus neprebehne ani raz.

## Prázdny zoznam a hraničné prípady

Prázdny zoznam \`[]\` nemá žiadne prvky, takže cyklus \`for\` nad ním neprebehne ani raz.
Program sa musí aj tak správať rozumne: súčet prázdneho zoznamu je 0, počet prvkov je 0.
Hraničné prípady — prázdny vstup, jeden prvok, samé nepárne čísla — sú najčastejším
miestom, kde programy zlyhávajú. Pri písaní funkcie si ich vždy vyskúšaj.
`;

const FUNCTIONS_MD = `# Funkcie a rekurzia

Funkcia je pomenovaný kus kódu, ktorý môžeme zavolať opakovane. Definujeme ju kľúčovým
slovom \`def\`, menom a zoznamom parametrov:

    def obsah_obdlznika(a, b):
        return a * b

## Parametre a návratová hodnota

Parametre sú vstupy funkcie. Príkaz \`return\` funkciu ukončí a odovzdá výsledok tomu,
kto ju zavolal. Funkcia bez \`return\` vráti špeciálnu hodnotu \`None\`.

Pozor na rozdiel medzi \`return\` a \`print\`: \`print\` výsledok len vypíše na obrazovku,
ale volajúci kód s ním nemôže ďalej počítať. Ak funkcia výsledok vypíše namiesto toho,
aby ho vrátila, výraz \`f(x) + 1\` skončí chybou, lebo \`f(x)\` je \`None\`.

## Rekurzia

Rekurzívna funkcia volá samu seba na menšom probléme. Každá rekurzia má dve časti:
základný prípad, ktorý vie odpovedať hneď, a rekurzívny krok, ktorý problém zmenší
a zavolá funkciu znova:

    def faktorial(n):
        if n == 0:          # základný prípad
            return 1
        return n * faktorial(n - 1)   # rekurzívny krok

## Základný prípad

Bez základného prípadu (alebo keď sa k nemu rekurzia nikdy nedostane) volá funkcia
samu seba donekonečna, až Python skončí chybou RecursionError. Pri návrhu rekurzie si
najprv odpovedz: pre aký najmenší vstup poznám výsledok hneď? Pri zoznamoch je to
často prázdny zoznam.

## Zásobník volaní

Každé volanie funkcie si Python odloží na zásobník volaní, kým nedostane výsledok.
Pri \`faktorial(3)\` čakajú naraz volania pre 3, 2, 1 a 0; potom sa výsledky skladajú
späť: 1, 1, 2, 6. Hĺbka zásobníka je obmedzená, preto príliš hlboká rekurzia zlyhá.

## Rekurzia nad zoznamom

Zoznam sa dá spracovať aj rekurzívne: výsledok pre zoznam je prvý prvok skombinovaný
s výsledkom pre zvyšok zoznamu \`zoznam[1:]\`. Základným prípadom je prázdny zoznam.
`;

/** Curated so the demo reads the same whatever provider processed the files. */
const DOCS = [
  {
    file: "cykly-a-zoznamy.md",
    title: "Cykly a zoznamy",
    summary:
      "Zoznamy v Pythone, cykly for a while, podmienky v cykle, akumulátor a hraničné prípady ako prázdny zoznam.",
    content: LOOPS_MD,
    concepts: [
      ["zoznam", "Usporiadaná postupnosť hodnôt, indexovaná od nuly.", 4],
      ["cyklus for", "Opakuje telo pre každý prvok zoznamu; skončí sám po poslednom prvku.", 5],
      ["cyklus while", "Opakuje telo, kým platí podmienka; podmienka musí raz prestať platiť.", 4],
      ["podmienka if", "Vykoná časť kódu len vtedy, keď platí podmienka.", 4],
      ["operátor modulo", "Zvyšok po delení; c % 2 == 0 platí pre párne čísla.", 3],
      ["akumulátor", "Premenná, do ktorej cyklus postupne skladá výsledok, napr. súčet od 0.", 5],
      ["prázdny zoznam", "Zoznam bez prvkov; cyklus nad ním neprebehne ani raz a výsledok musí byť aj tak rozumný.", 5],
    ],
  },
  {
    file: "funkcie-a-rekurzia.md",
    title: "Funkcie a rekurzia",
    summary:
      "Definícia funkcií, parametre a návratová hodnota, rozdiel medzi return a print, rekurzia, základný prípad a zásobník volaní.",
    content: FUNCTIONS_MD,
    concepts: [
      ["funkcia", "Pomenovaný kus kódu s parametrami, ktorý sa dá volať opakovane.", 4],
      ["návratová hodnota", "Výsledok, ktorý funkcia odovzdá príkazom return; bez neho vráti None.", 5],
      ["rekurzia", "Funkcia volá samu seba na menšom probléme.", 5],
      ["základný prípad", "Najmenší vstup, pre ktorý rekurzia odpovie hneď a už sa nevolá.", 5],
      ["zásobník volaní", "Rozpracované volania funkcií, ktoré čakajú na výsledok.", 3],
    ],
  },
] as const;

// ------------------------------------------------------------ modules

const FLASHCARDS = flashcardsPayloadSchema.parse({
  cards: [
    { front: "Čo vypíše len([3, 8, 1, 4])?", back: "4 — počet prvkov zoznamu.", conceptName: "zoznam" },
    { front: "Akým indexom začína zoznam v Pythone?", back: "Nulou: cisla[0] je prvý prvok.", conceptName: "zoznam" },
    { front: "Kedy sa skončí cyklus for nad zoznamom?", back: "Sám, keď prejde posledný prvok.", conceptName: "cyklus for" },
    { front: "Prečo môže cyklus while bežať donekonečna?", back: "Lebo jeho podmienka nikdy neprestane platiť — napr. chýba i = i + 1.", conceptName: "cyklus while" },
    { front: "Ako zistíš, či je číslo c párne?", back: "c % 2 == 0 — zvyšok po delení dvoma je nula.", conceptName: "operátor modulo" },
    { front: "Akou hodnotou začína akumulátor pri súčte? A pri súčine?", back: "Pri súčte 0, pri súčine 1.", conceptName: "akumulátor" },
    { front: "Aký je súčet prázdneho zoznamu?", back: "0 — cyklus neprebehne a výsledkom je začiatočná hodnota akumulátora.", conceptName: "prázdny zoznam" },
    { front: "Čo vráti funkcia, ktorá nemá return?", back: "None.", conceptName: "návratová hodnota" },
    { front: "Aký je rozdiel medzi return a print?", back: "return výsledok odovzdá volajúcemu, print ho len vypíše.", conceptName: "návratová hodnota" },
    { front: "Z akých dvoch častí sa skladá rekurzia?", back: "Zo základného prípadu a z rekurzívneho kroku, ktorý problém zmenší.", conceptName: "rekurzia" },
    { front: "Čo sa stane, keď rekurzia nemá základný prípad?", back: "Volá sa donekonečna, kým Python neskončí chybou RecursionError.", conceptName: "základný prípad" },
    { front: "Aký býva základný prípad pri rekurzii nad zoznamom?", back: "Prázdny zoznam.", conceptName: "základný prípad" },
  ],
});

const QUIZ = quizPayloadSchema.parse({
  questions: [
    {
      question: "Čo vráti funkcia def f(x): print(x * 2) pri volaní f(3)?",
      options: ["6", "None", "\"6\"", "Chybu"],
      correctIndex: 1,
      explanation: "Funkcia výsledok len vypíše; bez return vráti None.",
      conceptName: "návratová hodnota",
    },
    {
      question: "Ktorá časť rekurzívnej funkcie faktorial zastaví volania?",
      options: ["return n * faktorial(n - 1)", "if n == 0: return 1", "def faktorial(n):", "Žiadna, zastaví sa sama"],
      correctIndex: 1,
      explanation: "To je základný prípad: pre n == 0 odpovie hneď a už sa nevolá.",
      conceptName: "základný prípad",
    },
    {
      question: "Koľkokrát prebehne telo cyklu for c in []: ...?",
      options: ["0-krát", "1-krát", "Donekonečna", "Skončí chybou"],
      correctIndex: 0,
      explanation: "Prázdny zoznam nemá prvky, cyklus neprebehne ani raz.",
      conceptName: "prázdny zoznam",
    },
    {
      question: "Akou hodnotou má začať akumulátor, keď počítame súčin čísel?",
      options: ["0", "1", "None", "Prvým prvkom zoznamu"],
      correctIndex: 1,
      explanation: "Súčin začína jednotkou — nula by všetko vynulovala.",
      conceptName: "akumulátor",
    },
    {
      question: "Prečo tento cyklus nikdy neskončí? i = 0; while i < 3: print(i)",
      options: ["Chýba dvojbodka", "Premenná i sa nemení", "Podmienka je zle", "print nemôže byť v cykle"],
      correctIndex: 1,
      explanation: "Bez i = i + 1 podmienka i < 3 platí stále.",
      conceptName: "cyklus while",
    },
    {
      question: "Koľko volaní čaká naraz na zásobníku pri faktorial(3)?",
      options: ["1", "2", "3", "4"],
      correctIndex: 3,
      explanation: "Volania pre 3, 2, 1 a 0 — štyri.",
      conceptName: "zásobník volaní",
    },
  ],
});

const ASK = askPayloadSchema.parse({
  intro: "Pýtaj sa na cykly, zoznamy, funkcie a rekurziu z materiálov kurzu.",
  starterQuestions: [
    "Prečo mi cyklus while nikdy neskončí?",
    "Aký je rozdiel medzi return a print?",
    "Čo je základný prípad v rekurzii?",
    "Ako sčítam len niektoré prvky zoznamu?",
  ],
  allowEscalation: true,
  socratic: true,
});

const CODING = codingPayloadSchema.parse({ language: "python", ...evenSumExercise(true) });

// ------------------------------------------------------------ main

async function main() {
  const hashedPassword = await bcrypt.hash(PASSWORD, 10);

  const admin = await upsertUser("admin@example.com", "Ada Admin", Role.ADMIN, hashedPassword);
  const teacher = await upsertUser("teacher@example.com", "Tom Teacher", Role.TEACHER, hashedPassword);
  const sam = await upsertUser("student@example.com", "Sam Student", Role.STUDENT, hashedPassword);
  const students = {
    zoe: await upsertUser("student2@example.com", "Zoe Student", Role.STUDENT, hashedPassword),
    ema: await upsertUser("student3@example.com", "Ema Nováková", Role.STUDENT, hashedPassword),
    jakub: await upsertUser("student4@example.com", "Jakub Horváth", Role.STUDENT, hashedPassword),
    lucia: await upsertUser("student5@example.com", "Lucia Kováčová", Role.STUDENT, hashedPassword),
    martin: await upsertUser("student6@example.com", "Martin Varga", Role.STUDENT, hashedPassword),
  };
  void admin;

  await prisma.course.upsert({
    where: { id: COURSE_ID },
    update: {},
    create: {
      id: COURSE_ID,
      title: "Python: Základy programovania",
      description:
        "Cykly, zoznamy, funkcie a rekurzia v Pythone — s tútorom, ktorý ti neprezradí riešenie, ale navedie ťa k nemu.",
      ownerId: teacher.id,
      isPublished: true,
    },
  });

  for (const [user, role] of [
    [teacher, CourseRole.TEACHER],
    [sam, CourseRole.STUDENT],
    ...Object.values(students).map((s) => [s, CourseRole.STUDENT] as const),
  ] as const) {
    await prisma.enrollment.upsert({
      where: { userId_courseId: { userId: user.id, courseId: COURSE_ID } },
      update: { role },
      create: { userId: user.id, courseId: COURSE_ID, role },
    });
  }

  // materials: written to storage, processed, then given curated concepts
  const documentIds: string[] = [];
  for (const doc of DOCS) {
    documentIds.push(await processMaterial(teacher.id, doc));
  }

  const conceptIds = new Map<string, string>();
  for (const c of await prisma.concept.findMany({
    where: { documentId: { in: documentIds } },
    select: { id: true, name: true },
  })) {
    conceptIds.set(c.name, c.id);
  }
  const chunkIds = (
    await prisma.knowledgeChunk.findMany({
      where: { documentId: { in: documentIds } },
      select: { id: true },
      take: 10,
    })
  ).map((c) => c.id);

  // modules: shared class material, ready to use
  const modules = {
    flashcards: await upsertModule("seed-python-flashcards", "flashcards", "Kartičky: cykly, zoznamy a funkcie", { count: 12, difficulty: "mixed" }, FLASHCARDS, documentIds, teacher.id),
    quiz: await upsertModule("seed-python-quiz", "quiz", "Kvíz: funkcie a rekurzia", { questionCount: 6, optionCount: 4, explanations: true }, QUIZ, documentIds, teacher.id),
    ask: await upsertModule("seed-python-ask", "ask", "Opýtaj sa tútora", { allowEscalation: true, answerStyle: "socratic" }, ASK, documentIds, teacher.id),
    coding: await upsertModule("seed-python-coding", "coding", "Úloha: súčet párnych čísel", { language: "python", brief: "Súčet párnych čísel v zozname" }, { ...CODING, sourceChunkIds: chunkIds }, documentIds, teacher.id),
  };

  await seedActivity(students, modules, conceptIds);

  console.log(`
Seed complete.

  admin@example.com     / ${PASSWORD}   (ADMIN)
  teacher@example.com   / ${PASSWORD}   (TEACHER, owns "Python: Základy programovania")
  student@example.com   / ${PASSWORD}   (Sam — fresh, for the live demo)
  student2..6@example.com / ${PASSWORD} (students with some history)

The course has two processed materials and four modules (flashcards, a quiz,
Ask in Socratic mode, a coding exercise with tests). "Where the class gets
stuck" is on the course page, for the teacher.
`);
}

async function processMaterial(
  teacherId: string,
  doc: (typeof DOCS)[number],
): Promise<string> {
  const bytes = Buffer.from(doc.content, "utf8");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const storageKey = join("courses", COURSE_ID, doc.file);
  const full = resolve(process.cwd(), STORAGE_DIR, storageKey);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);

  const file = await prisma.sourceFile.upsert({
    where: { courseId_checksum: { courseId: COURSE_ID, checksum } },
    update: { storageKey },
    create: {
      courseId: COURSE_ID,
      uploaderId: teacherId,
      originalName: doc.file,
      mimeType: "text/markdown",
      sizeBytes: bytes.byteLength,
      checksum,
      storageKey,
      status: SourceFileStatus.UPLOADED,
    },
  });

  let document = await prisma.knowledgeDocument.findUnique({
    where: { sourceFileId: file.id },
    select: { id: true, _count: { select: { chunks: true } } },
  });
  if (!document || document._count.chunks === 0) {
    console.log(`Processing ${doc.file}…`);
    const result = await runIngest(file.id);
    console.log(`  ${result.chunkCount} chunks`);
    document = { id: result.documentId, _count: { chunks: result.chunkCount } };
  } else {
    console.log(`${doc.file} is already processed.`);
  }

  await prisma.knowledgeDocument.update({
    where: { id: document.id },
    data: { title: doc.title, summary: doc.summary, language: "sk" },
  });

  // curated concepts, matched by name so mastery on them survives a re-run
  const existing = await prisma.concept.findMany({
    where: { documentId: document.id },
    select: { id: true, name: true },
  });
  const wanted = new Set<string>(doc.concepts.map(([name]) => name));
  await prisma.concept.deleteMany({
    where: { id: { in: existing.filter((c) => !wanted.has(c.name)).map((c) => c.id) } },
  });
  for (const [name, definition, importance] of doc.concepts) {
    const found = existing.find((c) => c.name === name);
    if (found) {
      await prisma.concept.update({ where: { id: found.id }, data: { definition, importance } });
    } else {
      await prisma.concept.create({ data: { documentId: document.id, name, definition, importance } });
    }
  }
  return document.id;
}

async function upsertModule(
  id: string,
  moduleType: string,
  title: string,
  config: object,
  payload: object,
  documentIds: string[],
  teacherId: string,
): Promise<string> {
  await prisma.moduleInstance.upsert({
    where: { id },
    update: { title, config, sourceDocumentIds: documentIds, status: ModuleStatus.READY, error: null },
    create: {
      id,
      courseId: COURSE_ID,
      moduleType,
      title,
      config,
      sourceDocumentIds: documentIds,
      createdById: teacherId,
      visibility: ModuleVisibility.SHARED,
      status: ModuleStatus.READY,
    },
  });
  await prisma.moduleContent.upsert({
    where: { moduleInstanceId_generation: { moduleInstanceId: id, generation: 1 } },
    update: { payload },
    create: { moduleInstanceId: id, generation: 1, payload, model: "seed" },
  });
  return id;
}

// ------------------------------------------------------------ history

type Students = Record<"zoe" | "ema" | "jakub" | "lucia" | "martin", { id: string }>;
type Modules = Record<"flashcards" | "quiz" | "ask" | "coding", string>;

const daysAgo = (days: number, hour = 14) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, (days * 17) % 60, 0, 0);
  return d;
};

/** Mastery (0–1) per student: loops are fine, recursion and edge cases are not. */
const MASTERY: Record<keyof Students, Record<string, number>> = {
  zoe: { "cyklus for": 0.85, "zoznam": 0.8, "akumulátor": 0.6, "prázdny zoznam": 0.35, rekurzia: 0.25, "základný prípad": 0.2, "návratová hodnota": 0.55 },
  ema: { "cyklus for": 0.9, "cyklus while": 0.7, "akumulátor": 0.75, "prázdny zoznam": 0.6, rekurzia: 0.4, "základný prípad": 0.3, "návratová hodnota": 0.8 },
  jakub: { "cyklus for": 0.7, "podmienka if": 0.45, "operátor modulo": 0.35, "akumulátor": 0.4, "prázdny zoznam": 0.25, rekurzia: 0.3, "návratová hodnota": 0.35 },
  lucia: { "cyklus for": 0.8, "zoznam": 0.85, "prázdny zoznam": 0.2, rekurzia: 0.45, "základný prípad": 0.35, "zásobník volaní": 0.4 },
  martin: { "cyklus for": 0.95, "cyklus while": 0.85, "akumulátor": 0.9, "prázdny zoznam": 0.8, rekurzia: 0.7, "základný prípad": 0.65, "návratová hodnota": 0.45 },
};

const R = (name: string, input: string, passed: boolean, output = "", error: "timeout" | "crashed" | null = null) => ({
  name,
  input,
  passed,
  output,
  error,
});
const T1 = (passed: boolean, output = "") => R("Bežný zoznam", "1 2 3 4", passed, output);
const T2 = (passed: boolean, output = "") => R("Len nepárne", "1 3 5", passed, output);
const T3 = (passed: boolean, output = "") => R("Prázdny zoznam", "", passed, output);

const BUGGY_NONE = `import sys


def sucet_parnych(cisla):
    sucet = None
    for c in cisla:
        if c % 2 == 0:
            if sucet is None:
                sucet = 0
            sucet = sucet + c
    return sucet


cisla = [int(x) for x in sys.stdin.read().split()]
print(sucet_parnych(cisla))
`;
const BUGGY_ALL = BUGGY_NONE.replace("        if c % 2 == 0:\n            if sucet is None:\n                sucet = 0\n            sucet = sucet + c", "        if sucet is None:\n            sucet = 0\n        sucet = sucet + c");
const CORRECT = `import sys


def sucet_parnych(cisla):
    sucet = 0
    for c in cisla:
        if c % 2 == 0:
            sucet = sucet + c
    return sucet


cisla = [int(x) for x in sys.stdin.read().split()]
print(sucet_parnych(cisla))
`;
const BUGGY_INDEX = `import sys


def sucet_parnych(cisla):
    sucet = cisla[0] if cisla[0] % 2 == 0 else 0
    for c in cisla[1:]:
        if c % 2 == 0:
            sucet = sucet + c
    return sucet


cisla = [int(x) for x in sys.stdin.read().split()]
print(sucet_parnych(cisla))
`;
const INDEX_ERROR = `Traceback (most recent call last):
  File "main.py", line 13, in <module>
    print(sucet_parnych(cisla))
  File "main.py", line 5, in sucet_parnych
    sucet = cisla[0] if cisla[0] % 2 == 0 else 0
IndexError: list index out of range`;

interface SeedQuestion {
  text: string;
  aiAnswer: string;
  answerable?: boolean;
  hintLevel?: number;
  concept?: string;
  status?: "AI_ANSWERED" | "ESCALATED";
  at: Date;
}

async function seedActivity(students: Students, modules: Modules, conceptIds: Map<string, string>) {
  const ids = Object.values(students).map((s) => s.id);
  const moduleIds = Object.values(modules);

  // replace this seed's history; Sam and every other user keep theirs
  await prisma.question.deleteMany({ where: { userId: { in: ids }, moduleInstanceId: { in: moduleIds } } });
  await prisma.codeRun.deleteMany({ where: { userId: { in: ids }, moduleInstanceId: { in: moduleIds } } });
  await prisma.moduleProgress.deleteMany({ where: { userId: { in: ids }, moduleInstanceId: { in: moduleIds } } });
  await prisma.xpEvent.deleteMany({ where: { userId: { in: ids }, courseId: COURSE_ID } });

  for (const [key, scores] of Object.entries(MASTERY) as [keyof Students, Record<string, number>][]) {
    for (const [name, score] of Object.entries(scores)) {
      const conceptId = conceptIds.get(name);
      if (!conceptId) continue;
      await prisma.topicMastery.upsert({
        where: { userId_conceptId: { userId: students[key].id, conceptId } },
        update: { score },
        create: { userId: students[key].id, conceptId, score },
      });
    }
  }

  // Ask (Socratic): hints climbing the ladder, and questions the material can't answer
  const ask: Record<keyof Students, SeedQuestion[]> = {
    zoe: [
      { text: "Prečo moja rekurzívna funkcia skončí chybou RecursionError?", hintLevel: 1, concept: "základný prípad", at: daysAgo(3), aiAnswer: "Poďme na to spolu. Pre aký najmenší vstup by tvoja funkcia mala poznať odpoveď hneď, bez ďalšieho volania? [1]" },
      { text: "Give me the next hint, please.", hintLevel: 2, concept: "základný prípad", at: daysAgo(3, 15), aiAnswer: "Pozri sa na prvý riadok tela funkcie: kontroluješ tam vstup, pri ktorom sa rekurzia zastaví? Bez neho sa funkcia volá stále ďalej [1]." },
      { text: "Give me the next hint, please.", hintLevel: 3, concept: "základný prípad", at: daysAgo(3, 16), aiAnswer: "Princíp na inom príklade: odpočítavanie od n po 0 sa zastaví podmienkou „ak n == 0, skonči“. Každá rekurzia potrebuje takú zarážku, ku ktorej sa krok po kroku priblíži [1]." },
    ],
    ema: [
      { text: "Ako funguje rekurzia pri faktoriáli?", hintLevel: 1, concept: "rekurzia", at: daysAgo(2), aiAnswer: "Čo podľa teba vráti faktorial(0)? A ako by si z výsledku pre n − 1 dostala výsledok pre n? [1]" },
      { text: "Give me the next hint, please.", hintLevel: 2, concept: "rekurzia", at: daysAgo(2, 15), aiAnswer: "Zameraj sa na riadok return n * faktorial(n - 1): ktoré číslo sa pri každom volaní zmenšuje a kde sa to zastaví? [1]" },
    ],
    jakub: [
      { text: "Aký je rozdiel medzi return a print?", hintLevel: 1, concept: "návratová hodnota", at: daysAgo(4), aiAnswer: "Skús si to: čo vyjde z výrazu f(3) + 1, ak funkcia f výsledok len vypíše? [1]" },
      { text: "Ako načítam dáta zo súboru CSV?", answerable: false, status: "ESCALATED", at: daysAgo(1), aiAnswer: "Toto tvoj materiál kurzu nepokrýva. S touto otázkou ti pomôže vyučujúci." },
    ],
    lucia: [
      { text: "Prečo funkcia nad prázdnym zoznamom vráti zlý výsledok?", hintLevel: 1, concept: "prázdny zoznam", at: daysAgo(2, 10), aiAnswer: "Koľkokrát prebehne cyklus for, keď je zoznam prázdny? A akú hodnotu má potom tvoj výsledok? [1]" },
      { text: "Čo je rekurzia?", hintLevel: 1, concept: "rekurzia", at: daysAgo(1, 11), aiAnswer: "Vieš si predstaviť úlohu, ktorú vyriešiš tak, že vyriešiš tú istú úlohu, len o kúsok menšiu? [1]" },
    ],
    martin: [
      { text: "Ako sa v Pythone píšu triedy a dedičnosť?", answerable: false, at: daysAgo(1, 9), aiAnswer: "Triedy a dedičnosť tvoj materiál kurzu zatiaľ nepokrýva. Môžeš otázku poslať vyučujúcemu." },
      { text: "Kedy použiť while namiesto for?", hintLevel: 1, concept: "cyklus while", at: daysAgo(5), aiAnswer: "Vieš vopred, koľkokrát sa má cyklus zopakovať? Od toho závisí výber [1]." },
    ],
  };
  for (const [key, questions] of Object.entries(ask) as [keyof Students, SeedQuestion[]][]) {
    for (const q of questions) await createQuestion(students[key].id, modules.ask, q);
  }

  // coding: runs, and hints on the failing tests
  const runs: Record<keyof Students, { code: string; results: ReturnType<typeof R>[]; at: Date }[]> = {
    zoe: [
      { code: BUGGY_ALL, results: [T1(false, "10"), T2(false, "9"), T3(false, "None")], at: daysAgo(3, 10) },
      { code: BUGGY_NONE, results: [T1(true), T2(false, "None"), T3(false, "None")], at: daysAgo(3, 11) },
    ],
    ema: [
      { code: BUGGY_NONE, results: [T1(true), T2(false, "None"), T3(false, "None")], at: daysAgo(2, 9) },
      { code: CORRECT, results: [T1(true), T2(true), T3(true)], at: daysAgo(2, 10) },
    ],
    jakub: [
      { code: BUGGY_ALL, results: [T1(false, "10"), T2(false, "9"), T3(false, "None")], at: daysAgo(1, 13) },
      { code: BUGGY_NONE, results: [T1(true), T2(false, "None"), T3(false, "None")], at: daysAgo(1, 14) },
    ],
    lucia: [
      { code: BUGGY_INDEX, results: [T1(true), T2(true), { ...T3(false, INDEX_ERROR), error: "crashed" as const }], at: daysAgo(1, 16) },
    ],
    martin: [{ code: CORRECT, results: [T1(true), T2(true), T3(true)], at: daysAgo(4, 18) }],
  };
  for (const [key, list] of Object.entries(runs) as [keyof Students, (typeof runs)["zoe"]][]) {
    for (const run of list) {
      await prisma.codeRun.create({
        data: {
          courseId: COURSE_ID,
          moduleInstanceId: modules.coding,
          userId: students[key].id,
          code: run.code,
          passed: run.results.filter((r) => r.passed).length,
          total: run.results.length,
          results: run.results,
          createdAt: run.at,
        },
      });
    }
    const last = list.at(-1)!;
    await prisma.moduleProgress.create({
      data: {
        moduleInstanceId: modules.coding,
        userId: students[key].id,
        state: {
          lastCode: last.code,
          passed: last.results.filter((r) => r.passed).length,
          total: last.results.length,
          attempts: list.length,
        },
      },
    });
  }

  const codeHints: [keyof Students, string, number, string, string][] = [
    ["zoe", "Prázdny zoznam", 1, "prázdny zoznam", "Tvoj program pre prázdny vstup vypíše None. Aký súčet by mal mať zoznam, v ktorom nie je žiadne číslo?"],
    ["zoe", "Prázdny zoznam", 2, "prázdny zoznam", "Pozri sa na riadok, kde nastavuješ premennú sucet pred cyklom. Akú hodnotu má, keď cyklus neprebehne ani raz?"],
    ["jakub", "Len nepárne", 1, "akumulátor", "Pre vstup 1 3 5 tvoj program vypíše None. Čo by mal vypísať, keď v zozname nie je ani jedno párne číslo?"],
    ["jakub", "Prázdny zoznam", 1, "prázdny zoznam", "Čo sa stane s tvojou premennou sucet, keď je zoznam prázdny a cyklus neprebehne?"],
    ["lucia", "Prázdny zoznam", 1, "prázdny zoznam", "Tvoj program pri prázdnom vstupe padne na cisla[0]. Existuje v prázdnom zozname prvok s indexom 0?"],
    ["lucia", "Prázdny zoznam", 2, "prázdny zoznam", "Pozri sa na riadok 5: potrebuješ prvý prvok zvlášť? Čo keby si začala súčet od hodnoty, ktorá platí aj pre prázdny zoznam?"],
    ["lucia", "Prázdny zoznam", 3, "prázdny zoznam", "Princíp na inom príklade: počítadlo slov v prázdnom texte začína na 0 a cyklus ho nikdy nezmení — výsledok 0 je správny. Rovnako to funguje so súčtom."],
    ["ema", "Len nepárne", 1, "akumulátor", "Keď v zozname nie je párne číslo, tvoja podmienka sa nikdy nesplní. Akú hodnotu má potom sucet?"],
  ];
  for (const [i, [key, test, level, concept, hint]] of codeHints.entries()) {
    await createQuestion(students[key].id, modules.coding, {
      text: helpText(test),
      aiAnswer: hint,
      hintLevel: level,
      concept,
      at: daysAgo(key === "lucia" ? 1 : key === "ema" ? 2 : 3, 10 + i),
    });
  }

  // XP, so the leaderboard and streaks have something to show
  const xp: [keyof Students, string, string, number, Date][] = [
    ["ema", "code_passed", `${modules.coding}:all-tests`, 20, daysAgo(2, 10)],
    ["martin", "code_passed", `${modules.coding}:all-tests`, 20, daysAgo(4, 18)],
    ["martin", "deck_completed", `${modules.flashcards}:deck`, 15, daysAgo(5)],
    ["zoe", "quiz_submitted", `${modules.quiz}:submitted`, 10, daysAgo(3)],
    ["jakub", "quiz_submitted", `${modules.quiz}:submitted`, 10, daysAgo(4)],
    ["lucia", "deck_completed", `${modules.flashcards}:deck`, 15, daysAgo(2)],
  ];
  for (const [key, type, refId, amount, at] of xp) {
    await prisma.xpEvent.create({
      data: { userId: students[key].id, courseId: COURSE_ID, moduleInstanceId: refId.split(":")[0], type, refId, amount, createdAt: at },
    });
  }
  for (const key of ["ema", "martin"] as const) {
    for (const code of ["first_steps", "all_green"]) {
      const exists = await prisma.userAchievement.findFirst({ where: { userId: students[key].id, code } });
      if (!exists) {
        await prisma.userAchievement.create({ data: { userId: students[key].id, code, courseId: COURSE_ID } });
      }
    }
  }
}

async function createQuestion(userId: string, moduleInstanceId: string, q: SeedQuestion) {
  await prisma.question.create({
    data: {
      courseId: COURSE_ID,
      moduleInstanceId,
      userId,
      text: q.text,
      // no sources are seeded, so no [1] markers pointing at nothing
      aiAnswer: q.aiAnswer.replace(/\s?\[\d+\]/g, ""),
      citations: [],
      answerable: q.answerable ?? true,
      status: q.status ?? "AI_ANSWERED",
      escalatedAt: q.status === "ESCALATED" ? q.at : null,
      hintLevel: q.hintLevel ?? null,
      concept: q.concept ?? null,
      createdAt: q.at,
    },
  });
}

async function upsertUser(email: string, name: string, role: Role, hashedPassword: string) {
  return prisma.user.upsert({
    where: { email },
    update: { role, name },
    create: { email, name, role, hashedPassword },
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
