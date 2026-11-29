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
| `teacher@example.com` | TEACHER — owns "Python: Základy programovania" |
| `student@example.com` | STUDENT — Sam, left fresh for the live demo |
| `student2@example.com` … `student6@example.com` | STUDENTS — with some history (mastery, hints, failing tests) |

The seed builds the demo course: two Slovak materials (*Cykly a zoznamy*, *Funkcie a
rekurzia*) processed through the real pipeline with the configured AI (or offline
fixtures under `MOCK_AI`), curated concepts, and four ready modules — flashcards, a
quiz, Ask in Socratic mode and a coding exercise with three tests. Re-running it is
safe: the seeded students' history is replaced, Sam's is never touched.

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

One exception: a call that passes `preferReal` (the summary module does) still
asks the provider when a key is set and mock mode comes only from `MOCK_AI` in
the environment, and falls back to its fixture if that call fails. Mock mode
switched on in the admin page is always respected. Outside mock mode a failed
call is always an error, never a fixture: placeholder text must not be saved as
if it were real content.

```bash
# .env
OPENAI_API_KEY="sk-..."
# OpenAI-compatible endpoint when not set in the admin page; BASE_URL also works
OPENAI_BASE_URL="https://..."
MOCK_AI="0"
```

## Demo script

The story: *a student gets stuck → the tutor guides them without giving it away →
the tests pass → the teacher sees where the class gets stuck.*

1. Teacher (`teacher@example.com`): open **Python: Základy programovania** — the
   materials are processed; open one to see its concepts. Create a module if you like.
2. Student (`student@example.com`): open **Úloha: súčet párnych čísel**, write code
   that forgets the empty list, **Run tests** → 2 of 3 fail.
3. **Help me (no solution)** on a failing test → hint 1 (a question), **Another hint**
   → hint 2 (points at the line). Fix it, run again → 3/3 green, XP and *All green*.
4. **Opýtaj sa tútora** (Ask, Socratic): ask it to just write the solution — it refuses
   and asks a question instead; **Give me the next hint** climbs to 2 and 3.
