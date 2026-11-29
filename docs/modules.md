# Module Outlines: AI Learning Platform

Companion to the Project Plan. Learning modules (2.1 to 2.7) implement the `LearningModule` contract (`key`, `configSchema`, `payloadSchema`, `progressSchema`, `generate`, `Renderer`, `summarizeProgress`). Modules only get the knowledge API and the AI connector. They cannot touch the DB directly.

## 1. Overview

| Module key | What it does | Mind map item | Priority | Name |
| --- | --- | --- | --- | --- |
| `flashcards` | Flip-card decks with spaced repetition | kartičky | Phase 6 (first) | Tami |
| `quiz` | Test prep quizzes by week, lecture or topic | príprava na test | Phase 6 (contract test) | Tami |
| `explainer` | Detailed, layered explanations of concepts | detailné vysvetlenie | Next | Maťo |
| `summary` | Lecture processing into a structured summary and key points | spracovanie lekcií | Next | . |
| `ask` | Follow-up questions answered from the materials, with "ask the teacher" | doplnkové otázky | Later | Peťew |
| `weakspots` | Targeted practice on the topics a student keeps getting wrong | weak spots | Later | Val |
| `tasks` | Teacher-defined specific assignments with submissions | špecifické úlohy | Later | . |
| `coding` | One programming exercise with automated tests and Socratic hints on failing tests *(implemented, `code/modules/coding/`)* | autotestery | Before the demo | . |
| `gamification` | XP, levels, daily streaks, achievements and leaderboard, driven by events from the other modules | leaderboard, daily streak, achievementy, levely | After flashcards and quiz | . |
| `moodle` | Moodle login (LTI 1.3), role and course mapping, grade passback to the Moodle gradebook | moodle login, hodnotenie | Later (optional for the hackathon) | Maťu |

`gamification` and `moodle` are service modules (sections 2.8 and 2.9): they generate no content and react to events from the other modules. Not modules (platform services, see section 4): text-to-speech, material upload and ingestion.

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

### 2.3 `explainer` *(implemented, `code/modules/explainer/`)*

- **Purpose:** detailed explanation of a concept or lecture section, adjustable depth.
- **Config:** `{ level: "simple" | "standard" | "deep", maxSections, includeExamples, focus? }`. Differs from the first sketch in two ways. There is no `documentId`: the source documents come from the "Generate from" selection on the create form, like every other module. And there is no `conceptIds`: the config form has no multi-select, so concepts are picked by importance, or narrowed by the free-text `focus` (it keeps the concepts the focus, or the passages it retrieves, actually mention).
- **Payload:** `{ sections: { conceptId?, title, body (markdown), examples[], sourceChunkIds (at least one) }[] }`.
- **Progress:** `{ sectionsRead: number[], lastSection }`. `sectionsRead` holds the indexes of sections the learner has opened; it is recorded on a real click, never on page load.
- **Generation:** for each chosen concept, `search` retrieves its passages (falling back to `sample` when chunks have no vectors yet), then one `structured()` call writes all sections. The model cites short labels (`S1`…), which are mapped back to real chunk ids; invented labels are dropped, and a section left with no valid citation falls back to the passages retrieved for its concept. Citation markers the model writes into the body anyway are stripped. Grounding rests on the prompt plus these citations and is **not verified** against the sources.
- **Renderer:** expandable sections with a progress bar, a small safe markdown renderer (no HTML, no links), an examples box, and a **Listen** button using the browser's speech synthesis. There is no TTS service yet (platform gap 6), so Listen reads in the browser's default voice and may not pronounce Slovak well.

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
- **Status: implemented** (`modules/ask`, `lib/questions`, *Course → Questions*). Deviations from the outline:
  - The thread is **not** in client progress: it lives in the `Question` table, written only by the server, so a client cannot forge an AI or teacher answer. The module saves no progress at all.
  - Config is `{ allowEscalation, answerStyle: "short" | "detailed" }`; documents come from the instance as for every module.
  - Answers use `structured()` (answer + cited passages + "is this answerable from the material") rather than `chat()`, so citations are reliable and "not covered" is the model's judgement, not a distance threshold.
  - Needed two generic additions to the module contract — server `actions` and `loadInitialData` — see the README, "Optional hooks".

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
- **Status: implemented** (`code/modules/tasks/`, `code/lib/tasks/`). Deviations from the outline:
  - Config is `{ brief?, criteria?, dueDate?, aiFeedback }`; the title is the module's own. The AI always drafts the instructions, deliverables and a rubric that adds up to 100, guided by the brief. No `targetGroupId` (there are no groups) and no attachments (answers are text).
  - Hand-ins and grades live in a `TaskSubmission` table written only through `ctx.tasks`, not in progress: progress is client-written, so a grade there could be forged. Progress keeps only the draft.
  - An AI first look (feedback plus a suggested score for the teacher) on every hand-in, up to 5 hand-ins until graded. Late hand-ins are marked, not refused.
  - Only teachers can create one (`forTeachers`). Grade passback to Moodle works already: a grade is a `task_graded` learning event, which the Moodle consumer sends.

