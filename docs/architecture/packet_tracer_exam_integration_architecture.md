# Cisco Packet Tracer Exam Integration — Architecture, Phases and Gates

**Status: DOCUMENTATION COMPLETED — IMPLEMENTATION NOT STARTED.**
No application code, schema, migration, dependency, environment file, CI workflow or
deployment configuration was changed to produce this document. It exists so that
Phase 0 can be approved, scoped and executed against a written specification rather
than an assumption.

**Filename note.** The brief suggested
`packet-tracer-exam-integration-architecture.md`. This repository names every file
under `docs/architecture/` in `snake_case` (`system_architecture.md`,
`academic_permission_policy_mvp_proposal.md`, `database_schema.md`), so this file
follows that convention. The content is what the brief asked for.

---

## How to read this document

Every statement about what TOPOS **currently does** carries one of four tags. The
distinction is the point of the document: a plan built on an unverified premise is
worse than no plan.

| Tag | Meaning |
|---|---|
| **VERIFIED** | Read directly out of the repository or an official document. The file and line are given. |
| **OBSERVED** | Demonstrated by existing code, tests, or a recorded execution result. |
| **INFERRED** | An architectural conclusion drawn from VERIFIED evidence. The reasoning is shown. |
| **UNVERIFIED** | Not established. Requires an experiment, a vendor document, or a decision. |

Anything marked UNVERIFIED is a Phase 0 or Phase 1 deliverable, not a design
assumption. **No recommendation in this document is an accepted decision unless
Section 4 says so.**

---

## 1. Executive summary

TOPOS already contains a complete, versioned academic assessment domain: classes,
enrolments, immutable published assessment versions, attempts with a
**server-computed deadline**, typed questions (including CLI-shaped ones), a grading
engine, an appeals workflow, audit and activity logs, and a notification pipeline
(Sections 2 and 3, all VERIFIED).

What it does **not** contain is any notion of a **file artefact belonging to a
student's work**. There is no file, asset or submission table, and the one upload
path that exists accepts **images and videos only** (VERIFIED). A practical
networking examination whose output is a `.pka` file therefore needs a new
capability, not a configuration change.

The Integration adds three things:

1. **A local Exam Agent** on the student's own machine — launched per examination,
   discovers and starts Packet Tracer, opens the assigned `.pka`, reports lifecycle
   events, collects the finished file and uploads it.
2. **A submission and evidence layer** in TOPOS — a new stored artefact, its hash
   and metadata, the Agent's event stream, and teacher review.
3. **The examination lifecycle wiring** between them — attempt creation, a
   short-lived Agent authorization bound to that attempt, server-side deadline
   enforcement, and an ingestion path that cannot be forged by the Agent.

The project is deliberately gated. Packet Tracer's ability to *launch a `.pka` from
the command line*, to *report its own assessment result*, and to *expose CLI history*
are all **UNVERIFIED**, and every one of them is load-bearing. Phase 0 exists to
settle them with evidence before a line of Agent code is written. Manual grading is
the accepted fallback and stays the fallback until Phase 8 proves otherwise.

---

## 2. Project objectives

The integration must let a student:

1. Open TOPOS Student Space.
2. See an assigned practical networking examination.
3. Start it from TOPOS.
4. Have Cisco Packet Tracer launch on their own computer.
5. Have the assigned `.pka` activity open.
6. Complete the exercise.
7. Be timed by TOPOS, not by their machine.
8. Submit their finished work.
9. Have that work and the available evidence reach TOPOS.
10. Have the teacher review the work, the events and the history.

The teacher must manage assessments and review submissions from inside TOPOS.
Students use **their own computers** — this is a BYOD deployment, which is the
single most consequential constraint in the whole design (Section 9).

---

## 3. Existing TOPOS architecture — findings

Everything in this section is repository evidence. It exists to answer one question
before any design: **what can be reused, and what genuinely does not exist?**

### 3.1 Stack and deployment — VERIFIED

| Layer | Evidence |
|---|---|
| Backend | Express 5, ESM (`"type": "module"`) — `backend/package.json` |
| Database | PostgreSQL via **Prisma 7 with a driver adapter** (`@prisma/adapter-pg` + `pg`), singleton at `backend/src/core/config/prisma.js` |
| Cache / queues | Redis (`ioredis`) + BullMQ (`src/queues/`) |
| Auth | **PASETO v4** tokens — there is no JWT in the backend or frontend code inspected — PASETO v4 is the only session-token mechanism found in this repository. This is a claim about what was searched, not about third-party systems or future integrations |
| Frontend | Next.js App Router (16.5.0), React 19, JSX (no TypeScript) |
| Deploy | `docker-compose.prod.yml` services: `postgres`, `redis`, **`migrate`** (one-shot, `Dockerfile.migrate`), `backend`, `frontend`, `nginx`. Named volumes: `pgdata`, `uploads`, `logs`, `next_server_actions_key` |

**INFERRED:** the runtime image carries no Prisma CLI — migrations are a separate
one-shot container. Any new migration for this project follows that path, and the
`uploads` volume is the existing precedent for persisting student files.

### 3.2 Identity, roles and authorization — VERIFIED

- `authenticate`, `requirePermission(permission)` and `authorize(...allowedRoles)`
  are exported from `backend/src/core/middlewares/auth.middleware.js` (lines 21, 160,
  188).
- Four product roles: `SUPERADMIN`, `ADMIN`, `TEACHER`, `USER`. An account may hold
  **several at once** (`schema.prisma:251`), and effective permissions come from the
  role→permission tree.
- Deployment model: **one teacher per deployment** — `DEC-3`, no organization or
  tenant column (`schema.prisma:396`).
- Frontend role gating is server-side in the route layouts
  (`app/<area>/layout.jsx` calls `requireRole`), not a client-side check.

**INFERRED:** the Agent must never carry a student session. It needs its own
credential class, and that class does not exist today.

### 3.3 The academic domain — VERIFIED

Models present in `backend/prisma/schema.prisma`:

```
Assessment  AssessmentVersion  AssessmentVersionClass  Question  QuestionOption
AcceptedAnswer  Attempt  Answer  AnswerSelection  AnswerGrade  AttemptResult
GradeHistory  Appeal  AppealMessage  ClassGroup  AcademicYear  Enrollment
StudentProfile  ImportBatch  ImportRow
```

Enums relevant to this project:

| Enum | Values | Why it matters |
|---|---|---|
| `AssessmentType` | `EXERCISE`, `EXAM` | A practical exam can be an `EXAM`; no new type is strictly required. |
| `AssessmentStatus` | `DRAFT`, `PUBLISHED`, `ARCHIVED` | Existing lifecycle. |
| `QuestionType` | `SINGLE_CHOICE`, `MULTIPLE_CHOICE`, `TRUE_FALSE`, `SHORT_TEXT`, **`POWERSHELL`**, **`LINUX_SHELL`**, **`CISCO_CLI`** | The platform already models CLI-style answers. **This is the strongest reuse candidate in the repository.** |
| `AttemptStatus` | `IN_PROGRESS`, `SUBMITTED`, `GRADED`, `EXPIRED`, `VOID` | Existing attempt lifecycle, including an explicit `EXPIRED`. |
| `GradeSource` | `AUTO`, `TEACHER_OVERRIDE`, `APPEAL_ACCEPTED` | Existing grade provenance — a Packet Tracer-derived grade would need its own source value or none. |
| `ResultsVisibility` | `IMMEDIATE`, `AFTER_CLOSE`, `MANUAL` | Existing publication policy. |

### 3.4 The server-side timer already exists — VERIFIED

This is the most important reuse finding in the document, because Section 5.4 of the
brief asks for something the platform has already built:

- `Attempt.expiresAt` is documented in the schema as *"server-computed:
  `startedAt + durationMinutes`, clamped by `closeAt`"*.
- `AssessmentVersion` carries `durationMinutes`, `openAt`, `closeAt`,
  `maxAttempts`, `resultsVisibility`, `appealWindowDays`, and a `publishedAt` that is
  *"set once, never changed"*.
- `backend/src/modules/academics/domain/attempt-deadline.js:7` enforces
  `now <= expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS`, with
  `DEFAULT_SUBMIT_GRACE_SECONDS = 30` (`:27`).
- `ATTEMPT_SUBMIT_GRACE_SECONDS` is validated in `core/config/index.js:103` and
  exposed as `submitGraceSeconds` at `:211`.

**Two different grace periods appear in this document and must not be conflated.**
Correction applied after review:

| Grace | Value | Governs | Status |
|---|---|---|---|
| **Submission grace** — `ATTEMPT_SUBMIT_GRACE_SECONDS` | **30 s default** (`DEFAULT_SUBMIT_GRACE_SECONDS`) | How long *after* `expiresAt` an **online** submission is still accepted by the existing attempt API (BR-5.9 / BR-5.17). | **VERIFIED — already in production** |
| **Internet-disconnection grace** | **provisional 5 minutes** (A5) | How long an Agent may be **offline** mid-examination before the server treats the connectivity loss as terminal for the offline path. | **PROVISIONAL — needs Q6** |

They answer different questions: one is *"may this submission still be accepted?"*,
the other is *"may this examination continue while unreachable?"*. Adding the second
must **not** silently widen the first: an offline window that also extended the
submission deadline would hand every student the same extra minutes by default.
**Phase 5 must decide whether they compose and state the composition explicitly**
(Q6/Q7).

**INFERRED:** *"the backend is the source of truth for start time, deadline, and
submission eligibility"* is **already true** for online attempts. The integration
must extend that authority to a `.pka` submission rather than invent a second timer.
A local clock is already not trusted — that is an existing property, not new work.

### 3.5 Immutable assessment versions — VERIFIED

`AssessmentVersion` has `versionNumber`, a nullable-unique `draftKey` (the portable
way to express "at most one draft per assessment"), and a `publishedAt` that is never
changed. Editing a published assessment does not mutate it.

**INFERRED:** the brief's requirement — *"use an immutable assessment version for
each attempt so that changing an assessment does not modify an examination already in
progress"* — is **already satisfied** by this model. The integration should reference
`AssessmentVersion`, not introduce a parallel versioning scheme.

### 3.6 File upload and storage — VERIFIED, and the central gap

- `core/middlewares/upload.middleware.js` uses `multer.diskStorage` (`:25`), an
  allowlist, a MIME extension map, **magic-byte validation** (`:42`, `:55`), and
  named size limits (`:95`). The allowlist is
  *"Only images (JPEG, PNG, WEBP, GIF) and videos (MP4, WEBM, OGG)"* (`:86`).
- Avatars are stored at `/uploads/<filename>` (`user.service.js:178`) and persisted
  through the `uploads` docker volume.
- The roster import writes temp files with `mode: 0o600`
  (`import.service.js:319`).

**VERIFIED GAP:** a `.pka` file is neither an image nor a video, so **the existing
upload path rejects it**. There is also **no model** for a stored student artefact —
the only file-bearing tables are `Profile` and `StudentProfile`, and neither stores a
file.

**VERIFIED GAP:** no malware-scanning component was found in the repository.

### 3.7 Audit, activity and notification — VERIFIED

- `AuditLog`: `userId?`, `action`, `ipAddress?`, `userAgent?`, `details Json?`.
- `ActivityLog`: `userId`, `action`, `description`, `metadata Json?`, `ipAddress?`,
  `userAgent?`.
- `Notification` model plus `NotificationService`, a BullMQ notification queue and
  worker (`src/queues/notification.queue.js`, `workers/notification.worker.js`), and
  `EmailService`.
- Email preference handling exists (`core/utils/email-preference.js`), and the
  suspension notice is deliberately exempt from it (a documented owner decision).

**INFERRED:** Agent events must **not** be written to `ActivityLog` directly. That
table is user-facing activity; an Agent event stream is machine evidence with
different retention and ordering needs. `AuditLog.details Json` is the closer
precedent, but a dedicated event table is proposed in Section 8.

### 3.8 API conventions — VERIFIED

- Routes are mounted under `/api/<area>` in `src/index.js` (e.g. `/api/assessments`,
  `/api/attempts`, `/api/imports`, `/api/students`, `/api/notifications`).
- Errors are `AppError` subclasses carrying `statusCode` and a **machine-readable
  `code`** (`core/errors/errors.js:1-15`).
- Validation uses Zod schemas parsed against **the whole request**
  (`{ body, query, params }`) by `validate.middleware.js`. The outer wrapper must be
  `z.object`, not `z.strictObject` — a defect of exactly that shape was found and
  fixed in this repository on 2026-12-06.
- Global CSRF protection applies to mutations; a small set of paths is exempted and
  instead checked against an Origin/Referer allowlist (`src/index.js:145-152`).
- Rate limiting exists in-process and distributed (`distributed-limiter.middleware.js`).

### 3.9 Frontend conventions — VERIFIED

The layering is mandatory: **UI → Actions (`"use server"`) → DAL
(`data-access/<area>/dal.js`, `server-only`) → DTO (`dto.js`, allow-list)**.
Components never `fetch` the backend; mutations go through `useActionState` and a
`<form>`. Every DAL/DTO module carries `import "server-only"`.

**INFERRED:** the Student Space examination UI follows this layering; it does not
talk to the Agent directly, and the Agent does not talk to the browser.

### 3.10 What does **not** exist — the honest gap list

| Capability | Status |
|---|---|
| A stored student file/artefact (any kind) | **Does not exist** — VERIFIED (no model) |
| `.pka` accepted by the upload path | **Does not exist** — VERIFIED (images/videos only) |
| Machine→server authentication (non-human principals) | **Does not exist** — VERIFIED (PASETO session tokens only) |
| Any event-ingestion endpoint for an external agent | **Does not exist** — VERIFIED |
| Malware scanning | **Not found** — VERIFIED absence |
| Packet Tracer launch / result extraction / CLI capture | **UNVERIFIED** — Phase 0 |

---

## 4. Accepted decisions (project constraints)

These come from the brief and are treated as constraints. They are **not** this
document's proposals.

| # | Decision | Consequence |
|---|---|---|
| A1 | Students use **their own computers**; initial targets Windows, macOS, Ubuntu | Compatibility must be *validated*, never assumed. |
| A2 | A separate **local Exam Agent**, installed once and reused, **signed and verified updates**, no Administrator by default | An operational surface outside TOPOS, with its own distribution and support burden. |
| A3 | Protection level is **Controlled Exam — Level A** | Not a kiosk. No claim of prevention; only observation and reporting. |
| A4 | The **backend owns** start time, deadline, remaining time, eligibility, late policy | The local clock is never authoritative. |
| A5 | **Provisional 5-minute internet grace period** | Provisional. Exact policy requires approval (Section 17, Q6). |
| A6 | **Manual grading** is the accepted fallback | Automatic extraction is not claimed until Phase 8 proves it. |

**Explicitly not accepted, and therefore not designed here:** automatic score
extraction as a shipped feature, CLI command capture, forced Packet Tracer closure,
and any anti-cheat guarantee. Sections 10 and 12 treat each as a question.

---

## 5. High-level system architecture

```mermaid
flowchart TB
  subgraph Student["Student's own computer (untrusted)"]
    PT["Cisco Packet Tracer<br/>(network simulation + native activity)"]
    AG["TOPOS Exam Agent<br/>OS-specific adapter"]
    PT <-->|launch, open .pka, observe process| AG
  end

  subgraph TOPOS["TOPOS (trusted)"]
    FE["Next.js Frontend<br/>Student Space / Teacher Space"]
    BE["Express 5 Backend<br/>authorization, attempts, deadline,<br/>ingestion, submissions, grading"]
    DB[(PostgreSQL<br/>Prisma 7)]
    FS[("uploads volume<br/>stored artefacts")]
    RQ["Redis + BullMQ<br/>notifications, jobs"]
    BE --> DB
    BE --> FS
    BE --> RQ
    FE -->|"session (PASETO)"| BE
  end

  AG -->|"short-lived attempt token<br/>HTTPS: events, heartbeat, submission"| BE
  BE -->|"launch instruction + attempt authorization"| AG

  classDef untrusted fill:#2a1f1f,stroke:#b4453a,color:#fff
  class Student,PT,AG untrusted
```

**Trust boundary.** Everything inside *Student* is untrusted. The Agent is a
convenience and an evidence collector, **not** an authority. It cannot decide
identity, ownership, the deadline, submission eligibility, or a grade
(Section 6.5).

### 5.1 A — TOPOS Frontend

**Student Space** (owners: Frontend; enforcement: Backend)

- Assigned practical examinations; instructions from the **published
  `AssessmentVersion`** (VERIFIED that this is immutable).
- Agent availability status — what TOPOS knows, which is only *what the Agent last
  reported* (UNVERIFIED how it is determined: Section 17, Q4).
- Start action; countdown display (display only — the deadline is server-side).
- Packet Tracer launch instructions and feedback.
- Submission status and confirmation; error and reconnection messages.

**Teacher Space**

- Create and manage practical assessments; upload or select a validated `.pka`
  (new capability, Section 7).
- Assign to a class or selected students — **reuses** `AssessmentVersionClass` and
  `Enrollment` (VERIFIED these exist).
- Monitor active attempts; review submissions; review the Agent event timeline.
- Enter or adjust grades where authorized, with comments — **reuses**
  `GradeHistory` and `GradeSource` (VERIFIED).

**INFERRED:** "Agent availability status" cannot be live truth. The honest UI shows
*last seen* and *state as last reported*, never a green "connected" claim it cannot
verify.

**Corrected after review — and this narrows the claim further than the original text
did.** TOPOS cannot know whether the Agent is **installed**; it can only know whether
it has **recently been seen**. So the status is defined as
`last_seen = max(heartbeat received)` and `availability = (now - last_seen) < expiry`,
with the expiry as a configured threshold. "Agent installed" is therefore not a fact
TOPOS holds at all, and the UI must be worded as *last seen at …* rather than
*installed* or *ready*.

### 5.2 B — TOPOS Backend

Existing, reusable: assessment management, immutable versions, eligibility,
attempt lifecycle, server deadline, grade management, audit trail, notifications.

New responsibilities required by this project:

- **Agent registration and authorization** — a new principal type.
- **Short-lived, attempt-bound Agent tokens.**
- **Event ingestion and validation** — ordering, idempotency, forgery resistance.
- **Submission validation** — ownership, attempt, deadline, type, size, integrity.
- **Artefact storage and integrity metadata.**

**Proposed API responsibilities — endpoint naming is PENDING IMPLEMENTATION DESIGN.**
The brief forbids inventing paths, so these are described by responsibility only.
They would live under `/api/` alongside the existing mounts, following the existing
`AppError` + `code` convention, the Zod whole-request validation convention, the CSRF
policy, and rate limiting:

| Responsibility | Notes |
|---|---|
| Agent enrolment / registration | Human-authorised; not self-service. |
| Agent token issuance | Short-lived, bound to one attempt; scope-limited. |
| Event batch ingestion | Idempotent by client event id; ordering-tolerant. |
| Heartbeat | Cheap, rate-limited, carries last-known state. |
| Submission upload | Attempt-bound; validated server-side. |
| Teacher review reads | Authorized to the owning teacher. |

### 5.3 C — Local Exam Agent

Responsibilities are listed in Section 6.3 of the brief. The Agent's own design
(technology, packaging, protocol) is **Phase 1**, deliberately not decided here.

**INFERRED (strong):** the Agent must assume it may be killed at any moment, may be
offline for minutes, and may be running on a machine with a wrong clock. Every
protocol decision follows from those three assumptions.

**Correction applied after review — how does the backend reach the Agent?** The
component diagram shows the backend sending a launch instruction to a machine behind
the student's NAT and firewall. **That is not possible without a defined protocol, and
this document does not claim it is.** A student device has no routable address and no
inbound port may be assumed open, so "backend pushes to Agent" is a shortcut that must
be replaced by one of:

| Option | Shape | Trade-off |
|---|---|---|
| **Agent-initiated polling** | Agent asks on an interval; backend replies with pending instructions | Simplest; latency equal to the poll interval; more requests |
| **Persistent outbound connection** | Agent holds a long-lived outbound connection; backend queues instructions | Lower latency; connection lifecycle and reconnect logic to design |
| **Something else, documented and tested** | — | Must be justified in Phase 1 |

**Phase 1 must choose one and specify it.** Every other statement about Agent
instructions in this document is conditional on that choice, and the wording
"backend sends" should be read as "the backend makes an instruction available, and the
Agent learns of it through the chosen mechanism" until Phase 1 fixes it.

### 5.4 D — Cisco Packet Tracer

Packet Tracer remains responsible for simulation and its native activity features
(the Activity Wizard and whatever assessment information it produces).

**UNVERIFIED — the four load-bearing unknowns:**

| Question | Status |
|---|---|
| Can Packet Tracer be launched with a specific `.pka` from a command line or URL scheme, on each of the three OSes? | UNVERIFIED |
| Where does the student's saved work live, and can it be collected without corruption? | UNVERIFIED |
| Does the `.pka` contain the activity's assessment result, and is it readable by a documented, safe method? | UNVERIFIED |
| Is there any supported API or export for scores, item-level results, or CLI history? | UNVERIFIED |

**The brief's warning is adopted as a design rule:** Packet Tracer is assumed to
expose **no supported public API** until an official document or a Phase 0
experiment proves otherwise. Any extraction mechanism that relies on undocumented
file internals is an UNVERIFIED dependency with a version-fragility risk
(Section 18, R2/R3).

---

## 6. Examination lifecycle

### 6.1 Proposed logical states

The brief suggests `READY → STARTED → RUNNING → SUBMITTING → SUBMITTED → GRADED`.
**INFERRED:** the existing `AttemptStatus` (`IN_PROGRESS`, `SUBMITTED`, `GRADED`,
`EXPIRED`, `VOID`) already covers the *server* half and should be reused rather than
duplicated. The Agent-facing states (`STARTED`, `RUNNING`, `SUBMITTING`) describe the
**Agent session**, not the attempt — they are per-device and can be lost without the
attempt losing its meaning.

**Correction applied after review: `SUBMITTING` is not an attempt state.** The
attempt list above is authoritative and matches the existing `AttemptStatus` enum;
`SUBMITTING` belongs to the **Agent session** machine only. The lifecycle diagram in
Section 16.1 previously showed it as an attempt transition, which contradicted this
section, and has been corrected.

**Also proposed here, and not yet supported by the current domain:** the
`SUBMITTED → IN_PROGRESS` "teacher reopen" transition, and the exact boundary at which
`IN_PROGRESS` becomes `EXPIRED`. Both must be reconciled with the existing business
rules, `GradeHistory` and audit behaviour in Phase 5. A transition drawn on a diagram
is not a transition the domain implements. Until that reconciliation, they are
**PROPOSED**, not existing capability.

**Accepting a late file is not the same as changing the attempt's state.** A teacher
who accepts an artefact after the deadline is recording a grading decision about that
file; it does not require the attempt to leave `EXPIRED`, and doing so would rewrite
what the audit trail says happened. The two are separate and Phase 5 chooses which one
applies (Q7).

So the proposal separates two state machines:

**Attempt (server-owned, extends existing `AttemptStatus`)**

| State | Entered by | Owner | Validations | Persisted | Errors | Recovery | Audit |
|---|---|---|---|---|---|---|---|
| `IN_PROGRESS` | Student start | Backend | Eligibility, enrolment, window, `maxAttempts`, no open attempt | `startedAt`, `expiresAt`, `enrollmentId` | 403 not eligible, 409 already open | Resume on reload | attempt created |
| `SUBMITTED` | Student submit, or deadline finalization | Backend | Ownership, `now <= expiresAt + grace` | `submittedAt`, submission row | 400 late, 409 duplicate | Idempotent re-submit returns the same result | submission recorded |
| `GRADED` | Teacher or engine | Backend | Attempt `SUBMITTED` | `AnswerGrade`, `AttemptResult` | 409 not submitted | Regrade via `GradeHistory` | grade recorded |
| `EXPIRED` | Server clock | Backend | `now > expiresAt + grace` | status | — | Teacher may accept a late artefact manually | deadline enforced |
| `VOID` | Teacher/admin | Backend | Authorized | status | 403 | — | void recorded |

**Agent session (device-owned, disposable)**

`REGISTERED → AUTHORIZED → LAUNCHING → RUNNING → COLLECTING → UPLOADING → ENDED`,
plus terminal `FAILED` and recoverable `DISCONNECTED`. A lost Agent session must never
by itself move the attempt to a failure state.

### 6.2 Transition authority

| Transition | Who may trigger | Component that owns it |
|---|---|---|
| `READY → IN_PROGRESS` | Student (via TOPOS UI) | Backend |
| Agent `AUTHORIZED` | Backend, after attempt creation | Backend |
| `LAUNCHING → RUNNING` | Agent reports; Backend accepts as an **event**, not a decision | Agent reports / Backend records |
| `RUNNING → SUBMITTING` | Student action, or deadline finalization | Backend authorizes; Agent executes |
| `SUBMITTING → SUBMITTED` | Backend, after validation | Backend |
| `SUBMITTED → GRADED` | Teacher, or engine | Backend |
| `→ EXPIRED` | Server clock only | Backend |
| `→ VOID` | Teacher / admin | Backend |

### 6.3 The Agent is never trusted to decide

The Agent must not determine: **student identity, attempt ownership, the examination
deadline, the final grade, or submission authorization.** Every one of those is
resolved server-side from the authenticated attempt. The Agent's messages are
**claims**, recorded as claims.

### 6.4 Immutability

Each attempt references an immutable `AssessmentVersion` (VERIFIED to exist). Editing
an assessment creates a new version; an examination in progress is unaffected.

### 6.5 Event versus decision

A recurring distinction the document applies everywhere:

- **Detected event** — the Agent observed something (a process exit, a socket close).
  Recorded as fact about the *observation*.
- **Suspected problem** — an inference from one or more events, e.g. "Packet Tracer
  exited before the deadline with no submission".
- **Verified violation** — established by server-side evidence, e.g. a submission
  received after the deadline, or two attempts claiming the same token.

**A disconnection, an Agent termination and a Packet Tracer exit are events. None of
them is misconduct** (adopted from the brief).

---

## 7. Examination workflow

**Canonical workflow — owner-confirmed, normative (recorded 2026-12-07).** This is the
flow the project follows. Sections 7.1–7.4 give the detailed treatment; they add detail
and do **not** override this sequence.

1. **Student enters the TP Exam** — TOPOS → Student Space → TP Assessment.
2. **Start Exam.** TOPOS validates identity, attempt and time, and records the start.
3. **Packet Tracer opens.** The student presses a control and Packet Tracer opens with a
   `.pka` carrying the topology, the questions, the instructions and the assessment.
4. **The student does the exam** — routers, switches, VLANs, IP addressing, routing, ACLs
   and similar work. **Packet Tracer assesses the items the teacher configured.**
5. **Time expires.** TOPOS records the end and **refuses submission past the deadline plus
   the grace window** (Option B, below). Whether TOPOS can actually **close** Packet
   Tracer must be verified: that control is **not** guaranteed by a web browser alone.
6. **Submission and grading.** The result, the student's file and the attempt data return
   to TOPOS; the teacher sees the score and the detail.
7. **Teacher review.** The teacher sees the score, the assessment items, the connectivity
   tests, the timestamps, and whatever evidence the student's file provides.

**Governing rule.** If a later brief or instruction conflicts with this workflow, it must
be **flagged, not silently followed**.

**Three points this flow does not by itself settle** — recorded so they are not assumed:

- **Step 3 is executed by the Exam Agent** (A2); pressing the control does not launch
  Packet Tracer on its own. The launch mechanism is exactly what **T4** must prove
  (D9 Option A).
- **Step 5 is resolved as Option B** — submission is refused past `expiresAt` plus the
  grace window, with the three states recorded below. The **5-minute internet grace (A5)**
  is a separate policy and stays **PROVISIONAL** until **Q6**.
