# Project Plan — AI Learning Platform (hackathon)

## Context

The repo `nazov-random` is currently empty (a README and one initial commit). We are building, from scratch, a Next.js learning platform where:

- **Users** have roles — `STUDENT`, `TEACHER`, `ADMIN` — with different capabilities.
- **Courses** group content and enrolled users.
- An **input data database** stores raw uploaded source material (`.docx`, `.pdf`, `.md`, `.txt`) exactly as submitted, so it can be re-processed later.
- A **knowledge database** stores the AI-processed derivative of those files: cleaned text, structured chunks, embeddings, extracted concepts — the thing everything else reads from.
- An **OpenAI connector** is the single, swappable gateway for all model calls (extraction, embeddings, generation), so no feature talks to the SDK directly.
- **Custom modules** (flashcards first, then quiz, summary, mindmap, …) are self-contained learning activities built on a shared contract, generated from the knowledge DB and registered in-repo.

The outcome: a teacher uploads a `.docx`, the system parses and indexes it, and a student gets AI-generated flashcards (and later other module types) grounded in that material — with progress tracked per student.

Deliberate separation of *input* vs *knowledge* data is the core architectural idea: raw files are immutable truth, the knowledge layer is a rebuildable cache. Re-running ingestion with a better prompt or model must never require re-uploading.

## Decisions (confirmed)

| Area | Choice |
|---|---|
| Framework | Next.js, App Router, TypeScript, Server Actions + Route Handlers |
| DB / ORM | Postgres + Prisma + `pgvector` extension (single database) |
| Auth | Auth.js (NextAuth) with **Credentials provider only** — no OAuth; Prisma adapter; role on the `User` row |
| Modules | In-repo module registry — one folder per module implementing a shared TS contract |
| AI | OpenAI via a single internal connector service |
| Styling | Tailwind + shadcn/ui |
| Storage | Local `./storage` in dev behind a storage adapter; S3-compatible in prod |

---

## Architecture

> The application was subsequently moved into `code/`; every path in this
> section is relative to that directory.

### Layering

```
app/            route groups, pages, server actions   ← thin, no business logic
  (auth)/       sign-in, sign-up
  (app)/        authenticated shell
    courses/    course list, course detail
    modules/    module runtime host
    admin/      user & role management
  api/          route handlers (upload, ingest webhook, module data)
lib/
  auth/         authjs config, role guards, session helpers
  db/           prisma client singleton
  ai/           OpenAI connector (chat, embed, structured output)
  ingest/       parsers (docx/pdf/txt) + chunker + pipeline orchestrator
  knowledge/    retrieval: vector search, concept queries
  storage/      file storage adapter (local | s3)
  modules/      registry, contract types, shared runtime helpers
modules/        one folder per custom module (flashcards, quiz, …)
prisma/         schema.prisma, migrations, seed.ts
```

Rule enforced throughout: **pages and server actions never call OpenAI or parse files directly** — they call `lib/ingest`, `lib/knowledge`, or a module's own functions.

### Data model (prisma/schema.prisma)

Relational core:

- `User` — email, hashedPassword, name, `role: Role` enum (`STUDENT|TEACHER|ADMIN`)
- `Account`/`Session`/`VerificationToken` — Auth.js Prisma adapter tables
- `Course` — title, description, `ownerId` (teacher), visibility
- `Enrollment` — `(userId, courseId)` unique, `role` within course (so a teacher can be a student elsewhere)

Input data database:

- `SourceFile` — `courseId`, `uploaderId`, originalName, mimeType, sizeBytes, `storageKey`, `checksum` (sha256, for dedupe), `status: UPLOADED|PARSING|PARSED|FAILED`, `error?`
- `SourceFileRevision` *(optional, phase 4+)* — keeps the raw bytes immutable if a file is re-uploaded

Knowledge database:

