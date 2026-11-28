# Backend Module Architecture: AI Learning Platform

This doc describes the **backend modules** of the modular monolith (one Next.js codebase, one deploy, strictly separated modules). It replaces the earlier idea of "modules" as student-facing activities. Flashcards, quiz and the like are plugins hosted by one backend module (`activities`, section 3.9), not backend modules themselves.

It follows the Project Plan: Next.js App Router, Postgres + Prisma + pgvector, Auth.js credentials, OpenAI behind one connector, local/S3 storage adapter.

## 1. Principles

- **One public entry per module.** Other modules import only from `modules/<name>/index.ts`. Enforce with `dependency-cruiser` or `eslint-plugin-boundaries` in CI.
- **Each module owns its tables.** No cross-module joins or foreign Prisma queries. Reference other modules by ID and ask their public API.
- **Dependencies point one way** (see section 4). No cycles.
- **Talk through events** when the caller doesn't need an answer. Talk through direct calls only when it does.
- **Vendors sit behind interfaces** (OpenAI, storage, LMS, scheduler). Business code never imports an SDK.
- **Next.js stays thin.** Route handlers and server actions only validate input, call a guard, and call a module service.

## 2. Module map

| Module | Responsibility | Owns (tables) |
| --- | --- | --- |
| `platform` | Env, logger, errors, event bus, job runner, DB client | none |
| `identity` | Sign-up/in, sessions, roles, guards | User, Account, Session |
| `courses` | Courses, enrollments, groups, weeks/lectures | Course, Enrollment, Group, Lecture |
| `storage` | File storage adapter (local, S3) | none (files only) |
| `sources` | Input data DB: raw uploaded files | SourceFile |
| `ai` | OpenAI connector: chat, structured, embed, TTS, mock mode | AiCallLog (optional) |
| `ingest` | Parse, chunk, embed, extract pipeline | IngestRun |
| `knowledge` | Knowledge DB and retrieval | KnowledgeDocument, KnowledgeChunk, Concept |
| `activities` | Learning-module registry and runtime | ModuleInstance, ModuleContent, ModuleProgress |
| `mastery` | Topic mastery and weak spots | TopicMastery |
| `teacher-hub` | Tasks, submissions, question inbox, progress dashboard | Task, Submission, Question |
| `gamification` | XP, streaks, levels, achievements, leaderboard | XpEvent, UserStats, Achievement |
| `media` | Text-to-speech and audio caching | AudioAsset |
| `integrations` | Moodle LTI login, grade passback, future LMS | LmsLink |

## 3. Module outlines

### 3.1 `platform`

- **Provides:** Zod-validated `env`, structured logger, typed error classes, an in-process `eventBus` (`emit`, `on`), `runJob(fn)` (plain async now, queue later), Prisma client singleton.
- **Rule:** contains no domain logic. Everything else may depend on it.

### 3.2 `identity`

- **Public API:** `requireUser()`, `requireRole(...roles)`, `getCurrentUser()`, `createUser()`, `setRole()` (admin).
- **Notes:** Auth.js with Credentials provider, JWT session carrying `userId` and `role`. Course-level access checks live in `courses`, not here, because they need enrollments.
- **Emits:** `identity.user_registered`.

### 3.3 `courses`

- **Public API:** `createCourse`, `listCoursesFor(user)`, `enroll`, `unenroll`, `requireCourseAccess(courseId, level)`, `createGroup`, `createLecture(courseId, week, title, groupId?)`.
- **Notes:** this is where week, lecture and group structure lives, so content can be split the way the mind map wants. Other modules store `courseId`, `lectureId` and `groupId` as plain IDs.
- **Emits:** `courses.student_enrolled`.
- **Depends on:** `identity`.

### 3.4 `storage`

- **Interface:** `Storage { put, get, delete, signedUrl }` with `local` and `s3` implementations chosen by env.
- **Rule:** the only module that knows where bytes live.

### 3.5 `sources` (input data DB)

