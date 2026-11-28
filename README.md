# nazov-random — AI Learning Platform

Next.js learning platform with role-based users, courses, a raw-upload **input
database**, an AI-processed **knowledge database**, a single OpenAI connector,
and pluggable **learning modules** (flashcards, quiz).

The architecture plan lives in [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md).

## Quick start

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run db:up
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

Open http://localhost:3000. Seeded accounts (password `password123`):

| Email | Role |
|---|---|
| `admin@example.com` | ADMIN |
| `teacher@example.com` | TEACHER — owns "Introduction to Biology" |
| `student@example.com` | STUDENT — enrolled |
| `student2@example.com` | STUDENT — enrolled |

Postgres runs in Docker on **port 5433** (so it will not collide with a local
Postgres on 5432). `pgvector` comes with the image.

### AI configuration

Without `OPENAI_API_KEY`, or with `MOCK_AI=1`, every model call is served from
deterministic offline fixtures — the whole app is demoable with no network and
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
4. **Create a module** → Flashcards → *Create & generate*.
5. Sign in as `student@example.com`, open the module, work through the deck.
6. Back as the teacher: the course page shows how many learners started it.

## Architecture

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
tests/                 chunker, parsers, module contract
```

### Two databases, one Postgres

- **Input data** (`SourceFile`) — the bytes exactly as uploaded, immutable truth.
- **Knowledge** (`KnowledgeDocument`, `KnowledgeChunk`, `Concept`) — the AI-derived
  layer: cleaned text, heading-aware chunks, 1536-dim embeddings, extracted
  concepts. Entirely rebuildable.

Re-running ingestion with a better prompt or model never requires re-uploading.
`runIngest` is idempotent: it replaces all derived rows for a file in one
transaction. Each `KnowledgeDocument` records the `pipelineVersion` and `model`
that produced it.

### Authorization

Role lives on the `User` row and travels in the JWT. Course access is separate
and checked per course by `requireCourseAccess(courseId, "view" | "teach")`:

- **admin** — everything
- **course owner** or enrolment with `CourseRole.TEACHER` — teach
- **any enrolment** — view

A `TEACHER` has no rights over another teacher's course. Every server action and
route handler opens with a guard call.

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

## Verification

```bash
npm test
```

```bash
npm run typecheck
```

```bash
MOCK_AI=1 npx tsx scripts/e2e-check.ts
```

The e2e check needs a seeded database and exercises ingest, idempotent
re-ingest, embedding presence, vector search, module generation for every
registered module, regeneration versioning, and progress validation.

## Known gaps

- **Ingestion runs inline.** A large file can exceed a serverless request
  timeout. `runIngest(sourceFileId)` is a plain async function, so moving it
  behind a queue is a change at the call site only.
- **No PDF parser.** `lib/ingest/parsers/` takes `.docx`, `.txt`, `.md`;
  adding `.pdf` is one file plus one line in `parsers/index.ts`.
- **S3 storage driver is a stub** — `lib/storage/index.ts` throws for
  `STORAGE_DRIVER=s3`.
- **No teacher progress dashboard.** Per-learner progress is stored and counted
  on the course page, but there is no breakdown view.
- `npm audit` flags a ReDoS advisory in `effect`, a transitive dependency of the
  **Prisma CLI** (dev-only, not in the runtime bundle).