- **Step 6's "the result returns" assumes score extraction**, which is **T10 — UNVERIFIED
  and non-blocking**. If extraction is not proven, the score comes from **manual grading
  (A6)**, not from the student's file.

### 7.1 Before the examination

1. Teacher creates a practical assessment — reuses `Assessment` (`AssessmentType.EXAM`,
   VERIFIED enum).
2. Teacher uploads or selects a validated `.pka` — **new capability**; the current
   upload path permits images and videos only (VERIFIED).
3. Teacher defines instructions and duration — reuses `AssessmentVersion.instructions`
   and `.durationMinutes` (VERIFIED).
4. Teacher configures availability — reuses `openAt` / `closeAt` (VERIFIED).
5. Teacher assigns to a class or students — reuses `AssessmentVersionClass`
   (VERIFIED).
6. Student opens Student Space.
7. TOPOS verifies eligibility — existing enrolment rules.
8. TOPOS checks whether the Agent is installed/available — **UNVERIFIED mechanism**
   (Section 17, Q4).
9. Student receives launch instructions.

### 7.2 Starting the examination

1. Student clicks Start.
2. Backend validates eligibility (existing rules).
3. Backend creates the attempt — reuses `Attempt` (VERIFIED).
4. Backend records authoritative start and deadline — **already server-computed**
   (VERIFIED).
5. Backend issues a **short-lived Agent token** — new; bound to attempt id, single
   purpose, short TTL.
6. Agent receives the authorized activity information.
7. Agent locates Packet Tracer — OS-specific, UNVERIFIED per OS.
8. Agent opens the `.pka` — **UNVERIFIED per OS**.
9. Agent reports launch success or failure — recorded as an event.
10. TOPOS updates the attempt state.

### 7.3 During the examination

- **Countdown synchronisation** — the server holds the deadline; the UI displays a
  countdown derived from it. A drifting local clock changes only what is displayed.
- **Heartbeats** — cheap, rate-limited, carrying last-known Agent state.
- **Packet Tracer process monitoring** — where the OS supports it; UNVERIFIED per OS.
- **Agent connection state**, **application exit**, **unexpected Agent termination**.
- **Network disconnection / reconnection / event buffering** — events queue locally
  with client-generated ids and a monotonic local sequence.
- **Duplicate handling** — server-side idempotency by client event id.
- **Server-side deadline enforcement** — authoritative, independent of everything
  the Agent reports.

### 7.4 At examination end

1. Backend determines the deadline was reached (server clock).
2. TOPOS refuses any submission past `expiresAt + grace` (**A7, Option B** — see §7.5). The
   internet-disconnection grace (A5) remains **provisional** pending Q6.
3. Agent receives the finalization instruction **when connected** — if it is offline,
   the instruction is delivered on reconnect.
4. Agent attempts to collect the final `.pka`.
5. Agent validates the file locally as far as technically possible.
6. Agent uploads the file securely.
7. Backend validates ownership, attempt, deadline, type, size, integrity.
8. Backend records the submission.
9. TOPOS confirms receipt.
10. Teacher can review.

**Distinguished explicitly, as the brief requires:** server-side deadline
enforcement is **authoritative and certain**; forced Packet Tracer closure from the
server is **neither proven nor approved**, and is not promised. The server can refuse
a late submission; it cannot guarantee the student stopped working.

---

### 7.5 Submission timing — Option B (owner decision, 2026-12-07)

The deadline is the **official end of the exam**; the grace window permits **submission
only**, never more working time. With an 11:00 deadline and the 30-second grace:

| Instant | State | Meaning |
|---|---|---|
| 10:59:50 | `ON_TIME` | received before the official deadline |
| 11:00:20 | `WITHIN_GRACE` | received after the deadline but inside the window — **accepted**, and recorded as late against the official time |
| 11:00:31 | `LATE_REJECTED` | received after the window — **refused** |

**The boundary is inclusive, and this is already the shipped behaviour.**
`backend/src/modules/academics/domain/attempt-deadline.js` accepts while
`now <= expiresAt + grace`, treats `expiresAt + grace + 1 ms` as late, and documents
`DEFAULT_SUBMIT_GRACE_SECONDS = 30`. **The boundary semantics are VERIFIED in that module;
the configured value must be confirmed per deployment** — it is environment-driven
(`ATTEMPT_SUBMIT_GRACE_SECONDS`).

| Field | Source | Status |
|---|---|---|
| `examDeadlineAt` | `Attempt.expiresAt` (server-computed) | **exists** |
| `submissionReceivedAt` | server receipt time | **exists** as `Attempt.submittedAt`, set server-side |
| `submissionAcceptedAt` | the instant TOPOS accepted it | **same instant** as receipt for `ON_TIME` and `WITHIN_GRACE` |
| `submissionStatus` | derived | `ON_TIME` / `WITHIN_GRACE` derivable from `submittedAt` vs `expiresAt` + grace — **no new column needed** |

**The server clock decides, never the student's.** `submittedAt` is written by the server;
a client-supplied time is stored separately and is explicitly untrusted (Section 8.1).

**One gap this policy exposes — a Phase 5 requirement.** `LATE_REJECTED` leaves **no
submission row**, so it is **not derivable** from `submittedAt`. If the teacher is to see
that a student *tried* to submit late, **the rejected attempt itself must be recorded** (an
audit or event entry). Without that, "a late attempt was refused" and "no attempt was
made" are indistinguishable to the teacher.

**Not settled here:**

- **A5 — the 5-minute internet-disconnection grace — stays `PROVISIONAL` until Q6.** It
  governs a different thing (an Agent that is offline mid-exam) and must **not** be folded
  into this window.
- An **untimed attempt** (`expiresAt` null, BR-5.2) has no deadline and no grace; the
  three-state table does not describe it.

## 8. Logical data model proposal

**No Prisma model, migration or schema change is made by this document.** Names here
are illustrative; the brief says so and this document agrees. Every entity is
evaluated against the existing model list first.

| Proposed entity | Purpose | New or reusable |
|---|---|---|
| `TpAssessment` | A practical examination container | **Reuse `Assessment`** — do not duplicate |
| `TpAssessmentVersion` | Immutable version + duration + window + `.pka` reference | **Reuse `AssessmentVersion`**; add a `.pka` reference, which is new |
| `TpExamAttempt` | The student's attempt | **Reuse `Attempt`**; it already has the server deadline |
| `TpAgentInstallation` | A registered Agent on a student's device | **New** |
| `TpAgentEvent` | The event stream | **New** |
| `TpSubmission` | The stored artefact + integrity metadata | **New** — no file model exists (VERIFIED) |
| `TpGrade` | The attempt's grade | **Reuse `AttemptResult`** |
| `TpGradeItem` | Per-item grade | **Reuse `AnswerGrade`** |
| `TpAuditEvent` | Audit trail | **Reuse `AuditLog`**; possibly a dedicated event table |

**INFERRED — the honest reading:** five of the nine suggested entities already exist
under other names. The genuinely new set is small: **an Agent registration, an event
stream, and a submission artefact**. That is a materially smaller change than the
brief's entity list implies, and it is worth saying so before Phase 5 is scoped.

**Correction applied after review: "three new entities" is an INFERRED initial
estimate, not a finding.** Reusing `Assessment`, `AssessmentVersion`, `Attempt`,
`AttemptResult` and `AnswerGrade` does not by itself mean the integration needs no
other model change. Before that estimate is treated as a decision, Phase 5 must answer
at least:

- How `Attempt` relates to `Answer` and `AttemptResult`, and whether a practical
  attempt carrying **no typed answers at all** fits that shape — that is the case this
  project creates.
- Whether a `.pka` reference can be attached to a **published** `AssessmentVersion`
  without violating the immutability this document depends on.
- Whether `AuditLog` should record human actions only, and what a machine event stream
  must retain that `AuditLog` cannot express (ordering, idempotency, device scope,
  volume).
- Whether `GradeSource` can represent a **manual Packet Tracer review** without a new
  enum value — and if it cannot, that is a schema change with its own approval.
- Whether the storage layer can keep submitted `.pka` files out of public access and
  free of direct-URL exposure, given the existing `uploads` volume is served for
  avatars.

### 8.1 Cross-cutting requirements for the new entities

- **Assessment version immutability** — already provided (VERIFIED). A new `.pka`
  reference must not be mutable on a published version.
- **Student-to-attempt ownership** — already modelled through `StudentProfile` and
  the stored `enrollmentId`, *"so the enrollment that authorized this attempt stays
  auditable forever"* (schema comment, VERIFIED).
- **Attempt-to-submission** — one submission per attempt, or an explicit,
  auditable supersede chain. A silent overwrite is not acceptable.
- **Agent-to-attempt authorization** — the token must name the attempt, and the
  server must re-derive the attempt from the token rather than trusting a body field.
- **Event ordering and idempotency** — each event carries a client-generated id and a
  local sequence number; the server deduplicates on id. Because a student's clock is
  untrusted, the server records **its own receipt time** as authoritative and stores
  the client's claimed time as a separate, explicitly-untrusted field.

  **Correction applied after review — what a local sequence does not prove.** The
  sequence is generated by the Agent on the student's machine, so it establishes
  *relative order among events the Agent chose to send*. It does **not** prove the
  events are complete, that none were dropped, or that they arrived in the order they
  occurred in real time. A gap in the sequence is therefore **evidence of a gap, not
  proof of tampering**, and a continuous sequence is **not** proof that nothing
  happened. The server treats a gap as a question for the teacher, never as a
  conclusion about the student.
- **File hash and integrity** — size and a cryptographic hash computed by the Agent
  and **recomputed server-side**; a mismatch is a rejection, not a warning.

  **What a hash does and does not prove — correction applied after review.** A hash
  comparison proves **transfer integrity**: the bytes the server stored are the bytes
  the Agent sent. It does **not** prove **file identity** (that this is the file the
  teacher distributed, rather than a different or edited `.pka`), and it does **not**
  prove **authenticity of the student's work**. The Agent computes the hash on a
  machine the student controls, so it cannot attest to anything that happened before
  it was computed. It detects corruption in transit and a server-side mismatch;
  anything stronger needs evidence this design does not have.
- **Grade provenance** — reuses `GradeSource`. If a Packet Tracer result ever informs
  a grade, it needs its own source value and must be distinguishable from a teacher's.
- **Audit history** — reuses `AuditLog` for human actions.

### 8.2 Retention

**UNVERIFIED — policy decision required.** The existing `AttemptResult` keeps results
*"readable by their students forever"* (BR-7.8). Whether a stored `.pka` follows the
same rule is a decision, not a deduction: a network topology may embed names,
addresses, or credentials typed during the exercise.

---

## 9. Security architecture and threat model

### 9.1 The honest limit, stated first

The brief forbids marketing Level A as cheat-proof, and the evidence supports that.
On a personal computer the student is the administrator of the environment the Agent
runs in. Therefore:

- TOPOS **cannot** prevent other applications being opened.
- TOPOS **cannot** completely prevent cheating.
- TOPOS **cannot** guarantee Packet Tracer cannot be closed.
- TOPOS **cannot** prevent OS-level tampering.
- TOPOS **cannot** guarantee every student action is captured.

What the design *does* provide is: authoritative timing, an unforgeable
submission path, an evidence trail, and detection of specific, checkable conditions.
That is a meaningful but limited guarantee, and the UI must say so.

### 9.2 Identity and authorization

| Asset | Control |
|---|---|
| Student identity | Existing TOPOS authentication (PASETO v4). The Agent never asserts identity. |
| Eligibility | Existing enrolment rules (VERIFIED they exist). |
| Teacher permission | Existing `authorize('TEACHER')` + ownership checks. |
| Assessment ownership | Existing teacher-ownership resolution. |
| Attempt ownership | Derived server-side from the session; never from a request body. |
| Agent registration | Human-authorised enrolment of a **device**, not self-service. **Correction after review — two credentials, not one:** a durable, device-scoped **registration** identity (proves this Agent belongs to this deployment; carries no access to any examination) and a separate **attempt-scoped token** (short-lived, issued per attempt, carries no standing authority). P6 means "no standing *exam* credential"; it does not mean the installation is anonymous. Both exist, and they are different things. |
| Agent token | Short-lived, single-attempt, narrow scope, revocable. |
| Token expiry/revocation | Explicit expiry plus server-side revocation on attempt end, void, or suspected replay. |
| Session binding | The token *is* the binding; the server re-derives the attempt from it. |

**INFERRED:** this is the **largest genuinely new security surface** in the project —
a new class of non-human principal. It deserves its own review, not a rider on the
attempt API.

### 9.3 Agent security

- Signed releases; signed updates verified **before** installation (accepted, A2).
- No hardcoded secrets; credentials in OS-appropriate secure storage.
- No permanent broad-access token — the Agent's standing identity is an installation
  registration, not an exam credential.
- Least privilege; no Administrator by default. **Any operation needing elevation
  must be listed and justified** (a Phase 1 deliverable).
- Secure transport; replay protection; event authenticity (signed or
  token-scoped requests).
- Tampering detection **where technically possible** — and an explicit statement of
  where it is not.

### 9.4 Submission security

| Control | Approach |
|---|---|
| File type | `.pka` allowlist by extension plus a content check. **Correction after review: the existing magic-byte approach is a *pattern* worth reusing, not evidence that `.pka` has a documented signature.** No `.pka` magic signature is VERIFIED anywhere in this repository, and Phase 0 must inspect the format safely before any content check is designed. Until then the content check is **UNVERIFIED**. |
| Size limits | Explicit cap; the existing `SIZE_LIMITS` pattern is the precedent. |
| Integrity | Hash computed by the Agent and **recomputed server-side**; size must match. Proves transfer integrity only — see Section 8.1. |
| Malware scanning | **Not present today** (VERIFIED absence). **Phase 5 must choose and state exactly one**, because they are not equivalent: scan synchronously before any teacher may download, **or** accept into a quarantine state no role can download from until scanned. "Store it and scan later" is not a decision — it leaves an unscanned binary reachable in the meantime. |
| Storage isolation | Follow the `uploads` volume precedent; stored artefacts must not be web-served like avatars. |
| Access control | Download authorized per-request; never a public path. |
| Retention/deletion | Policy decision (Section 8.2). |

### 9.5 Backend security

Server-side deadline validation; rate limiting; Zod request validation; idempotency;
audit logging; and specifically:

- **Forged Agent events** — every event is scoped to the token's attempt; a body
  claiming another attempt is rejected.
- **Cross-student access** — the teacher sees only their own assessments; a student
  sees only their own attempt.
- **Replayed submissions** — hash + attempt + deadline checks; a duplicate upload is
  rejected or recorded as a supersede, never silently merged.

### 9.6 Threat model (STRIDE, scoped to this feature)

| Threat | Scenario | Mitigation | Residual |
|---|---|---|---|
| **S**poofing | A forged Agent claims to be another student's | Attempt-bound token; server derives identity | Token theft on a shared machine |
| **T**ampering | Student edits the `.pka` before upload | Server-side hash comparison catches corruption, **not** intent | Cannot distinguish an edit from normal saving |
| **R**epudiation | Student denies submitting | Server record + hash + timestamp | Client clock is untrusted and recorded as such |
| **I**nformation disclosure | Another student's `.pka` or events read | Teacher-ownership + student-ownership scoping | — |
| **D**enial of service | Event flood from a compromised Agent | Rate limiting, batch caps | Existing global limiter is the floor |
| **E**levation of privilege | Agent used to reach non-exam endpoints | Narrow token scope; no session equivalent | — |

---

## 10. Submission and grading evidence

### 10.1 Required submission evidence

Final `.pka` (if collected); size; cryptographic hash; **server receipt timestamp**;
attempt id; student id **from the authenticated attempt**; Agent version; Packet
Tracer version **when reliably detectable**.

### 10.2 Agent event evidence (proposed catalogue)

`agent_registered`, `agent_connected`, `exam_launch_requested`,
`packet_tracer_detected`, `packet_tracer_launched`, `packet_tracer_exited`,
`agent_disconnected`, `agent_reconnected`, `submission_started`, `submission_uploaded`,
`submission_failed`.

Each with a client event id, a local sequence, a client-claimed time (**untrusted**)
and a server receipt time (**authoritative**).

**Adopted from the brief:** process events do **not** prove the student's work or
intent. The document says so wherever the events are described, so that a later
reader does not upgrade an observation into a conclusion.

### 10.3 Packet Tracer assessment results — candidate extraction methods

| Method | Classification | Note |
|---|---|---|
| Read the score out of the `.pka` file | **UNVERIFIED** | Requires a documented format or a Phase 0 inspection; version-fragile either way. |
| Official export mechanism | **UNVERIFIED** | Must be found in Cisco documentation, not assumed. |
| Official API | **UNVERIFIED** | The brief instructs us to assume none exists until proven. |
| Documented report | **UNVERIFIED** | Same. |
| Teacher reads Packet Tracer's own display | **OBSERVED** as a human workflow | The only currently supportable path. |

**The fallback that is definitely available:** the teacher opens the submitted
`.pka` in Packet Tracer, observes the native activity result, and records a grade in
TOPOS with `GradeSource = TEACHER_OVERRIDE` (VERIFIED that this value exists).

### 10.4 CLI command capture

**UNVERIFIED — a separate feasibility question, as the brief requires.** Four things
must all hold before it could be proposed: technical support in the selected Packet
Tracer version; privacy acceptability (Section 11); reliability; and version
compatibility. Note that TOPOS already models `CISCO_CLI` as a **question type**
(VERIFIED) — that is about answers a student *types into TOPOS*, and it says nothing
about capturing commands typed *inside Packet Tracer*.

---

## 11. Failure and recovery matrix

Detection is what TOPOS *can* observe. "Known vs unknown" is recorded because the
distinction is what keeps an incident review honest.

| # | Scenario | Detection | Known / Unknown | Backend | Agent | Student message | Teacher sees | Recovery | Continue? | Manual review? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Agent not installed | Client handshake absent | Known | Refuses start | n/a | Install instructions | Attempt not started | Install | No | No |
| 2 | Agent installed, not running | No register/heartbeat | Known | Refuses or waits | Not started | "Open the Agent" | Attempt not started | Start it | No | No |
| 3 | Packet Tracer not installed | Agent probe | Known | Records event | Reports | Install PT | Event | Install | No | No |
| 4 | PT version unsupported | Agent version check | Known if detectable | Records, may refuse | Reports | Version message | Event | Install supported build | Depends | Yes |
| 5 | PT launch failure | Agent launch result | Known | Records | Reports | Launch failed | Event | Retry | Yes if within window | No |
| 6 | `.pka` missing | Agent file probe | Known | Records | Reports | Contact teacher | Event | Teacher re-issues | Maybe | Yes |
| 7 | `.pka` cannot be opened | Agent open result | Known | Records | Reports | Open failed | Event | Retry / re-issue | Maybe | Yes |
| 8 | Student closes PT | Process exit | **Event, not misconduct** | Records | Reports | Warning | Event | Relaunch if window allows | Yes | Only if no submission |
| 9 | PT crashes | Process exit + signal | Known partly | Records | Reports | Crash notice | Event | Relaunch | Yes | Only if no submission |
| 10 | Agent crashes | Missing heartbeat | Known | Marks session lost | Restart | Reconnect notice | Event | Restart | Yes | No |
| 11 | Agent terminated manually | Heartbeat stop | Known, cause **unknown** | Records | n/a | Reconnect notice | Event | Restart | Yes | Yes if repeated |
| 12 | Internet disconnects | No heartbeat | Known | Buffers expectation | Local buffer | Offline notice | Event | Auto on reconnect | **Yes (provisional A5)** | No |
| 13 | Internet reconnects | Heartbeat resumes | Known | Accepts buffered events | Flushes queue | Back online | Events | Automatic | Yes | No |
| 14 | Grace period expires | Server clock | Known | Per approved policy | Instructed | Deadline notice | Event | Teacher may accept late | Per policy | Yes |
| 15 | Device restarts | Session lost | Known | Attempt survives (server) | Re-register | Resume notice | Event | Resume within window | Yes | No |
| 16 | Submits after deadline | Server clock | Known | Rejects/`EXPIRED` | Reports | Rejected | Event + reason | Teacher override | No | Yes |
| 17 | Upload interrupted | Incomplete transfer | Known | No submission recorded | Retries | Retry notice | Event | Retry | Yes | No |
| 18 | Duplicate submission | Same attempt + hash | Known | Idempotent | — | "Already received" | Record | None needed | — | No |
| 19 | Corrupt `.pka` | Hash/size mismatch | Known | Rejects | Reports | Corrupt notice | Event | Re-collect | Yes | Yes |
| 20 | Insufficient storage | Agent write error | Known | Records | Reports | Storage notice | Event | Free space | Maybe | Yes |
| 21 | Backend unavailable | HTTP failure | Known | n/a | Buffers | Offline notice | — | Retry | **Yes (provisional A5)** | No |
| 22 | Agent token expires | 401 | Known | Refuses | Re-auth | Reconnect notice | Event | Re-issue if attempt live | Yes | No |
| 23 | Event out of order | Sequence gap | Known | Reorders by id/seq | Resends | None | Gap visible | Backfill | Yes | No |
| 24 | Agent submits for another attempt | Token/attempt mismatch | Known | **Rejects + audit** | — | Error | **Security event** | None | No | **Yes** |

**Adopted from the brief:** none of rows 8–13 is misconduct. They are recorded as
events, and the teacher sees them as events.

---

## 12. Privacy and data governance

### 12.1 What the Agent collects

Examination-relevant state only: Agent lifecycle, Packet Tracer process
presence/exit, connection state, and the submission file with its hash.

### 12.2 What it explicitly does **not** collect

- No monitoring of applications other than Packet Tracer — **the default is no, and
  this is a design constraint, not a setting.**
- No screenshots, keystrokes, clipboard, browser history, personal files, or
  general system telemetry.
- No CLI command history unless and until Section 10.4 is proven **and** approved.
- No data from outside the examination window.

**The Agent must not become a general-purpose surveillance tool.** That sentence is a
requirement, and any future proposal to widen collection is a scope change requiring
its own decision.

### 12.3 Storage, access, retention

- Storage restricted to the `uploads`-style volume precedent; not web-served.
- Access: the student's own attempt, the owning teacher, and administrators within
  existing audit rules.
- Retention and deletion: **UNVERIFIED policy decision** (Section 8.2). A minimal
  default would be to keep the artefact as long as the result is readable, then
  delete the file while keeping the hash and metadata — but that is a proposal.
- Audit trail access follows the existing `AuditLog` conventions.

### 12.4 Transparency and consent

Students should be told, in plain language, what the Agent observes and what it does
not. Because it runs on **their own hardware**, this is not a formality. Where a
jurisdiction requires consent, the Agent's installation flow is where it belongs.

---

## 13. Cross-platform architecture

Each OS gets its own adapter. **Nothing here is claimed as working.** Every cell that
is not `VERIFIED` is a Phase 0/2/3/4 test.

**Every `UNKNOWN` cell below must be filled natively.** A Windows observation must never
be copied into a macOS or Ubuntu cell. The full per-test native requirement is in the
Phase 0 section's *Native platform validation* matrix.

| Capability | Windows | macOS | Ubuntu | Evidence | Status | Remaining test |
|---|---|---|---|---|---|---|
| PT installation discovery | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | Locate install on each OS |
| Launch PT with a specific `.pka` | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | **T4** |
| Process monitoring (exists/exit) | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | T13 |
| Detect abnormal exit vs normal close | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | T14 |
| Locate student's saved `.pka` | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | T6 |
| Collect file without corruption | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | T7 |
| Reopen collected file | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | T8 |
| Install without Administrator | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | Phase 2/3/4 |
| Signed distribution | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | Phase 2/3/4 |
| Signed self-update | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | Phase 2/3/4 |
| Secure credential storage | UNKNOWN | UNKNOWN | UNKNOWN | none yet | UNVERIFIED | Phase 2/3/4 |

**Adopted from the brief:** identical capabilities are **not** assumed across
platforms. `UNKNOWN` stays `UNKNOWN` until a test in Phase 0 or later fills it in.

**INFERRED (ASSUMPTION, to be tested):** macOS Gatekeeper/notarisation and Ubuntu
package/permission models are the most likely sources of installation friction; the
brief itself lists "Agent installation friction" as a risk. This is reasoning, not
evidence, and Phase 0/3/4 must confirm or refute it.

---

## 14. Phased implementation roadmap

**No phase starts until the previous gate is satisfied and the owner approves.**
Phase 0 has not started.

**There are ten phases, numbered 0 to 9.** An earlier summary of this document said
"nine"; that was wrong, and Phase 0 is a phase like any other.

**Which failures stop the project, and which do not** — the distinction the dependency
graph exists to make, stated explicitly because it is easy to misread:

- **Launch, or reliable submission collection, failing in Phase 0 (items 4, 6, 7, 17,
  21) stops the path that depends on them.** Without those there is no automated
  submission, and Phases 2–7 have nothing to stand on.
- **Automatic score extraction failing does *not* stop the project.** Manual grading is
  the accepted fallback (A6); extraction only changes what Phase 8 can verify. That is
  the dashed edge in the diagram, and it is deliberately not a blocking one.

```mermaid
flowchart LR
  P0["Phase 0<br/>Feasibility"] --> P1["Phase 1<br/>Agent design"]
  P1 --> P2["Phase 2<br/>Windows MVP"]
  P2 --> P3["Phase 3<br/>macOS"]
  P3 --> P4["Phase 4<br/>Ubuntu"]
  P4 --> P5["Phase 5<br/>Backend"]
  P5 --> P6["Phase 6<br/>Frontend"]
  P6 --> P7["Phase 7<br/>Security & failure"]
  P7 --> P8["Phase 8<br/>Grading validation"]
  P8 --> P9["Phase 9<br/>Pilot & release"]
  P0 -. "may conclude NO-GO<br/>for extraction" .-> P8
```

### Phase 0 — Feasibility and technical validation

**Purpose.** Prove the core workflow is technically possible *before* building an
Agent or touching TOPOS. Also the cheapest place to discover that Packet Tracer
cannot be driven the way the design needs.

**Scope.** **22 tests, numbered T1–T22** (the 15 from the brief plus 7 added after
review), executed against a **recorded** Packet Tracer version and **recorded** OS
builds.

**Prerequisites.** **Q1 and Q2 are settled** and recorded below: version `9.0.1`
(authenticated NetAcad page), build `9.0.1.858` / FileVersion `9.0.1.0858`
(installer-declared), Authenticode **Valid** (Cisco Systems, Inc.), and OS baselines
Windows 11 / macOS 12 or newer / Ubuntu 22.04 or 24.04 LTS, all amd64/x86-64. **The
Windows installer is downloaded and verified.**

**Still outstanding before reproducible three-platform evidence:** **no Packet Tracer
has been installed on any platform**, the **macOS signature and notarization are
unverified**, the **Ubuntu `_gpgorigin` is cryptographically unverified**, and
**cross-platform build metadata is incomplete** — only the Windows installer declares a
build. Phase 0 execution is gated on those, not on the version or the OS baselines.

**Inspected so far:** all three installer packages (read-only). **Not done:** anything
that requires running Packet Tracer.

**No technical launch, compatibility or collection test has been performed yet, on any
platform.**

**Tasks.** Numbered **T1–T22**. The IDs are stable and are used everywhere else in this
document.