- `KnowledgeDocument` — one per successfully processed `SourceFile`; `title`, `summary`, `language`, `extractedAt`, `pipelineVersion`, `model` (so we know what produced it)
- `KnowledgeChunk` — `documentId`, `ordinal`, `content`, `tokenCount`, `headingPath` (e.g. `["Chapter 2","Photosynthesis"]`), `embedding Unsupported("vector(1536)")` *(now `vector(1024)` for `bge-m3`, and read from the database at runtime — see the README)*
- `Concept` — `documentId`, `name`, `definition`, `importance` — the AI-extracted concept list that module generators use as their primary input
- HNSW/IVFFlat index on `KnowledgeChunk.embedding` via raw SQL in a migration (Prisma cannot express it)

Modules:

- `ModuleInstance` — `courseId`, `moduleType` (string key into the registry), `title`, `config Json`, `sourceDocumentIds String[]`, `createdById`, `status`
- `ModuleContent` — `moduleInstanceId`, `payload Json` — the generated, validated content (e.g. the flashcard array). Versioned by `generation Int` so regeneration is non-destructive.
- `ModuleProgress` — `(moduleInstanceId, userId)` unique, `state Json`, `score?`, `completedAt?`

`Json` payloads are always validated with a Zod schema the module itself owns — the DB is schemaless there, the code is not.

### Auth & roles

- `lib/auth/config.ts` — Auth.js with Credentials provider; bcrypt (or argon2) password hashing; JWT session carrying `userId` + `role`.
- `lib/auth/guards.ts` — `requireUser()`, `requireRole(...roles)`, `requireCourseAccess(courseId, level)`. Every server action and route handler starts with a guard call; no implicit trust of client input.
- Admin-only user/role management UI under `app/(app)/admin`.
- Capability matrix:
  - **Student** — view enrolled courses, run modules, record own progress.
  - **Teacher** — all student rights, plus create/edit own courses, upload source files, trigger ingestion, create module instances, see aggregated student progress for own courses.
  - **Admin** — everything, plus user CRUD, role assignment, global course list, re-run pipelines.

### OpenAI connector (`lib/ai`)

A deliberately small surface so it can be swapped or mocked:

- `chat({ messages, model, temperature })`
- `structured({ messages, schema })` — Zod schema → JSON-schema response format → parsed & validated result
- `embed(texts: string[])` — batched, returns vectors
- Cross-cutting concerns live here, not in callers: model constants in one place, retry with exponential backoff on 429/5xx, timeout, token/cost logging, and a `MOCK_AI=1` mode returning fixtures so the demo never depends on the venue wifi.

### Ingestion pipeline (`lib/ingest`)

`SourceFile` → `KnowledgeDocument` + chunks + concepts:

1. **Fetch** bytes via the storage adapter.
2. **Parse** by mime type — `mammoth` for `.docx` (keeps heading structure), `pdf-parse` for `.pdf`, plain read for `.txt`/`.md`. One `Parser` interface, one file per format, so adding a format is additive.
3. **Normalize** to a heading-aware intermediate structure.
4. **Chunk** — ~800 tokens with ~100 overlap, never splitting across a heading boundary; carry `headingPath` onto each chunk.
5. **Embed** chunks in batches via the connector; write `KnowledgeChunk` rows.
6. **Extract** document title, summary and concept list with one `structured()` call; write `KnowledgeDocument` + `Concept`.
7. **Status transitions** written at every step so the UI can show real progress and failures are debuggable.

Runs as a background job. For the hackathon: a route handler invoked after upload, with status polling from the client — no queue infrastructure. The pipeline is written as a plain async function (`runIngest(sourceFileId)`) so moving it to a real queue later is a one-line change at the call site. Idempotent: re-running deletes prior derived rows for that file inside a transaction and rebuilds them.

### Knowledge retrieval (`lib/knowledge`)

- `searchChunks({ courseId, query, limit })` — embed the query, `ORDER BY embedding <=> $1` raw SQL, scoped to the course's documents.
- `getConcepts({ documentIds })`, `getDocumentOutline(documentId)`.
- Module generators consume *only* this API — they never query Prisma for knowledge rows or call the embedder themselves. This keeps retrieval improvements (reranking, hybrid search) in one place.