### 2.8 `gamification` (service module)

- **Purpose:** keep students studying with XP, levels, daily streaks, achievements and a course leaderboard.
- **Type:** service module. It generates no content and has no deck of its own. It listens to the common progress event from every other module (`card_reviewed`, `quiz_submitted`, `task_submitted`, `summary_viewed`), so adding a new learning module never requires editing it.
- **Config (per course):** `{ xpRules: Record<eventType, number>, dailyXpCap, streakTimezone, leaderboardEnabled, leaderboardPeriod: "week" | "all", anonymousByDefault, enabledAchievements[] }`
- **Data:**
  - `XpEvent` (userId, courseId, type, amount, refId, createdAt), an append-only ledger.
  - `UserStats` (userId, xp, level, currentStreak, longestStreak, lastActiveDate, timezone, leaderboardOptOut).
  - `Achievement` (code, name, criteria JSON) and `UserAchievement` (userId, code, earnedAt).
- **Rules:**
  - Level is a pure function of XP, e.g. `floor(sqrt(xp / 100))`, so it needs no extra storage.
  - A streak day counts when the student has at least one event on that date in their own timezone.
  - XP is idempotent per `(userId, type, refId)`, so reloading a deck cannot farm points. A daily cap per event type limits abuse.
  - Achievements are rule objects `{ code, event, condition }`, for example `first_deck_completed`, `streak_7`, `quiz_90_percent`.