| ID | Test | Class |
|---|---|---|
| T1 | Fix the Packet Tracer version | Prerequisite |
| T2 | Fix the OS environments | Prerequisite |
| T3 | Open a real `.pka` | **Hard blocker** |
| T4 | Launch by a documented or experimentally verified mechanism | **Hard blocker** |
| T5 | Determine how the student saves | Design input |
| T6 | Locate the saved file | **Hard blocker** |
| T7 | Collect without corruption | **Hard blocker** |
| T8 | Reopen the collected file | **Hard blocker** |
| T9 | Inspect the file by safe documented methods | Design input |
| T10 | Score extraction | Design input |
| T11 | Item-level extraction | Design input |
| T12 | CLI history availability | **Policy decision** |
| T13 | Process monitoring | Design input |
| T14 | Exit and restart behaviour | Design input |
| T15 | Repeat collection on all three OSes | **Hard blocker — *per platform* only** (see the rollup note) |
| T16 | Save behaviour: overwrite or new file | Design input |
| T17 | Concurrent file access | Design input |
| T18 | Unsaved work at the deadline | **Policy decision** |
| T19 | File identity — **internal file identity only** | Design input |
| T20 | Activity reset / reopen | Design input |
| T21 | Transfer interruption | **Policy decision** |
| T22 | Version compatibility | **Policy decision** |

**Task detail.** (1) fix the PT version; (2) fix the OS environments; (3) open a real
`.pka`; (4) launch it by a documented or experimentally verified mechanism;
(5) determine how the student saves; (6) locate the saved file; (7) collect it
without corruption; (8) reopen it; (9) inspect it by safe documented methods;
(10) test score extraction; (11) test item-level extraction; (12) test CLI history
availability; (13) test process monitoring; (14) test exit/restart behaviour;
(15) repeat collection on all three OSes.

**T16–T22 — tests about the workflow, not just about opening a file.** These matter
more than "the file opens", because each one decides a policy the backend cannot infer
later:

16. **T16 Save behaviour** — does the student save **over** the assigned `.pka`, or does
    Packet Tracer produce a new file? Determines what the Agent must look for.
    **Design input.**
17. **T17 Concurrent file access** — can the Agent collect the file **while Packet
    Tracer still has it open**, without corruption? If not, the design needs an explicit
    "close Packet Tracer" step, which is a *request*, **not something the server can
    enforce** — it is **not** guaranteed enforcement and **not** prevention. **Design
    input: a failed T17 requires an explicit design adaptation and does not stop the
    project.**
18. **T18 Unsaved work at the deadline** — see the *T18* subsection below. **Policy
    decision.**
19. **T19 File identity** — see the *T19* subsection below. **Design input; internal
    file identity only.**
20. **T20 Activity reset / reopen** — does reopening the activity change the result, or
    discard work? Affects recovery after a crash (failure matrix rows 9, 15). **Design
    input.**
21. **T21 Transfer interruption** — can an upload resume, or must the whole file be
    re-sent? Decides the submission protocol and the grace-period budget. **Policy
    decision:** if a full re-send exceeds the provisional grace (A5), the policy must
    change (Q6).
22. **T22 Version compatibility** — see the *T22* subsection below. **Policy decision.**
    Directly feeds risk R13.

**Blocking classification — what may and may not stop the project.** This replaces any
earlier flat reading of these tests as a single priority bucket.

| Class | Tests | Meaning |
|---|---|---|
| **Prerequisite** | T1, T2 | Cannot start without them; neither is a feasibility finding |
| **Hard blocker** | **T3, T4, T6, T7, T8** | Failure prevents the minimum viable **launch → save → locate → collect → reopen** workflow |
| **Hard blocker — *per platform* only** | **T15** | A platform whose native workflow fails cannot be declared supported. **This does not block the project**: Section 13 is a per-platform matrix, and Phase 9 scopes the supported OS versions |
| **Design input** | T5, T9, T10, T11, T13, T14, T16, T17, T19, T20 | Failure requires an explicit design adaptation; the project continues |
| **Policy decision** | T12, T18, T21, T22 | Requires an owner decision before the dependent behaviour can be specified |

**The R2/R3 distinction is preserved and must not be flattened:**

- **R2 — blocking.** Collection that corrupts, misses, or cannot reopen the file stops
  the workflow. R2 is `Blocks? **Yes**` and covers **T6, T7 and T8**.
- **R3 — non-blocking.** Failure to extract scores is **not** blocking, because manual
  grading is the accepted fallback (A6). R3 is `Blocks? No (fallback exists)`.
- **Failure to prove extraction is explicitly not a Phase 0 failure** — see the exit
  gate below.

**Do not classify every former P0 test as a hard blocker.** T17, T18 and T19 were
previously grouped with the blockers and are not blockers: each has a documented
adaptation path — T17 a close-application *request*, T18 an `UNDETECTABLE` outcome plus
a policy choice, T19 external association that is already provided.

**Native platform validation — which test needs which platform.** A Windows
observation must **never** be copied into a macOS or Ubuntu cell as though it were
native evidence.

| Test | Windows | macOS | Ubuntu | Note |
|---|---|---|---|---|
| T3 Open a real `.pka` | Native | **Native — covered by T4 (D9)** | **Native — covered by T4 (D9)** | the native T4 open step satisfies T3; see below |
| T4 Launch | Native | Native | Native | three different launch surfaces |
| T5 How the student saves | Native | Native | Native | default locations differ per OS |
| T6 Locate | Native | Native | Native | search paths differ per OS |
| T7 Collect | Native | Native | Native | Windows sharing violations and POSIX advisory locking are different mechanisms |
| T8 Reopen | Native | Native (to confirm) | Native (to confirm) | the format question is *probably* platform-independent — that is an assumption, not a finding |
| T13 Process monitoring | Native | Native | Native | process-enumeration APIs are OS-specific |
| T14 Exit / restart | Native | Native | Native | prompts and crash handling may differ |
| T16 Save overwrite / new file | Native | Native | Native | `Save` / `Save As` behaviour is per-OS |
| T17 Concurrent access | Native | Native | Native | the test where the OSes differ most |
| T18 Unsaved work | Native | Native | Native | observations A and B are file-level; **C is OS-specific** |
| T19 Internal file identity | **Sufficient** | Not required | Not required | needs one collected file; association is external (Section 8.1) |
| T20 Activity reset / reopen | **Sufficient** | Repeat only if a difference appears | Repeat only if a difference appears | reset is a Packet Tracer feature over the same format |

**T3 — platform coverage, resolved by D9 (Option A).** T3 is a **hard blocker**, so it
needs explicit platform coverage rather than being assumed from the launch result.

- **T3 is satisfied on a platform when that platform's native T4 workflow opens the
  genuine `.pka` test artifact.** No separate T3 execution is required on macOS or Ubuntu.
- **What "genuine" means.** A genuine artifact is one **created and saved by Packet
  Tracer**. A **controlled synthetic `.pka` built by the project team in Packet Tracer
  qualifies**, so T3 does **not** require a teacher-supplied file and the absence of one
  does **not** block Phase 0.
- **T3 coverage is platform-specific.** Windows evidence cannot establish T3 coverage on
  macOS or Ubuntu; every platform claiming support must run its own native T4 workflow.
- **Cross-platform `.pka` compatibility must never be inferred from a Windows-only
  result.**
- **T3 has not been executed.** Its platform results remain `UNKNOWN`.

**T4 — required precondition: a genuine disposable copy.** Before each platform's T4
execution:

1. Obtain the genuine `.pka` test artifact — **teacher-authored, or a controlled synthetic
   artifact created by the project team in Packet Tracer**. A fabricated or otherwise
   invalid file is not a Packet Tracer artifact and is not acceptable.
2. Create a separate **disposable copy**.
3. **Preserve the original unchanged — never open or modify the only original copy.**
4. Record enough evidence to identify **which** disposable copy was used for that
   platform.
5. Run the native T4 workflow against that disposable copy.

Opening the genuine disposable copy as part of T4 **is** the act that satisfies T3 on
that platform.

**If a run uses a fabricated or otherwise invalid file — one Packet Tracer did not create
and save — it does not satisfy T3.** Stop and record the discrepancy. A project-team
synthetic artifact **does** satisfy it.

**Validation boundary.** A synthetic artifact proves only the technical behaviours
exercised with it. It does **not** prove compatibility with every teacher-authored
activity or production assessment design; that depends on **teacher production content**
and remains a later validation dependency. **T4 has not been executed** and its platform
results remain `UNKNOWN`.

**T15 — a rollup deliverable, not an independent execution.**

- **T15 has no test prerequisites of its own** — it carries no `Depends on:` list and
  cannot block another test.
- **T15 is not executed.** It is **computed** from the native per-platform results, and is
  **satisfied only after those results exist** in the Section 13 matrix.
- **Having no `Depends on:` list does not mean T15 is satisfied before the underlying
  results exist.** Those are two different properties: one is about ordering, the other
  about nature.
- **T15 is satisfied when** every required cell of the Section 13 platform matrix carries
  a **native, evidence-backed** result.
- Windows evidence comes from Phase 0 · W; macOS evidence from Phase 0 · M; Ubuntu
  evidence from Phase 0 · U.
- **No test depends on T15.** Making T4–T8 depend on it would be **circular**: running the
  launch → save → locate → collect → reopen chain *natively on each platform* is exactly
  what produces T15's entries.
- **Recording the rollup is kept separate from the test procedures.**

**Phase 0 execution order — the stages the rollup depends on.**

| Stage | Platform | Executes natively |
|---|---|---|
| **Phase 0 · W** | Windows | T1, T2, T3, T4, T5, T6, T7, T8, T9, T13, T14, T16, T17, T18, T19, T20, T21, T22, plus T10–T12 (policy-dependent, optional) |
| **Phase 0 · M** | macOS (native) | **T4, T5, T6, T7, T8, T13, T14, T16, T17, T18, T20** — T4 satisfies **T3** here under **D9**, using a genuine disposable copy |
| **Phase 0 · U** | Ubuntu (native) | **the same set as Phase 0 · M**, including its own T3 coverage through its own native T4 |
| **Phase 0 · R** | — | **T15 is recorded here**, from the results above. It is **not executed**. |

**Phase 0 · M and Phase 0 · U must each execute the listed tests themselves.** They must
not reuse Phase 0 · W results, and each must satisfy T3 through **its own** native T4.
T15 is recorded only once all three columns of the Section 13 matrix carry native
evidence.

#### T18 — Unsaved work at the deadline

Replaces the former single pass/fail criterion with **three independent observations**.
They answer different questions and must not be collapsed.

**Observation A — in-memory state.** Can the visible modification be observed **inside
Packet Tracer** before saving?
*Procedure:* open the activity; make a visible change; confirm the change is visible in
Packet Tracer **while the unsaved indicator is present**. *Evidence:* a screenshot
showing both the modification and the unsaved indicator. *Outcome:* `OBSERVED` /
`NOT OBSERVED`. **This does not establish disk state.**

**Observation B — on-disk state.** Does the file hash **or** modification time change
before Save?
*Procedure:* record the hash and modification time; make the visible modification
**without saving**; record the hash and modification time again; compare. *Outcome:*
`UNCHANGED` / `CHANGED`. **Repeat after an autosave if autosave exists** — it changes the
answer.

**Observation C — Agent observability.** Does the Agent have a **documented, reliable,
non-invasive** way to detect the in-memory modification?
*Procedure:* consider only **documented** mechanisms. **Do not use undocumented
process-memory inspection, keystroke capture, or general-purpose invasive monitoring.**
Record the candidate mechanism, its documentation and a demonstration — or document its
absence. *Outcome:* `DETECTABLE — <mechanism>` / **`UNDETECTABLE`**.

**Four statements this test exists to enforce:**

1. **An unchanged file hash does not prove that no unsaved in-memory changes exist.**
2. **`UNCHANGED` means absence of on-disk evidence, not evidence of absence of work.**
3. **If no supported detection mechanism exists, `UNDETECTABLE` is a valid result** —
   not a fabricated pass or fail.
4. **The architecture must not claim that the Agent knows unsaved work exists unless
   Observation C supports that claim.**

**Policy consequence — deliberately left open.** When the deadline occurs and the work
state is `UNDETECTABLE`, exactly one of the following must be chosen, and **this
document does not choose on the owner's behalf**:

- accept the last saved artefact;
- record *"work state unknown"* without asserting unsaved work;
- or refuse the submission.

**T18 depends on T5 and T16. It is not a hard blocker.**

#### T19 — Internal file identity versus external association

T19 tests **internal file identity only.** The two questions are not equivalent.

**A. Internal file identity** — is there a stable identifier *inside* the file that
distinguishes the distributed activity from the returned activity? This remains
**`UNVERIFIED — requires experiment`**. **Failure is non-blocking** and removes only
optional hardening.

**B. Student / exam / attempt association** — **already provided externally by
Section 8.1**, and not a Phase 0 question:

- association is modelled through `StudentProfile` and the stored `enrollmentId`, kept
  so that *"the enrollment that authorized this attempt stays auditable forever"*;
- the Agent token **names the attempt**, and the server **re-derives the attempt from
  the token** rather than trusting a body field.

**External association does not depend on any internal file identifier**, and nothing
here may imply that it does. T19 is reclassified **DESIGN INPUT and non-blocking**.

**D8 — separate approval required, not applied here.** Section 8.1 contains wording
equivalent to *"Without an answer, 'file identity' in Section 8.1 has no mechanism."*
That conflates internal file identity with external association and contradicts the
association mechanism described two bullets earlier in the same section.
**That wording is deliberately left unchanged.** D8 is recorded as a pending
documentation decision requiring separate approval; it is **neither decided nor
implemented** by this correction.

#### T22 — Version compatibility

**T10 is removed from T22's prerequisites.** Compatibility is assessed independently of
score extraction, through four signals:

1. **Whether the file opens**, and whether migration is required.
2. **The migration prompt verbatim**, if one is shown.
3. **Topology equivalence** — device count and types, link count and endpoints,
   addressing.
4. **Configuration equivalence** — the running configuration of the assessed devices.

**Score equivalence is optional and separately blocked on T10** — it is not a T22
prerequisite. **Manual grading remains the fallback under A6.**

**Procedure:** save in version A → open in version B → record the migration text →
compare topology and configuration → *optionally* compare scores if T10's extraction
method exists → repeat in the other direction.

**Limit of this evidence:** topology and configuration equivalence does **not** prove
every aspect of internal activity behaviour. It answers *"does it still open and behave
the same for the graded topology and configuration"*, not *"is the file equivalent in
every respect"*.

**T22 depends on T3, not T10.**

**Deliverables.** Feasibility report; exact version matrix; evidence per test;
supported/unsupported capability list; list of unknowns; Go/No-Go recommendation.

**Acceptance criteria.** Every one of the **22 tests (T1–T22)** has a recorded result
and retained evidence. No test is marked passed without execution evidence. A test whose
correct outcome is `UNDETECTABLE`, or a documented *absence* of a capability, is a
**recorded result** — not an unmet criterion.

**Risks.** PT version drift invalidating results; undocumented formats;
platform-specific launch mechanisms; a licensed copy being unavailable for one OS.

**Dependencies.** None at the phase level — this is the root. **Within Phase 0:**
T18 depends on T5 and T16; T22 depends on T3; T3 and T4 depend on T1–T2; T6–T8 depend on
T1–T2. **T15 has no test prerequisites of its own** — it carries no `Depends on:` list, it
is **not executed**, and it is computed from the native per-platform results once those
exist. **No test may depend on T15.**