- **Public API:** `uploadSource(courseId, file)`, `getSource(id)`, `listSources(courseId)`, `deleteSource(id)`, `getSourceBytes(id)`.
- **Notes:** SHA-256 checksum dedupe, status `UPLOADED | PARSING | PARSED | FAILED`. Raw files are never modified, so ingestion can always be re-run.
- **Emits:** `sources.file_uploaded`.
- **Depends on:** `courses`, `storage`.

### 3.6 `ai` (OpenAI connector)

- **Public API:** `chat`, `structured(schema)`, `embed(texts)`, `speak(text, voice)`.
- **Interface:** `AiProvider`, so OpenAI can be swapped or mocked. `MOCK_AI=1` returns deterministic fixtures.
- **Cross-cutting:** model constants in one file, retry with backoff on 429/5xx, timeouts, token and cost logging, per-user quota hook.
- **Rule:** the only module allowed to import the OpenAI SDK.

### 3.7 `ingest`

- **Public API:** `runIngest(sourceFileId)`, `rerunIngest(sourceFileId)`, `getIngestStatus(id)`.
- **Pipeline:** fetch (via `sources`) → parse (`docx`, `pdf`, `txt`, `md` parsers behind one `Parser` interface) → normalize → chunk (\~800 tokens, \~100 overlap, never across headings) → embed (via `ai`) → extract title, summary, concepts → write through `knowledge`.
- **Notes:** idempotent. Re-running replaces derived rows in one transaction.
- **Listens to:** `sources.file_uploaded`. **Emits:** `ingest.document_ready`, `ingest.failed`.
- **Depends on:** `sources`, `ai`, `knowledge`.

### 3.8 `knowledge` (knowledge DB)

- **Public API (reads):** `searchChunks({ courseId, query, limit })`, `getConcepts({ documentIds })`, `getDocumentOutline(id)`, `getChunks(ids)`.
- **Public API (writes, used by `ingest` and `teacher-hub`):** `replaceDocument(sourceFileId, derived)`, `addChunk()` for teacher answers saved back as knowledge.
- **Notes:** vector search via raw SQL against the pgvector index. This is the single place to improve retrieval (reranking, hybrid search) later.
- **Depends on:** `ai` (query embedding), `courses` (scoping).

### 3.9 `activities` (host for learning modules)

- **Public API:** `listModuleTypes()`, `createInstance`, `generateContent(instanceId)`, `publishInstance`, `getInstance`, `saveProgress(instanceId, userId, state)`.
- **Contract:** each plugin in `activities/plugins/<key>/` implements `LearningModule` (config, payload and progress Zod schemas, `generate`, `Renderer`). Plugins receive only the `knowledge` and `ai` APIs, never the DB.
- **Plugins:** `flashcards`, `quiz`, then `explainer`, `summary`, `ask`, `weakspots`, `tasks` as needed.
- **Emits:** `activities.progress_saved` with `{ userId, instanceId, type, conceptId?, correct? }`. This is the main event that feeds `mastery` and `gamification`.
- **Depends on:** `courses`, `knowledge`, `ai`.

### 3.10 `mastery`

- **Public API:** `getWeakSpots(userId, courseId)`, `getMastery(userId, conceptIds)`.
- **Notes:** pure event consumer. Updates an exponentially weighted accuracy per student and concept. `activities` plugins (`weakspots`, `quiz`) read it to weight practice toward weak topics.
- **Listens to:** `activities.progress_saved`.

### 3.11 `teacher-hub`

- **Public API:** `createTask`, `submitTask`, `gradeSubmission`, `askQuestion`, `escalateQuestion`, `answerQuestion`, `getCourseProgress(courseId)`.
- **Notes:** the teacher inbox from the mind map. When a teacher answers, it can call `knowledge.addChunk()` so the answer improves future AI replies.
- **Emits:** `teacher.task_submitted`, `teacher.question_answered`.
- **Depends on:** `courses`, `knowledge`, `activities` (for the progress dashboard).

### 3.12 `gamification`

