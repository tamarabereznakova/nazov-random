# nazov-random — AI Learning Platform

Next.js learning platform with role-based users, courses, a raw-upload **input
database**, an AI-processed **knowledge database**, a single OpenAI connector,
and pluggable **learning modules** (flashcards, quiz).

The architecture plan lives in [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

## Repository layout

```
code/    the application — everything runnable lives here
docs/    architecture plan
```

Every command below is run from `code/`.

## Run it with Docker

Everything — Postgres with `pgvector`, migrations and the app — comes up with
one command. Nothing but Docker is required on the host.

```bash
cd code
```

```bash
docker compose up --build -d
```

```bash
docker compose run --rm seed
```

Open http://localhost:3000.

Compose runs four things: `db` (Postgres 17 + pgvector), `migrate` (a one-shot
job that applies pending migrations and exits — the app waits for it to finish
successfully), `storage-init` (a one-shot job that hands the uploads volume to
the app's user), and `app` (the Next.js standalone server). `seed` is an opt-in
job behind the `tools` profile that loads the demo users and course.

The app runs as an unprivileged user (uid 1001), and so does `seed`. If anything
ever writes into the uploads volume as root, the app can no longer create
folders there and every upload fails with `EACCES` — `storage-init` runs before
each start and repairs that, including volumes damaged by older versions.

`migrate` runs `prisma migrate deploy`: it only applies migrations. To **generate** a
migration after editing `schema.prisma` (the file lands in `prisma/migrations/`):

```bash
docker compose run --rm migrate migrate dev --name what_changed
```

Then delete the `DROP INDEX "KnowledgeChunk_embedding_hnsw_idx"` line it emits —
Prisma cannot express the vector index, so `migrate dev` always tries to drop it.
That is also why it must not run on every start.

```bash
docker compose logs -f app
```

```bash
docker compose down
```

Add `-v` to `down` to drop the database and uploaded files as well.

Uploads live in the `storage` volume, shared between `app` and `seed`, so they
survive image rebuilds. Postgres is published on host port **5433** so it does
not collide with a local Postgres; the app reaches it as `db:5432` inside the
compose network.

Override any of these when starting the stack:

```bash
OPENAI_API_KEY=sk-... MOCK_AI=0 AUTH_SECRET=$(openssl rand -base64 32) docker compose up -d
```

## Run it locally (without Docker for the app)

```bash
cd code
```

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
docker compose up -d db
```

```bash
npx prisma migrate deploy && npx prisma generate
```

```bash
npm run db:seed
```

```bash
npm run dev
```

## Accounts

Seeded accounts (password `password123`):

| Email | Role |
|---|---|
| `admin@example.com` | ADMIN |
| `teacher@example.com` | TEACHER — owns "Introduction to Biology" |
| `student@example.com` | STUDENT — enrolled |
| `student2@example.com` | STUDENT — enrolled |

### AI configuration

Easiest path: sign in as an admin and use **Administration → AI configuration**.
Set the base URL (any OpenAI-compatible provider — Azure, OpenRouter, a local
Ollama or vLLM), paste the API key, pick the chat and embedding models from the
provider's own model list, and press **Test connection**.

Settings stored there override the environment per field, so the env vars below
remain the fallback for a fresh deployment. The API key is encrypted with
AES-256-GCM before it is stored and is never sent back to the page — rotating
`AUTH_SECRET` therefore invalidates it, and the page asks for it again.

**Test connection** makes one chat and one embedding call and records the
embedding width. That check matters: the vector column has a fixed width, so a
model that returns a different number of dimensions would otherwise only fail
part-way through an ingest with an opaque Postgres error.

**The embedding width is read from the database**, not hard-coded: the column is
currently `vector(1024)`, which fits `bge-m3` (the model on the hackathon
provider). To use a model of another width, add a migration that changes the
column and rebuilds the HNSW index, then re-process every source file.
`prisma migrate dev` cannot generate that migration (it does not diff `Unsupported`
columns), so it has to be written by hand — see
`prisma/migrations/*_embedding_width_1024/` for the pattern, including why the
existing vectors are cleared and the index is recreated. Note that pgvector can
only index a `vector` column up to 2,000 dimensions, which rules out
`qwen3-embedding-4b` (2,560) unless the column becomes `halfvec`.

After a width migration, chunks keep their text but lose their vectors: search
returns nothing for them until each source file is **Re-process**ed.

Without an API key from either source, or with mock mode on, every model call
is served from deterministic offline fixtures — the whole app is demoable with no network and
no cost. Mock embeddings are hash-derived, so vector search *runs* but its
rankings are meaningless; set a real key to get useful retrieval.

```bash
# .env
OPENAI_API_KEY="sk-..."
MOCK_AI="0"
```

## Demo script

1. Sign in as `teacher@example.com`.
2. Open **Introduction to Biology** → press **Process** on `photosynthesis.md`.
   This runs parse → chunk → embed → extract and fills the knowledge base.
3. **Knowledge base → Browse & search** — ask it a question, see the ranked passages.
4. **Create a module** → Flashcards → *Create & generate*. Do the same with **Ask**.
5. Sign in as `student@example.com`, open the deck and work through it — XP pops up
   as you go, and the header shows level, XP and streak.
6. Open the Ask module, pick a starter question, then press **Ask my teacher** on
   the answer.
7. Back as the teacher: **Questions** shows the waiting question — answer it, and the
   student sees the reply in their conversation. **Leaderboard** shows the class
   (students only ever see each other's pseudonyms).

## Architecture

All paths below are relative to `code/`.

```
app/
  (auth)/              sign-in, sign-up
  (app)/               authenticated shell
    dashboard/
    courses/[courseId]/        course hub: files, knowledge, modules, people
      knowledge/[documentId]/  chunks + extracted concepts
      settings/
    modules/[instanceId]/      GENERIC module host — module-agnostic
    admin/                     users, roles, platform state
  api/
    auth/[...nextauth]/
    sources/[id]/download/
lib/
  env.ts               Zod-validated environment, fails fast
  db/                  Prisma singleton, pgvector literal helper
  auth/                Auth.js config, password hashing, role guards
  ai/                  THE OpenAI connector: chat, structured, embed
  ingest/              parsers → chunker → extract → pipeline
  knowledge/           the only read path into the knowledge database
  storage/             file storage adapter (local | s3)
  modules/             module contract, registry, generation service
modules/
  flashcards/          schema, generate, Renderer, module
  quiz/                ditto
scripts/e2e-check.ts   headless end-to-end check against the real database
Dockerfile             deps -> build -> migrator / runner (standalone)
docker-compose.yml     db + migrate job + app + opt-in seed job
tests/                 chunker, parsers, module contract
```

### Two databases, one Postgres

- **Input data** (`SourceFile`) — the bytes exactly as uploaded, immutable truth.
- **Knowledge** (`KnowledgeDocument`, `KnowledgeChunk`, `Concept`) — the AI-derived
  layer: cleaned text, heading-aware chunks, embeddings (1024-dim), extracted
  concepts. Entirely rebuildable.

Re-running ingestion with a better prompt or model never requires re-uploading.
`runIngest` is idempotent: it replaces all derived rows for a file in one
transaction. Each `KnowledgeDocument` records the `pipelineVersion` and `model`
that produced it.

### Study material ownership

Learning modules (flashcard decks, quizzes) are **owned by whoever creates them**:

| Creator | Visibility | Who can open it | Who can regenerate / delete |
|---|---|---|---|
| Student | `PRIVATE` | the student; teachers and admins, **read-only** | the student, or an admin |
| Teacher | `SHARED` | everyone in the course | the teacher, or an admin |

Source files and the knowledge base stay teacher-uploaded and course-wide; students
generate their own material *from* that shared knowledge base. Visibility is set on
the server from the creator's course access and is never read from the form.

The rules live once, in `lib/modules/policy.ts` (pure, no Prisma, unit-tested as a
full matrix), and every action and page that takes a module id goes through
`lib/modules/access.ts`. A missing module, a module in another course and another
student's private module all return the same 404, so ids cannot be probed. A teacher
viewing a student's module sees that student's progress but cannot write to it —
the server action refuses, not just the UI.

Two consequences worth knowing:

- Deleting a user (Administration) deletes the study material they created.
- Removing a student from a course leaves their private modules in place: the teacher
  still sees them under "Students' material", and re-enrolling restores the student's
  access. Only the student or an admin can delete them.

### Authorization

Role lives on the `User` row and travels in the JWT. Course access is separate
and checked per course by `requireCourseAccess(courseId, "view" | "teach")`:

- **admin** — everything
- **course owner** or enrolment with `CourseRole.TEACHER` — teach
- **any enrolment** — view

A `TEACHER` has no rights over another teacher's course. Every server action and
route handler opens with a guard call.

The JWT is trusted for identity only. `getSessionUser()` re-reads the user row
on every guarded request, so deleting or demoting a user takes effect on their
next request. Auth.js v5 cannot revoke a JWT it has already issued — returning
`null` from the `jwt` callback does *not* invalidate the session, which was
verified rather than assumed — so the guard layer has to enforce it.

### The OpenAI connector

`lib/ai/client.ts` is the only place the OpenAI SDK is imported. It owns model
selection, retry with backoff on 429/5xx, timeouts, token logging and mock mode.
`structured()` takes a Zod schema, converts it to JSON Schema, and parses the
response — callers never handle malformed model output.

## Adding a learning module

A module is one folder plus two registry lines. It never touches the database,
the session or the filesystem — `GenerateContext` hands it retrieval and the AI
connector and nothing else.

1. `modules/<key>/schema.ts` — Zod schemas for config, payload and progress.
   Make the progress schema `.strict()`: unknown keys mean the client sent
   something the module did not write.
2. `modules/<key>/generate.ts` — `(ctx, config) => payload`.
3. `modules/<key>/Renderer.tsx` — a client component taking
   `{ payload, progress, onProgress }`.
4. `modules/<key>/module.ts` — `defineModule({...})` with `configFields` for
   the teacher-facing form.
5. Register it: one line in `lib/modules/registry.ts` (server) and one in
   `lib/modules/renderers.ts` (client).

The split exists because `registry.ts` pulls in each module's `generate()`, and
with it Prisma and the OpenAI SDK, which must never reach the browser bundle.

Nothing in `lib/` or `app/` changes. `modules/quiz` was built this way as a test
that the contract holds.

### Optional hooks

All optional; a module uses only what it needs. Each one is in `lib/modules/types.ts`
with a comment.

| Hook | What it is for | Used by |
|---|---|---|
| `events(change)` | Describe what a progress change means (`card_reviewed`, `quiz_submitted`). Pure, runs on the server. Gamification and mastery listen; the module never knows. | flashcards, quiz, explainer, weakspots |
| `clientPayload(payload, progress, viewer)` | Decide what the browser may see. | quiz, weakspots — answer key stays on the server until submit |
| `actions` | Server-side calls the Renderer makes through `runAction(name, input)`. Each declares `access: "read" \| "write"` and a zod `input`; the core does the access check and gives it a narrow `ActionContext` (search, AI, the learner's question inbox, `emit`). | ask |
| `loadInitialData(ctx)` | Data the Renderer needs on first paint, read on the server and passed as `initialData`. Do not load data with an action from `useEffect`: server actions are for changes, and one fired during the first page load can hang. | ask |
| `personal: true` | Built from the creator's own data, so only students can create it (hidden from teachers, refused on the server). | weakspots |

Events can also carry **mastery evidence**: a list of items, each naming concepts
(`conceptIds`, or `conceptNames` matched among the module's documents) and what the
learner showed about them (`correct`, or a 0–100 `score`). A consumer on the event
bus (`lib/mastery`) moves `TopicMastery` part of the way towards each item, in order,
for students only; weak spots reads it through `ctx.mastery()`. Flashcards report
each card's concept and whether it was known. A quiz reports, on submit, each
question's concept (the generator tags them) and whether it was answered right. A
weak-spots quiz whose questions carry no tags reports its score for all its topics.

## The Ask module

Students ask questions about the course material and get answers drawn **only** from
it, with numbered sources. Anything the material does not cover can be passed to the
teacher with one click.

- Retrieval: `searchChunks` over the module's documents, then one `structured()` call
  that returns the answer, the passages it used, and whether the material actually
  answers the question. Short follow-ups are searched together with the previous
  question; the last two exchanges are replayed so "explain that more simply" works.
- The conversation lives in the `Question` table, written only by the server, so a
  client can never forge an AI or teacher answer. 25 questions per learner, per module,
  per day — every question is a paid AI call.
- **Teacher inbox** — *Course → Questions*: questions waiting for an answer, every
  recent question (a teacher can add their own answer to any of them, e.g. to correct a
  weak AI answer), and **where students get stuck**: questions grouped by the section
  of the material they were about, with how many the material did not cover.
- Students are told in the module that their teacher can see their questions.

## Gamification

A service, not a learning module (`lib/gamification/`): XP, levels, daily streaks,
achievements and a per-course leaderboard, all driven by learning events.

- **Only students earn XP.** Teachers and admins never do and are never listed — a
  teacher checking their own deck is not a learner.
- `XpEvent` is an append-only ledger with a unique `(user, type, refId)`, so a replayed
  save, a reload or a double click never pays twice. Totals, levels and streaks are
  computed from it on read and cannot drift. Daily caps per event type
  (`lib/gamification/rules.ts`) keep points following learning, not clicking.
  Reviewing a card pays the same whether you knew it or not.
- Days end at local midnight in `Europe/Bratislava` (`NEXT_PUBLIC_APP_TIME_ZONE`,
  build-time) for streaks, caps and "this week".
- **Leaderboard privacy:** students see classmates only under per-course pseudonyms
  ("Swift Fox"), never real names — consistent with the course page, which shows
  students only a head-count. Students can hide themselves; teachers can switch the
  board off for the course and see real names.
- XP, level and streak sit in the header for students; level progress and
  achievements are on the dashboard; rewards pop up as a toast in any module.
- **Achievements cover every module** and come in tiers, so there is always a next
  one: *First steps*, flashcards (*Deck master*, *Card sharp*, *Deck collector*),
  quiz (*Quiz ace*, *Quiz champion*, *Quiz marathon*), ask (*Curious mind*,
  *Deep thinker*), explainer (*Bookworm*, *Page turner*), streaks (*On a roll*,
  *Week warrior*, *Unstoppable*) and levels (*Rising star*, *Shooting star*).
  They are rule objects in `lib/gamification/achievements.ts`, checked against the
  XP ledger — adding one needs no migration.
- New modules earn XP without editing gamification: unknown event types get a small
  default.

## Verification

From `code/`:

```bash
npm test
```

```bash
npm run typecheck
```

```bash
MOCK_AI=1 npx tsx scripts/e2e-check.ts
```

**Settings saved on the Administration page take precedence over `MOCK_AI`.** If an
admin has stored a provider key and left mock mode off, `MOCK_AI=1` does not force
offline fixtures, and the e2e check below would make real, billable calls (and its
exact-count assertions are written for the deterministic mock). Tick *Mock mode* on
the admin page, or remove the stored key, before running it.

The e2e check needs a seeded database and exercises ingest, idempotent
re-ingest, embedding presence, vector search, module generation for every
registered module, regeneration versioning, and progress validation.

To check that a revoked account really loses access, sign in, delete the user
(`docker compose exec db psql -U postgres -d nazov_random -c 'DELETE FROM
"User" WHERE email=...'`) and reload: the session must redirect to `/sign-in`,
not render the dashboard.

## Known gaps

- **No per-user cost limit on generation.** Any enrolled student can create modules and
  regenerate their own, and each is a paid AI call. A `GENERATING` lock stops two
  parallel runs of the *same* module, but nothing caps how many modules a student makes.
  Add a quota before opening this to a real class.
- **Generation runs inside the request.** A classroom generating at once means many
  long-lived server actions against one process and one provider key.

- **Ingestion runs inline.** A large file can exceed a serverless request
  timeout. `runIngest(sourceFileId)` is a plain async function, so moving it
  behind a queue is a change at the call site only.
- **No PDF parser.** `lib/ingest/parsers/` takes `.docx`, `.txt`, `.md`;
  adding `.pdf` is one file plus one line in `parsers/index.ts`.
- **S3 storage driver is a stub** — `lib/storage/index.ts` throws for
  `STORAGE_DRIVER=s3`.
- **No teacher progress dashboard.** Per-learner progress is stored and counted
  on the course page, but there is no breakdown view. (Student *questions* do have
  one: *Course → Questions*.)
- **Ask in mock mode** answers with a placeholder plus the closest passage, and mock
  embeddings rank passages at random, so sources and "where students get stuck"
  topics only become meaningful with a real API key.
- **Gamification caps are per event type and day, not exact under concurrency**: two
  simultaneous saves can each see the same "earned today" total and overshoot a cap by
  one event. Idempotency (never paying twice for the same thing) is exact — it is a
  unique index.
- `npm audit` flags a ReDoS advisory in `effect`, a transitive dependency of the
  **Prisma CLI** (dev-only, not in the runtime bundle).
- The `migrate`/`seed` image carries the full `node_modules` (~1.1 GB) because
  the Prisma CLI and `tsx` have real dependency trees. Only the runtime image
  (~400 MB, standalone output) is what gets deployed and scaled.
- `AUTH_SECRET` defaults to a throwaway value in compose. Set a real one
  (`openssl rand -base64 32`) for anything beyond a local demo.