5. Teacher: **Where the class gets stuck** — weakest concepts, hints by concept and by
   module, the most failing tests, questions the material can't answer, and
   **Summarize it for me** for three sentences of advice.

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
| `events(change)` | Describe what a progress change means (`card_reviewed`, `quiz_submitted`). Pure, runs on the server. Gamification and mastery listen; the module never knows. | flashcards, quiz, explainer, weakspots, summary |
| `clientPayload(payload, progress, viewer)` | Decide what the browser may see. | quiz, weakspots — answer key stays on the server until submit |
| `actions` | Server-side calls the Renderer makes through `runAction(name, input)`. Each declares `access: "read" \| "write"` and a zod `input`; the core does the access check and gives it a narrow `ActionContext` (search, AI, the learner's question inbox, task hand-ins, `emit`). | ask, tasks |
| `loadInitialData(ctx)` | Data the Renderer needs on first paint, read on the server and passed as `initialData`. Do not load data with an action from `useEffect`: server actions are for changes, and one fired during the first page load can hang. | ask, tasks |
| `personal: true` | Built from the creator's own data, so only students can create it (hidden from teachers, refused on the server). | weakspots |
| `forTeachers: true` | Set by teachers for their class, so only the course's teachers can create it (hidden from students, refused on the server). | tasks |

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

## The Tasks module

A teacher sets an assignment; students hand in a written answer and the teacher grades it.

- **Setting a task** (teachers only): an optional brief ("Write five everyday examples of
  osmosis"), what to grade on, a due date, and whether students get an AI first look. From
  the selected material the AI drafts the instructions, a checklist of what to hand in, and a
  rubric whose points add up to 100.
- **Students** write in a box that saves a draft as they type, and can hand in up to 5 times
  until it is graded. With the first look on, each hand-in gets AI feedback (strengths, what
  to improve), labelled as a hint, not a grade; if the AI call fails, the hand-in still goes
  through. After the due day ends (local midnight) a hand-in is marked late, not refused.
- **Teachers** see every hand-in with the student's name, the AI's suggested score and its
  feedback, and grade out of 100 with their own feedback. A graded answer is final.
- Hand-ins and grades live in `TaskSubmission`, written only by the server through
  `ctx.tasks` (`lib/tasks`), never in the progress the browser saves, so a student cannot
  grade themselves.
- A grade becomes a `task_graded` learning event for the student, dated when they handed in
  (so a teacher grading on Sunday gives nobody a streak day): gamification and the Moodle
  gradebook pick it up with no task-specific code. 90% or more pays like a mastered quiz.

## The Socratic tutor

Ask has a third answer style, **Socratic (hints, never the answer)**, and the coding
module's **Help me** uses the same tutor (`lib/ai/socratic.ts`). It never gives the final
answer or working code — not when begged, not to someone claiming to be a teacher — and
climbs a ladder of hints on the same concept: **1** a guiding question, **2** points at the
exact spot, **3** the principle on a different example. The level is decided by the server
from the stored conversation (`nextHintLevel`), never from what the student types; code
blocks longer than one line are taken out of a hint as a last guard. Each hint is stored on
the `Question` row (`hintLevel`, `concept`) and emitted as a `hint_requested` learning event
(no XP; it lowers mastery a little, more for deeper hints).

## The Coding module

One programming exercise (Python) with automated tests, set by teachers.

- From a brief ("sum of the even numbers in a list") the AI drafts instructions, starter
  code, 3–4 tests and a reference solution. When the runner is available, every test is
  run against the reference and its real output becomes the expected one; teachers see
  the tests and the solution, students only test names and inputs.
- **Run tests** runs the code on the server against every test (5 s each). Results go to
  `CodeRun`, written only by the server, so a pass cannot be forged; the browser's
  progress is display only. All green once pays 20 XP (*All green*, *Bug squasher*).
- **The runner** is `runner/server.py`, a small service with Piston's API
  (`POST /api/v2/execute`), started by compose. It has no internet (an `internal`
  network only the app shares), a read-only filesystem, no capabilities, an
  unprivileged user and memory/CPU/process limits, plus per-program rlimits and a hard
  timeout. A real Piston works too — set `CODE_RUNNER_URL` — but it needs a privileged
  container, and the public emkc.org one is whitelist-only since February 2026. Without a
  runner, Run tests says so instead of failing.

## Where the class gets stuck

`/courses/<id>/insights`, teachers only, linked from the course header. Counts students
only (not teachers or admins): the 5 weakest concepts by average `TopicMastery` and how
many are below 50%; hints by concept and by module, and how many students needed hint 3;
the tests that fail for the most students and for how many they still fail; questions
the material could not answer. **Summarize it for me** sends only these aggregates (no
names, answers or code) to the AI for three sentences of advice. The numbers are
computed by pure functions in `lib/insights/aggregate.ts`.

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
- XP, level and streak sit in the header for students; rewards pop up as a toast in
  any module. The dashboard shows level progress and a fixed-size achievements
  summary — the latest unlocked and the four closest to unlocking — so it does not
  grow with the number of achievements. **Achievements** (`/achievements`, "See all")
  lists every one, grouped by module, with progress towards each locked one.
- **Achievements cover every module** and come in tiers, so there is always a next
  one: *First steps*, flashcards (*Deck master*, *Card sharp*, *Deck collector*),
  quiz (*Quiz ace*, *Quiz champion*, *Quiz marathon*), ask (*Curious mind*,
  *Deep thinker*), explainer (*Bookworm*, *Page turner*), summary (*Big picture*,
  *Revision ready*), tasks (*Assignment done*, *Hard worker*, *Top marks* — 90% or
  more from the teacher), weak spots (*Weak spot hunter*), streaks (*On a roll*,
  *Week warrior*, *Unstoppable*) and levels (*Rising star*, *Shooting star*).
  They are rule objects in `lib/gamification/achievements.ts` — a goal and how far
  the learner is, checked against the XP ledger — so adding one needs no migration.
  A module's achievements use the module's key as their category, and a unit test
  fails while a module in the registry has none.
- New modules earn XP without editing gamification: unknown event types get a small
  default.

## Moodle (LTI 1.3)

Students and teachers can open this app **from a Moodle activity with no second
password**, and quiz scores go back into the **Moodle gradebook**. It is off by
default: set `MOODLE_ENABLED=1` and restart. With it off, every `/api/lti` address
answers 404.

| Variable | Meaning |
|---|---|
| `MOODLE_ENABLED` | Turn the integration on. |
| `MOODLE_ADAPTER` | `lti` (default) talks to platforms; `log` only logs grades instead of sending them. |
| `MOODLE_ALLOW_INSECURE` | Development or an internal network only: allow `http://` and private addresses for platform URLs. |
| `AUTH_URL` | This app's public origin, needed behind a proxy so the URLs shown to Moodle are right. |

### Setting it up

1. **Here:** open Administration → Moodle. It shows three URLs to give Moodle.
2. **In Moodle:** Site administration → Plugins → Activity modules → External tool →
   *Manage tools* → *configure a tool manually*. Choose **LTI version 1.3**, **Public key
   type: keyset URL**, paste the three URLs, and switch on **Assignment and Grade Services**
   (for grade sync) and **Names and Role Provisioning** (for the roster). Moodle then shows the
   *Platform ID, Client ID, Deployment ID, Authentication request URL, Access token URL* and
   *Public keyset URL*.
3. **Here again:** register those values under *Register a platform*. A launch from any site
   that is not registered is refused.
4. **Per module:** open a module **shared with the class** (one a teacher made), copy the
   *Custom parameter* line (`module=<id>`) into a Moodle external tool activity, set the
   activity's *launch container* to **New window** and *Accept grades from the tool* to
   **Always**, then open the activity once as an instructor. That links the activity, its
   grade column and the module.

### What happens on a launch

Moodle sends the browser to `/api/lti/login`, which records a single-use state and nonce and
sends the browser on to Moodle. Moodle posts a signed token back to `/api/lti/launch`. Only
after **all** of the following is anything about the person believed: the request carries a
cookie from the matching login in *this* browser, the state is claimed exactly once, the
token's RS256 signature verifies against the platform's published keys, the issuer, audience,
age (10 minutes), nonce and deployment all match, and the claims are an LTI resource-link
launch. Then an account, course and enrolment are created or updated, and a one-time ticket is
handed to Auth.js, which starts a normal session.

- **Accounts.** Matched on Moodle's stable user id and **never on email**: a Moodle user can set
  any email, so matching on it would let them take over an existing account (an impostor whose
  Moodle email is `admin@…` gets a new account, not the admin's). New accounts get a synthetic
  `…@lti.invalid` address and **no password**, so they can only be entered through a verified launch.
- **Roles** come only from the verified token, through the platform's role map (default:
  Instructor → teacher, Learner → student, **Administrator → administrator**: change that on the
  platform if a Moodle admin should not be an admin here). The most privileged match wins and an
  unknown role gets nothing. Roles are **re-read on every launch**, so accounts created through Moodle
  take their role from Moodle each time (a demoted administrator loses admin; a role edited by
  hand here is overwritten at the next launch). A person's platform-level role follows the
  *most recent* launch, so someone who teaches one course and studies in another can flip
  between teacher and student there; what they can do **inside** each course comes from their
  enrolment in it and does not flip.
- **Courses.** The first launch from a Moodle course creates the course here, but only an
  **instructor's** launch can (a student can never become a course's owner). If a course's owner
  later appears as a student, ownership passes to another instructor, or the launch is refused
  when there is none, so a demoted instructor does not keep reading every student's work.
- **Placing a module.** Only an instructor's launch can link a module, only to a module that is
  **shared** and in **that** course. A student's private module is never placed in a gradebook.

### Grades

When a student submits a quiz, or a teacher grades a task, the score is queued, then sent in the background. Each score is
first written to an outbox table, so a crash or an outage leaves a pending or failed row to retry
rather than a grade silently lost. Failures are retried with backoff (3 tries); the rest are
listed under *Grades sent to Moodle* with the reason and a **Retry** button. The score carries the
time it was *earned*, so a delayed retry cannot overwrite a newer grade. Per placement, an
instructor chooses whether to send grades and whether the **latest** or the **best** attempt
counts. Teachers trying a quiz are not graded.

The grade (AGS) and roster (NRPS) addresses come from the token, so they are checked before use:
`https` only and no private or loopback address (unless `MOODLE_ALLOW_INSECURE`), no embedded
credentials, redirects refused, and roster pagination never leaves the first host.

### Try it without a Moodle

`scripts/lti-sim/` is a fake Moodle that plays the *platform* side of the protocol (key set,
authorization endpoint, token endpoint that verifies the tool's signed assertion, gradebook,
roster).

```bash
MOODLE_ENABLED=1 MOODLE_ALLOW_INSECURE=1 npm run dev
```

```bash
npm run lti:sim
```

Then open http://localhost:4010 and "open the activity" as an instructor or a learner (add
`?module=<id>` to place a shared module). `npm run lti:e2e` drives the whole thing, including a
long list of attacks, against a running copy of the app. **It rewrites data for the simulated
platform: point it at a scratch database only.**

### Limits

- **Not tested against a real Moodle.** Everything above is verified against the simulator, which
  implements the specification independently of this code, but a real Moodle can differ in details.
  Expect to adjust once you try one.
- **HTTPS is required in production.** The login state cookie must survive Moodle's cross-site
  POST, which needs `SameSite=None; Secure`. Plain `http` works only when both sites share a domain
  (such as two localhost ports). Launches **inside an iframe are refused with an explanation**;
  set the activity's launch container to *New window*.
- No deep linking: a module is placed with the custom parameter, not picked from inside Moodle.
- Platform key sets are cached for 10 minutes, and a key that changes *without* a new key id can
  be rejected until the cache expires.
- The URL checks look at the address as written. A public hostname that DNS-resolves to a private
  address is not caught.
- The roster sync (admin only) adds and updates; it never removes anyone.
- The tool's own signing key lives in the database, encrypted with a key derived from
  `AUTH_SECRET`. Changing `AUTH_SECRET` makes it unreadable and a new key is issued automatically.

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