### Custom module system (`lib/modules` + `modules/`)

Shared contract — every module exports one object satisfying:

```ts
interface LearningModule<TConfig, TPayload, TProgress> {
  key: string;                      // "flashcards"
  name: string;
  description: string;
  icon: string;
  configSchema: ZodSchema<TConfig>;    // teacher-facing options
  payloadSchema: ZodSchema<TPayload>;  // generated content shape
  progressSchema: ZodSchema<TProgress>;
  generate(ctx: GenerateContext, config: TConfig): Promise<TPayload>;
  Renderer: React.ComponentType<RendererProps<TPayload, TProgress>>;
  summarizeProgress?(p: TProgress): { label: string; percent: number };
}
```

`GenerateContext` hands the module the knowledge API, the AI connector and the selected document ids — nothing else. A module cannot reach the database directly; that boundary is what makes modules safe to add fast.

- `lib/modules/registry.ts` — explicit array of imported modules (explicit beats magic file globbing: type-safe and tree-shakeable), with `getModule(key)` and `listModules()`.
- `app/(app)/modules/[instanceId]/page.tsx` — generic host: loads instance + content + the user's progress, looks up the module, renders its `Renderer`. Progress saves go through one shared server action validated against `progressSchema`.
- Teacher flow: pick module type → registry-driven config form (generated from `configSchema`) → pick source documents → generate → preview → publish.
- **First module: `modules/flashcards`** — config `{ count, difficulty, focusConcepts? }`; payload `{ cards: { front, back, conceptId?, sourceChunkIds }[] }`; renderer is a flip-card deck with known/unknown tracking and a simple spaced-repetition ordering; progress `{ seen, known, unknown, lastIndex }`.
- Each generated card carries `sourceChunkIds` so the UI can show "where this came from" — cheap to add, and it makes the AI output auditable rather than opaque.
- A second module (`quiz`) is added in phase 6 purely to prove the contract holds without touching core code. If adding it requires editing anything under `lib/` or `app/`, the abstraction is wrong and gets fixed then.

---

## Phases

Each phase ends in something demoable. Stop wherever time runs out.

**Phase 1 — Foundations**
Next.js + TypeScript + Tailwind + shadcn/ui init. Prisma with Postgres, `pgvector` enabled. `lib/db`, env validation with Zod (`lib/env.ts`), ESLint/Prettier, basic app shell and nav. Docker-compose for local Postgres with the vector extension.
*Done when:* app boots, migrates, connects.

**Phase 2 — Auth & roles**
Auth.js credentials provider, sign-up/sign-in pages, password hashing, `Role` enum, guards, admin user-management page, seed script with one user per role.
*Done when:* all three roles can sign in and each sees a correctly restricted nav.

**Phase 3 — Courses**
Course CRUD (teacher-owned), enrollment management, course detail page, student course list.
*Done when:* a teacher creates a course, enrolls a student, the student sees it.

**Phase 4 — Input data database**
Storage adapter, upload UI with drag-drop, `SourceFile` records, checksum dedupe, file list with status, download, delete. No AI yet.
*Done when:* a `.docx` is uploaded, listed, and downloadable from the course page.

**Phase 5 — AI connector + knowledge database**
`lib/ai` connector with retry/mock mode. Full ingestion pipeline. Knowledge viewer page showing document outline, chunks and extracted concepts. Re-run-ingest action for teachers/admins.
*Done when:* uploading a `.docx` produces a `KnowledgeDocument` with chunks, embeddings and concepts, and vector search returns sensible hits.

**Phase 6 — Module system + flashcards**
Module contract, registry, generic host page, progress persistence, flashcards module end to end, teacher generation flow. Then add `quiz` as the contract test.
*Done when:* a teacher generates flashcards from an uploaded document and a student completes a deck with progress saved and resumable.

**Phase 7 — Polish**
Teacher progress dashboard, loading/error/empty states, mobile layout, seed demo data, README with setup + demo script.

---

## Key files to create