- **Public API:** `getStats(userId)`, `getLeaderboard(courseId, period)`, `listAchievements(userId)`, `setLeaderboardOptOut(userId, value)`.
- **Renderer / UI:** XP, level and streak widget in the app header, per-course leaderboard page (top N plus the student's own rank), achievement toast on unlock, and a teacher toggle for the leaderboard.
- **Privacy:** opt-out or pseudonym option, because leaderboards can demotivate weaker students and carry GDPR implications.
- **Scale path:** leaderboard as a plain SQL query for the hackathon, Redis sorted sets (`ZINCRBY`, one per course and period) later. Postgres stays the source of truth.
- **Events emitted:** `level_up`, `achievement_unlocked`, `streak_broken`.
- **Phase:** after the progress event bus exists (flashcards and quiz already emit events).
- **Status: implemented** (`lib/gamification`, `lib/events`, header badge, dashboard, *Course → Leaderboard*). Deviations from the outline:
  - Only `XpEvent` stores points. Totals, levels and streaks are **computed from the ledger** on read, so there is no `UserStats` cache to drift; preferences live in `GamificationProfile` (leaderboard opt-out) and `CourseGamification` (teacher switch).
  - Achievements are rule objects **in code**, not a table; `UserAchievement` only records who unlocked what.
  - 16 achievements, tiered and spread over every module — flashcards, quiz, ask, explainer, streaks and levels — so each module has something to earn. Each one is a pure check over `AchievementStats` (ledger counts per event type, total XP, level, longest streak), so a new badge is a single entry in `lib/gamification/achievements.ts`.
  - Only students earn XP — teachers and admins never do and are never ranked.
  - Students see classmates only under **pseudonyms**; real names are for teachers. One app time zone (`Europe/Bratislava`) instead of per-user zones.
  - The progress event bus (section 4.2) exists: modules declare `events(change)`, the core publishes them, consumers are listed in `lib/events/index.ts`. Weak spots can plug in there.

### 2.9 `moodle` (service module) *(implemented, `code/lib/lms/`)*

- **Purpose:** students and teachers log in from Moodle with no extra password, and results flow back to the Moodle gradebook.
- **Type:** service module behind an `LmsAdapter` interface (`launch`, `mapRoles`, `syncRoster`, `passbackGrade`), so Canvas or another LMS can be added later. Credentials login stays as the fallback, and the module is switched on with an env flag (`MOODLE_ENABLED`).
- **Features:**
  1. **LTI 1.3 launch:** Moodle opens the platform, the module validates the signed token, finds or creates the user, and starts a normal Auth.js session.
  2. **Role mapping:** Instructor becomes `TEACHER`, Learner becomes `STUDENT`, Administrator becomes `ADMIN` (configurable `roleMap`).
  3. **Course mapping:** the first launch from a Moodle course creates or links a `Course`, and enrolls the user.
  4. **Grade passback (LTI AGS):** a quiz score or a graded task is sent to the Moodle line item linked to that module instance.
  5. **Roster sync (NRPS, optional):** import names and roles for a course.
- **Config (per Moodle platform):** `{ issuer, clientId, deploymentId, authUrl, tokenUrl, jwksUrl, roleMap, gradePassback: boolean }`. Per module instance, the teacher can choose "send grade to Moodle" and which score to send.
- **Data:** `LmsPlatform` (config above), `LmsLink` (moodleUserId, moodleCourseId, userId, courseId, lineItemUrl), and short-lived launch state and nonces.
- **Routes:** `POST /api/lti/login` (OIDC initiation), `POST /api/lti/launch`, `GET /api/lti/jwks`.
- **Public API:** `handleLaunch`, `linkCourse`, `linkModuleInstance(instanceId, lineItemUrl)`, `sendGrade(userId, instanceId, score)`, `syncRoster(courseId)`.
- **Events consumed:** `quiz_submitted`, `task_graded`. **Events emitted:** `moodle.user_linked`, `moodle.grade_sent`, `moodle.grade_failed` (retried with backoff).
- **Security:**
  - Verify the token signature against the platform's JWKS, plus `nonce`, `state`, issuer, audience and deployment id.
  - Take roles only from a verified launch, never from client input.
  - Moodle often loads the tool in an iframe, so session cookies need `SameSite=None; Secure`, or the launch should open in a new window.
- **Risks:** a Moodle admin must register the tool, and LTI debugging is slow. Test against a local Moodle in Docker. Hackathon fallback: a stub adapter that simulates a launch and logs grade passback calls.
- **Phase:** later. Depends on `identity`, `courses` and the grade-producing modules (`quiz`, `tasks`).

**As built, and where it differs from the outline above.** See the README section "Moodle (LTI 1.3)" for setup and limits.

- **Verified against a simulator, not a real Moodle.** `scripts/lti-sim/` plays the platform side of the protocol independently of the app's code, and `npm run lti:e2e` runs 85 checks against it, including attacks. A real Moodle may differ in details.
- **Data model.** One `LmsLink` could not hold three different relationships, so it is split: `LmsPlatform`, `LmsUserLink` (person), `LmsCourseLink` (course, plus the roster URL), `LmsResourceLink` (a module placed on an activity, plus its grade column). `LmsLaunch` holds the single-use state and nonce (hashed), `LmsTicket` the one-time login ticket, `LmsGradeSync` the grade outbox, and `LmsKey` the tool's own signing key.
- **Accounts are matched on the platform's user id, never on email.** A Moodle user can set any email, so matching on it would let them take over an existing account. New accounts get a synthetic address and no password.
- **Grades use the event bus.** Moodle is a consumer of `quiz_submitted` (which carries a 0–100 `score`), registered in `lib/events/index.ts`; `task_graded` is already in its list for when `tasks` exists. `moodle.grade_sent` and `moodle.grade_failed` are log lines plus rows in `LmsGradeSync`, not bus events. Sending goes through an outbox, so a failure is recorded and retryable, and is retried with backoff.
- **Module placement.** The instructor puts `module=<id>` in the Moodle activity's custom parameters; the first instructor launch links it. Only shared modules in the same course can be placed. There is no deep linking.
- **`linkModuleInstance`** takes `(platformId, resourceLinkId, moodleCourseId, moduleInstanceId, lineItemUrl)`, since a placement needs those to be addressed.
- **The "stub adapter" is the `log` adapter** (`MOODLE_ADAPTER=log`): grades are logged instead of sent. It cannot start a launch, deliberately: a launch that skipped verification would be a back door. The simulator exercises the real verification instead.
- **Iframes.** A launch inside a frame is refused with an explanation; the supported mode is *launch container: New window*. `SameSite=None; Secure` (HTTPS) is used for the login-state cookie where available.
- **Roster sync** is an admin action that only adds and updates people; it never removes anyone.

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
5. **Gamification service (now module 2.8).** `XpEvent` ledger, `UserStats` (xp, level, streak), achievements, and a course leaderboard (Redis sorted set, or a plain SQL query for the hackathon). Include a leaderboard opt-out.
6. **TTS service in `lib/ai`.** `speak(text, voice)` returning a cached audio file, keyed by a hash of text and voice. Used by `explainer`, `summary` and anything else with a "listen" button.
7. **Moodle login (now module 2.9).** The plan uses Credentials-only auth. If Moodle SSO is still wanted, it needs an LTI 1.3 adapter in `lib/auth` and role mapping from Moodle.

## 5. Suggested build order

1. `flashcards`, then `quiz` (already in the plan)
2. Progress event bus and `TopicMastery`
3. `summary` and `explainer` (cheap, reuse existing knowledge data), plus TTS
4. `weakspots`
5. Gamification service
6. `ask` with the teacher inbox
7. `tasks` and Moodle integration

If time is short, `summary`, `explainer` and `weakspots` give the biggest visible return for the least new infrastructure.
