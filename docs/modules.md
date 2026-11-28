# Module Outlines: AI Learning Platform

Companion to the Project Plan. All modules implement the `LearningModule` contract (`key`, `configSchema`, `payloadSchema`, `progressSchema`, `generate`, `Renderer`, `summarizeProgress`). Modules only get the knowledge API and the AI connector. They cannot touch the DB directly.

## 1. Overview

| Module key | What it does | Mind map item | Priority |
| --- | --- | --- | --- |
| `flashcards` | Flip-card decks with spaced repetition | kartičky | Phase 6 (first) |
| `quiz` | Test prep quizzes by week, lecture or topic | príprava na test | Phase 6 (contract test) |
| `explainer` | Detailed, layered explanations of concepts | detailné vysvetlenie | Next |
| `summary` | Lecture processing into a structured summary and key points | spracovanie lekcií | Next |
| `ask` | Follow-up questions answered from the materials, with "ask the teacher" | doplnkové otázky | Later |
| `weakspots` | Targeted practice on the topics a student keeps getting wrong | weak spots | Later |
| `tasks` | Teacher-defined specific assignments with submissions | špecifické úlohy | Later |

Not modules (platform services, see section 4): text-to-speech, gamification (XP, streak, achievements, levels, leaderboard), Moodle login, material upload and ingestion.

## 2. Module outlines

### 2.1 `flashcards` (first module, already specified)

- **Purpose:** quick memorisation of concepts and definitions.
- **Config:** `{ count, difficulty, focusConcepts? }`
- **Payload:** `{ cards: { front, back, conceptId?, sourceChunkIds }[] }`
- **Progress:** `{ seen, known, unknown, lastIndex }`, plus per-card due dates for spaced repetition.
- **Generation:** concepts from `getConcepts`, supporting chunks from `searchChunks`, one `structured()` call. Teacher previews and approves before publishing.
- **Renderer:** flip-card deck, known/unknown buttons, "where this came from" link to the source chunk.
- **Events emitted:** `card_reviewed`.

### 2.2 `quiz`

- **Purpose:** test preparation. Doubles as the contract test for the module system.
- **Config:** `{ questionCount, difficulty, types: ("mcq" | "true_false" | "short")[], scope: { documentIds, weeks?, topics? } }`
- **Payload:** `{ questions: { id, type, prompt, options?, correct, explanation, conceptId?, sourceChunkIds }[] }`
- **Progress:** `{ answers: Record<questionId, { answer, correct, timeMs }>, score, completedAt }`
- **Generation:** pick concepts by importance, generate questions with explanations, validate that `correct` is one of the `options`.
- **Renderer:** one question at a time, immediate or end-of-test feedback (config option), result screen with review of wrong answers.
- **Events emitted:** `quiz_submitted` with per-concept correctness (feeds weak spots).

### 2.3 `explainer`

- **Purpose:** detailed explanation of a concept or lecture section, adjustable depth.
- **Config:** `{ conceptIds | documentId, level: "simple" | "standard" | "deep", includeExamples }`
- **Payload:** `{ sections: { conceptId, title, body (markdown), examples[], sourceChunkIds }[] }`
- **Progress:** `{ sectionsRead, lastSection }`
- **Generation:** retrieve chunks per concept, generate an explanation grounded only in those chunks (citations required by schema).
- **Renderer:** readable article with expandable sections and a "listen" button (uses the TTS service).

### 2.4 `summary`

- **Purpose:** processed lecture overview for revision.
- **Config:** `{ documentId, length: "short" | "full", format: "bullets" | "outline" }`
- **Payload:** `{ title, keyPoints[], outline: { heading, points[] }[], glossary: { term, definition }[] }`
- **Progress:** `{ viewed: boolean }`
- **Generation:** reuses `getDocumentOutline` and the extracted summary, so it is cheap.
- **Renderer:** structured page with a glossary side panel and a "listen" button.

### 2.5 `ask`