| Path | Purpose |
|---|---|
| `prisma/schema.prisma` | Entire data model described above |
| `prisma/migrations/*_pgvector/migration.sql` | `CREATE EXTENSION vector` + vector index (raw SQL) |
| `prisma/seed.ts` | Demo users per role, a course, a sample document |
| `lib/env.ts` | Zod-validated env (`DATABASE_URL`, `OPENAI_API_KEY`, `AUTH_SECRET`, `STORAGE_*`, `MOCK_AI`) |
| `lib/auth/config.ts`, `lib/auth/guards.ts` | Auth.js setup; `requireUser`/`requireRole`/`requireCourseAccess` |
| `lib/ai/client.ts`, `lib/ai/models.ts`, `lib/ai/mock.ts` | OpenAI connector |
| `lib/ingest/parsers/{docx,pdf,text}.ts`, `lib/ingest/chunker.ts`, `lib/ingest/pipeline.ts` | Ingestion |
| `lib/knowledge/search.ts`, `lib/knowledge/concepts.ts` | Retrieval API |
| `lib/storage/{index,local,s3}.ts` | Storage adapter |
| `lib/modules/{types,registry,runtime}.ts` | Module contract & registry |
| `modules/flashcards/{module.ts,generate.ts,Renderer.tsx,schema.ts}` | First module |
| `app/(app)/courses/[id]/page.tsx` | Course hub: files, knowledge, modules |
| `app/(app)/modules/[instanceId]/page.tsx` | Generic module host |
| `app/api/sources/upload/route.ts`, `app/api/sources/[id]/ingest/route.ts` | Upload & ingest handlers |

## Dependencies

`next`, `react`, `typescript`, `tailwindcss`, `@prisma/client` + `prisma`, `next-auth` (Auth.js v5) + `@auth/prisma-adapter`, `bcryptjs`, `openai`, `zod`, `mammoth`, `pdf-parse`, `date-fns`, shadcn/ui primitives (`@radix-ui/*`, `class-variance-authority`, `tailwind-merge`, `lucide-react`). Dev: `tsx` for the seed, `vitest` for unit tests on the chunker and module schemas.

## Verification

- **Phase gates:** `npm run build` and `npx prisma migrate dev` clean at every phase.
- **Auth:** sign in as each seeded role; confirm a student hitting `/admin` and a teacher editing another teacher's course both get denied — test the guard, not just the hidden nav link.
- **Ingestion:** upload a multi-heading `.docx`; assert `SourceFile.status = PARSED`, chunk count > 1, every chunk has a non-null embedding, and `headingPath` reflects the document structure. Re-run ingest and confirm no duplicate chunks.
- **Retrieval:** unit test `searchChunks` with a query whose answer sits in one known chunk; assert that chunk ranks first.
- **Modules:** generate flashcards with `MOCK_AI=1` (deterministic, offline) and with the real API; validate payload against `payloadSchema` in a test. Complete a deck as a student, reload, confirm progress resumed. Adding the `quiz` module must require zero changes under `lib/` or `app/`.
- **Unit tests:** chunker boundary behaviour (overlap, heading splits), Zod schemas, `requireCourseAccess` matrix.
- **Demo run-through:** seed → sign in as teacher → create course → enroll student → upload `.docx` → watch ingest → generate flashcards → sign in as student → complete deck → teacher sees progress.

## Risks

- **pgvector + Prisma** — vectors need `Unsupported()` and raw SQL for queries and indexes. Settle this in phase 1, not phase 5, so it can't surprise us late.
- **Long-running ingest on serverless** — large files can exceed a request timeout. Mitigate by capping upload size for the demo and keeping `runIngest` queue-ready.
- **AI cost/latency/flakiness during the demo** — `MOCK_AI=1` fixtures and caching generated payloads in `ModuleContent` mean the demo never makes a live call it doesn't need to.
- **Scope** — phases 1–6 are the real target; phase 7 is optional. If time is short, cut `pdf-parse` (docx only) and the `quiz` module before cutting anything else.