**Exit gate.** Evidence supports proceeding. **If extraction cannot be proven, the
project proceeds with manual grading (A6) — that is not a failure of Phase 0.**
Blocking is governed by the classification above: only the **hard blockers**
(T3, T4, T6, T7, T8) can stop the project, and **T15** can stop a *platform* from being
declared supported. A hard blocker that fails does not by itself end the project — it
requires a design reduction (for example R1's manual-open workflow) that must be
separately approved.

### Phase 1 — Agent architecture and security design

**Purpose.** Decide what the Agent *is* before writing it.

**Scope.** Technology and packaging; OS adapter boundaries; protocol; registration;
token lifecycle; event model; heartbeat; local file handling; update mechanism;
logging; recovery; threat model.

**Prerequisites.** Phase 0 report, especially the launch mechanism and the collection
evidence.

**Deliverables.** Agent technical specification; protocol specification; security
design; event catalogue; installation and update design.

**Acceptance criteria.** A reviewer can implement against the spec without inventing
protocol behaviour; every "requires elevation" operation is listed and justified.

**Risks.** Designing for an assumed capability that Phase 0 marked UNKNOWN.

**Exit gate.** Architecture review and owner approval.

### Phase 2 — Windows Agent MVP

**Purpose.** One platform, end to end.

**Scope.** Install; register; authenticate; detect PT; launch `.pka`; monitor;
heartbeat; report events; collect; upload to a test environment; uninstall.

**Prerequisites.** Phase 1 approved.

**Deliverables.** Windows Agent MVP; automated tests; manual test report; security
review.

**Acceptance criteria.** End-to-end Windows test passes: start from TOPOS, launch PT
with the assigned activity, complete, submit, artefact received and verified.

**Risks.** Process monitoring limits; elevation requirements; antivirus interference.

**Exit gate.** End-to-end Windows test passes.

### Phase 3 — macOS Agent

**Purpose.** Port the validated architecture; validate macOS independently.

**Deliverables.** macOS Agent; install/update process; compatibility report;
end-to-end report.

**Prerequisites.** Phase 2 gate.

**Risks.** Gatekeeper/notarisation; file permission model; launch mechanism
differences.

**Exit gate.** macOS acceptance tests pass.

### Phase 4 — Ubuntu Agent

**Purpose.** Port; validate detection, launch, monitoring, permissions, collection.

**Deliverables.** Ubuntu Agent; packaging/update; compatibility report; end-to-end
report.

**Prerequisites.** Phase 3 gate.

**Risks.** Distribution/packaging; sandboxing (snap/flatpak); permission model.

**Exit gate.** Ubuntu acceptance tests pass.

### Phase 5 — TOPOS backend integration

**Purpose.** Server-side integration, following existing TOPOS conventions.

**Scope.** Assessment management; immutable versions (**reuse**); attempts
(**reuse**); Agent registration; Agent authorization; event ingestion; server-side
timer (**reuse**); deadline enforcement (**extend**); grace-period policy;
submission validation; file storage; audit trail; grade management (**reuse**).

**Prerequisites.** Phases 0–4 gates, and an approved data-change proposal.

**Deliverables.** Backend implementation; API documentation; security tests;
integration tests; **database change proposal and approval record if changes are
required**.

**Acceptance criteria.** Backend tests and security acceptance criteria pass.

**Risks.** A new migration on a live database; the new principal type; storage of
untrusted binary files.

**Exit gate.** Backend tests and security acceptance pass.

### Phase 6 — TOPOS frontend integration

**Purpose.** Student and teacher surfaces.

**Scope (Student).** Listing; instructions; Agent status; start; countdown; launch
feedback; submission flow; reconnection feedback; confirmation.
**Scope (Teacher).** Assessment management; assignment; attempt monitoring;
submission review; event timeline; grade entry; comments.

**Prerequisites.** Phase 5 gate.

**Deliverables.** Student UI; teacher UI; accessibility checks; localization
considerations; frontend tests.

**Risks.** Conveying uncertainty honestly (Agent "availability" is last-known state).

**Exit gate.** Complete student and teacher workflows pass.

### Phase 7 — End-to-end security and failure testing

**Purpose.** Attack the system and break it on purpose.

**Scope.** Agent authentication; token expiration; attempt ownership; cross-student
access; forged events; replay; duplicate uploads; file corruption; deadline
manipulation; **client clock manipulation**; Agent termination; PT termination;
network disconnection; grace expiry; device restart; backend outage; unauthorized
file access.

**Prerequisites.** Phases 5–6 gates.

**Deliverables.** Security test report; failure recovery report; threat-model
updates; resolved critical findings.

**Acceptance criteria.** No unresolved critical security or integrity issue.

**Exit gate.** No unresolved critical finding.

### Phase 8 — Grading validation and teacher acceptance

**Purpose.** Establish what grading is actually possible, and that teachers accept it.

**Scope.** Native PT assessment; extracted data **if Phase 0 supported it**; manual
fallback; score consistency; provenance; review workflow; evidence integrity.
Compare automated results against Packet Tracer's own displayed results on
representative activities.

**Prerequisites.** Phase 7 gate; Phase 0 extraction evidence.

**Deliverables.** Grading validation report; supported extraction specification;
manual grading procedure; teacher acceptance report.

**Acceptance criteria.** Grading behaviour documented, reproducible, approved.

**Exit gate.** Grading documented, reproducible and approved.

### Phase 9 — Pilot, production readiness, release

**Purpose.** Prove it in a real class, then decide.

**Scope.** Pilot class/student scope; supported OS and PT versions; Agent
distribution; support procedure; monitoring; incident response; backup and retention;
rollback plan; release criteria; teacher and student documentation.

**Prerequisites.** Phase 8 gate; owner approval to run a pilot.

**Deliverables.** Pilot report; production readiness checklist; operational runbook;
support documentation; release approval record.

**Acceptance criteria.** Pilot accepted and production release **explicitly**
approved.

**Exit gate.** Pilot accepted and release approved. **No deployment without explicit
approval** (task constraint).

---

## 15. Testing strategy

| Level | What it tests | Environment | Preconditions | Expected result | Evidence retained | Automatable |
|---|---|---|---|---|---|---|
| Unit | Deadline math, state transitions, hash checks | Test runner, no DB | Fixtures | Deterministic | Test report | Yes |
| Agent OS adapter | Discovery, launch, monitoring, collection | Real OS per platform | PT + `.pka` present | Capability confirmed or denied | Per-OS logs + manual report | Partly |
| Backend integration | Ingestion, submission, authorization | Disposable PostgreSQL + Redis | Migrations applied | Contracts hold | Test report | Yes |
| Frontend | UI states, countdown, error paths | Vitest + jsdom | Mocks | Renders and behaves | Test report | Yes |
| API contract | Request/response + error `code`s | Backend | Seeded data | Envelope and codes stable | Contract test report | Yes |
| File integrity | Hash/size tamper detection | Backend | Fixture files | Tampering rejected | Report | Yes |
| Security | Forgery, replay, cross-student, deadline manipulation | Full stack | Agents + tokens | Attacks fail closed | Security report | Partly |
| Cross-platform | The Section 13 matrix | All three OSes | PT installed | Matrix filled with evidence | Matrix + report | No |
| End-to-end | Full exam lifecycle | Real student-shaped machine | All components | Exam completes, artefact verified | E2E report | Partly |
| Failure/recovery | The Section 11 matrix | Fault injection | — | Documented behaviour | Failure report | Partly |
| Grading validation | Extraction vs PT display | Real activities | Phase 0 support | Reproducible comparison | Validation report | No |

**Rule adopted from the brief and enforced here:** a test is never marked passed
without actual execution evidence. Where a capability is `UNKNOWN`, the matrix keeps
`UNKNOWN`.

---

## 16. Diagrams

The four below are the ones that carry the most design meaning. Each reflects only
documented design; nothing implies an unverified capability.

### 16.1 Lifecycle

```mermaid
stateDiagram-v2
  [*] --> READY
  READY --> IN_PROGRESS: student starts (backend validates)
  IN_PROGRESS --> SUBMITTED: submit or deadline finalizes, backend validates artefact
  SUBMITTED --> GRADED: teacher or engine
  IN_PROGRESS --> EXPIRED: server clock passes expiresAt + grace
  SUBMITTED --> IN_PROGRESS: teacher reopen (PROPOSED, not yet supported)
  IN_PROGRESS --> VOID: teacher/admin voids
  GRADED --> [*]
  EXPIRED --> [*]
  VOID --> [*]
```

**Note on this diagram.** `SUBMITTING` is deliberately absent: it belongs to the
Agent session machine (Section 6.1), not to `AttemptStatus`. The
`SUBMITTED → IN_PROGRESS` reopen edge is drawn as **PROPOSED** because the current
domain does not implement it, and a diagram is not evidence that it does.

```mermaid
stateDiagram-v2
  [*] --> REGISTERED
  REGISTERED --> AUTHORIZED: backend issues attempt-scoped token
  AUTHORIZED --> LAUNCHING
  LAUNCHING --> RUNNING: packet_tracer_launched reported
  RUNNING --> COLLECTING
  COLLECTING --> UPLOADING
  UPLOADING --> ENDED
  RUNNING --> DISCONNECTED: heartbeat lost
  DISCONNECTED --> RUNNING: reconnect, buffered events flushed
  LAUNCHING --> FAILED
  UPLOADING --> FAILED
  FAILED --> [*]
  ENDED --> [*]
```

**This machine is per-device and disposable.** Losing it must never, on its own, move
the attempt to a failure state.

### 16.2 Interruption and reconnection

```mermaid
sequenceDiagram
  participant S as Student
  participant PT as Packet Tracer
  participant A as Exam Agent
  participant B as TOPOS Backend

  S->>B: Start examination
  B->>B: create attempt, compute expiresAt
  B-->>A: short-lived attempt token
  A->>PT: launch assigned .pka
  PT-->>A: process present
  A->>B: event: packet_tracer_launched
  loop while running
    A->>B: heartbeat (buffered if offline)
  end
  Note over A,B: network drops
  A->>A: buffer events with client ids
  A->>B: on reconnect, flush buffered events
  B->>B: dedupe by id, record server receipt time
  A->>B: upload .pka
  B->>B: validate ownership, deadline, size, hash
  B-->>A: submission recorded
  B-->>S: confirmation
```

### 16.3 Submission

```mermaid
flowchart TD
  A["Deadline reached or student submits"] --> B{"Agent connected?"}
  B -- no --> C["Deliver finalization on reconnect"]
  B -- yes --> D["Agent collects .pka"]
  C --> D
  D --> E["Agent computes hash + size"]
  E --> F["Upload to backend"]
  F --> G{"Valid? ownership, attempt, deadline, type, size, hash"}
  G -- no --> H["Rejected, reason recorded, teacher sees it"]
  G -- yes --> I["Submission recorded, hash stored"]
  I --> J["Teacher review"]
```

---

## 17. Risks and unresolved questions

**No probabilities are given** — the brief forbids inventing them, and there is not
enough evidence for most of these.

| # | Risk / unknown | Impact | Status | Evidence | Mitigation | Owner | Phase | Blocks? |
|---|---|---|---|---|---|---|---|---|
| R1 | PT cannot be launched with a specific `.pka` per OS | Critical | UNVERIFIED | none | Phase 0; if it fails, the design needs a manual-open workflow | Phase 0 | 0 | **Yes** |
| R2 | `.pka` collection corrupts or misses the file | Critical | UNVERIFIED | none | Phase 0 tests 6–8 | Phase 0 | 0 | **Yes** |
| R3 | No automatic score extraction | High | UNVERIFIED | none | Manual grading (A6) | Phase 0/8 | 0/8 | No (fallback exists) |
| R4 | CLI command capture unavailable/inadvisable | Medium | UNVERIFIED | none | Treat as out of scope unless proven | Phase 0 | 0 | No |
| R5 | Cross-platform differences larger than assumed | High | UNVERIFIED | Section 13 all UNKNOWN | Per-OS independent validation | Phases 3/4 | 3/4 | No |
| R6 | Personal-device security limits | High | **ACCEPTED (A3)** | BYOD is a constraint | Honest messaging; no prevention claim | Product | — | No |
| R7 | Agent installation friction | Medium | **INFERRED** | brief lists it | Clear install flow; per-OS packaging | Phases 2–4 | 2–4 | No |
| R8 | Internet interruption mid-exam | High | **PARTLY ACCEPTED (A5)** | provisional 5-min grace | Buffer + reconnect | Phase 1/5 | 1/5 | No |
| R9 | Deadline enforcement vs local behaviour | Medium | VERIFIED server-side; UNVERIFIED local enforcement | `expiresAt`, `attempt-deadline.js` | Server refuses late; no forced close | Phase 5 | 5 | No |
| R10 | Storage security for untrusted binaries | High | UNVERIFIED | no scanner found | Isolation + access control + scanning decision | Phase 5 | 5 | No |
| R11 | Student privacy exposure | High | Policy gap | Section 12 | Minimise collection; no non-PT monitoring | Phase 1/9 | 1/9 | No |
| R12 | Agent update mechanism | Medium | UNVERIFIED | none | Signed updates, verified before install | Phase 1/2 | 1/2 | No |
| R13 | PT version changes break the integration | High | UNVERIFIED | none | Version pinning + a supported-version matrix | Phase 9 | 9 | No |
| R14 | A new migration on a live database | Medium | UNVERIFIED | none authored | Separate approval (Phase 5) | Phase 5 | 5 | No |

### Unresolved questions requiring an owner decision

| # | Question | Needed by |
|---|---|---|
| Q1 | Packet Tracer **version `9.0.1`** — **SETTLED (VERIFIED)**, authenticated NetAcad page, 2026-12-06. **Build `9.0.1.858` / FileVersion `9.0.1.0858`** — installer-declared, read from the **Windows** EXE only, therefore **Windows-installer-specific** and not a universal build for the release; **not** a Cisco-published identifier. Windows Authenticode **Valid** (Cisco Systems, Inc.). All three packages obtained; macOS signature/notarization **unverified**, Ubuntu `_gpgorigin` **unverified**, cross-platform build metadata **incomplete**. | Phase 0 start |
| Q2 | Supported OS baselines — **SETTLED (VERIFIED)** from the same page: **Windows 11**; **macOS 12 or newer**; **Ubuntu 22.04 LTS or 24.04 LTS**; all amd64 / x86-64. | Phase 0 start |
| Q3 | Agent technology and distribution channel | Phase 1 |
| Q4 | How "Agent installed/available" is determined — and whether the UI may claim it at all | Phase 6 |
| Q5 | Which operations genuinely need elevation, and whether that is acceptable | Phase 1 |
| Q6 | **The exact internet grace policy** — provisional 5 minutes, behaviour at expiry, and whether an attempt may continue offline at all | Phase 5 (blocks the policy implementation) |
| Q7 | Late-submission policy at the server boundary — **RESOLVED 2026-12-07: Option B** (refuse past `expiresAt + grace`; `ON_TIME` / `WITHIN_GRACE` / `LATE_REJECTED`). Boundary semantics verified in `attempt-deadline.js` (§7.5). **Open sub-point:** recording a rejected attempt so it is visible to the teacher | Phase 5 implementation |
| Q8 | Artefact retention and deletion | Phase 5 |
| Q9 | Whether `.pka` files may be retained at all, given embedded names/addresses/credentials | Phase 5 |
| Q10 | Grade source value for a PT-derived grade, if it ever exists | Phase 8 |
| Q11 | Whether a superseding submission is allowed, and how it is audited | Phase 5 |
| Q12 | Consent/transparency wording for a BYOD Agent | Phase 9 |

**On A5 specifically.** The 5-minute grace period is **provisional**. It must not be
read as permission for unlimited offline examination. The document does not treat it
as settled, and no policy is implemented against it until Q6 is answered.

### Q1 and Q2 — resolved by authenticated NetAcad evidence

**Evidence:** a screenshot of the Cisco Packet Tracer download page, captured by the
owner from an **authenticated Cisco Networking Academy / NetAcad Resource Hub**
session. **Observed 2026-12-06.** *This document did not access that account.* The
screenshot is user-supplied evidence and is recorded as such.

| Field | Value | Classification |
|---|---|---|
| Officially displayed version | **`9.0.1`** | **VERIFIED** — displayed on the authenticated page |
| Exact installer build | **`9.0.1.858`** (ProductVersion) · **`9.0.1.0858`** (FileVersion) — **installer-declared**, read from the downloaded Windows EXE | **VERIFIED as installer metadata** — *not* a Cisco-published identifier |
| Available packages | `9.0.1` **Windows 64bit**, **Ubuntu 64bit**, **macOS 64bit** | **VERIFIED** |
| Package selected by the owner | Windows 64bit | VERIFIED (owner action) |
| Windows download | **completed** — `CiscoPacketTracer_901_win_64bit.exe`, 309,404,608 B, SHA-256 and signature recorded below | VERIFIED (owner action + local inspection) |

**System requirements displayed on the same page — VERIFIED:**

> Computer with either Windows (11), MacOS (12 or newer) or Ubuntu (22.04, 24.04) LTS
> operating system, amd64 (x86-64) CPU, 4 GB of free RAM, 1.4 GB of free disk space.

| Platform | Documented baseline | Architecture | Classification |
|---|---|---|---|
| Windows | **Windows 11** | amd64 / x86-64 | **VERIFIED** |
| macOS | **macOS 12 or newer** | amd64 / x86-64 | **VERIFIED** |
| Ubuntu | **Ubuntu 22.04 LTS or 24.04 LTS** | amd64 / x86-64 | **VERIFIED** |

**What this evidence does *not* establish — recorded so nothing is inferred from it:**

- **The build is not on that page.** NetAcad shows `9.0.1`; it publishes no build
  identifier. The build recorded above comes from the **installer's own version
  resource**, which is a different kind of evidence and is labelled as such — it must
  not be attributed to Cisco as a published build.
- **A version resource is not proof of authenticity.** It is what the installer
  *declares* about itself. Authenticity is a separate check and was performed
  separately, below.
- **No Windows 10 support is claimed.** The page says Windows 11. That is the whole
  claim.
- **No Apple Silicon native support, and no Rosetta 2 behaviour, is claimed.** The page
  states `amd64 (x86-64)`. Whether the macOS build runs on Apple Silicon, and by what
  mechanism, is **UNVERIFIED** and untested.
- **No Ubuntu version other than 22.04 LTS and 24.04 LTS is claimed.**
- **All three installer packages were obtained** and inspected read-only (below). The
  macOS and Ubuntu packages have **not** been opened, mounted, installed or tested.
- **No Packet Tracer was installed or launched**, on any platform.

### Installer packages — read-only inspection (2026-12-06)

All three packages were read, hashed and their metadata parsed **without executing,
mounting or installing any of them**. The inspection host is **Windows**, which is
stated because it bounds what could be checked — see macOS below.

#### Windows — `CiscoPacketTracer_901_win_64bit.exe`

Performed **without executing or installing** the file: it was read, hashed and its PE
resources parsed. **It was never run.**

| Field | Value |
|---|---|
| Path inspected | `C:\Users\pacoy\Downloads\CiscoPacketTracer_901_win_64bit.exe` |
| Size | **309,404,608 bytes** (295.1 MB) |
| Created / last written | 2026-12-06 22:33:40Z / 2026-12-06 22:35:16Z |
| **SHA-256** | `615E60BA1D58EC2F61BF7F0D5E7FCC735D0204EF769C6A741DB5165C854EFDEB` |
| ProductName | Cisco Packet Tracer 9.0.1 64Bit |
| FileDescription | Cisco Packet Tracer 9.0.1 64Bit Setup |
| **ProductVersion** | **`9.0.1.858`** |
| **FileVersion** | **`9.0.1.0858`** |
| CompanyName | Cisco Systems, Inc. |
| OriginalFilename | *(empty — not set by this installer)* |
| Comments | This installation was built with Inno Setup |

**Authenticode — a separate check, with its own result:**

| Field | Value |
|---|---|
| Status | **`Valid`** |
| Signer | `CN="CISCO SYSTEMS, INC.", O="CISCO SYSTEMS, INC.", L=San Jose, S=California, C=US, SERIALNUMBER=3704171` (Private Organization · Delaware · US) |
| Issuer | `CN=DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1, O="DigiCert, Inc.", C=US` |
| Signer thumbprint | `9FECE23D3ACFD3E946655DB504FA1C610535D330` |
| Certificate validity | 2026-05-06 → 2027-08-07 |
| Timestamp | `CN=DigiCert SHA256 RSA4096 Timestamp Responder 2025 1`, valid 2025-06-04 → 2036-09-03 |

**Three different things, and this document keeps them apart:**

| What | Value | What it actually proves |
|---|---|---|
| Cisco-**published** version (NetAcad page) | `9.0.1` | the release Cisco offers for download |
| **Installer-declared** build (PE resource) | `9.0.1.858` / `9.0.1.0858` | what this file declares about itself |
| **Authenticode** publisher | Cisco Systems, Inc. (DigiCert) | the file was signed by Cisco and has not changed since signing |

None substitutes for another. A valid signature does **not** make the version resource
authoritative, and a plausible version string does **not** make a file authentic.

**The build `9.0.1.858` is Windows-installer-specific.** It comes from the Windows PE
resource. The Ubuntu `.deb` declares `Version: 9.0.1` with **no build**, and the macOS
`.dmg` exposes **no version at all** by read-only means. So `9.0.1.858` is *the Windows
installer's build number* — **not** "the Packet Tracer 9.0.1 build" — and must never be
quoted as a universal identifier for the release.

#### macOS — `CiscoPacketTracer_901_macOS_64bit.dmg`

| Field | Value |
|---|---|
| Path inspected | `C:\Users\pacoy\Downloads\CiscoPacketTracer_901_macOS_64bit.dmg` |
| Size | **477,460,616 bytes** (455.3 MB) |
| Created / last written | 2026-12-06 23:05:45Z / 2026-12-06 23:09:47Z |
| **SHA-256** | `AB2438F03920456D501BF0EB5A64501DD1C4711DA3D316D26188615613D23784` |
| Container (UDIF trailer) | `koly` v4, `imageVariant 1` = **UDZO / zlib** |
| Image size | 1,210,869 sectors = **591.2 MB** |
| Partition map | MBR + GPT + **`disk image (Apple_APFS)`** + backup GPT |
| Internal data checksum | **none recorded** (`dataChecksumType 0`, size `0`) |
| Product version in image metadata | **not exposed** — the 64 KB plist has **0** occurrences of "Tracer" or "9.0" |
| **Signature status** | **NOT CHECKED** |
| **Notarization status** | **UNKNOWN / NOT CHECKED** |

**The DMG is not described as unsigned.** It could not be checked here: `codesign`,
`spctl`, `hdiutil`, `xcrun`, `stapler`, `pkgutil` and `security` are all macOS-only and
were **not available** on the Windows inspection host. `Get-AuthenticodeSignature`
returned `UnknownError` ("the form specified for the subject is not supported") because
it handles Windows PE files only — that is **not applicable**, not a negative verdict.
Verifying the DMG needs macOS, and verifying the `.app` inside it needs the image
mounted, which this task forbade.

**INFERRED:** the product version lives inside the `.app` bundle within the APFS
container, which is why no read-only pass over the image metadata finds it. That is
reasoning from where the information is absent, not a measured result.

#### Ubuntu — `CiscoPacketTracer_901_Ubuntu_64bit.deb`

| Field | Value |
|---|---|
| Path inspected | `C:\Users\pacoy\Downloads\CiscoPacketTracer_901_Ubuntu_64bit.deb` |
| Size | **400,458,388 bytes** (381.9 MB) |
| Created / last written | 2026-12-06 23:05:42Z / 2026-12-06 23:08:22Z |
| **SHA-256** | `3683DD87E779885372AE9A35C1A6E594D12F493E649E7C697408729C1459479B` |
| Archive | `ar` v2.0 — `debian-binary`, `control.tar.xz`, `data.tar.xz`, `_gpgorigin` |
| Package | `PacketTracer` |
| **Version** | **`9.0.1`** — **no build number is carried here** |
| **Architecture** | **`amd64`** — matches the NetAcad baseline |
| Maintainer | `Packet Tracer Support <packettracersupport@external.cisco.com>` |
| Description | Cisco PacketTracer 9.0.1 installation package |
| Declared dependencies | `sudo`, `libfuse2`, `libzstd1`, `libpcre2-dev`, `libc6 (>= 2.31)`, `libstdc++6 (>= 9.3.0)`, `bash (>=4.4)`, `coreutils`, `libc-bin`, `xdg-utils`, `gtk-update-icon-cache` |

`control` was read by decompressing `control.tar.xz` **in memory**. Nothing was
extracted to disk and no package script was executed.

**`_gpgorigin` — present, parsed, and NOT verified:**

| Field | Value |
|---|---|
| Packet | OpenPGP, tag 2 (signature), new format, **v4** |
| Signature type | `0x00` (binary document) |
| Algorithms | **RSA / SHA-256** |
| Signature created | **2026-07-20 17:06:17 UTC** |
| Issuer key ID | **`85997364A2376024`** |
| **Cryptographic verification** | **NOT PERFORMED** — no Cisco public key or trust store on this host (`gpg` not installed) |

**Two caveats that matter more than the signature's presence:**

- **`_gpgorigin` is the `debsigs` convention, not the standard Debian format.** `dpkg`
  and `apt` do **not** check it, so on a stock Ubuntu machine this signature is never
  enforced. Its presence indicates intent; it is not a guarantee the platform validates.
- **`sudo` in `Depends` is packaging metadata only.** It is consistent with an installer
  that expects to elevate and it is relevant to Q5 — but it does **not** prove installer
  behaviour. `preinst` and `postinst` were **not** executed and must not be, outside a
  disposable environment.

**Still unknown for both non-Windows platforms:** no product build number, no verified
signature, and no notarization status.

### Why public version references are insufficient (Q1)

**The version and the OS baseline are now resolved — but this section stays, because
the reason they had to be resolved somewhere authoritative still holds.** It exists so
nobody re-opens Q1 by searching the web.

**1. Public sources conflict, and they are third-party.** A search conducted
2026-12-06 returned at least three different answers for the current release:

| Source | Claim |
|---|---|
| `ipcisco.com` | "latest … is 9.0.0" |
| `fileion.com` | "9.0.1 is the current version" (released 2026-08-03) |
| `netpilot.io` | "9.0.1 — Latest, 64-bit only" |
| `packettracernetwork.com` | "9.0.0 build 0810" (October 2025) |
| `computernetworkingnotes.com` | headline says 9.0.1, and **the same page** says "The latest version of Packet Tracer is 9.1.0" |
| `packettracer.wiki` | **declines to state a version at all**, on the grounds that an unverifiable number goes stale and misleads |

Every one of these is an independent third-party site, none is Cisco, and one
contradicts itself within a single page. **A number drawn from this table would be a
guess wearing a citation.**

**2. The version *and build* must come from the NetAcad Resource Hub, under an
Academy account.** Cisco distributes Packet Tracer through the Networking Academy
Resource Hub behind a login; the public pages do not expose the authoritative release
for a given account. The build matters as much as the version — `9.0.0 build 0810` is
a different artefact from another build of `9.0.0`, and Phase 0's evidence is only
meaningful against an exact, recorded artefact.

**3. All four are now recorded.** The **version** (`9.0.1`), the **source of
verification** (authenticated NetAcad Resource Hub page, user-supplied screenshot), the
**date observed** (2026-12-06) and the **build** (`9.0.1.858`, read from the
installer's own version resource) are above, each labelled with the kind of evidence it
actually is. The build is called *installer-declared* precisely because Cisco does not
publish it; the fourth evidence type — Authenticode — was checked separately.

**4. Q2 was correctly waited for, and is now settled from the same page.** The
supported OS floor is a property of the Packet Tracer release, not an independent
choice — which is exactly why it was not guessed. The third-party disagreement was
real (one source said macOS 12+ / Ubuntu 22.04 and 24.04; another said macOS 10.14+ /
Ubuntu 20.04 and 22.04). **The authenticated page settles it: Windows 11, macOS 12 or
newer, Ubuntu 22.04 or 24.04 LTS.**

**5. Parallel installation and old-version retention remain `UNVERIFIED`.** Third-party
sources state that each Packet Tracer release installs into its own directory and can
coexist with others, and that Cisco offers only the current release for download. If
true, that would materially reduce risk **R13** (a pinned version plus a workable
upgrade path). It is **not adopted here**: it is a third-party claim about installer
behaviour, it must be confirmed from Cisco, and — per the Phase 0 rule that no test is
marked passed without execution evidence — it must be **demonstrated on the three
target operating systems** before any design depends on it.

**6. What Phase 0 must not do yet.** The version is no longer unknown, but **no launch,
compatibility or collection test may be run against an unrecorded package and reported
as a result.** Phase 0 execution stays gated on recording the installer build — and,
on macOS and Ubuntu, on obtaining those packages at all. Documentation preparation
continues; **technical results may not be produced from a package whose identity has
not been recorded.**

---

## 18. Decision register

| # | Decision | Source | Status |
|---|---|---|---|
| A1 | Students use their own computers; Windows/macOS/Ubuntu initial targets | Brief | **ACCEPTED** |
| A2 | Local Exam Agent, installed once, signed verified updates, no Admin by default | Brief | **ACCEPTED** |
| A3 | Controlled Exam — Level A, not a kiosk | Brief | **ACCEPTED** |
| A4 | Backend is the source of truth for timing | Brief | **ACCEPTED** |
| A5 | 5-minute internet grace period | Brief | **PROVISIONAL — needs Q6** |
| A6 | Manual grading as fallback | Brief | **ACCEPTED** |
| A7 | **Submission timing — Option B.** Submission is refused past `expiresAt + grace`; the grace permits submission only, never more working time; the three states are `ON_TIME` / `WITHIN_GRACE` / `LATE_REJECTED`, decided by the **server** clock. The internet-disconnection grace (A5) is separate and stays provisional. | Owner, 2026-12-07 | **ACCEPTED** |
| P1 | Reuse `Assessment` / `AssessmentVersion` / `Attempt` / `AttemptResult` / `AnswerGrade` rather than parallel entities | This document | **PROPOSED** |
| P2 | Separate the attempt state machine from the Agent session state machine | This document | **PROPOSED** |
| P3 | Agent events get a dedicated table, not `ActivityLog` | This document | **PROPOSED** |
| P4 | Client time is stored but marked untrusted; server receipt time is authoritative | This document | **PROPOSED** |
| P5 | Hash computed by the Agent **and** recomputed server-side; mismatch is rejection | This document | **PROPOSED** |
| P6 | The Agent carries no session and no standing **exam** credential. A durable device registration identity exists separately and grants no examination authority. | This document | **PROPOSED** |
| P7 | A new migration, if needed, is a separate approval | This document | **PROPOSED** |
| D8 | **Section 8.1's file-identity wording must be corrected** — it conflates internal file identity with external association and contradicts the association mechanism stated two bullets earlier. The wording is **left unchanged**; this entry records the defect only. | Phase 0 consistency review | **PENDING APPROVAL — not applied** |
| D9 | **T3 coverage through the native T4 launch workflow — Option A. APPROVED.** T4 must launch a **disposable copy of a genuine `.pka` test artifact**; the original stays untouched and is **never** the working copy. A **genuine** artifact is one **created and saved by Packet Tracer** — a **controlled synthetic artifact built by the project team qualifies**, so a teacher-supplied file is not required. Opening that copy as part of native T4 **satisfies T3 on that platform**, so **no separate T3 execution is required** on macOS or Ubuntu. T3 coverage is **platform-specific** — Windows evidence cannot establish it elsewhere. A fabricated or otherwise invalid file — one Packet Tracer did not create and save — does **not** satisfy T3. | Phase 0 consistency review | **APPROVED — Option A** |
| **D10** | **Zero-click requirement (owner, 2026-12-07).** The teacher's flow — create a TP in TOPOS and see the result — must run **entirely automatically**. No human interaction with the Packet Tracer GUI is permitted at any point. This is a **product requirement**. | Owner, 2026-12-07 | **ACCEPTED** |
| **D11** | **GUI-automation route CLOSED.** Driving Packet Tracer's own GUI through Windows UI Automation cannot satisfy D10 (native dialog buttons have no programmatic activation path), is environment-dependent, version-fragile, and degraded within a single session. Evidence in Section 22. The two routes that remain open are **(A)** a signed File Script Module embedded in the `.pka`, and **(B)** an ExApp over the documented IPC API. | P-A2B investigation | **CLOSED — route rejected** |
| **D12** | **Blocking: who generates the `.pka`?** — **RESOLVED (2026-12-08) in the *template* direction.** Packet Tracer itself generates the `.pka`, driven by automation, starting from a **seed activity** (`fileOpen(seed.pka)` → `ActivityFile` → modify → `fileSaveAs(new.pka)`). TOPOS never reimplements the container format or its crypto. Proven end-to-end in Section 24. | Section 24.3 | **RESOLVED — template route** |
| **D13** | **ExApp registration — manual first-time setup *candidate*.** Registering an ExApp with Packet Tracer requires adding it through `Extensions → IPC → Configure Apps… → Add`, a DirectUI file picker whose controls expose **no UIA patterns** and ignore `BM_CLICK`, `WM_COMMAND` and synthetic `ENTER`. It is therefore **not automated** today. A one-time manual registration **may be acceptable as an installation setup step**, provided the teacher never repeats it per exam. It is **not confirmed** that this is the only registration path. | Gate B, 2026-12-08 | **ACCEPTED as candidate — not final** |
| **D14** | **Gate B is not successful** until both hold: (1) `ToposAgent` is listed in `Configure Apps`, and (2) the agent reaches `connect` + `ipcReady` without `packetTracerConnection is null`. Only then may the `.pka` generation test begin, and automatic `.pka` generation is **not** considered proven until a valid artifact is produced, reopened, and verified via `isActivityFile()` and its contents. | Owner, 2026-12-08 | **ACCEPTED** |
| **D15** | **Epistemic boundary — do not over-conclude.** The failure to automate **this one file-picker dialog** is **not** evidence that Packet Tracer as a whole cannot be automated. The broader conclusion is **not supported** by current evidence and must not be recorded as such. | Owner, 2026-12-08 | **ACCEPTED** |
| **D16** | **Architecture: template-based `.pka` generation. ACCEPTED (owner, 2026-12-08).** Each template carries **pre-authored Packet Tracer assessment items**, created once in the **Activity Wizard**. TOPOS selects a template, the Script Module edits **topology, devices, links, instructions and timer**, and saves a new `.pka`. TOPOS validates the produced file and its assessment integrity **before** allowing publication. The teacher performs **no manual step inside Packet Tracer**. | Owner, 2026-12-08 | **ACCEPTED** |
| **D17** | **Accepted constraint: Packet Tracer assessment items are FIXED per template.** TOPOS academic questions remain dynamic and bound to `AssessmentVersion`; Packet Tracer covers **topology and the pre-defined assessment criteria** only. **TOPOS does not claim to generate PT assessment items dynamically** — the current evidence does not support that claim. | Owner, 2026-12-08 | **ACCEPTED** |
| **D18** | **Test gate — CLOSED (2026-12-08). Both criteria satisfied.** (1) A template absorbs topology edits without breaking its assessment — `VERIFIED` (§25.4). (2) Validation rejects a mismatch — `VERIFIED`: removing a required device on `mqttdemo.pka` moved `getPercentageComplete()` from **12.5% → 0%** (§25.5). The template-based architecture is **technically validated**; implementation may now begin subject to a separate scope approval. | Owner + investigation, 2026-12-08 | **CLOSED — PASSED** |
| **D19** | **Dispatch mode is explicit: `local` or `watch`.** The backend cannot be assumed to reach the Packet Tracer machine (§5.3, same constraint). `local` spawns the adapter on the same machine; `watch` has the adapter poll `POST /api/packet-tracer/runs/claim`. `auto` resolves to `local` when the adapter token is set, `none` otherwise, and `none` fails every test by name rather than queueing it. Uses a compare-and-swap claim on `status: 'QUEUED'` — no lease column. | Implementation, 2026-12-08 | **ACCEPTED** |
| **D20** | **Device labels, and `BUILD_SPEC_SCHEMA_VERSION` → 2.** `addDevice` returns a name Packet Tracer chose, which depends on the template's own contents and is therefore unknowable when the teacher writes the exam. A link may not name such a device directly. `devices[].label` is an optional unique name the generated script resolves against what `addDevice` answered; a link may still name a template-resident device directly. The version bump is required because the shape changed. | Implementation, 2026-12-08 | **ACCEPTED** |
| **D21** | **The per-check verdict is persisted.** `decideVerdict()` already produced ten rows carrying the measurement behind each, and `recordTestResult()` discarded them, keeping only the first failure's sentence. Migration `20261208050500` adds nullable `checks` and `warnings` JSONB to `packet_tracer_test_runs`, kept separate from `report` because the adapter's account and the verdict disagreeing is itself information. | Implementation, 2026-12-08 | **ACCEPTED** |

---

## 25. Template-based generation — the accepted architecture

### 25.1 Why this architecture

Dynamic assessment-item authoring is `REFUTED` (Section 24.32, four variants), and no
item-creation method exists in the script API (Section 24.34). Topology authoring, in
contrast, is `VERIFIED`. The architecture therefore splits the two:

| Concern | Owner | Evidence |
|---|---|---|
| Assessment items + criteria | **Template `.pka`, authored once in Activity Wizard** | creation is GUI-only |
| Topology, devices, links | **TOPOS → Script Module** | `VERIFIED` |
| Instructions, timer, feedback | **TOPOS → Script Module** | API present (behaviour partly unverified) |
| Save + reopen + validate | **TOPOS → Script Module** | `VERIFIED` for topology |

### 25.2 What the decision preserves

- **§7 is intact** — a real `.pka` with a real Packet Tracer assessment is still produced
  and published; `.pkt` is never substituted.
- **Zero clicks for the teacher** — templates are prepared by the project, not per exam.
- **Server-side validity** — TOPOS still validates the artifact and the assessment integrity.

### 25.3 What the decision gives up, explicitly

- Packet Tracker assessment items **cannot differ between exams that share a template**.
  This is an accepted, recorded limitation (**D17**), not a hidden one.
- A template must be **materially compatible** with the exam's topology and skills. The
  system must therefore **detect and refuse** an incompatible pairing — which is exactly
  what gate **D18** must prove.

### 25.4 D18, criterion 1 — SATISFIED by existing evidence

**A topology change does not disturb the template's assessment criteria.** This was already
measured, before the decision was taken, on `OUT_activity.pka` — the seed with a switch
added via `addDevice` and saved with `fileSaveAs`:

| Metric | Seed | After `addDevice` + save + **fresh session reopen** |
|---|---|---|
| `isActivityFile()` | true | **true** |
| `getAssessmentItemsCount()` | 2 | **2 — unchanged** |
| `getAssessmentScoreCount()` | 2 | **2 — unchanged** |
| `getComparatorTree().getChildCount()` | 8 | **8 — unchanged** |
| `getComparatorTree().getLeafCount()` | 45 | **45 — unchanged** |
| `getCountDownTime()` | 10000 | **10000 — unchanged** |
| `getAnsNetworkFile()` | present | **present** |
| `getInitNetworkFile()` | present | **present** |

Raw evidence, both read from a **cold session** on the written file:

```
ASSESS reopen=0 | isActivity=true | items=2 | scoreCount=2 | correctItems=0
     | correctScore=0 | connectivity=0 | countdown=10000
     | compTree=OK | ansNet=OK | initNet=OK
```
```
V_act1_cc8_lf45_nodeNONE_valNONE_ansY.pka   → read at reopen: cc=8, leaf=45, ans=Y
```

> **Conclusion: the assessment layer is preserved intact through a topology edit and a
> save. Criterion 1 of D18 is `VERIFIED`.**

Note the contrast — this is exactly what *fails* for assessment-item writes (Section 24.32)
and *succeeds* for topology writes. The two surfaces behave differently, which is the
precise split the accepted architecture relies on.

### 25.5 D18, criterion 2 — **VERIFIED** (the validation signal works)

Criterion 2 is now satisfied. The first attempts failed because the *wrong* mismatch was
used: adding an unexpected device does not violate a Packet Tracer assessment — PT checks
for **required** things, it does not forbid extras. The correct negative test is to
**remove a required device**.

**Template survey** — all six shipped activities, opened from disposable copies:

| Template | `getPercentageComplete()` | `getAssessmentItemsCount()` | `getComparatorTree().getLeafCount()` |
|---|---|---|---|
| **`mqttdemo.pka`** | **12.5** | **8** | **473** |
| `sokoban.pka` | 0 | 2 | 45 |
| `icp-demo-1.pka` | 100 | 0 | 3850 |
| `latching-with-plc.pka` | 100 | 0 | 3 |
| `timer-plugin.pka` | 100 | 0 | 10 |
| `up-counter-plugin.pka` | 100 | 0 | 10 |

Two facts follow immediately:

- **`getPercentageComplete()` is template-dependent and non-constant** (12.5 / 0 / 100) —
  it is a real signal, not a placeholder.
- **`getConnectivityCount()` is `0` on all six** — `runConnectivityTests()` is not the
  usable signal for any shipped template. **`getPercentageComplete()` is.**

**The decisive mismatch test on `mqttdemo.pka`** (8 assessment items, 12.5% satisfied at
open = 1 of 8). Its devices are `Home Gateway0`, `MQTT Broker`, `MQTT Client`:

```
RM base          p=12.5
RM1 MQTT Broker  removeDevice → true   p=12.5 → 0   moved=TRUE
RM2 MQTT Client  removeDevice → true   p=0          moved=false
RM3 Home Gateway removeDevice → true   p=0          moved=false
D18_RM_P0-12.5_P1-0_P2-0_P3-0
```

> ## The assessment **immediately detected** the removal of a required device: `12.5% → 0%`.

**Therefore:**

| Finding | Status |
|---|---|
| `LogicalWorkspace.removeDevice(name)` works, returns `true` | **VERIFIED** |
| `getPercentageComplete()` is a **sensitive validation signal** | **VERIFIED** |
| The Packet Tracer assessment **genuinely evaluates the topology** | **VERIFIED** |
| TOPOS can **detect a topology mismatch** before publishing | **VERIFIED** |

### 25.6 D18 — **CLOSED. Both criteria satisfied.**

| Criterion | Result |
|---|---|
| 1 — a template absorbs the required topology changes without breaking its assessment | **VERIFIED** (§25.4) |
| 2 — validation rejects a mismatch | **VERIFIED** (§25.5) |

**The template-based architecture is technically validated.** The product path is now
end-to-end proven:

1. TOPOS selects a template (a real `.pka` with real PT assessment items).
2. The Script Module opens it, **builds or removes topology** (`addDevice`, `createLink`,
   `removeDevice`), and sets instructions/timer.
3. It saves a new `.pka` — the assessment stays intact.
4. **TOPOS validates by reading `getPercentageComplete()`** on the produced artifact; a
   broken topology produces a measurably different value.
5. Only a validated artifact is published.

**Template recommendation:** `mqttdemo.pka` is the only shipped activity with **real
assessment items (8)** and a **live percentage** — it is the reference template shape for
production. **A production template must carry real assessment items**, otherwise
`getPercentageComplete()` has nothing to reflect.

### 25.7 Session state at this checkpoint

| Item | Value |
|---|---|
| TOPOS | `HEAD = d83fc83`, staged 0, tracked 0 — **unchanged** |
| Original `sokoban.pka` | `IsReadOnly = True`, SHA-256 `C18B3AC9…144C` — **untouched** |
| Packet Tracer | **not running** (exited on its own during the D18 phase-1 attempt) |
| Evidence | 10 `.pka` files under `%LOCALAPPDATA%\Temp\topos-pt-investigation\` |

**Operational note:** Packet Tracer exited unannounced **three times** during this work.
The adapter must launch it on demand, treat any exit as normal, and persist every result to
disk (the filename channel) rather than holding it in the script engine.

---

## 19. Validation performed for this document

Stated so the evidence boundary is explicit:

**Actually executed (read-only):** repository structure listing; `docs/architecture`
inventory; Prisma model and enum enumeration; targeted reads of
`auth.middleware.js`, `upload.middleware.js`, `errors.js`, `schema.prisma`,
`attempt-deadline.js`, `config/index.js`, `docker-compose.prod.yml`, `src/index.js`;
grep for storage, audit, notification and grace-period evidence.

**Not executed:** no Packet Tracer was installed or opened; no `.pka` was inspected;
no Agent was written; no migration was authored or applied; no database was written;
no endpoint was called; no build, test or lint was run for this task, because no code
changed.

**Consequence:** every Packet Tracer capability in Section 13 remains `UNKNOWN`, and
Phase 0 is the only way to change that.

---

## 20. References and evidence

| Claim | Source |
|---|---|
| Model and enum inventory | `backend/prisma/schema.prisma` |
| Server-computed deadline | `Attempt.expiresAt` comment; `backend/src/modules/academics/domain/attempt-deadline.js:7,27` |
| Grace config + validation | `backend/src/core/config/index.js:103,211` |
| Authz middleware | `backend/src/core/middlewares/auth.middleware.js:21,160,188` |
| Error envelope + codes | `backend/src/core/errors/errors.js:1-15` |
| Whole-request validation | `backend/src/core/middlewares/validate.middleware.js` |
| Upload allowlist + magic bytes | `backend/src/core/middlewares/upload.middleware.js:25,42,55,73,86,95` |
| Avatar storage path | `backend/src/modules/auth/services/user.service.js:178` |
| Import temp file mode | `backend/src/modules/academics/services/import.service.js:319` |
| Audit / activity models | `schema.prisma` (`AuditLog`, `ActivityLog`, `Notification`) |
| API mounts | `backend/src/index.js:180-205` |
| CSRF exemption pattern | `backend/src/index.js:145-152` |
| Deployment topology | `docker-compose.prod.yml` |
| Business rules referenced | `docs/architecture/business_rules.md` (BR-2.6, BR-5.9, BR-5.17, BR-7.x, BR-8.x) |
| Existing roadmap and status | `task.md`; `docs/architecture/app-completion-and-redesign-roadmap.md` |
| One-teacher deployment | `schema.prisma:396` (`DEC-3`) |
| Multi-role accounts | `schema.prisma:251` |

---

## 21. Current project status

```
DOCUMENTATION COMPLETED — IMPLEMENTATION NOT STARTED
```

| Field | Status |
|---|---|
| Phase 0 execution | **`PARTIAL`** — see Section 22 |
| Phase 0 preparation | **`COMPLETED`** — test list, classification, native-platform matrix and execution order recorded in Section 14 |
| Packet Tracer installation | **`PERFORMED`** (Windows, `9.0.1.0858`, by the owner, manually) |
| GUI-automation route | **`CLOSED`** — `P-A2B`, Section 22 |
| `.pka` generation route | **`UNDECIDED`** — blocking owner decision, Section 22.4 |
| Implementation | **`NOT STARTED`** |
| User approval for execution | **`GRANTED`** for the P-A2B investigation (2026-12-07); required again for the next phase |

- **The GUI-automation route is closed (Section 22).** Packet Tracer's own GUI cannot be
  driven programmatically in a way that satisfies the owner's **zero-click** requirement.
- **What was actually executed on 2026-12-07:** Packet Tracer `9.0.1.0858` was launched
  programmatically (ready in 15–19 s); a PT Script Module `TOPOS PA2B` /
  `com.topos.pa2b` was created, configured with four privileges (`Activity`,
  `File Operations`, `Get Network Info`, `Change Network Info`; `IPC` **off**), exported
  to `topos_pa2b.pts`, and registered. **Its script never executed** — the UIA text path
  does not reach the Qt document model, and the Debug console was inert.
- **No `.pka` was generated. No assessment result was read back.** The probe was never run.
- **Nothing in the TOPOS application was changed** — no source, schema, migration,
  dependency, environment, CI/CD or deployment file.
- **Q1 and Q2 are SETTLED**, from authenticated NetAcad evidence observed 2026-12-06:
  Packet Tracer **`9.0.1`**, on **Windows 11**, **macOS 12 or newer**,
  **Ubuntu 22.04 / 24.04 LTS**, all amd64/x86-64 (Section 17).
- **All three installer packages have been obtained and inspected read-only**
  (Section 17): Windows `.exe` (build `9.0.1.858` / `9.0.1.0858`, Authenticode
  **Valid**), macOS `.dmg` (UDZO/APFS; **signature and notarization NOT CHECKED**), and
  Ubuntu `.deb` (`Version: 9.0.1`, `Architecture: amd64`; `_gpgorigin` present,
  **cryptographically unverified**). **No installer was mounted, executed or installed.**
- **Not yet done:** no Packet Tracer installation, no launch, save, reopen, collection,
  compatibility or concurrency test on any platform. **Phase 0 technical tests: NOT
  STARTED.**
- **Cross-platform build metadata is INCOMPLETE** — only the Windows installer declares
  a build; the `.deb` carries no build and the `.dmg` exposes no version by read-only
  means.
- **No code, schema, migration, dependency, environment, CI/CD or deployment file was
  changed.** This document is the only artefact produced; the working tree contains exactly one new path.
- **No commit and no push** were performed.
- **Release status of this feature:** design and planning only. It is not
  implemented, not validated, and not shippable.

**The next action is small and technical:** the three packages are in hand; what remains
before Phase 0 can produce reproducible evidence is to **install one Packet Tracer per
platform**, and — on macOS only — to **verify the DMG's signature and notarization**
with `codesign`/`spctl`/`stapler`, which this Windows host cannot do. The Ubuntu
`_gpgorigin` can be verified separately against Cisco's published key if one exists.
Until then the project stays in the design stage.

---

## 22. P-A2B — GUI automation closure and the zero-click route (2026-12-07)

### 22.1 The requirement that closed this route — owner statement

> *"The teacher creates a TP in TOPOS and wants to see it — everything must be automatic,
> so it has to work by itself."* — owner, 2026-12-07

**Zero clicks.** No human interaction with the Packet Tracer GUI is permitted at any point in
the teacher or student flow. This is a **product requirement**, not a preference.

### 22.2 What was attempted, and what was observed

On the installed Windows build (`9.0.1.0858`), Packet Tracer's own GUI was driven through
Windows UI Automation (UIA) in order to author and start a PT Script Module programmatically.

| Method | Result | Evidence |
|---|---|---|
| Launch PT from a process | **works** — ready in 15–19 s, no elevation | `Start-Process` → window handle + non-empty title |
| Read/navigate menus, tabs, fields, checkboxes | **works** | `Extensions → Scripting → New PT Script Module` driven by accessible name |
| `ValuePattern.SetValue` into the Qt script editor | **does not reach the document model** | 97-char marker read back at 97 chars; Stop→Start produced **no engine effect** |
| `Save` on a registered module | **works**, rewrites its `.pts` with no dialog | `topos_pa2b.pts` `2,044 B` → `569 B` (SHA of the rewritten file recorded in session) |
| Native dialog buttons (`Enregistrer`, `Ouvrir`) | **no UIA patterns; `BM_CLICK` and `WM_COMMAND` inert** | `GetSupportedPatterns()` = `[]`; neither message produced any effect |
| Window activation (`AttachThreadInput` + `SetActiveWindow` + `SetFocus`) | **intermittent** | forced `True` once, `False` minutes later on another window |
| Debug Dialog console | **inert** | `1+1`, `!!!`, `dprint("X")`, `typeof dprint`, and `addDevice(...)` all produced **no output and no workspace change**; module reported `(Running)` |
| UIA itself, late in the session | **COM timeouts** (`0x80131505`) on repeated `FindAll` | reproducible degradation |

Also observed: `SendKeys` **swallows parentheses**, so any statement containing `()`
must be delivered through the clipboard, never typed.

### 22.3 Conclusion

**Driving the Packet Tracer GUI is not a viable implementation route for this product.**

Reasons, in order of weight:

1. **It cannot satisfy the zero-click requirement.** Several essential steps — choosing an
   export path, confirming a file picker — have **no programmatic activation path at all**.
2. **It is environment-dependent**: it requires an interactive desktop session.
3. **It is version-fragile**: it depends on Qt widget class names and accessibility internals
   that any Packet Tracer update may change.
4. **It degraded within a single session** — the automation stopped responding reliably.

> ## `P-A2B: CLOSED — GUI automation not viable.`

This closes the automation route; it does **not** close the feature.

### 22.4 The routes that *can* satisfy zero clicks

**(A) Signed File Script Module embedded in the `.pka` — preferred**

A *File Script Module* starts automatically when the `.pka` is opened. Its only interaction is
a privilege-consent prompt, and that prompt itself offers `Always from Same Publisher` /
`Never from Same Publisher` (**observed** in the Scripting Interface). Signing the module with
a stable publisher certificate (`PKCS#12`) therefore converts consent into an **automatic,
zero-click** decision.

**(B) ExApp over IPC**

An external process controls Packet Tracer through its documented IPC API without touching the
GUI. Registration uses `meta.exe`, which is a **command-line** tool and therefore scriptable.
Requires Packet Tracer running with remote applications enabled.

**Both routes share one unresolved precondition:**

> **Who generates the `.pka`?**

- If **TOPOS** generates it, the container format and its crypto must be produced independently
  of Packet Tracer. — **`UNVERIFIED`**
- If Packet Tracer generates a **template** once and TOPOS parameterises it, replacing content
  inside that template must be understood. — **`UNVERIFIED`**

This is now the **blocking owner decision** for the feature.

### 22.5 What remains unproven

- No `.pka` has been generated by any means.
- No File Script Module has been signed, or auto-accepted by publisher identity.
- No ExApp has been registered or connected.
- No Packet Tracer assessment result has been read back.

### 22.6 Artefacts produced by this investigation

| Artefact | Location | Note |
|---|---|---|
| Probe script | `%LOCALAPPDATA%\Temp\pt-p-a2b\probe.js` | 2,675 B — never executed |
| Exported Script Module | `%USERPROFILE%\Cisco Packet Tracer 9.0.1\extensions\topos_pa2b.pts` | 569 B (post-`Save`); registered in PT as `TOPOS PA2B` / `com.topos.pa2b` |
| Two 0-byte text files | same `extensions` folder | `Nouveau Document texte*.txt` — **not created by this work**, left in place |

No `.pka` was generated. No TOPOS source, schema, migration or configuration was modified.

---

## 23. PoC (B) — Script Module route: checkpoint (2026-12-08)

The owner selected the Script Module route as a **PoC only** — explicitly **not** an
architectural conversion — because `.pts` auto-registration from the user extensions
directory is **verified**, whereas the ExApp route requires a manual `Add` (Section 22.7 /
decision D13).

### 23.1 Result

| Item | Status |
|---|---|
| `.pts` auto-registration from user extensions | **VERIFIED** |
| `Launch` / `Stop` / editor control via UI Automation | **VERIFIED** |
| Saved script is present in the module (94 characters) | **VERIFIED** |
| `Run File` invocation | **OBSERVED** |
| **`main()` execution** | **UNVERIFIED** |
| **A verifiable output channel** | **BLOCKED** |
| `.pka` generation | **NOT TESTED** |

### 23.2 What was established

- The script content **does reach the module**: the editor showed the exact 94-character
  marker after `Save`, a Packet Tracer restart, and a reopen. The earlier hypothesis that
  `ValuePattern.SetValue` never commits is therefore **not the whole story** — the content
  survived.
- The module starts and reports `(Running)`.
- A robust UI Automation navigation routine (re-discover from roots, collapse-then-expand,
  bounded retries, verify each submenu before continuing) reached the module editor
  **12/12 steps** — the earlier navigation flakiness was a routine defect, not a platform limit.
- `Run File` and `Start` both expose `InvokePattern` and were invoked **without exception**.

### 23.3 What could not be established

**No readable output channel exists for the script engine in this environment.** Three were examined:

| Channel | Result |
|---|---|
| Debug Dialog (`m_debugTE`) | empty — 14-character placeholder only |
| Packet Tracer log files (`logs\*.log`) | base64-encoded; **zero** plaintext occurrences of `PASTE`, `dprint`, `main()`, `error`, `Exception` |
| `Extensions → IPC → Log …` | dialog opens, content **empty** |

Consequently `main()` may or may not have executed — **`UNVERIFIED`**, not refuted.

A fourth, arbitrary channel is **not** recommended without new evidence.

### 23.4 Architectural conclusion

> **The Script Module route has verified automatic registration, but its execution
> cannot currently be verified. It therefore cannot be adopted as the TOPOS automation
> adapter at this time.**

### 23.5 Epistemic boundary

- The **Script Module route is not judged failed** — it is blocked at the verification step.
- **Packet Tracer is not judged un-automatable.** Only this path reached the limit of
  available evidence.
- Verification is a **mandatory** architectural requirement (D14); an adapter whose
  execution cannot be observed cannot satisfy it.
- **No TOPOS change is required.** `HEAD = d83fc83`; no source, schema, migration or
  configuration was modified. The original seed `.pka` was never altered.

---

## 24. Gate B — SUCCESS: automated `.pka` generation proven (2026-12-08)

> ## `GATE B: SUCCESS`

### 24.1 The correcting finding

Section 23 concluded that the script engine produced no output. **That conclusion was
wrong, and the error was ours, not Packet Tracer's.**

`PtApp.BaseDebugDialog.m_simpleDebugWidget.m_debugTE` is a **`QTextBrowser`**. It exposes
**`Text.Pattern`**, not `Value.Pattern`, and its `Name` property only ever holds the
placeholder `"Debug Messages"`. Every earlier "empty Debug output" reading came from
querying `.Name`. **The output was present the entire time** — we were reading the wrong
Automation property.

Corrected reading method (verified):

```
element.GetCurrentPattern(TextPattern.Pattern).DocumentRange.GetText(-1)
```

### 24.2 Everything re-verified after the correction

| Item | Status | Evidence |
|---|---|---|
| Script Module auto-registration from user extensions | **VERIFIED** | module appears in `Configure PT Script Modules` with no `Add` |
| Script engine evaluates the script | **VERIFIED** | engine reported `Error: TOPOS-MARKER-ENGINE-EVALUATED` from a top-level `throw` |
| `main()` is invoked | **VERIFIED** | `BUILD`/`PROBE`/`ASSESS` lines produced by `main()` |
| `dprint()` works | **VERIFIED** | full lines readable via `Text.Pattern` |
| Script injection | **VERIFIED** | `ValuePattern.SetValue` **works** and persists through `Save` |
| `ipc.appWindow()` · `getActiveWorkspace()` · `getLogicalWorkspace()` | **VERIFIED** | returned objects |
| `LogicalWorkspace.addDevice` / `createLink` | **VERIFIED** | returned `Switch0`, `PC0`, `true` |
| **`fileOpen(seed.pka)` → `ActivityFile`** | **VERIFIED** | `getClassName()` = `ActivityFile`, `isActivityFile()` = `true` |
| **`fileSaveAs(new .pka)`** | **VERIFIED** | real `.pka` written; `getSavedFilename()` updated |

### 24.3 The generated artifact — end-to-end proof

| Item | Value |
|---|---|
| Generated file | `OUT_activity.pka` — **177,843 B** |
| SHA-256 | `61038CB8C81CEE6481368D35AFA617473BEC6E5662E5ED51914DC11760A7C214` |
| Seed (disposable copy) | `seed_activity.pka` — 161,620 B, SHA-256 `C18B3AC9…6A5D76` |
| Original `sokoban.pka` in `Program Files` | **untouched**, `IsReadOnly = True`, hash unchanged |

Reopened the generated file and read its activity layer:

```
isActivity=true | items=2 | scoreCount=2 | countdown=10000
compTree=OK | ansNet=OK | initNet=OK
```

**The assessment layer survives generation**: 2 assessment items, scoring, comparator
tree, **answer network** and **initial network** are all present and readable.

### 24.4 The working pipeline (zero human GUI interaction)

1. Packet Tracer launched by process.
2. A PT Script Module auto-registers from `%USERPROFILE%\Cisco Packet Tracer 9.0.1\extensions\<id>.pts`.
3. Script injected with `ValuePattern.SetValue`, committed with `Save`.
4. Module `Start` → script engine evaluates the file → `main()` runs.
5. `ipc.appWindow().getActiveWorkspace().getLogicalWorkspace()` → build/modify topology.
6. `fileOpen(<seed>.pka)` → the active file becomes an **`ActivityFile`**.
7. `fileSaveAs(<new>.pka)` → a genuine `.pka` is written.
8. Reopen and read back via the ActivityFile API for validation.
9. Diagnostics read from the Debug Dialog via `Text.Pattern`.

### 24.5 Verified ActivityFile API (JS bridge surface)

Discovered by enumerating the live object. These are **methods on the ActivityFile
object**, not on `ipc`:

`getComparatorTree` · `getAssessedComparatorTree` · `getAnsNetworkFile` ·
`getInitNetworkFile` · `getAssessmentItemsCount` · `getAssessmentScoreCount` ·
`getCorrectAssessmentItemsCount` · `getCorrectAssessmentScoreCount` ·
`getConnectivityCount` · `getCountDownTime` · `getCompletedFeedback` ·
`getActivityScriptEngine` · `addScript` · `addScriptFile` · `addDefaultScripts` ·
`getComponentList` · `duplicateDevice` · `confirmPassword` · `getCertInfo`

`appWindow` surface: `fileNew` · `fileOpen` · `fileOpenFromBytes` · `fileOpenFromURL` ·
`fileSave` · `fileSaveAs` · `fileSaveAsNoPrompt` · `fileSaveAsPkz` · `fileSaveToBytes` ·
`fileSaveAsync` · `fileSaveAsAsync` · `fileSaveAsPkzAsync` · `fileSaveToBytesAsync` ·
`fileActivityWizard` · `getActivityWizard` · `getActiveFile` · `getActiveWorkspace` ·
`getBasePath` · `exit` · `deletePTConf`.

`ipc` surface: `appWindow` · `network` · `systemFileManager` · `userAppManager` ·
`options` · `simulation` · `commandLog` · `hardwareFactory` · `ipcManager` ·
`multiUserManager` · `registerEvent` · `registerDelegate` · `registerObjectEvent` ·
`unregisterEvent` · `unregisterDelegate` · `unregisterObjectEvent` ·
`getObjectByUuid` · `getObjectUuid` · `getClassName`.

### 24.6 Privilege mapping — EMPIRICALLY ESTABLISHED

The four privileges originally assumed were **insufficient**. Determined by bisection
against a live engine, reading the actual denial message
(`IPC Call ERROR: Workspace … does not have the necessary privilege for IPC call "getLogicalWorkspace"`):

| Privilege (UI label) | Needed for | Status |
|---|---|---|
| **`Application`** | **`getLogicalWorkspace`** — workspace access. Counter-intuitive, but **empirically required**. | **VERIFIED** |
| `Get Network Info` | network read | VERIFIED (in working set) |
| `Change Network Info` | `addDevice` / `createLink` | VERIFIED (in working set) |
| `File Operations` | `fileOpen` / `fileSaveAs` | VERIFIED (in working set) |
| `Activity` | activity layer | VERIFIED (in working set) |
| `Miscellaneous UI` · `Change User Interface` · `Simulation` · `User Preferences` | — | enabled during bisection; **not isolated as independently required** |
| `IPC` · `Multiuser` | — | **never enabled** |

**Honest limit:** the bisection was cumulative, so the **minimal** set is not yet
established — but `Application` is the decisive one, and `IPC` was never needed.

### 24.7 Consequences for the decision register

- **D12 is resolved in the `template` direction.** The `.pka` is produced by
  **Packet Tracer itself**, driven by automation, starting from a seed activity.
  TOPOS never reimplements the container format or its crypto.
- **D14 is satisfied**: the artifact was produced, reopened, and verified via
  `isActivityFile()` and its contents.
- **D13 is unchanged** — the *manual `Add`* problem applies to **ExApp** registration
  only. The **Script Module** route registers automatically, so the zero-click
  requirement is met by this path.
- **D15 honoured**: no broader claim is made beyond what was measured.

### 24.8 What is still NOT proven

- Creating an `ActivityFile` **without a seed** — `fileSaveAs` on a fresh network writes
  `.pkt` (observed: `gen.pka` → `gen.pka.pkt`). A seed activity is currently required.
- **Writing** assessment items (`getComparatorTree()` + `addChildNode` equivalents) —
  only **reading** was exercised.
- Instruction pages, per-item scoring authoring, countdown setting.
- Executing grading (`runConnectivityTests`, `getAssessedComparatorTree` scoring run).
- Any TOPOS integration — none exists.

### 24.9 Reproducible artefacts (isolated temp, nothing in TOPOS)

`%LOCALAPPDATA%\Temp\topos-pt-investigation\` — `seed_activity.pka`,
`OUT_activity.pka` (+SHA-256), `ToposAgent.*`, `canvas_*.png`, `agent_report.txt`.
A tech-note candidate script also exists at
`%USERPROFILE%\Cisco Packet Tracer 9.0.1\extensions\topos_pa2b.pts` (1,000 B).

### 24.10 Anomaly to record

Each module run also logs a `SyntaxError: Expected token ')'` **in addition to** the
current script's correct output. The current script always executes fully, so this is a
**stale artefact** carried across runs — the module script list contains exactly one file
(`Script0.js`), so it is not an extra script. **Not explained; must be resolved before
production.**

### 24.11 Assessment-tree writing API — discovered (not yet exercised)

The comparator tree root is named **`Network`** (the standard PT activity root). The
**complete `TreeNode` API**, enumerated from the live object, contains the write methods
needed to author assessment items:

| Purpose | Methods |
|---|---|
| **Write** | **`addChildNode`** · **`setNodeName`** · **`setNodeValue`** · **`setCheck`** · **`setIncorrectFeedback`** |
| Read | `getNodeName` · `getNodeValue` · `getComparatorClass` · `getCheckType` · `getNodeId` · `getParentNode` · `getChildCount` · `getChildNodeAt` · `getChildNodeBy` · `getChildNodeByFullId` · `getCheckOnlyTree` |
| Scoring | `getCheckLeafCount` · `getCheckLeafPoints` · `getCompPointPair` · `getLeafCount` · `getTotalLeafPoints` · `getTotalLeafPointsByComponent` · `getCheckLeafCountByComponent` · `getCheckLeafPointsByComponent` |
| Variables | `getVariableName` · `getVariableToString` · `isVariableEnabled` |
| Events | `registerObjectEvent` · `registerEvent` · `registerDelegate` · `unregisterObjectEvent` · `unregisterEvent` · `unregisterDelegate` |

**Do not use `getChildAt`** — the correct accessor is **`getChildNodeAt`**. (`getChildAt`
does not exist; it throws `TypeError`.)

### 24.12 OPEN — assessment item writing not yet proven

The write test **did not complete**. Two concrete obstacles were hit, both recorded here
because they are *implementation requirements*, not incidental noise:

1. **`addChildNode` argument contract is not yet known.** The Java declaration is
   `addChildNode(TreeNode, ComparatorClass, String, String, String, boolean)`; the JS
   method on the node has a **different arity**, and `ComparatorClass` is not exposed as a
   discoverable global (`typeof ComparatorClass` was not confirmed). It must be derived
   empirically — the first attempt produced no result because of obstacle 2.

2. **A modal "Save As" file dialog blocks the script engine.**
   With an activity open, an operation raised a native `#32770` file picker
   (`Enregistrer` / `Annuler`, `Edit id=1001`, showing the `extensions` folder).
   A modal dialog **suspends the script engine**, so the run produced no output at all.
   **Do not dismiss this dialog with `WM_CLOSE`** — doing so **terminated the Packet
   Tracer process**. Handle it by a defined, non-destructive means, or avoid triggering it.

**Status: `PENDING`.** `addChildNode` presence is `VERIFIED`; its **behaviour is
`UNVERIFIED`**. Per D14, no claim of "assessment authoring works" may be made until an
item is written, saved, reopened, and read back with the expected count change.

### 24.13 Safety findings from this session

- A **modal dialog suspends the script engine indefinitely** — every automated step must
  assume a dialog can appear and must be able to detect and clear it safely.
- **`WM_CLOSE` on a PT file dialog terminated Packet Tracer.** Any dialog handling must
  use a benign action (prefer `Annuler`/Cancel semantics) and must never assume
  `WM_CLOSE` is safe.
- Opening a `.pka` **switches Packet Tracer into Activity mode** and starts the activity
  timer (observed: an `PT Activity: 00:0m:ss` window). This changes the UI context for any
  subsequent automation step.
- The script engine **does not survive** a document-mode change without the module being
  restarted.

### 24.14 State at checkpoint (2026-12-08, 02:00)

| Item | Value |
|---|---|
| TOPOS | `HEAD = d83fc83`, staged 0, tracked 0 — **unchanged** |
| Original `sokoban.pka` | `IsReadOnly = True`, SHA-256 `C18B3AC9…144C` — **untouched** |
| Generated artifact | `OUT_activity.pka` — 177,843 B, SHA-256 `61038CB8…` |
| Module script | `topos_pa2b.pts` — 1,356 B (contains the last probe script) |
| Packet Tracer | **not running** (terminated while clearing the modal dialog) |

### 24.15 Assessment-tree WRITING — `addChildNode` VERIFIED (2026-12-08, 02:07)

The write call **succeeded**:

```
addChildNode(8, "TOPOSX", "1.1.1.1", "", true)   → no exception
```

Measured before/after on the same live activity:

| Metric | Before | After | Delta |
|---|---|---|---|
| `getComparatorTree().getChildCount()` | **8** | **9** | **+1** |
| `getComparatorTree().getLeafCount()` | **45** | **46** | **+1** |
| `getAssessmentItemsCount()` | 2 | 2 | unchanged |
| Modal dialog raised | — | **none** | — |

**Verified argument shape** — `addChildNode(comparatorClass:int, name:string,
value:string, arg4:string, check:boolean)`:

| # | Arg | Type | Observed |
|---|---|---|---|
| 1 | comparator class | **int** | `8` accepted; `getComparatorClass()` returns ints (`8` on structural nodes) |
| 2 | node name | string | `"TOPOSX"` |
| 3 | node value | string | `"1.1.1.1"` |
| 4 | (not yet identified) | string | `""` accepted |
| 5 | check flag | boolean | `true` accepted |

**Important correction:** `getAssessmentItemsCount()` did **not** change, so it does not
count comparator-tree children. **`getLeafCount()` is the metric that tracks authored
items**, and `getChildCount()` tracks tree structure. Any validation logic must use the
right one.

**Artifact produced by the write test**: `OUT2_activity.pka` — **174,097 B**,
SHA-256 `D5D7CEC8FBE476E710F692B170A59DB546DB794F8DA48C6CCB207FF393A3E672`.
(The save and the file write are proven by size and a distinct hash; the item's survival
across a reopen is **not yet** proven — see below.)

### 24.16 The assessment tree is self-describing — instructions ARE authorable

A clean read of the seed's comparator tree revealed its shape:

```
root = "Network", childCount = 8
  c0 | Instruction   | cls=8 | children=1
       g0.0 | User Note | value=1
  c1 | Resource      | cls=8 | children=2
       g1.0 | wattage | value=20
       g1.1 | cost    | value=1000
  … 6 more
  leafCount = 45
```

Two consequences:

- **Instruction pages are represented as a `Instruction` node in the same tree**, with
  `User Note` children. Instruction authoring is therefore **reachable through the same
  `addChildNode` mechanism** — it does not require the Activity Wizard GUI. *(Presence
  `VERIFIED`; authoring behaviour `UNVERIFIED`.)*
- `getComparatorClass()` returns an **integer**, matching a `COMP_CLASS_*` ordinal. `cls=8`
  appears on structural nodes; the exact ordinal↔name table is **not yet established**
  (the Java enum order suggests `COMP_CLASS_ALL`, but that is `INFERRED`, not proven).

### 24.17 `SyntaxError: Expected token ')'` — RESOLVED

The recurring syntax error was a **stale script revision**. After injecting a fresh,
syntactically valid script and saving, a clean run produced **only** the expected output
line and **no** `SyntaxError`. It is not a defect in the mechanism.

### 24.18 What remains before this is a product

| Area | Status | Note |
|---|---|---|
| Write an assessment item | **VERIFIED** | `addChildNode` proven; counts move |
| **Item survives save → reopen** | **UNVERIFIED** | `OUT2_activity.pka` written; reopen verification was interrupted when PT exited |
| Instruction pages | **UNVERIFIED** | `Instruction` node exists and is reachable; writing not tried |
| Per-item scoring / points | **UNVERIFIED** | `getCompPointPair`/`getCheckLeafPoints` exist, not exercised |
| Countdown configuration | **UNVERIFIED** | `getCountDownTime` readable (`10000`); no setter identified |
| Grading execution | **UNVERIFIED** | `getAssessedComparatorTree` exists, never run |
| TOPOS integration | **NOT STARTED** | nothing exists |
| **Dialog-safety in the adapter** | **REQUIRED** | a modal dialog suspends the engine; `WM_CLOSE` killed PT |

### 24.19 Operational hazard observed twice

Packet Tracer **exited on its own twice** during this work — once when a modal file dialog
was cleared with `WM_CLOSE`, and once at the end of the save-and-reopen round trip. Both
times the `.pka` on disk was **already written and intact**, but the in-flight diagnostics
were lost. **An automation adapter must therefore treat Packet Tracer as crash-prone and
must never hold the only copy of a result in the script engine's output.** Results must be
persisted to disk (counters written into a log file by the script) rather than read back
from the Debug Dialog.

**The disk channel adopted instead of file logging — and it works:** encode the result in
the **saved filename**, e.g.
`fileSaveAs("…/OUT3_b" + ccBefore + "-" + leafBefore + "_a" + ccAfter + "-" + leafAfter + ".pka")`.
The filename survives a crash; the Debug Dialog does not. This is now the diagnostic
channel of choice for this adapter.

### 24.20 CRITICAL NEGATIVE RESULT — `addChildNode` is memory-only; it does NOT persist

The strongest test in this whole investigation, and it **failed**:

| Step | Observation |
|---|---|
| Open seed | `cc=8`, `leaf=45` |
| `ct.addChildNode(8, "TOPOSX", "1.1.1.1", "", true)` | no exception |
| Re-read counts **in the same session** | `cc=9`, `leaf=46` — **the mutation is real in memory** |
| `fileSaveAs("OUT3_b8-45_a9-46.pka")` | returned success; file written, 174,110 B |
| **Kill Packet Tracer, start a brand-new session** | — |
| **Reopen `OUT3_b8-45_a9-46.pka`** | **`cc=8`, `leaf=45`, the added node is `NONE`** |

> **Conclusion: `addChildNode` on the object returned by `getComparatorTree()` mutates a
> working copy in memory. `fileSaveAs` writes the _original_ assessment model, not the
> mutated tree. The authored item is silently discarded on save.**

This is a **silent data-loss failure mode** — the save reports success, the counts moved,
and nothing about the call sequence looks wrong. An implementation trusting
`addChildNode` + `fileSaveAs` would ship exams with **no assessment items** while believing
they had them.

### 24.21 Why — and the candidate fixes (all `UNVERIFIED`)

The binary contains an activity serialization event bridge:

```
EVENT_MANAGER.addEventHandler(OnSerializeEvent.prototype.Type,   saveProfModel);
EVENT_MANAGER.addEventHandler(OnDeserializeEvent.prototype.Type, loadProfModel);
```

Persistence therefore runs through `OnSerializeEvent` against the **assessment model**, not
through the tree object the script was handed. Candidate ways to make the write stick —
**each must be tested, none is established**:

1. **`setCheck(...)` on the added node** — a node may only be recorded when it is checked.
2. **`getAssessedComparatorTree()`** instead of `getComparatorTree()` — a different object
   may be the persistent one.
3. An explicit **serialize/commit trigger** (fire `OnSerializeEvent`, or use
   `getActivityScriptEngine()` + `AssessmentModel.addScriptDataStore`).
4. `addDefaultScripts` / `addScript` may need to run first so the activity has an
   assessment model able to accept items.

### 24.22 Revised status

Three commit variants were tested against the persistence failure. **All three failed
identically** — the mutation is visible in memory and silently discarded on save:

| Variant | Sequence | After fresh-session reopen |
|---|---|---|
| #0 baseline | `addChildNode` → `fileSaveAs` | `cc=8`, `leaf=45`, node absent — **REFUTED** |
| #1 `setCheck` | `addChildNode` → `setCheck(true)` → `fileSaveAs` | `cc=8`, `leaf=45`, node absent — **REFUTED** |
| #3 `refreshAssessmentItemsView` | `addChildNode` → `AssessmentModel.refreshAssessmentItemsView()` → `fileSaveAs` | `cc=8`, `leaf=45`, node absent — **REFUTED** |

Evidence files (filename encodes the observed counts at save time, then at reopen):
`OUT3_b8-45_a9-46.pka` → reopened `V_act1_cc8_lf45_nodeNONE…`;
`S1_SET_b8-45_a9-46.pka` → reopened `V2_a1_cc8_lf45_nNONE`;
`S2_OK_b8-45_a9-46.pka` → reopened `V3_a1_cc8_lf45_nNONE`.

> **`addChildNode` on the object returned by `getComparatorTree()` is a dead end for
> authoring.** It mutates a working copy that Packet Tracer never serializes. No combination
> of `setCheck` or `refreshAssessmentItemsView` changes this.

### 24.23 Remaining candidates — untested

| # | Candidate | Rationale |
|---|---|---|
| 4 | **`resetActivity()`** (ActivityFile method) | may rebuild the assessment model from the tree |
| 5 | **`AssessmentModel.setInstruction()` / `setAssessmentItemFeedback()`** | these are *model*-level writers, not tree writers — the more likely authoring surface |
| 6 | **`getAssessedComparatorTree()`** instead of `getComparatorTree()` | a different object may be the persistent one |

### 24.24 What the complete API makes reachable (all `VERIFIED` as present, `UNVERIFIED` in behaviour)

The full `ActivityFile` surface was enumerated (no truncation), and it covers **every**
capability the product needs — only the *persistence contract* is unresolved:

| Capability | Methods present |
|---|---|
| Instruction pages | `insertInstructionPage` · `removeInstructionPage` · `getInstruction` · `getInstructionCount` · `getCurrentInstruction` · `nextInstructionPage` · `prevInstructionPage` |
| Timer | `setCountDownTime` · `setTimerType` · `setTimeElapsed` · `getCountDownTimeLeft` · `getTimerType` |
| Grading | `runConnectivityTests` · `getPercentageComplete` · `getPercentageCompleteScore` · `getLastConnectivityTestCorrectCount` · `getLastConnectivityTestResultAt` |
| Commit / reset | `resetActivity` · `resetScriptEngine` |
| Feedback | `setCompletedFeedback` · `setInCompleteFeedback` · `setNetworkDescription` · `setDynamicPF` |
| Networks | `getInitNetworkFile` · `getAnsNetworkFile` · `getUserNetworkFile` · `getVarNetworkFile` · `getCurrentNetworkFile` |
| Scripts | `addScript` · `addScriptFile` · `addDefaultScripts` · `removeScript` · `getScriptEngine` |

`AssessmentModel` (available as a **global object** in the script scope) adds:
`setInstruction` · `setAssessmentItemFeedback` · `getAssessmentItemValue` ·
`getAssessmentNodeChildrenAsList` · `refreshAssessmentItemsView` · `peakAssessmentItemID` ·
`getInstructionsHTML` · `evaluateInstructionsJavaScript` · `printDebug` · `clearDebug` ·
`getRunningConfig` · `getStartupConfig` · `isAssessmentItemCorrect` · `firePDU`.

`ComparatorClass` is **`undefined`** in the script scope — comparator classes must be
passed as **integers** (`8` observed on structural nodes).

### 24.26 Method signatures ARE discoverable at run time — no guessing needed

The bridge **validates argument count and reports it**: calling a method with too few
arguments throws `Error: Insufficient arguments`. This is a reliable, non-destructive
signature-discovery mechanism, and it should be the standard technique for this adapter.

Probing results:

| Method | Arity probed | Outcome |
|---|---|---|
| `AssessmentModel.setInstruction` | 1, 2 | `OK`, returns **`undefined`** (no success signal) |
| `AssessmentModel.setAssessmentItemFeedback` | 2, 3 | `OK`, returns **`boolean true`** |
| `AssessmentModel.getAssessmentNodeChildrenAsList` | 1–2 | `Insufficient arguments` |
| same | **3, 4, 5** | **`OK`, returns `object`** ✅ |
| `AssessmentModel.getAssessmentItemValue` | 1–2 / **3, 4** | `Insufficient arguments` / **`OK`, returns `string` — `"__NULL__"` when absent** |
| `AssessmentModel.getTotalItemCountByComponent` | **3, 4** | **`OK`, returns `number`** (`0`) |
| `AssessmentModel.peakAssessmentItemID` | 0, 1 | `Insufficient arguments` — needs **2+** |

Two durable facts fall out of this:

- **The item addressing scheme is 3-part** — every working read took exactly three
  arguments (`getAssessmentNodeChildrenAsList`, `getAssessmentItemValue`,
  `getTotalItemCountByComponent` all became callable at 3).
- **`"__NULL__"` is Packet Tracer's sentinel for a missing value.** Any validation logic
  must treat it as null, not as a string.

### 24.27 AssessmentModel writers — the user's caution was correct

Neither candidate is an item creator:

| Method | Returns | Verdict |
|---|---|---|
| `setInstruction` | `undefined` | accepts input, gives **no success signal**; by name it writes the **instruction page**, not items — **matching the owner's concern** |
| `setAssessmentItemFeedback` | `true` | writes **feedback for an existing item**; it does not create one |

**No `AssessmentModel` method was found that creates an assessment item.** Item creation
appears to live only in the comparator-tree API, whose persistence is `REFUTED`
(Section 24.22).

### 24.28 Status summary

### 24.29 `getAssessedComparatorTree()` returns a DIFFERENT tree — and accepts writes

This is the most promising result since the persistence failure.

| Call (same session, same seed) | `getChildCount()` |
|---|---|
| `getComparatorTree()` | **8** |
| **`getAssessedComparatorTree()`** | **2** |

**They are not the same tree.** `getComparatorTree()` is the authoring/comparator tree;
`getAssessedComparatorTree()` is a separate, smaller tree — presumably the *assessed* one.

`addChildNode` on the assessed tree **succeeded and the file was written**:

```
T1_b2_a3.pka    174,413 B
T1 saved C:/Users/pacoy/AppData/Local/Temp/topos-pt-investigation/T1_b2_a3.pka
```

Decoded filename: assessed tree had **2** children, `addChildNode` raised it to **3**, and
`fileSaveAs` wrote **174,413 B**.

**Persistence across a fresh session is `UNVERIFIED`.** The verification run after a full
Packet Tracer restart did not produce its evidence file — the reopen step in that script
failed before the save (the Debug window was absent, so the exact error was not captured).
**This must be re-run in a clean session before any conclusion is drawn.**

### 24.30 Method-signature discovery is now a proven technique

Because the bridge reports `Error: Insufficient arguments`, every API signature can be
derived empirically without guessing. Minimum arities established so far:

| Method | Minimum arity | Returns |
|---|---|---|
| `getAssessmentNodeChildrenAsList` | **3** | object |
| `getAssessmentItemValue` | **3** | string (`"__NULL__"` when absent) |
| `getTotalItemCountByComponent` | **3** | number |
| `peakAssessmentItemID` | **> 1** (2 was still insufficient at 1; needs ≥2) | — |
| `setInstruction` | 1 | `undefined` |
| `setAssessmentItemFeedback` | 2 | `boolean` |

**`"__NULL__"` is Packet Tracer's missing-value sentinel** and must be treated as null.

### 24.31 Revised status summary

### 24.32 DECISIVE: `getAssessedComparatorTree()` also does NOT persist — 4 variants refuted

Fresh-session verification of `T1_b2_a3.pka` (written with the assessed tree at **3**
children):

```
OPEN=0 | ISACT=true | ASSESSED=2 | COMPARE=8
```

**`ASSESSED` came back as `2`** — the value it had before the write. The added node was
discarded, exactly as with `getComparatorTree()`.

**Four independent variants are now `REFUTED`:**

| # | Variant | After fresh-session reopen |
|---|---|---|
| 1 | `getComparatorTree().addChildNode` → save | discarded |
| 2 | + `setCheck(true)` | discarded |
| 3 | + `AssessmentModel.refreshAssessmentItemsView()` | discarded |
| 4 | **`getAssessedComparatorTree().addChildNode` → save** | **discarded** |

### 24.33 What `getAssessedComparatorTree()` actually is

The two trees are distinct, and both are **stable across sessions** (they reproduce the
seed's own values on a cold open):

| Tree | Children on the seed | Meaning |
|---|---|---|
| `getAssessedComparatorTree()` | **2** | equals `getAssessmentItemsCount()` = 2 — **this is the assessment-items tree** |
| `getComparatorTree()` | **8** | the authoring/comparator tree (`Instruction`, `Resource`, …) |

So the object that represents the assessment items **was** found and addressed correctly —
it simply does not accept persistent writes through `addChildNode`.

### 24.34 The API exposes item *reading*, not item *creation*

The complete `AssessmentModel` surface contains exactly **two setters**:
`setInstruction` (writes an instruction page) and `setAssessmentItemFeedback` (writes
feedback for an existing item). **There is no item-creation method.**

Combined with §24.32, the evidence supports one conclusion:

> **Assessment-item creation is not exposed through the Packet Tracer script API.**
> Items can be *read*, *counted*, and given *feedback* — but not *created*.
> Item creation appears to be reserved to the **Activity Wizard**, a GUI-only authoring
> path.

**This is the honest end of the authoring investigation.** It is not a claim that Packet
Tracer cannot be automated — the opposite was proven for topology, file generation and
reading. It is the narrower, evidence-backed finding that **the assessment-item authoring
surface is closed to the script API.**

### 24.35 Consequence for the product

The product requirement (§7, and the "teacher never touches Packet Tracer" rule) needs the
`.pka` to contain assessment items authored automatically. The available routes are now:

| Route | Status |
|---|---|
| Script Module API (`addChildNode`) | **REFUTED** — 4 variants |
| `AssessmentModel` writers | **no creation method exists** |
| `resetActivity()` | untested, but it is a *reset* — unlikely to be a creation path |
| Activity Wizard GUI | works, but **violates the zero-click requirement** |
| A pre-authored template `.pka` whose items are fixed, with TOPOS only supplying topology and instructions | **the only route consistent with the evidence** |

**Recommendation:** re-scope so that **assessment items are authored once, in the Activity
Wizard, inside a template `.pka`** — and TOPOS automates everything else (topology, devices,
links, instructions, timer, saving, validation). This preserves §7 (a real `.pka` with a
real Packet Tracer assessment) and satisfies zero clicks for the teacher, at the cost of a
**fixed set of assessment items per template**.

**This is an architectural decision that requires the owner's approval.** It is not made
here.

### 24.36 Status summary (final for this session)
|---|---|
| Read assessment tree / items | **VERIFIED** |
| Generate `.pka` from seed (topology persists) | **VERIFIED** |
| `addChildNode` mutates in memory | **VERIFIED** |
| `addChildNode` persists to `.pka` | **REFUTED** (3 variants) |
| Instruction pages · scoring · timer · grading | API present, behaviour **UNVERIFIED** |
| TOPOS integration | **NOT STARTED** |

---

## 26. Gate C — implementation record

**Added 2026-12-08.** This section records what was *built*, not what was decided:
§7 is the workflow, §24–25 are the evidence, and this is the code that follows from
them. Three decisions were forced by implementation and are recorded here as **D19–D21**.
Anything not built is listed in §26.9, explicitly.

### 26.1 What the feature is, in one paragraph

A teacher opens a draft exam in TOPOS, chooses an approved template `.pka`, describes the
topology Packet Tracer should build, and presses **Test**. TOPOS queues a job, an adapter on
the Packet Tracer machine builds the topology inside a copy of the template, saves a real
`.pka`, reopens it, reads the assessment back, and reports measurements. TOPOS stores the
bytes itself, recomputes the digest over what it stored, decides the verdict from the
measurements against the template's own baseline, and only then allows **Submit**. The
teacher never opens Packet Tracer and never sees a score they supplied.

### 26.2 Backend surface

| Layer | File | Role |
|---|---|---|
| Domain | `domain/build-spec.js` | canonical specification, ceilings, SHA-256 identity |
| Domain | `domain/validation-report.js` | the 10 mandatory checks and the verdict rules |
| Domain | `domain/runtime-script.js` | generates the JS injected into Packet Tracer |
| Store | `services/artifact-store.js` | content-addressed, traversal-safe, outside `public/` |
| Service | `services/packet-tracer.service.js` | test orchestration, verdict, publication gate |
| Dispatch | `services/adapter-dispatch.js` | how a run reaches the Packet Tracer machine |
| Adapter | `adapter/index.js`, `adapter/watch.js`, `adapter/pt-automation.ps1` | builds one artifact |
| Queue | `queues/packet-tracer.queue.js`, `queues/workers/packet-tracer.worker.js` | BullMQ transport |
| HTTP | `routes/packet-tracer.routes.js`, `routes/packet-tracer-version.routes.js` | two audiences, two chains |
| Operator | `scripts/register-packet-tracer-template.js` | ingests an approved template |

**Two audiences, two chains.** A teacher reads the catalogue and manages their own version
through the ordinary session chain. The adapter reports results through
`authenticateAdapter`, a shared-secret check that **fails closed with 503 when
`PACKET_TRACER_ADAPTER_TOKEN` is unset**. They never share a chain: the adapter holds no
session, and a teacher must never be able to post a verdict about their own exam.

### 26.3 What the server refuses to trust

Every silent failure found during the investigation is answered by a specific refusal:

| Failure mode observed | Where it is caught |
|---|---|
| `fileSaveAs` returned `true`, content discarded (§24.32) | the verdict reads measurements, never the adapter's success flag |
| a percentage could be a placeholder | it is compared against the template's own recorded baseline, ±0.1 pt |
| the artifact could be tampered with in transit | the backend recomputes SHA-256 over the bytes it wrote; the adapter's claimed digest is only compared against that |
| a teacher could test, edit, publish | every run records the specification hash it validated, and the gate recomputes the current one |
| a stale callback could resurrect a superseded run | a terminal run is returned untouched, never rewritten |
| a `.pka` could be fetched by URL | the store lives outside `public/`; the upload allowlist is unchanged |
| a runtime error could reach a teacher | `errorMessage` is a fixed sentence; paths and stack traces go to the log only |

The adapter's own digest is treated as **advisory**. It exists to fail fast on a corrupted
transfer, not to authorise anything — that is `computeArtifactDigest()`'s job, over bytes the
backend received.

### 26.4 D19 — Dispatch mode: `local` or `watch`. **ACCEPTED**

The API and Packet Tracer are not necessarily on the same machine, and Packet Tracer exists
only on Windows. §5.3 already established, for the student agent, that "the backend pushes to
the agent" is impossible behind NAT. The same constraint applies here, so the mode is an
explicit configuration rather than a guess:

| Mode | When | Mechanism |
|---|---|---|
| `local` | Packet Tracer shares the API's machine | the worker spawns the adapter, `shell: false`, run id as one argv entry |
| `watch` | Packet Tracer is elsewhere | `adapter/watch.js` polls `POST /api/packet-tracer/runs/claim` |
| `none` | nothing is configured | every test fails with `ADAPTER_NOT_CONFIGURED`, by name |

`auto` (the default) resolves to `local` when the token is set and `none` otherwise.

### 26.4.1 Correction — `DEFAULT_ADAPTER_ENTRY` pointed at a file that does not exist

**Found 2026-12-08 during the pre-E2E configuration review (step 1 of the owner's
sequence), before any end-to-end run was attempted.** Recorded here because §26.8
originally presented the default path as working, and because the way it hid is more
instructive than the defect.

The constant counted three levels up from `services/`:

```
backend/src/modules/packet-tracer/services/  --..--> packet-tracer
                                             --..--> modules
                                             --..--> src          ← three is one short
```

so the default entry point resolved to `backend/src/adapter/index.js`. The real adapter is
`backend/adapter/index.js`. **Nothing failed at boot, and every test passed**, because the
test asserted `config.entry === DEFAULT_ADAPTER_ENTRY` — a tautology that proves the default
is *used* and never that it *points anywhere real*.

The consequence would have been a confusing E2E failure: the worker would spawn a
non-existent path, `node` would exit `1`, no report would arrive, and the run would fail
with `ADAPTER_NO_REPORT` **after the dispatch timeout** — which reads like an adapter fault
and would have sent the investigation in exactly the wrong direction.

**Fixed by removing the counting.** `DEFAULT_ADAPTER_ENTRY` now walks up to the nearest
ancestor containing `package.json`, which cannot be off by one and survives moving the file.
`readDispatchConfig` refuses to answer `local` for an entry that is absent or not on disk
(`auto` then answers `none`), and `spawnAdapter` rejects a null entry with
`ADAPTER_ENTRY_MISSING` instead of handing `spawn` a `null` argument. The test that could
not fail has been replaced by one that checks the filesystem.

**Verified after the fix:** `DEFAULT_ADAPTER_ENTRY` → `backend\adapter\index.js`,
`exists = true`; `auto` + token → `mode: 'local'`; `auto` without a token →
`mode: 'none'`. Packet Tracer suite **180 passed** (was 173; +7 assertions on this path).

**Owner review — 2026-12-08: ACCEPTED.** Three notes came back, two of them closing gaps
in the fix itself:

1. *"`findPackageRoot()` searches for the nearest `package.json` — confirm that the nearest
   one really is `backend`'s and not another package in a monorepo. The current test checks
   that `adapter/index.js` exists and that the folder is named `adapter`, but it does not by
   itself prove the identity of the package root."* — **Valid, and now closed.** A second
   test walks from the module up to the discovered root asserting that **nothing in between
   carries a manifest** (so it truly is the *nearest*), then reads `backend/package.json` and
   asserts `name === 'backend-js'` — identity taken from the manifest's own declaration, not
   from a folder name — and finally that the root owns `src/index.js` and
   `prisma/schema.prisma`, which no nested manifest could satisfy.
2. *The three code changes are accepted as reviewed.*
3. *`DEFAULT_STORAGE_ROOT` must not be folded into this fix; record it separately as
   `PENDING`.* — recorded in §26.9 item 10, not changed.

**The new assertion was proved able to fail**, because that is precisely the defect being
corrected here. A deliberate mutation — a `src/package.json` containing
`{"name":"MUTANT-NESTED-PACKAGE"}` — made **5 tests fail**, including
`resolves to the NEAREST package root` and `points at a file that actually exists`. The
mutant was removed and the suite returned to green. It also demonstrated the fallback behaves
correctly: with a nested manifest the entry resolves to `null` and `auto` degrades to `none`
rather than spawning the wrong path.

**Verification status, stated the way the owner recorded it.** The 179 (now 180) passing
tests and the `exit 0` lint are **observed from the implementer's own runs, not independently
reproduced by the owner**. The owner reviewed the diff by reading it. That distinction is kept
deliberately: a claim of "verified" should name who verified it, and one process can be
self-consistently wrong.


**The claim is race-safe without a lease table.** `QUEUED` is the offer and `RUNNING` is the
claim; the update's predicate includes the status, so two watchers that read the same
candidate produce exactly one `count === 1`. A read-then-write without the status in the
`where` would hand the same run to both, and two concurrent builds would contend for one
version.

**`watch` leaves the run `QUEUED`.** The worker deliberately does **not** mark it `RUNNING`:
that status *is* the offer a watcher claims, and consuming it here would hide the run for
good. The worker then waits for a verdict up to the dispatch timeout and fails the run with
`ADAPTER_NO_REPORT` if none arrives, so a dead watcher produces a named failure rather than
a run stuck in `QUEUED` forever.

### 26.5 D20 — Device labels, and specification schema version **2**. **ACCEPTED**

Implementation surfaced a defect in the v1 specification that would have made every link
fail:

> `addDevice(type, model, x, y)` returns the name **Packet Tracer chose** — `PC0`,
> `Switch2` — and that name depends on what the template already contains. A link's
> `fromDevice`/`toDevice` are therefore unknowable when the teacher writes the exam, and
> asking a teacher to guess `PC0` is exactly the manual step the product requirement forbids.

The fix is `devices[].label`: an optional, unique, ≤40-character name the teacher gives a
device, which the generated script resolves to whatever `addDevice` answered. A link may still
name a device that is already in the template, so both cases work. `BUILD_SPEC_SCHEMA_VERSION`
is bumped to **2**, which is correct on the merits — the shape changed, and a hash computed
under v1 must not authorise a v2 build.

### 26.6 D21 — The per-check verdict is persisted. **ACCEPTED**

`decideVerdict()` already produced a ten-row check list with the measurement behind each row,
and `recordTestResult()` was throwing it away and storing only the first failure's sentence.
"The topology does not satisfy the template's assessment" is only actionable next to "0%
against a 12.5% baseline", so migration
`20261208050500_packet_tracer_run_checks` adds `checks` and `warnings` (both nullable JSONB)
to `packet_tracer_test_runs`. They are kept **apart from `report`**, which is the adapter's own
account: the two disagreeing is itself information.

### 26.7 Frontend surface

`UI → Actions → Data-Access → DTO`, per the repository rules.

| Layer | File |
|---|---|
| DTO | `data-access/packet-tracer/dto.js` |
| DAL | `data-access/packet-tracer/dal.js` — carries `import "server-only"` |
| Actions | `actions/packet-tracer.js` (`"use server"`), `actions/packet-tracer-queries.js` (reads) |
| UI | `app/teacher/assessments/[assessmentId]/PacketTracerPanel.jsx` |

The DTO **drops** `definitionHash`, `templateId`, `storageKey`, `sha256` and the job id: the
UI never compares hashes (the backend answers `publishable`), never addresses a template by id,
and must never learn where an artifact lives. The normalised spec's `typeValue`/`connectValue`
integers are dropped too — the editor works in names.

The panel polls only while a run is `QUEUED` or `RUNNING`, every 4 s, through a Server Action
so the browser never receives an access token. `refreshPacketTracerState` is an action rather
than a query because a Client Component cannot import from a file without `"use server"`.

An unrecognised check id is rendered rather than dropped: a shorter list would look complete.

### 26.8 Verification performed

| Check | Command | Result |
|---|---|---|
| Packet Tracer unit tests (10 files) | `npx vitest run src/modules/packet-tracer` | **180 passed** |
| Full backend suite | `npm test` (backend) | **120 files passed, 1 skipped; 2491 tests passed, 21 skipped; exit 0** |
| Full frontend suite | `npm test` (frontend) | **113 files passed; 1868 tests passed** *(+15 in `__tests__/data-access/packet-tracer-dto.test.js`, run separately)* |
| Frontend production build | `npm run build` | **succeeds** |
| Biome | `npm run lint` (both packages) | backend **exit 0** (1 pre-existing *info* in `grading.test.js`, outside this change set); frontend **0 errors** |
| Migrations applied | `prisma migrate deploy` | `20261208035638`, `20261208035812`, `20261208050500` |
| Prisma client | `prisma generate` | regenerated for `checks`/`warnings` (v7.10.1) |
| Template bytes served from `public/` | inspection | **no** — store is `<backend>/storage/packet-tracer` |

The two skipped backend files are pre-existing and unrelated: `docker-entrypoint.test.js`
(3 tests) and 6 of 7 in `password-reset-redis-multi-instance.test.js`, both needing
infrastructure this run did not provide. The full-suite number above is the **post-change**
figure — it was re-run after the adapter, worker, dispatch and migration work, not before.

### 26.9 What is **not** done

Recorded so that nothing here reads as more finished than it is:

1. **No end-to-end run through the queue.** The adapter has been exercised manually with
   `--run-id` and its individual capabilities are `VERIFIED` (§24–25), but no test has driven
   `startTest → worker → adapter → verdict` against a real Packet Tracer instance. The 172
   unit tests mock the database, the artifact store and the spawn; they prove the decisions,
   not the wiring.
2. **No template registered in the database.** `scripts/register-packet-tracer-template.js`
   exists and its baseline arguments are required, but nobody has run it. Until one is run,
   the picker is empty and the panel can only report "choose a template".
3. **`PACKET_TRACER_ADAPTER_TOKEN` is not set** in any environment, so the adapter-facing
   routes answer 503 by design. The teacher-facing routes work; the test button cannot.
4. **`adapter/watch.js` has never been run.** Its claim loop is unexercised against a live
   backend.
5. **The `.pts` script module must still be registered once by hand** (D13). This is
   operator setup, not a per-exam step, and `pt-automation.ps1` automates the registration
   once the ExApp is added. It is the one surviving manual step and it is **outside** the
   teacher's workflow.
6. **`getConnectivityCount()` is 0 on all six shipped templates** (§25.5), so connectivity is
   a warning, never a gate. Unchanged.
7. **Assessment items remain fixed per template** (D17). Two exams sharing a template are
   graded on the same items.
8. **No stale-run reaper.** A run orphaned in `RUNNING` by a watcher that died is failed by
   the worker's own timeout, not by a periodic sweep. There is no scheduler.
9. **The §24.36 line "TOPOS integration NOT STARTED" is superseded** — the integration is
   implemented; what remains unproven is the end-to-end run in item 1.
10. **`DEFAULT_STORAGE_ROOT` is derived from `process.cwd()` — recorded separately as
    `PENDING`, on the owner's instruction not to fold it into the D18 fix (2026-12-08).**
    `artifact-store.js` computes `path.resolve(process.cwd(), 'storage', 'packet-tracer')` at
    module load, so the store's location depends on how the process was launched:

    | launched from | store resolves to |
    |---|---|
    | `backend/` | `backend/storage/packet-tracer` |
    | repository root | `storage/packet-tracer` |

    **It is not broken today** — `npm start` and `npm run dev` run from `backend/`, and the
    runtime Dockerfile sets `WORKDIR /app`, which is the backend package root. It is
    **fragile**, and the consequence is specific: the store holds the bytes whose existence
    is a *publication gate* (`artifactExists` inside `assertPublishable`). A launch from a
    different working directory would therefore make an already-tested exam unpublishable with
    `ARTIFACT_MISSING`, and the cause would look like a missing file rather than a moved path.

    Deliberately **not changed**: it is a behaviour change to a data path, it is not currently
    failing, and the owner separated it from the entry-point fix. The obvious remedy, when it
    is taken up, is the same one used for `DEFAULT_ADAPTER_ENTRY` — derive from the package
    root found by `package.json`, keeping `PACKET_TRACER_STORAGE_DIR` as the override. Doing
    so needs a migration note for any deployment that already wrote artifacts under the old
    path, which is exactly why it deserves its own change rather than a drive-by edit.

---

## 27. Security remediation — the pre-production audit's findings

**Added 2026-12-08.** A read-only security audit of the Gate C implementation — adapter
authentication, authorization and IDOR, verdict integrity, CSRF/CORS/middleware order,
queue and adapter lifecycle, and artifact storage — produced the findings below. This
section records what was changed in response, each with its final status. Nothing here was
verified end to end against a real Packet Tracer, and this section does not claim otherwise.

### 27.1 Finding → status

| Finding | What it was | Status |
|---|---|---|
| **H-1** | The report body could not carry a real artifact: 1 MB global parser vs 1,071,104 bytes of Base64 | **RESOLVED** (§27.2) |
| **H-2** | `auto` silently chose `local`; a typo fell through to `auto` | **RESOLVED** (§27.3) |
| **M-1** | A single static bearer with no rotation and no replay binding | **PARTIALLY RESOLVED** — rotation implemented; short-lived credentials **PENDING APPROVAL** (§27.4) |
| **M-2** | No route serves a generated artifact | **DEFERRED** — nothing to protect yet; the delivery path must add ownership when it is built (§27.10) |
| **L-1** | A spec could be saved with no template and silently dropped at publish | **RESOLVED** (§27.5) |
| **L-2** | Raw adapter diagnostics returned to teachers | **RESOLVED** (§27.6) |
| **L-3** | `runId` used in a path and a URL without validation | **RESOLVED** (§27.7) |
| **L-4** | Extra devices are not detected by the verdict | **WON'T FIX** — documented behaviour of the template model, not a defect (§27.10) |
| **L-5** | The adapter shared the general rate-limit budget | **RESOLVED** (§27.9) |
| **U-6** | No recovery for orphaned `RUNNING` runs | **RESOLVED** without a schema change (§27.8) |
| **I-1…I-5** | Missing tests on version routes, template file, malformed headers, student CSRF, report binding | **RESOLVED** (§27.11) |

### 27.2 H-1 — one size budget, three limits derived from it

The defect was arithmetic, not a missing check. `express.json({ limit: '1mb' })` sat at the
app level, the adapter sends the whole `.pka` Base64-encoded
(`adapter/index.js:361`), and the registered `mqttdemo.pka` is 803,328 bytes:

```
4·⌈803328/3⌉ = 1,071,104 bytes of Base64   >   1,048,576 (the parser's 1mb)
```

So every report for the registered template answered `413` before the route ran, and no
verdict could ever be recorded. The schema meanwhile advertised `maxDevices × 4 MB` = 160 MB
of Base64, which no transport could carry — the three ceilings disagreed.

**One documented number now drives all three**, in `domain/artifact-limits.js`:

| Constant | Value | Used by |
|---|---|---|
| `MAX_ARTIFACT_BYTES` | **8 MiB** | `writeArtifact` (the store's ceiling) |
| `MAX_ARTIFACT_BASE64_CHARS` | `4·⌈n/3⌉` = **11,184,812** | `reportTestResultSchema.artifactBase64` |
| `REPORT_JSON_LIMIT_BYTES` | base64 + 1 MiB = **12,233,388** | the report route's body parser |

**Why 8 MiB and not 64 MiB.** It is ~10× the largest activity ever observed, so no plausible
exam is refused — while a 64 MiB body would let a caller make the process buffer 64 MB. The
ceiling is a bound on the damage a leaked credential can do, not just a validation rule.

**Why the parser is on the route, not at the app level.** `index.js` **skips** the report path
in its global parser and the route mounts its own **after** `authenticateAdapter`. So the ~12 MB
limit is reachable only by a caller that already presented the adapter credential. Parsing it
at the app level would have let an unauthenticated caller buffer ~12 MB per request — the
denial-of-service cost of the larger limit, paid by anyone.

**One definition, three readers.** The path predicates live in
`domain/adapter-routes.js` because the CSRF gate, the parser selection and the route all need
to recognise the same request. They match on `req.originalUrl`, not `req.path`: Express strips
a mount prefix, so a pattern written against the full path silently stops matching inside
`app.use('/api', …)` — a mistake made and caught during this work (§27.9).

### 27.3 H-2 — dispatch modes are deterministic, and a typo is not a mode

`PACKET_TRACER_DISPATCH_MODE=watcch` used to fall through to `auto`, silently select `local`,
spawn the backend's own adapter, mark the run `RUNNING`, and leave a separately running
`watch.js` permanently idle. Nothing errored.

An unrecognised value is now its own mode (`invalid`) and `dispatchTestRun` turns it into a
named failure, `ADAPTER_MODE_INVALID`, so the run leaves `QUEUED` instead of waiting forever.

| Mode | Topology | Mechanism |
|---|---|---|
| `local` | backend and Packet Tracer on the **same Windows host** | the worker spawns `adapter/index.js` and waits |
| `watch` | backend remote, Packet Tracer on a **separate host behind NAT** | nothing spawned; the run stays `QUEUED` and `adapter/watch.js` claims it |
| `none` | deliberately off | `ADAPTER_NOT_CONFIGURED` |
| `auto` | default | `local` when a token **and** an adapter entry exist, else `none` |
| `invalid` | a typo | `ADAPTER_MODE_INVALID` |

**`auto` resolves to `local` with the current configuration** (`PACKET_TRACER_DISPATCH_MODE` is
unset and a token is present). An operator who intends the watch topology must set the variable
explicitly; `.env` was not modified.

### 27.4 M-1 — adapter credentials: rotation now, lifetime pending

**Implemented: rotation without downtime.** `authenticateAdapter` accepts
`PACKET_TRACER_ADAPTER_TOKEN` and an optional `PACKET_TRACER_ADAPTER_TOKEN_PREVIOUS`, both
compared in constant time. The procedure is documented in the middleware: move the current
value to `_PREVIOUS`, set the new one, restart API then adapter, unset `_PREVIOUS`. Without an
overlap, changing the secret rejects every request from an adapter that has not been restarted
— which is why credentials like this are never rotated in practice.

**Scope is already minimal by construction, and this was verified rather than assumed.** The
middleware guards exactly four routes (claim, report, payload, template file) and no other
module imports it. A scope claim would make that *legible*; it would not make it smaller.

**What the digest does and does not prove — stated plainly.** `computeArtifactDigest` proves the
bytes did not change in transit. It does **not** prove Packet Tracer produced them: a token
holder can upload arbitrary bytes with a self-computed matching digest. So the token is what
authenticates a verdict.

**PENDING APPROVAL — short-lived, scoped credentials (PASETO), and replay tracking.** The
project already has PASETO v4 (`core/utils/auth.js`), and a short-lived adapter credential
needs **no schema change** for expiry, audience, subject, scope or `jti` uniqueness. It does
need two things this change deliberately did not invent:

1. **An issuance flow.** The adapter is a separate process on a possibly remote host, so it
   must *obtain* a token: a bootstrap-authenticated token endpoint plus a refresh loop in
   `adapter/watch.js`. That is an architectural addition, and layering it onto a path that has
   never completed one end-to-end run (H-1 was only just found) is how you end up with two
   unproven things.
2. **True one-time replay tracking**, which needs a table for consumed `jti` values — a
   migration, and therefore explicit approval.

**Replay impact today is bounded without either**, and this is the honest mitigation rather
than a claim: both adapter operations are idempotent by state machine. `claim` either answers
the next run or `204`; a `report` for a terminal run is inert (`recordTestResult` returns
early). A captured credential is therefore dangerous because of *what it can do while valid*,
which is exactly what a lifetime would bound.

**Remaining risk (remote-student threat model):** none of this is reachable by a student — the
token is not in the frontend, not in any response, not in the logs and not in Sentry events
(§28). **Local Windows host compromise:** total. An attacker on the Packet Tracer machine reads
the token from the adapter's environment and can forge verdicts. `pt-automation.ps1` is even
invoked with `-ExecutionPolicy Bypass`. No credential format fixes a compromised host.

### 27.5 L-1 — a spec cannot exist without a template

`updateSetting` accepted `{ spec }` alone while `assertPublishable` read "no template" as "no
practical part" — so a teacher's practical intent could be stored and then silently dropped at
publication. Now:

- saving a non-null `spec` with no template (neither an incoming `templateId` nor a stored one)
  is refused with `PACKET_TRACER_TEMPLATE_REQUIRED`;
- removing the template still clears the spec in the same write, so no orphan spec survives;
- `assertPublishable` refuses the inconsistent pair (`PACKET_TRACER_TEMPLATE_MISSING`) for any
  row written before the rule existed, with a message in `packetTracerPublishMessage`;
- an assessment with no Packet Tracer part at all (`templateId === null` **and** `spec === null`)
  remains publishable, unchanged.

### 27.6 L-2 — the teacher view is an allow-list

`getTestState` used to return `{ ...latestRun, report }`. `report.diagnostics.debug` carries up
to 4,000 characters of Packet Tracer and PowerShell output, including local filesystem paths.
The frontend DTO dropped it, so the UI never showed it — but a teacher calling the API directly
received it, and "the client filters it" is not an access control.

`toTeacherRunView` now names the eleven fields a teacher can act on (status, timestamps,
attempts, safe error code/message, `checks`, `warnings`, artifact size) and nothing else. A
spread also meant every column added later was published by default; an allow-list makes that
impossible. A test asserts the exact key set.

`definitionHash` **is** still returned, deliberately: it is the version's current hash, derived
from the teacher's own specification, and `GET …/packet-tracer/definition` reads it.

### 27.7 L-3 — `runId` is validated before it is used

The adapter interpolates the id into `/runs/${runId}/…` and into
`topos-pt-${runId.slice(0,8)}-`. `assertRunId` now requires the exact UUID shape at both entry
points (`parseRunId` for the CLI, and `runOnce` for the watcher's claim response), and
`buildArtifact` re-checks because it is exported. Refusal happens before any request or
directory creation — asserted by a test that the temp directory listing is unchanged.

### 27.8 U-6 — orphaned runs are recovered, without a schema change

A run stranded in `RUNNING` by a dead worker had no recovery: `startTest` supersedes only rows
it can still see, and the worker that would have failed it is the component that is gone.

`PacketTracerService.failStaleRuns` is a **single** `updateMany` whose predicate carries both
the status and an age cutoff, so it is a compare-and-swap over the set rather than a
read-then-write; two sweeps cannot disagree and a terminal row cannot match. `status` is
indexed, so the statement does not scan the table. `orphan-sweep.js` schedules it from
`index.js` beside the other periodic tasks — in the **API** process, because a sweep that lived
in the worker would be missing in exactly the situation it exists for — with a five-minute
interval (unref'd) and one immediate pass at boot.

The stale threshold is `2 × PACKET_TRACER_DISPATCH_TIMEOUT_MS` (12 minutes by default), and the
multiplier is the point: the worker fails a run itself when its own timeout expires, so a sweep
at or below that would race it and kill healthy builds.

### 27.9 L-5 / I-6 — the adapter has its own rate-limit bucket

The adapter polls every ten seconds from one address and shared the general `/api` budget with
every student, so ordinary student traffic could refuse the adapter's next poll — a test that
never starts, with a cause nowhere near the teacher who pressed Test. `/api/packet-tracer/runs/…`
and `/api/packet-tracer/templates/<id>/…` are now charged to a dedicated limiter (3000 per 15
minutes, distinct store prefix), while `/api/packet-tracer/templates` (the teacher catalogue)
and everything else stay in the general bucket. **No request is exempt from rate limiting.**

**A bug found here, and why the fix is shaped this way.** The first implementation matched
`req.path` against the full path. Express strips a mount prefix, so inside
`app.use('/api', …)` the path is `/packet-tracer/runs/…` — the predicate never matched, the
adapter stayed on the general bucket, and nothing errored. It was caught by reading the
`RateLimit-Limit` header from the running server (2000 where 3000 was expected). All three
predicates now match `req.originalUrl`, which is independent of where a middleware is mounted.

### 27.10 Residual risk and items that need approval

| Item | Why it is not done | Needs |
|---|---|---|
| Short-lived scoped adapter credentials + refresh in the watcher | An issuance flow on a path not yet proven end to end (§27.4) | **Approval** — design sign-off |
| One-time `jti` replay tracking | Requires a table to record consumed tokens | **Approval** — migration |
| `DEFAULT_STORAGE_ROOT` derived from `process.cwd()` | §26.9 item 10; not currently failing | **Approval** — data-path change |
| Artifact delivery to students (M-2) | No route exists, so there is nothing to authorize; when one is built it needs class/attempt-scoped ownership | Design work, not a fix |
| Extra devices are not detected (L-4) | Packet Tracer checks required items and ignores extras; the percentage is the signal (§25.5) | **Won't fix** — documented model |
| Local Windows host compromise | Out of scope for a remote-student threat model, and the higher-risk threat | Host hardening, not application code |

Nothing in this remediation required a migration, and none was authored or applied.

### 27.11 Verification performed

| Check | Command | Result |
|---|---|---|
| Packet Tracer files (11) | `npx vitest run src/modules/packet-tracer src/__tests__/packet-tracer-*.test.js` | **294 passed** (was 198 before this work) |
| Full backend suite | `npm test` (backend) | **122 passed, 1 skipped; 2604 passed, 21 skipped, 0 failed** after one test was updated for a changed literal (§27.12) |
| Full frontend suite | `npm test` (frontend) | **114 files, 1883 passed, 0 failed** |
| Backend lint | `npm run lint` | **exit 0** (1 pre-existing info in `grading.test.js`) |
| Frontend lint | `npm run lint` | **exit 0**, 422 files, 0 errors |
| Frontend build | `npm run build` | **exit 0** — compiled, all routes present |
| Migrations | none | **0 authored, 0 applied** |
| `.env` | mtime unchanged | **not modified** |
| Database | read-only count after the work | **unchanged** — the suites mock Prisma |

### 27.12 Two pre-existing tests were updated, and why

Both changes are consequences of reshaping a mount, not weakened assertions:

1. `request-id-p2.test.js` asserted the literal `"app.use('/api', globalApiLimiter)"` to prove
   the rate limiter is mounted *after* the correlation middleware. That spelling no longer
   exists (the limiter is selected per request), so the assertion now names the two **call
   sites** — still proving the ordering, without asserting a spelling.
2. `packet-tracer-service.test.js` had a fixture with `packetTracerSpec: {}` and
   `templateId: null` for the "no Packet Tracer part" case. That pair is exactly the
   inconsistent state L-1 now refuses, so the fixture uses both-null (the real "no part") and a
   new test asserts the inconsistent pair is refused.

---

## 28. Adapter API configuration — the `ADAPTER_NOT_CONFIGURED` defect

**Added 2026-12-08.** The first real end-to-end attempt created a run, queued it, had the
worker pick it up and mark it `RUNNING`, and only then discovered that the API origin the
adapter must call back on was unset. The run died with `ADAPTER_NOT_CONFIGURED` after the
teacher had already waited. This section records the root cause and the fix. It does **not**
record an E2E success: the flow still has not completed.

### 28.1 Root cause, from the code

Two processes need the same value and neither could derive it from the other:

| Process | Read it where | Needed for |
|---|---|---|
| API / worker | `adapter-dispatch.js` `dispatchTestRun` | deciding whether a run can be dispatched, and spawning the adapter |
| adapter | `adapter/index.js` `readConfig()` | every call it makes: `/api/packet-tracer/runs/:id/payload`, `/api/packet-tracer/templates/:id/file`, `/api/packet-tracer/runs/:id/report` |

Three defects combined:

1. **No canonical source.** `PACKET_TRACER_API_URL` was absent from the Zod configuration
   schema, so `core/config` neither validated it nor exposed it. Two independent
   `process.env` reads were the whole mechanism.
2. **Wrong documentation.** `.env.example` listed it under a heading that said *"set on the
   machine running Packet Tracer … It is NOT read by the API"*, which is false in `local`
   mode, and the placeholder was `http://localhost:3001` while `PORT` is **5000**. An
   operator following the file would have used a port nothing listens on.
3. **Late failure.** The only check lived inside the dispatch step, so an unset value cost a
   created run, a queue job, a worker attempt and a teacher's wait before it surfaced.

### 28.2 The canonical source

`backend/src/core/config/adapter-api-url.js` — `resolveAdapterApiUrl`, wired into
`core/config/index.js` and exposed as `config.packetTracer.{enabled, apiUrl, apiUrlSource}`.
It follows the same split as `resolvePublicAppUrl` (`APP_URL`) and
`resolveRateLimitKeySecret`.

**The value is the API origin, nothing else**, because the adapter appends absolute paths
itself:

```
correct   http://127.0.0.1:5000            (this backend's own PORT)
          https://topos.example
wrong     http://127.0.0.1:5000/api        → the adapter would call /api/api/... and 404
          localhost:5000                   → no scheme; `new URL` reads `localhost:` as one
```

A trailing slash is tolerated and stripped, because it is the same origin. Credentials in the
URL are refused: the adapter already has a dedicated credential, and a secret in a URL ends up
in process listings and logs. `APP_URL` is deliberately **not** a fallback — that is the
frontend's origin, and an adapter dialling it would send generated exams to whatever serves the
web app.

### 28.3 Development vs production

| Environment | Value absent | Value present |
|---|---|---|
| development, test | `http://127.0.0.1:<PORT>`, `source=development-default` | validated, `source=env` |
| production, adapter **not** configured | same dev-style default (a deployment without the feature is not forced to set it) | validated |
| production, adapter **configured** | **refuses to start**, naming the variable | validated |

The development default is derived from the port **this process binds**, so it is correct by
construction rather than guessed — the same reasoning `APP_URL`'s development default uses. It
never applies in production with the feature enabled, where a wrong origin would fail later as
an opaque adapter timeout instead of a startup error.

**For this deployment the effective value is `http://127.0.0.1:5000`, derived from `PORT=5000`.
No `.env` change is required, and none was made.**

### 28.4 Propagation to the worker and the adapter

- The worker *is* the API process, so it reads the same `config` object.
- `spawnAdapter` now writes `PACKET_TRACER_API_URL` into the child's environment explicitly,
  alongside `PACKET_TRACER_RUN_ID`. Inheritance alone was not enough: outside production the
  resolved value can be *derived* and therefore absent from `process.env`, so a child relying
  on inheritance would have seen nothing. Handing the child the string the parent decided on is
  what makes "the parent and the adapter agree" structural rather than incidental.
- A `watch.js` on another machine still reads its **own** environment; nothing about this change
  reaches into it.

### 28.5 Early refusal instead of a dead run

`describeDispatchReadiness()` is mode-aware and is consulted by `startTest` **before the run
row is created**:

| Mode | Ready? |
|---|---|
| `local` | only with **both** an origin and a token |
| `watch` | yes — the run is offered to an adapter that brings its own configuration |
| `none` | no → `ADAPTER_NOT_CONFIGURED` |
| `invalid` | no → `ADAPTER_MODE_INVALID` |

A teacher now gets an immediate `503` with a named code and no run is written, instead of
waiting for a verdict that cannot arrive.

`initPacketTracerWorker` also logs one line at boot — the dispatch mode, the resolved origin,
**where it came from**, and whether the process is ready:

```
[WORKER] Packet Tracer dispatch: mode=local apiUrl=http://127.0.0.1:5000 source=development-default ready=true
```

The origin is not a secret. The adapter token is, and is never printed.

### 28.6 Restarts and the remaining manual step

**No restart-specific work is required:** the value comes from `.env` (`PORT`) or the
deployment environment through `dotenv.config()`, so `npm run dev`, `start`, `start:prod` and
every nodemon restart resolve it identically. The boot line above was observed on three
consecutive nodemon restarts, which is the evidence that a restart does not lose it.

A restart **is** required after changing the variable, because it is read once at module load.

The one remaining manual act is unchanged: the Packet Tracer script module
(`extensions/topos_pa2b.pts`) is still a one-time operator registration (D13). It has nothing
to do with this section.

---

## 29. Dispatch timeout — the backstop and the diagnostics

**Added 2026-12-08.** The second real end-to-end attempt spawned the adapter, launched Packet
Tracer, downloaded and digest-verified the template, generated the runtime script, and then
**died at exactly 360.0 s with the PowerShell driver still running** — reported only as
`ADAPTER_TIMEOUT`. Two defects produced that outcome, and this section records both. It does
**not** claim stage 6 is fixed: Packet Tracer still has not opened the template and saved an
artifact.

### 29.1 The verified timeout components

Read from the code, not restated from the earlier report. `adapter/index.js` now exports each
one so the relationship is assertable rather than folklore, and `pt-automation.ps1` is invoked
with the same numbers.

| Constant | Value | What it bounds |
|---|---|---|
| `ARTIFACT_TIMEOUT_SECONDS` | **240 s** | **only** the driver's wait-for-`TOPOS-*.pka` loop (`pt-automation.ps1:354`) |
| `PT_LAUNCH_BUDGET_MS` | **120 s** | `ensurePacketTracerRunning`, when Packet Tracer is not already up |
| `DRIVER_TIMEOUT_MS` | **360 s** | the whole `pt-automation.ps1` invocation (`(240 + 120) × 1000`) |
| `ADAPTER_WORST_CASE_MS` | **480 s** | launch budget + driver cap |
| `DEFAULT_DISPATCH_TIMEOUT_MS` | **600 s** | the worker's backstop |
| `DISPATCH_SAFETY_MARGIN_MS` | **120 s** | intended headroom over the worst case |

**The 240 s is narrower than it looks.** It bounds the artifact wait *after* Start is pressed.
Everything before it — opening the module editor, four attempts at a twelve-step UI routine —
has no internal deadline, so `DRIVER_TIMEOUT_MS` is the only bound on that part.

### 29.2 D-1 — the backstop sat exactly on the driver's cap

Both numbers were **360 s**. The worker therefore fired at the same instant the driver's own
cap would have, so on any slow or hung Packet Tracer the adapter was killed **before it could
report anything**:

```
adapter worst bounded case   120 s (launch) + 360 s (driver) = 480 s
worker backstop             360 s                       ← 120 s SHORT
new backstop                480 s + 120 s margin      = 600 s
```

The 120 s of margin is not arbitrary: it is room for the child to be killed, `close` to fire,
the worker's `failRun` write to commit, and a late verdict from the API to arrive — while still
failing a wedged build in ten minutes rather than never.

`adapter/index.js` exports the components and `adapter-dispatch.test.js` asserts the
relationship, so lowering one side without the other fails the suite.

### 29.3 D-2 — the diagnostic was thrown away

`spawnAdapter` collected the child's stderr carefully (bounded to 16 KiB as it arrives, 4,000
characters on the way out) and `dispatchTestRun` then threw **without reading it**. The single
most useful line in the whole failure — which driver step it was in — was discarded, which is
why the previous report could not say where the driver hung.

On timeout, `logDispatchTimeout` now logs, from the completed result:

| Field | Note |
|---|---|
| `stderrTail` | redacted, then truncated to the last 4,000 characters |
| `stderrBytes` | length of the tail **after** redaction, so a truncated field is not mistaken for a silent adapter |
| `exitCode`, `signal` | a killed child reports `exitCode: null`, `signal: 'SIGTERM'` |
| `durationMs`, `timeoutMs`, `mode`, `runId` | which timeout fired and how long it ran |

Every field is optional: a child killed before printing anything, or one that never emits
`close`, still produces a line instead of a secondary error.

**Redaction is explicit, not inherited.** The application logger redacts by *field name*
(`authorization`, `cookie`, `token`, …), which cannot see a secret embedded in free text — and
stderr is free text. `redactAdapterDiagnostics` therefore scrubs three shapes from the string
itself: the configured credential (only when it is at least 8 characters, so a short value
cannot mangle ordinary words), anything matching `Bearer …`, and a PASETO token. The adapter
does not print its credential today; this is what keeps a future careless line from turning a
timeout into a credential leak.

### 29.4 Verification

Both claims were mutation-checked rather than asserted:

| Mutation | Result |
|---|---|
| Removed the `logDispatchTimeout` call from the dispatch path | **4 tests red** (stderr tail, exit code/signal, bounding, credential redaction), restored → 66 green |
| Returned `DEFAULT_DISPATCH_TIMEOUT_MS` to `360_000` | **2 tests red** (the margin relationship and the "would no longer kill the run that died at 360 s" case), restored → 66 green |

`adapter-dispatch.test.js` now mocks the logger, so the timeout diagnostics are assertable and
the suite no longer appends into `logs/` — a test run that writes into the real error log makes
that log useless for reading an actual incident.

One **pre-existing** test asserted the backstop as the literal `360_000`. It was updated to
assert `DEFAULT_DISPATCH_TIMEOUT_MS`, because a hardcoded number turns a deliberate change into
a failing test.

### 29.5 Remaining limitation

**480 s is a floor, not a ceiling.** The UI navigation before the artifact wait, and the payload
and template fetches, have no deadline of their own. No backstop can be a guarantee against an
unbounded driver; 600 s is sized to the bounded parts with a stated margin, and the driver's own
360 s cap remains the real limit on the part that matters.

**Corrected by §30.** This section assumed the driver was where the time went. The third approved
attempt showed it never ran at all: the adapter never got past launching Packet Tracer, so the
240 s artifact wait and the UI navigation were both unreachable. The backstop and the diagnostics
recorded here are what made that visible — the adapter's last stderr line was
`[adapter] launching Packet Tracer` — but the defect was upstream of this section, and the delay
was the symptom rather than the cause.

---

## 30. The GUI launch blocked everything after it

**Added 2026-12-09.** The third approved end-to-end attempt (`da03b941-9c16-42bf-9ee5-689a951eeecd`)
got the workflow further than any previous run and then stopped dead. This section records the
verified cause and the fix. It does **not** claim the workflow works: **a real end-to-end run is
still pending**, and this fix has never been exercised against Packet Tracer.

### 30.1 The verified cause

`adapter/index.js` launched Packet Tracer like this:

```js
log('launching Packet Tracer');
await new Promise((resolve) => {
  execFile(executable, [], { detached: true, stdio: 'ignore' }, () => resolve());
});
```

`execFile`'s callback fires **when the child process terminates**. Packet Tracer is a GUI
application that stays open, so the promise never settled. Everything after that line was
unreachable: the `PT_LAUNCH_BUDGET_MS` readiness loop, the PowerShell driver, the artifact wait.

`detached: true` did not change this — the child is still a child, and the callback is still
bound to its exit.

**Three independent observations agreed**, which is why this is a verified cause rather than a
hypothesis:

| Observation | What it showed |
|---|---|
| The worker's bounded `stderrTail` (§29.3) | the adapter's last words were `[adapter] launching Packet Tracer`, then 600 s of silence |
| The process tree while it hung | `PacketTracer.exe` present as a child with a live window, and **no `powershell.exe` anywhere** |
| The staged workspace | `runtime.js` and `template.pka` written, `out/` empty |

The absence of PowerShell is the decisive one: the only two places that spawn it are the readiness
probe and the driver, so neither had run. And an adapter 480 s past its own 120 s launch budget
cannot have been inside that budget's loop.

**This also corrects the earlier hypothesis.** The registered `.pts` module had been the prime
suspect; it was never reached, so the driver returned no code at all — not
`MODULE_NOT_REGISTERED`. Whether the module exposes itself as `TOPOS PA2B` remains **unverified**,
because nothing has yet asked Packet Tracer to load it.

### 30.2 The fix

A new `launchPacketTracer(executable, spawnImpl = spawn)`:

```js
child = spawnImpl(executable, [], { detached: true, stdio: 'ignore' });
child.once('error', …);   // attached before anything can be emitted
child.once('spawn', () => { child.unref(); resolve(child); });
```

Four properties, each answering a specific failure:

1. **`spawn` instead of `execFile`.** The child is reported through events rather than one exit
   callback, so there is nothing to wait for.
2. **It resolves on the `spawn` *event*, not on the return of `spawn()`.** `spawn()` hands back a
   `ChildProcess` object even for a path that does not exist; the failure arrives later as an
   `error` event. The `spawn` event is the only signal that the operating system actually created
   the process, so a launch is never reported on the strength of an object.
3. **`unref()`.** This removes the child handle from the adapter's event-loop reference count.
   Without it the same class of bug returns at shutdown: the adapter would linger until Packet
   Tracer closed. `detached` and `stdio: 'ignore'` complete the intent — Packet Tracer is a desktop
   application the operator may keep open across runs, not a job of the adapter.
4. **The `error` listener is attached before anything can be emitted.** An `error` event on a
   `ChildProcess` with no listener is an unhandled `'error'`, which takes the adapter down with a
   stack trace instead of producing a reportable failure. Once the promise is settled, a later
   `error` — Packet Tracer dying on its own — is logged rather than thrown, because throwing there
   would land in a promise nobody awaits.

### 30.3 Launch and readiness are now sequential, and both bounded

`ensurePacketTracerRunning()` is unchanged in shape and keeps three stages in this order:

| Stage | Bound | Meaning |
|---|---|---|
| detection probe | none needed — one `Get-Process` call | already up? then no launch |
| **launch** | resolves on `spawn`, or rejects | returns as soon as the process exists |
| readiness poll | `PT_LAUNCH_BUDGET_MS` (**120 s**), 3 s cadence | waits for a window, then the driver runs |

**A launch failure returns `false` immediately** rather than polling for a window that cannot
appear. The reported outcome is unchanged — the automation still reports `PT_NOT_RUNNING` — but
the adapter no longer spends its whole budget discovering that nothing was created. The reason is
logged as `[adapter] could not launch Packet Tracer: …`, bounded and free of the executable path.

**No timeout changed:** 120 s launch budget, 360 s driver cap, 600 s worker backstop, and the
240 s artifact wait are all exactly as §29 records them.

### 30.4 Verification

`adapter-launch.test.js` — 13 tests, Packet Tracer never launched (`spawn` and `execFile` are both
mocked; the driver call is recognised by `-File` in its argv):

| Property | Tests |
|---|---|
| does not resolve before the process exists | "does not resolve before the process is actually created" |
| a still-running GUI does not block | "resolves while the GUI process is still running", "unrefs the child" |
| executable, argv and options preserved | "passes the executable through with no arguments, detached and ignored stdio" |
| asynchronous spawn error handled | "rejects when the process cannot be created" |
| synchronous launch failure handled | "rejects when spawn itself throws" |
| an error after a successful spawn does not throw | "does not treat an error after a successful spawn as a launch failure" |
| reuse preserved | "reports ready without launching when a window is already up" |
| the readiness path executes after launch | "launches, then reports ready once the poll sees a window" — the probe is called **twice**, which is what proves the loop was entered |
| the driver is reached | "runs after launch and polling…" — `-File …pt-automation.ps1 … -TimeoutSeconds 240` |
| failure semantics unchanged | "returns false when the launch fails, without waiting out the budget", "gives up after the launch budget when the window never appears" |

**Mutation-checked.** Reintroducing the original defect — resolving on `exit` instead of `spawn` —
turns **8 of the 13 tests red**, every one of them by timeout, which is precisely the hang the
defect causes. Restored → 13 green. The suite would have caught this.

### 30.5 What is still not known

**No real end-to-end run has happened.** Every claim in this section is about the launch
lifecycle and is proven by unit tests with mocked processes. The following remain unverified and
can only be settled by an approved attempt:

- whether Packet Tracer loads the registered `.pts` as `TOPOS PA2B`;
- whether the module editor opens under UI Automation;
- whether the injected runtime script executes and saves `TOPOS-*.pka`;
- whether the measured percentage matches the 12.5 % baseline, and therefore the verdict;
- whether the adapter reports before the 600 s backstop.

The next attempt is now the first one that can reach those stages at all. Nothing here should be
read as evidence that it will succeed.

---

## 31. UIA search resilience and step-level diagnostics

**Added 2026-12-09.** The fourth approved attempt (`f4608881-9721-4430-ba2b-055ec6efb51f`) reached
the driver for the first time, and failed inside it. This section records what was found and what
changed. It does **not** claim the module registration works and does **not** claim stage 6 is
fixed: **a real end-to-end run is still pending**, and the `.pts` registration remains unverified.

### 31.1 What attempt 4 proved, and what it revealed

The launch fix of §30 worked — `packetTracerLaunched: true`, `pt-automation.ps1` actually ran, and
the adapter **submitted a report** (`POST …/report 200`), which no earlier attempt had ever done.
The run then failed in 22.4 s, far inside every budget, with:

```
adapterError : ADAPTER_EXCEPTION
moduleState  : null
debug        : MethodInvocationException: Exception lors de l'appel de 'FindFirst'
               avec '2' argument(s): 'Une erreur HRESULT E_FAIL a été retournée
               à partir d'un appel à un composant COM.'
```

Two facts localise it without guessing:

1. **`moduleState` is null.** That field is set at `$result.moduleState = $editorWindow.Current.Name`,
   immediately after the editor opens. A null value means the exception happened **before** that
   line — inside `Open-ModuleEditor`.
2. **The code is the catch-all.** A graceful miss sets a *named* code (`MODULE_NOT_REGISTERED`,
   `EDITOR_NOT_OPENED`, `SCRIPT_SOURCE_MISSING`, `PT_NOT_RUNNING`). `ADAPTER_EXCEPTION` is the
   outer `catch`, so the call **threw** rather than returning nothing.

**The defect.** All seven searches in `Open-ModuleEditor` were written as:

```powershell
$menuBar = $appWindow.FindFirst($TS::Descendants, …)
if (-not $menuBar) { continue }
```

That guard handles `FindFirst` **returning `$null`**. It does not handle `FindFirst` **throwing**,
and a .NET `MethodInvocationException` is a terminating error in PowerShell: it skips the guard
entirely and unwinds to the outer catch. The file already knew the pattern — `Get-PtWindow`,
`Close-OpenMenus` and `Read-DebugText` all wrap their UIA calls — the navigation simply was not
covered. And because one generic code served seven searches, the report could not say which.

### 31.2 The helper, and its exact scope

```powershell
function Find-UiaElement {
    param([object]$Root, [object]$Scope, [object]$Condition, [string]$Step)
    Set-UiaStep $Step
    if ($null -eq $Root) { return $null }
    try {
        return $Root.FindFirst($Scope, $Condition)
    } catch {
        Add-UiaNote -Step $Step -Detail "$($_.Exception.GetType().Name): $($_.Exception.Message)"
        return $null
    }
}
```

| Property | How it is achieved |
|---|---|
| catches the specific invocation | the `try` contains **exactly one statement**, so anything caught came from that `FindFirst` |
| does not swallow unrelated code | nothing else is inside the `try`; asserted from both directions (§31.4) |
| preserves the caller's logic | returns `$null`, so `if (-not $x) { continue }` runs exactly as for a miss |
| preserves successes | returns the original element unchanged — reference-equal, asserted |
| supports the existing overload | forwards `(TreeScope, Condition)` untouched; no search semantics changed |
| bounded diagnostic | `Add-UiaNote` caps at **8** notes and records step + exception type |

**A null root returns `$null` without a note.** A window search that timed out is an ordinary state,
not a failure to report.

**All 18 searches now go through it** — the 7 in `Open-ModuleEditor`, plus:

| Site | Why it was included |
|---|---|
| `Get-Submenu` | reached **only** from `Open-ModuleEditor`, same path, identical unwrapped throw |
| `editor:debug-button` … `editor:start-button-by-name` (8) | §3 names "finding the editor controls" as a step to distinguish; they are the same defect class |
| `debug-dialog:output` (`Read-DebugText`) | same |
| `Get-PtWindow` | its `FindAll` was already guarded; it now also **records the step** from the real class name |

**Why the extension is not scope creep.** `Set-UiaStep` is a single script-scope variable. If only
part of the script set it, an exception on an unwrapped call would report the **last** step set
earlier — `configure-dialog:edit-button` while the failure was three operations later. A diagnostic
that names the wrong step is worse than one that names none, so the choice was to cover the path or
to leave the step out. It is covered.

**What is deliberately *not* concluded.** A thrown COM failure and a genuine absence both now reach
`MODULE_NOT_REGISTERED`. That is not conflated by accident: the search outcome is genuinely unknown
in both cases, and inventing a second code would claim a distinction this code cannot make. The
`uiaNotes` field carries the evidence when the search *threw*; the named code still says what the
navigation concluded. Making a transient COM failure masquerade as "the module is registered" was
equally avoided — it never returns an element.

### 31.3 Step names

Reported in **source order**, because the order is the navigation sequence.

| Step | Operation |
|---|---|
| `window:CAppWindow` | finding the Packet Tracer main window (`Get-PtWindow`) |
| `app-window:menu-bar` | the application menu bar |
| `menu-bar:extensions` | the Extensions menu |
| `extensions-menu:popup` | the popup it creates once expanded |
| `extensions-menu:scripting` | the Scripting submenu |
| `scripting-menu:popup` | that popup |
| `scripting-menu:configure` | *Configure PT Script Modules …* |
| `window:CConfigScriptModules` | the configuration dialog window |
| `configure-dialog:apps-list` | the Apps List tree |
| `apps-list:module-entry` | **the registered module, by name** |
| `configure-dialog:edit-button` | the Edit button |
| `window:CScriptingInterface` | the module editor window |
| `editor:debug-button`, `editor:script-engine-tab`, `editor:text-control` | the editor's controls |
| `editor:info-tab`, `editor:save-button` | save path |
| `window:CDebugDialog`, `debug-dialog:stop-toggle`, `debug-dialog:output` | the debug dialog |
| `editor:start-button`, `editor:start-button-by-name` | Start |

### 31.4 JSON contract

Two fields were **added**; nothing was renamed, so the adapter's parse is unaffected:

| Field | Content |
|---|---|
| `lastStep` | the last step reached, on **every** path — including a navigation that exhausted its four attempts without an exception, which is exactly when it matters most |
| `uiaNotes` | up to 8 `step :: exceptionType: message` entries for COM failures the navigation survived |

The outer catch now **prepends** the step to `debug` instead of appending the exception alone:

```powershell
$result.debug = "step=$($script:UiaStep) | $($_.Exception.GetType().Name): $($_.Exception.Message)"
```

### 31.5 Verification

`uia-findfirst.test.js` — **10 tests**, driven by `fixtures/pt-uia-harness.ps1`. Packet Tracer is
never launched and never driven:

- the harness extracts the functions from the **shipped file** with PowerShell's AST parser and
  dot-sources them individually, so the real code is under test and not a copy;
- a compiled .NET type whose `FindFirst` throws a real `COMException` reproduces the failure mode —
  a PowerShell function or `ScriptMethod` would not;
- the one check that runs the whole script passes a `-ScriptSourcePath` that does not exist, so it
  stops at `SCRIPT_SOURCE_MISSING` **before** the branch that reads the Packet Tracer process list.

**Mutation-checked, and the check itself had to be fixed first.** Four mutations were removed in
turn; all four are now caught:

| Mutation | Result |
|---|---|
| M1 the catch rethrows — the original defect | **10 failed** (the harness crashes) |
| M2 one call site reverts to a direct `FindFirst` | **1 failed** (the seven-through-the-helper test) |
| M3 the helper stops recording the step | **3 failed** |
| M4 the outer catch drops the step from `debug` | **1 failed** |

**Reported because it is a real finding about the evidence, not the code:** the first mutation run
reported all four as *undetected*. The cause was the harness, not the tests — `execFileSync` on
`npx.cmd` throws `EINVAL` on Windows, and the `catch` collapsed that into `failed: 0`, which read as
"the suite stayed green" when nothing had run. It was found by running the harness by hand against a
mutated copy, where it crashed as expected. The runner now invokes vitest's JS entry with the current
node and **refuses to report a pass unless the output contains a test summary.**

M4 is covered **statically** rather than dynamically: reaching the outer catch requires a live
Packet Tracer, which this suite must never drive, so the catch clause is read off the real AST and
asserted to contain `$script:UiaStep` and the exception type.

### 31.6 What remains unverified

- whether Packet Tracer loads the registered `.pts` as `TOPOS PA2B` — **still unverified**; nothing
  has yet asked it to, because every attempt has failed before `apps-list:module-entry` could be read;
- whether the module editor opens under UI Automation;
- whether the injected script executes and saves `TOPOS-*.pka`;
- whether the measured percentage matches the 12.5 % baseline, and therefore the verdict.

What this change buys is that the next failure **names its step** instead of announcing
`ADAPTER_EXCEPTION`. It does not make the next attempt more likely to succeed.

---

## 32. The reopen handshake, and carrying the UIA diagnostics

**Added 2026-12-09.** The sixth approved attempt (`4e3fc0cf-223f-4eb7-952e-0cfcd5cc00d1`)
resolved stage 6: a real `.pka` was produced, uploaded, stored, and its percentage matched the
baseline. It still ended `FAILED` on `CHECK_REOPENSUCCEEDED`. This section records why, what was
changed, and what remains unverified.

### 32.1 What attempt 6 achieved, and the one check that failed

| Check | Result |
|---|---|
| `packetTracerLaunched` | PASS |
| `artifactProduced` | PASS — **806,116 bytes** |
| `integrityVerified` | PASS |
| `activityFileDetected` | PASS |
| `assessmentItemCountMatches` | PASS — 8 items |
| `assessmentPercentageMatches` | **PASS — 12.5 %, matching the baseline exactly** |
| `answerNetworkPresent` / `initialNetworkPresent` | PASS |
| `specApplied` | PASS |
| **`reopenSucceeded`** | **FAIL** — "The artifact could not be reopened." |

The artifact reached the store at
`storage/packet-tracer/6c/8d/6c8dcf8e…d77b.pka`, and the backend's recomputed digest matched the
adapter's report. It is absent from `packet_tracer_artifacts` only because the row is written when
the verdict is `PASSED` (`packet-tracer.service.js:772`) — the bytes are on disk regardless.

### 32.2 The defect: the name was written before the fact it carries

The build name is the **only** channel that carries the flags from the Packet Tracer script to the
adapter (§25.5 — `dprint` lives in a dialog that has died with the application, and
`SystemFileManager` has no write). `buildName()` reads the global `FLAGS` at call time, so:

```
step 6   fileSaveAs(buildName(...))     ← the name is fixed here, with FLAGS = 51
step 7   fileOpen(...); if isActivityFile() → FLAGS |= reopenSucceeded   → 63
step 8   dprint('TOPOS done flags=63')
```

The file that exists carries `51`. The reopen happened and set bit 3 — `flags=63` is the proof —
but by then the only channel that could report it had already been written. `CHECK_REOPENSUCCEEDED`
was therefore **unsatisfiable by construction**: it failed on an artifact that was entirely real,
and it would have failed on every future run.

### 32.3 The independent evidence, and why a flag was not enough

`isActivityFile()` says the file parsed. It does not say the activity survived, which is the failure
the step exists to catch ("a save that succeeded while the content was discarded", observed four
times during the investigation). So the reopen now re-measures the reopened file and requires it to
report **the same item count and percentage** that were measured before the save. Percentages are
compared at the precision the name encodes (`Math.round(pct * 100)`), so a floating-point
representation difference between two reads of the same file cannot decide it.

This is the evidence the step needed: a value read back from the reopened file, not a variable the
script set.

### 32.4 The corrected ordering

| Step | Action | Why |
|---|---|---|
| 6 | save (probe name, flags before the reopen) | there must be a file to verify |
| 7 | reopen it, re-measure, compare → set the reopen bit only on a match | the evidence |
| 8a | save again under the name that now carries the verified state | the reported file's name must describe the finished lifecycle |
| 8b | reopen **that** file and re-measure | the name is a claim about this file and nothing else |
| 8c | if 8b fails, clear the bit and save once more | withdraw the claim rather than report it |

A reported artifact can therefore carry the reopen bit only when it is the file that was reopened
and re-measured, and a discarded write can never be reported as verified. **It remains one source of
truth**: the flags still live only in the build name.

**A second file in the output directory is new, and it changes how the driver waits.** The driver
used to accept the first `TOPOS-*.pka` it saw, which now races step 8a: it could hand back the
probe, whose name cannot carry the reopen result. `pt-automation.ps1` therefore accepts the newest
name only once it has **stopped changing** across two consecutive polls. That also rules out reading
a file that is still being written.

### 32.5 UIA diagnostics now reach the report

`lastStep` and `uiaNotes` were emitted by the driver (§31) but **stopped at the adapter**:
`emptyReport()` composes the report and `buildArtifact` copied only its own fields, so a navigation
failure could not say where it happened. `attachUiaDiagnostics` now copies both into
`report.diagnostics`, on all three `buildArtifact` paths.

| Field | Normalised to |
|---|---|
| `diagnostics.lastStep` | trimmed string, ≤ **64** characters, else `null` |
| `diagnostics.uiaNotes` | array of ≤ **8** trimmed strings, each ≤ **240** characters; non-strings and blanks dropped |

Both keys are always written, so the report shape does not depend on the driver version, and an
older driver that emits neither still produces a usable report. The content is navigation step names
and exception type/message only. The driver's own redaction runs first, on its side.

**Privacy is unchanged.** `toTeacherRunView` is an allow-list of eleven fields that does not include
`report`, so these never reach a teacher — asserted by a test that searches the serialised teacher
view for the diagnostic strings.

**The verdict does not read them.** `uiaNotes` distinguishes "the search threw a COM error" from
"the element was absent" for whoever investigates; the failure code stays the same, because both
cases conclude that the element could not be produced.

### 32.6 Verification

| Suite | Result |
|---|---|
| Packet Tracer module + adapter + config + routes | **15 files, 385 passed** |
| Verdict / report-validation / service | **3 files, 66 passed** |
| Adapter + runtime script + launch + UIA | **4 files, 94 passed** |
| Backend lint | **exit 0** — 307 files, 1 pre-existing info |

**Mutation-checked, 5 of 5 caught** — and two of them exposed tests that were weaker than they
looked:

| Mutation | Result |
|---|---|
| M1 the reopen is accepted on `isActivityFile()` alone | **RED** |
| M2 the reported artifact is written before the verification | **RED**, after strengthening |
| M3 the claim is never withdrawn when the reported write fails | **RED** |
| M4 the adapter stops propagating the UIA diagnostics | **RED**, after strengthening |
| M5 digest verification is bypassed in the verdict | **RED** |

**M2 and M4 were green on the first run, and both were my fault, not the mutation's.**

- The ordering test asserted that a second `fileSaveAs` appears after the reopen — which is a
  statement about the source text, not about what runs. A `fileSaveAs` that is present but
  unreachable read exactly the same. The test now also requires the write to sit **behind the
  verification guard**.
- The propagation test used a driver stub that produced no artifact, so it exercised the
  *no-artifact* path while the success path was never run. The stub now writes a real
  `TOPOS-*.pka` into the output directory and the test asserts the success branch was taken.

Both are the same mistake in different clothes: asserting that the code is *written* correctly
instead of that it *runs*. Reported because the first mutation run said 3 of 5, and the gap was in
the tests rather than the fix.

### 32.7 What remains unverified, and the one assumption

**Attempt 6 remains `FAILED`.** Its record is historical evidence and was not rewritten. Its
artifact is preserved and was not touched.

**Attempt 7 is pending and not authorized.** Until one runs, the following are unverified:

- **`fileSaveAs` after `fileOpen` behaves as assumed.** Step 8a saves a document that step 7 just
  opened. That is ordinary Save As behaviour, but it has never been exercised here. If it silently
  does nothing, the newest file is the probe — which carries no reopen bit — so the run **fails
  closed** rather than passing on an unverified artifact. The failure mode is safe; the behaviour is
  not proven.
- whether the driver's stability wait settles on the reported file within the 240 s budget;
- whether the restart of the module between the probe and the reported save is deterministic;
- every stage from §31.6 — `.pts` registration by name, the editor, script execution, the artifact,
  and the percentage — all of which attempt 6 now shows working end to end in production terms, but
  which this change alters the timing of.

No end-to-end run was performed for this change. Nothing here claims the workflow passes; it claims
that the check which could not pass now can, and that a failure will name its step.