- **Public API:** `getStats(userId)`, `getLeaderboard(courseId, period)`, `setLeaderboardOptOut`.
- **Notes:** pure event consumer writing an append-only `XpEvent` ledger and `UserStats` (XP, streak, last active date in the user's timezone). Level is a pure function of XP. Achievements are rule objects checked on each event. Leaderboard is a SQL query for the hackathon, Redis sorted sets later.
- **Listens to:** `activities.progress_saved`, `teacher.task_submitted`, `courses.student_enrolled`.

### 3.13 `media`

- **Public API:** `getAudioFor(text, voice)`.
- **Notes:** calls `ai.speak`, stores the result through `storage`, keyed by a hash of text and voice so identical text is never synthesized twice. Used by any plugin with a "listen" button.
- **Depends on:** `ai`, `storage`.

### 3.14 `integrations`

- **Interface:** `LmsAdapter { launch, mapRoles, passbackGrade }` with a `moodle` implementation (LTI 1.3).
- **Notes:** optional for the hackathon. Credentials auth works without it. Moodle SSO and grade passback plug in here without changing `identity` or `teacher-hub`.
- **Listens to:** `teacher.task_submitted` (for grade passback).
- **Depends on:** `identity`, `courses`.

## 4. Dependency direction

```
platform  (everyone may use)
   ↓
identity → courses → sources → storage
               ↓
              ai → knowledge ← ingest
               ↓        ↓
            activities ← media
               ↓ (events only below this line)
   mastery   gamification   teacher-hub   integrations
```

Anything below `activities` that reacts to learning activity does so by **listening to events**, so adding a new feature never edits `activities`.

## 5. Event catalog

| Event | Emitted by | Consumed by |
| --- | --- | --- |
| `sources.file_uploaded` | sources | ingest |
| `ingest.document_ready` | ingest | activities (optional auto-generation), teacher-hub (notify) |
| `ingest.failed` | ingest | teacher-hub (notify) |
| `courses.student_enrolled` | courses | gamification |
| `activities.progress_saved` | activities | mastery, gamification |
| `teacher.task_submitted` | teacher-hub | gamification, integrations |
| `teacher.question_answered` | teacher-hub | knowledge (store as chunk) |

The hackathon version is a typed in-process bus. If a module is extracted later, only the bus transport changes (Redis streams, queue), not module code.

## 6. Folder structure

```
src/
  app/                  # routes, pages, server actions (thin)
  modules/
    platform/
    identity/
    courses/
    storage/
    sources/
    ai/
    ingest/
    knowledge/
    activities/
      plugins/flashcards/   quiz/   ...
    mastery/
    teacher-hub/
    gamification/
    media/
    integrations/
  # each module contains:
  #   index.ts      public API (only importable file)
  #   service.ts    business logic
  #   repo.ts       DB access, private
  #   events.ts     event types it emits and listens to
  #   schema.ts     Zod schemas
```

This replaces the plan's `lib/` layout one-to-one: `lib/auth` → `identity`, `lib/storage` → `storage`, `lib/ai` → `ai`, `lib/ingest` → `ingest`, `lib/knowledge` → `knowledge`, `lib/modules` + `modules/` → `activities`.

## 7. Build order

Matches the plan's phases, with the new modules slotted in.

1. **Phase 1:** `platform`
2. **Phase 2:** `identity`
3. **Phase 3:** `courses` (including weeks, lectures, groups)
4. **Phase 4:** `storage`, `sources`
5. **Phase 5:** `ai`, `knowledge`, `ingest`
6. **Phase 6:** `activities` with `flashcards`, then `quiz`; `mastery` and `gamification` can follow once `activities.progress_saved` exists
7. **Later:** `teacher-hub`, `media`, `integrations`

## 8. Extraction path

If one module needs to scale on its own, extract in this order: `ingest` and `ai` first (already job-driven and slow), then `gamification` (event-only). Everything else stays in the monolith until there is a real reason to split.

## 9. Open decisions

- Should `weeks`, `lectures` and `groups` be part of `courses` as drawn here, or a separate `curriculum` module?
- Is the Moodle integration needed for the hackathon, or can `integrations` stay a stub?
- Do we want a real job queue (BullMQ, Inngest) from the start, or keep the plain async function in `platform` until it hurts?