- **Purpose:** students ask follow-up questions; the AI answers from the course materials; unresolved questions go to the teacher.
- **Config:** `{ documentIds, allowEscalation: boolean }`
- **Payload:** `{ starterQuestions[] }` (the real content is live Q&A, not pre-generated)
- **Progress:** `{ thread: { question, aiAnswer, citations, escalated }[] }`
- **Generation:** each question runs `searchChunks` then `chat()` with citations; if retrieval confidence is low the UI suggests escalating.
- **Renderer:** chat UI with citations and an "ask the teacher" button.
- **Needs a core addition:** a teacher inbox (see section 4), because modules cannot write cross-user data themselves.

### 2.6 `weakspots`

- **Purpose:** show a student's weakest topics and generate practice for them.
- **Config:** `{ courseId, maxTopics, practiceType: "flashcards" | "quiz" }`
- **Payload:** `{ topics: { conceptId, name, mastery }[], practice: <flashcards or quiz payload> }`
- **Progress:** delegated to the practice payload.
- **Generation:** reads mastery from the platform service, then calls the `flashcards` or `quiz` generator for those concepts. Composition, not duplication.
- **Renderer:** ranked topic list with mastery bars and a "practice this" button.
- **Needs a core addition:** `topic_mastery` (see section 4). Per-student, so this module is generated on demand, not by the teacher.

### 2.7 `tasks`

- **Purpose:** specific assignments from the teacher (e.g. "write 5 examples of X").
- **Config:** `{ title, instructions, dueAt, targetGroupId?, rubric? }`
- **Payload:** `{ instructions, rubric, attachments[] }`
- **Progress:** `{ submission, submittedAt, grade?, feedback? }`
- **Generation:** optional AI help to draft instructions and a rubric from a document; submission feedback by the teacher or an AI first pass.
- **Renderer:** instructions, submission box, grade and feedback view. Teacher view lists submissions.
- **Later:** grade passback to Moodle.

## 3. Shared module conventions

- Every generated item carries `sourceChunkIds` so output is auditable.
- Generation is non-destructive (`ModuleContent.generation`), and teachers approve drafts before publishing.
- Every module works with `MOCK_AI=1` fixtures.
- Every module emits progress events in a common shape: `{ userId, moduleInstanceId, type, conceptId?, correct?, at }`.
- Zod schemas live in the module folder, and nothing outside `modules/<key>/` should need editing to add a module.

## 4. Gaps in the current plan that modules depend on

These are platform-level, not modules. Flagging them so the plan can be updated deliberately.

1. **Weeks, lectures and groups.** The mind map divides content by week, lecture and group. The plan has none of these. Suggest adding `week` and `groupId` (nullable) to `SourceFile`/`KnowledgeDocument` and `ModuleInstance`, plus a simple `Group` model.
2. **Progress event bus.** A small in-process event emitter fed by `ModuleProgress` saves. Gamification and weak spots consume it, so modules never need to know about either.
3. **Mastery table.** `TopicMastery (userId, conceptId, score, updatedAt)`, updated from events. Required by `weakspots` and by weighting quizzes.
4. **Teacher inbox.** `Question (userId, courseId, text, aiAnswer, status, teacherAnswer)`. Required by `ask`. Teacher answers can optionally be saved back as knowledge chunks.
5. **Gamification service.** `XpEvent` ledger, `UserStats` (xp, level, streak), achievements, and a course leaderboard (Redis sorted set, or a plain SQL query for the hackathon). Include a leaderboard opt-out.
6. **TTS service in `lib/ai`.** `speak(text, voice)` returning a cached audio file, keyed by a hash of text and voice. Used by `explainer`, `summary` and anything else with a "listen" button.
7. **Moodle login.** The plan uses Credentials-only auth. If Moodle SSO is still wanted, it needs an LTI 1.3 adapter in `lib/auth` and role mapping from Moodle.

## 5. Suggested build order

1. `flashcards`, then `quiz` (already in the plan)
2. Progress event bus and `TopicMastery`
3. `summary` and `explainer` (cheap, reuse existing knowledge data), plus TTS
4. `weakspots`
5. Gamification service
6. `ask` with the teacher inbox
7. `tasks` and Moodle integration

If time is short, `summary`, `explainer` and `weakspots` give the biggest visible return for the least new infrastructure.
