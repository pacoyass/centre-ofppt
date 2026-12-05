# Software Requirements — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 deliverable (architecture only, no implementation), reconciled by Phase 0.2.4.
**Date:** 2026-11-01
**Scope owner:** One teacher — the owner's brother — in a personal deployment (OFPPT Morocco). No institution, no multi-tenant scope and no second teacher (`DEC-3`).
**Stack (fixed, not negotiable):** Next.js (App Router, Server Components by default) + Express 5 (ESM, JavaScript) + Prisma + PostgreSQL + the repository's existing authentication system.

> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: automatically generated, globally unique internal student number; never a government identifier; `Enrollment` is the only membership); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, the NFR-23 correction (`O-10`) and implementation (`O-11`) remain pending; `DEC-6` is still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

Legend used throughout this documentation set:

| Marker | Meaning |
| --- | --- |
| **[C]** | Confirmed — stated by the requester or verifiable in the existing repository. |
| **[P]** | Proposed architectural decision — decided in this phase, needs review/approval. |
| **[O]** | Open question — deliberately not invented; requires a product decision. |
| **[F]** | Future enhancement — explicitly out of MVP scope. |

---

## 1. Actors

| Actor | Description | Auth identity |
| --- | --- | --- |
| **Teacher** | Owns classes, students, content, grading and appeals. The `TEACHER` **role** carries domain permissions only (`NFR-21`). The owner's single login must also hold `SUPERADMIN`; how one account represents both capabilities is undecided (`A-1-g`). | Existing `User` + **new `TEACHER` role** (**proposed** seed data — not seeded; see § 9 O-1, `A-1-c`/`A-1-h` and `phase_0_1_review.md` § 3). |
| **Student** | Individual account. Sees only own academic data and content assigned to own class. | Existing `User` (role `USER`) + `StudentProfile` (1:1). |
| **Platform administrator** | Existing starter `ADMIN`: users, invitations, audit logs, webhooks. **No academic data access.** There is no institution entity or institution administrator in the MVP (`DEC-3`). | Existing `User` + `ADMIN` (unchanged). |
| **System (grader)** | Deterministic grading engine. Not a human actor; never awards discretionary points. | Internal service, no identity. |
| **Platform operator** | Existing `SUPERADMIN` role from the starter (deployment/ops concern). The brother's account must also carry `TEACHER` capability; the representation is undecided (`A-1-g`). | Existing `User` + `SUPERADMIN`. |

**[C]** There is no institutional hierarchy (Filière → Niveau → Groupe) in the MVP. Classes are independent groups.

**[C]** The teacher is the only administrative user in the application domain. Students are never administrative.

> **One-account requirement (authoritative).** **The brother must use one account with both `SUPERADMIN` and `TEACHER` capabilities, without requiring approval from another person for his own teaching work.** This document does not choose how that is represented: `A-1-g` is undecided and blocking. It does not authorise a second account, a composite-role schema, a general multi-role system or a role-grant workflow.

---

## 2. Functional requirements

Requirement identifiers are stable and are referenced by `business_rules.md`, `api_contracts.md` and `implementation_roadmap.md`.

### 2.1 Module A — Teacher dashboard

| ID | Requirement |
| --- | --- |
| FR-A-01 | The teacher can see the list of own classes with student counts. |
| FR-A-02 | The teacher can see the total number of active students across own classes. |
| FR-A-03 | The teacher can see counts of exercises and exams, split by state (draft / published / archived). |
| FR-A-04 | The teacher can see per-class performance summary (average score, completion, submission counts). |
| FR-A-05 | The teacher can see recent submissions (attempt + student + score + timestamp). |
| FR-A-06 | The teacher can see pending grade appeals with age and class context. |
| FR-A-07 | The teacher can navigate to every management module from the dashboard. |
| FR-A-08 | Every dashboard figure is computed by Express, not by the browser, and only from data the caller is authorized to see. |

### 2.2 Module B — Class management

| ID | Requirement |
| --- | --- |
| FR-B-01 | Create a class (name, optional code, optional description). |
| FR-B-02 | Edit class information while the class is active. |
| FR-B-03 | Archive a class. Archiving keeps all historical data readable and blocks new enrollments/assignments. |
| FR-B-04 | Restore an archived class **[P]** (recommended: allow, because archiving is not deletion). |
| FR-B-05 | View the students of a class (active and withdrawn, filterable). |
| FR-B-06 | Import students into a class from CSV or PDF. |
| FR-B-07 | Search and filter students within a class (name, student number, enrollment status). |
| FR-B-08 | Manage class-specific educational content (assign/unassign assessments). |
| FR-B-09 | A class may never be hard-deleted while it has enrollments or assessment assignments. |

### 2.3 Module C — Student management

| ID | Requirement |
| --- | --- |
| FR-C-01 | Every student has an individual account (`User` + `StudentProfile`). |
| FR-C-02 | Every student profile carries an **automatically generated internal student number** (`STU-` + 8 base32 characters), which is globally unique across the application, stable for the profile's lifetime, and is the primary human-facing student identifier. It is not `CIN`, Code Massar, `CNE` or any government-issued identifier, is never supplied or editable by a client, and is never derived from a class (`DEC-4`, closed 2026-11-02). |
| FR-C-03 | Class membership is modelled explicitly through `Enrollment` (not a `classId` column on the student). |
| FR-C-04 | A student can access own exercises, exams, answers, grades, and appeals only. |
| FR-C-05 | A student can never read another student's records, even by guessing identifiers. |
| FR-C-06 | The teacher can create an individual student account inside a class (manual path, in addition to import); the account, the profile (with its generated number) and the enrollment are created in one transaction, so a failed enrollment creates nothing. |
| FR-C-07 | The teacher can deactivate a student account without deleting historical academic records. |

### 2.4 Module D — Student import (CSV / PDF)

| ID | Requirement |
| --- | --- |
| FR-D-01 | Accept file upload of CSV or PDF, bounded in size and row count. |
| FR-D-02 | Parse CSV deterministically (RFC 4180 subset: quoted fields, escaped quotes, CRLF/LF). |
| FR-D-03 | Parse text-based PDFs by text extraction. Scanned PDFs are out of scope for MVP (O-4). |
| FR-D-04 | Extract candidate student rows (name, email, student number — column mapping configurable for CSV). |
| FR-D-05 | Show a preview of extracted rows before any persistence. |
| FR-D-06 | Validate every row (required fields, email syntax, identifier uniqueness, duplicate detection). |
| FR-D-07 | Detect duplicates against (a) rows within the file, (b) existing `StudentProfile` records, (c) existing class enrollments. |
| FR-D-08 | Allow manual correction of individual rows in the preview. |
| FR-D-09 | Require explicit confirmation before persisting anything. |
| FR-D-10 | Persist students and enrollments in a single transaction; report created / enrolled / skipped / failed counts. |
| FR-D-11 | Never silently import uncertain or invalid rows. Rejected rows must be reported with reasons. |
| FR-D-12 | Support re-running the same import: already-imported students are matched, not duplicated. |
| FR-D-13 | Import batches are auditable (who, when, file name, outcome counts). |

### 2.5 Module E — Exercises and exams

| ID | Requirement |
| --- | --- |
| FR-E-01 | The teacher can create an assessment of type `EXERCISE` or `EXAM`. |
| FR-E-02 | The teacher can assign an assessment to one or more own classes. |
| FR-E-03 | The teacher can configure opening and closing datetimes. |
| FR-E-04 | The teacher can configure a duration in minutes (nullable for untimed assessments). |
| FR-E-05 | The teacher can add, edit, reorder and remove questions while the assessment is a draft. |
| FR-E-06 | Every question carries a maximum point value. |
| FR-E-07 | The teacher can define correct answers and grading rules per question. |
| FR-E-08 | The teacher can publish an assessment, which freezes its content into an immutable version. |
| FR-E-09 | Editing an already-published assessment produces a new version; previously taken attempts are graded against the version they were taken on. |
| FR-E-10 | The teacher can archive an assessment; archiving preserves results and history. |
| FR-E-11 | Students can access only assessments assigned to their class, and only while publication and availability rules allow. |

### 2.6 Module F — Question types

| ID | Question type | MVP support |
| --- | --- | --- |
| FR-F-01 | Single-choice QCM | Yes — exactly one correct option. |
| FR-F-02 | Multiple-choice QCM | Yes — one or more correct options, configurable partial credit. |
| FR-F-03 | True / False | Yes — deterministic. |
| FR-F-04 | Short text answer | Yes — normalized exact matching against accepted answers, no semantic grading. |
| FR-F-05 | PowerShell command answer | Yes — rule-based, never executed. |
| FR-F-06 | Linux shell command answer | Yes — rule-based, never executed. |
| FR-F-07 | Cisco CLI command answer | Yes — rule-based, never executed. |
| FR-F-08 | Command answers are collected through a code/command editor component. |
| FR-F-09 | No command execution, no terminal, no sandbox, no container in MVP. |
| FR-F-10 | Grading rules are teacher-defined and deterministic. |
| FR-F-11 | Adding a new question type must not require changing the attempt, answer or result data model. |

### 2.7 Automatic grading

| ID | Requirement |
| --- | --- |
| FR-G-01 | The application computes all scores. The teacher does not enter raw scores for automatic questions. |
| FR-G-02 | Grading is deterministic: identical input + identical version + identical engine version = identical output. |
| FR-G-03 | Awarded points per question are clamped to `[0, question.points]`. |
| FR-G-04 | No negative totals. |
| FR-G-05 | Partial credit is supported where configured. |
| FR-G-06 | The per-answer grading breakdown is persisted (which rule matched, which rule failed, points awarded per rule). |
| FR-G-07 | Duplicate or concurrent grading of the same attempt cannot produce two results. |
| FR-G-08 | Grading never depends on client-supplied scores or client-side validation. |
| FR-G-09 | No AI/LLM grading in MVP. |
| FR-G-10 | Grading engine version is stored with every graded artifact for future re-grading analysis. |

### 2.8 Exam attempts and answers

| ID | Requirement |
| --- | --- |
| FR-H-01 | A student can start an attempt on an available assessment. |
| FR-H-02 | The server records `startedAt` and computes `expiresAt`; client clocks are never authoritative. |
| FR-H-03 | The student can save answers incrementally (autosave) while the attempt is in progress. |
| FR-H-04 | Autosave is idempotent per question and safe under retries and flaky connections. |
| FR-H-05 | Deadline enforcement happens on the server for every write and for submission. |
| FR-H-06 | The student can submit an attempt explicitly. |
| FR-H-07 | Submission is idempotent; a second submit returns the existing result rather than creating a new one. |
| FR-H-08 | After submission the attempt is auto-graded and grading details are stored. |
| FR-H-09 | Results become visible to the student according to the teacher's publication setting. |
| FR-H-10 | An attempt that passes `expiresAt` without submission is finalized server-side using saved answers (bounded grace window). |

### 2.9 Grade appeals

| ID | Requirement |
| --- | --- |
| FR-I-01 | A student can appeal a specific answer's grade. |
| FR-I-02 | A student can appeal the overall attempt grade. |
| FR-I-03 | An appeal carries an explanation from the student. |
| FR-I-04 | A student can track appeal status and read the teacher's response. |
| FR-I-05 | The teacher can list, review, accept or reject appeals. |
| FR-I-06 | The teacher provides an explanation with the decision. |
| FR-I-07 | Accepting an appeal that justifies a score change modifies the score deterministically through the same result model. |
| FR-I-08 | Every grade modification is recorded in an immutable `GradeHistory` entry (previous score, new score, reason, actor, source). |
| FR-I-09 | Historical grading decisions are never overwritten or deleted. |
| FR-I-10 | Appeals are only accepted inside the configured appeal window. |

---

## 3. Non-functional requirements

| ID | Requirement |
| --- | --- |
| NFR-01 **Security** | All authorization is enforced in Express. Frontend route guards are UX only. |
| NFR-02 **Security** | Students are authorized by ownership of `StudentProfile` and current `Enrollment` — never by client-supplied user or profile IDs. |
| NFR-03 **Security** | Grade-writing endpoints are teacher-only and re-verify class ownership of the assessment. |
| NFR-04 **Security** | File uploads for import are validated by MIME allowlist, magic bytes, size and row-count caps, and are never written to the public `/uploads` directory. |
| NFR-05 **Security** | All mutation endpoints keep the existing CSRF double-submit requirement; nothing may bypass `csrfProtection`. |
| NFR-06 **Integrity** | Score fields use fixed-point decimals (`numeric`), never floats. Points awarded are clamped and totals are recomputed from answers inside a transaction. |
| NFR-07 **Integrity** | Referential integrity is enforced by foreign keys with explicit `onDelete` behaviour; historical rows use `Restrict`/`SetNull`, never cascade deletes of academic records. |
| NFR-08 **Integrity** | Published assessment versions are immutable; attempts are pinned to a version. |
| NFR-09 **Auditability** | Every significant domain action (publish, grade, override, appeal decision) writes to the existing `AuditLog`; grade changes additionally write `GradeHistory`. |
| NFR-10 **Performance** | Dashboard aggregates must be query-indexed; no N+1 fan-out per student. Target: dashboard server response < 500 ms for 300 students / 20 classes on the reference environment **[P]**. |
| NFR-11 **Performance** | Autosave must complete in < 300 ms server time for a single answer batch; the client throttles/debounces and batches by question. |
| NFR-12 **Availability** | The backend stays authoritative during interrupted connections; an in-progress attempt is never lost because a save failed. |
| NFR-13 **Maintainability** | 100 % JavaScript, ESM, no TypeScript, no framework replacement. New backend code follows the existing `modules/<domain>/{routes,controllers,services,schemas}` layout. |
| NFR-14 **Maintainability** | New frontend code follows the existing layered rule: `UI → actions → data-access`, Server Components by default. |
| NFR-15 **Maintainability** | Every new dependency must be justified in `implementation_roadmap.md` before installation. |
| NFR-16 **Testability** | The grading engine is a pure-function module testable without a database. |
| NFR-17 **Accessibility** | Forms have programmatic label association, keyboard-operable controls, and respect `prefers-reduced-motion` (repository convention). |
| NFR-18 **Localization** | UI copy in French (Moroccan teaching context) **[O]**, code identifiers and comments in English (repository rule). |
| NFR-19 **Observability** | Errors propagate through the existing `errorHandler` and Winston logger; no new logging stack. |
| NFR-20 **Configuration** | No new secrets are invented. Runtime configuration comes from the existing Zod-validated `backend/src/core/config/index.js` env schema. |
| NFR-21 **Least privilege** | The teacher role carries domain permissions only. No teacher-accessible route may read or mutate platform users, roles, invitations, API keys, webhooks or audit logs. `ADMIN` gains no academic capability. |
| NFR-22 **Session durability** | An attempt must survive access-token expiry, refresh, network loss and re-authentication: saved answers are never lost, and re-login resumes the same attempt. Server-side refresh during an attempt is non-rotating (`access_only`). |
| NFR-23 **Deployment sizing** | Exam-session safety depends on two configuration values: `TOKEN_REFRESH_TTL` must exceed the longest exam plus login lead time, and the aggregate request rate of one classroom behind a single NAT must stay below the global limiter. The **8 h** figure in this requirement is the existing document's guidance, **not an approved value**; the current code defaults are 2 h (30 d with "remember me"). `T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding are **approved as values (2026-11-02, `O-2`/`O-3`) but not implemented**, and the NFR-23 correction from 8 h to 12 h (`O-10`) is **pending**, so this requirement's figure is deliberately unchanged. `T3`–`T5` are also pending; `T1` = 600 s is approved as a value only (runtime still 60 s) and is not applied. No TTL value may be changed and no limiter threshold may be changed until the owner authorises implementation (`O-11`; `A-3` also requires a measured 30-client run first). |

> **Persistent login is a separate requirement.** Staying logged in across browser restarts is approved as a **requirement**, and its session values are now decided: **`T2` = 12 h absolute/non-sliding** and **Remember Me = 30 d absolute/non-sliding**, with rotation inheriting the original deadline (`O-2`/`O-3`, 2026-11-02). It is not the same as NFR-22's mid-attempt durability, and it is not delivered by `DEC-9`'s refreshed **access**-token persistence. The persistence, cookie-ownership and CSRF designs are approved (`O-4`/`O-5`/`O-6`, 2026-11-02) and implementation authorisation (`O-11`) remains pending; the approved values and designs are **not implemented**, and the current 2 h/30 d cookie must not be described as satisfying the requirement.

---

## 4. Use cases

### UC-01 Create and populate a class
Actor: Teacher.
Preconditions: authenticated, `TEACHER` role.
Flow: create class → import students (CSV/PDF) → review preview → correct rows → confirm → students and enrollments persisted.
Postcondition: class has N active enrollments; import batch recorded; audit entries written.
Failure paths: invalid file type (400), oversized file (400), row-level validation failures (reported per row, not persisted), duplicate student (matched or reported per teacher choice).

### UC-02 Author and publish an exercise
Actor: Teacher.
Flow: create draft assessment → add questions with points and grading rules → assign to class(es) → set availability → validate (total points > 0, every question gradeable) → publish (creates immutable version).
Postcondition: students of assigned classes can see the assessment per availability rules.
Failure: publish rejected if the draft is invalid or the total points is zero.

### UC-03 Student takes an exam
Actor: Student.
Flow: student opens available exam → server checks enrollment + window + attempt limits → server creates attempt with `startedAt`/`expiresAt` → student answers with autosave → student submits (or deadline auto-finalizes) → server grades → result visible per publication setting.
Failure paths: attempt already submitted (409, returns existing result), window closed (403), not enrolled (403), answer posted after expiry (409 with server time).

### UC-04 Teacher reviews a submission
Actor: Teacher.
Flow: open submission → see per-question answers, awarded points, grading breakdown → optionally publish results.
Postcondition: publication timestamp recorded; students see scores.

### UC-05 Student appeals a grade
Actor: Student.
Preconditions: results published, inside appeal window, no open appeal for that scope.
Flow: choose question or overall → write explanation → submit.
Postcondition: appeal `SUBMITTED`; teacher sees it on the dashboard.

### UC-06 Teacher resolves an appeal
Actor: Teacher.
Flow: read appeal + thread → accept (optionally set a justified score for that answer or overall) or reject → write explanation.
Postcondition: appeal resolved; if score changed, `AnswerGrade`/`AttemptResult` updated and one `GradeHistory` row appended per change; audit entry written.

### UC-07 Archive a class
Actor: Teacher.
Flow: archive → students can still read their history; new assignments/enrollments blocked.
Postcondition: `ClassGroup.status = ARCHIVED`, `archivedAt` set; all academic records retained.

---

## 5. Acceptance criteria

### 5.1 Class & enrollment
- AC-01 Creating a class requires a non-empty name unique per teacher (case-insensitive).
- AC-02 A student enrolled in class A cannot access an assessment assigned only to class B (403).
- AC-03 Archiving a class prevents new enrollments and new assignments (409) while leaving reads working.
- AC-04 Withdrawing an enrollment preserves all historical attempts and results.

### 5.2 Import
- AC-05 A CSV with 3 valid and 2 invalid rows imports 3 students and reports 2 rows with explicit errors; nothing is imported for invalid rows.
- AC-06 Re-uploading the same CSV does not create duplicate `StudentProfile` rows or duplicate enrollments.
- AC-07 A PDF with extractable text produces a preview; a PDF with no extractable text is rejected with a clear message (no OCR).
- AC-08 A `.csv`-named file containing binary/HTML content is rejected by magic-byte/parse validation.
- AC-09 No import artifact is ever served from the public `/uploads` path.

### 5.3 Assessment lifecycle
- AC-10 Publishing a draft freezes its questions; a subsequent edit creates version 2 and leaves version 1 intact.
- AC-11 An attempt started on version 1 remains gradable after version 2 exists; its scoring uses version 1 rules and points.
- AC-12 A draft is never visible to students.

### 5.4 Grading
- AC-13 Single-choice: correct option yields full points; wrong option yields 0.
- AC-14 Multiple-choice with `ALL_OR_NOTHING`: exact set match yields full points, any deviation yields 0.
- AC-15 Multiple-choice with `PROPORTIONAL`: selecting only correct options yields a proportional share; selecting an incorrect option applies the configured penalty; the result is never below 0 nor above `question.points`.
- AC-16 Short text: configured case/whitespace policy is applied; a match against any accepted answer yields full points; no partial/semantic scoring is claimed.
- AC-17 Command answers: each configured token group is evaluated independently; awarded points equal the sum of satisfied groups, clamped to the question maximum; a forbidden pattern applies the configured penalty.
- AC-18 Grading the same attempt twice produces exactly one `AttemptResult` and no duplicate `AnswerGrade` rows.
- AC-19 Sum of `AnswerGrade.awardedPoints` equals `AttemptResult.score` for every graded attempt (invariant test).

### 5.5 Attempts & timing
- AC-20 An answer write after `expiresAt + grace` is rejected with 409 and the attempt is finalized server-side.
- AC-21 Two concurrent submit requests produce one `SUBMITTED` transition and one result; the loser receives the same result (idempotent), not a 500.
- AC-22 Autosave retried with the same payload produces the same stored state.

### 5.6 Appeals & history
- AC-23 A second appeal for the same (attempt, question) while one is open is rejected (409).
- AC-24 An appeal after the appeal window closes is rejected (403).
- AC-25 Accepting an appeal that raises a score creates exactly one `GradeHistory` row with before/after values and the teacher's reason.
- AC-26 No API endpoint can update or delete a `GradeHistory` row.

### 5.7 Security
- AC-27 Every student-facing endpoint returns 403 when a student supplies another student's attempt, answer, result or appeal ID.
- AC-28 Every teacher endpoint returns 403 when the assessment/class belongs to another teacher.
- AC-29 Mutation endpoints reject requests without a valid CSRF token (existing `csrfProtection` behaviour preserved).
- AC-30 Uploaded import files exceeding limits are rejected before parsing.

### 5.8 Roles, sessions and exam durability
- AC-31 A `TEACHER` token receives `403` from `/api/admin/*` and `/api/superadmin/*`; an `ADMIN` token receives `403` from every academic router. **Self-scoped account routes stay available:** `/api/users/*` (own profile, avatar, linked accounts, e-mail preferences, export, own-account deletion) and `/api/webhooks*` answer `200` for the caller's own rows and `403` for another account's row. Neither is a platform-admin surface and neither has ever had a role gate, so the previous `403` expectation for them was unsupported (`A-1-f`, **resolved 2026-11-02**). Gating them would break self-service that every authenticated role needs; the verified behaviour is enforced in `backend/src/__tests__/a1f-webhook-ac31.test.js`.
- AC-32 A user with role `TEACHER` is routed to `/teacher` after login; `ADMIN`, `SUPERADMIN` and `USER` routing is byte-for-byte unchanged. **Authorised 2026-11-05:** the owner adopted the **existing** `TEACHER` routing branches (`frontend/lib/roles.js`, `frontend/proxy.js`), the **existing** `/teacher` shell, and the live browser verification of `A-1-i`. **Authorisation is not acceptance, and AC-32 is not marked passed:** the 2026-11-05 Phase 1.8 controlled live run verified teacher-area routing only **partially** (`PARTIALLY VERIFIED — NOT ACCEPTED`; the `ADMIN` half was an owner-approved exclusion), and this criterion's own remaining dependency — how the one account holds both roles (`A-1-a`/`A-1-g`) — is still **open and unresolved**. The criterion's acceptance requirement above is unchanged.
- AC-33 Autosave issued with an expired access token completes successfully after exactly one server-side refresh, and creates no new refresh-token row (proof that rotation did not occur).
- AC-34 A student whose refresh token is revoked mid-attempt can log in again and resume the same attempt with all previously saved answers present.
- AC-35 A CSRF token minted before several refreshes is still accepted afterwards (the CSRF binding must survive `access_only` refresh).
- AC-36 An import row whose email belongs to an `ADMIN`, `SUPERADMIN` or `TEACHER` account can never be resolved to create/update/enroll, and no teacher override exists.
- AC-37 A scanned/image-only PDF is rejected with an explicit "not reliably parseable" result; it never yields a confident empty import.
- AC-38 A command answer is graded only against teacher-listed alternatives: an unlisted correct command scores 0, and the result page discloses that matching is textual.


---

## 6. MVP scope

In scope:

1. Class + enrollment management with CSV/PDF import.
2. Assessments (exercise/exam) with versioned published content.
3. Seven question types with deterministic rule-based grading.
4. Attempt lifecycle with autosave, deadline enforcement, idempotent submission.
5. Automatic grading with persisted breakdown.
6. Results publication controls.
7. Grade appeals with immutable grade history.
8. Teacher dashboard aggregates.
9. Student portal for own assignments/results/appeals.

Explicit exclusions (with reasons):

| Excluded | Reason |
| --- | --- |
| Command execution / terminal / sandbox | Security; explicitly out of MVP. |
| AI or semantic grading | Non-deterministic; explicitly out of MVP. |
| Scanned-PDF OCR | Requires heavier dependency + accuracy trade-offs; **[F]**. |
| Additional teachers, co-teaching, institution/tenant features, academic years UI, program/level hierarchy | Not in the MVP. `DEC-3` fixes one teacher and no institution; additional teachers would need a new scope decision, not an extension point. |
| Scheduling/notifications for exam opening | Existing notification infra can carry it later; **[F]**. |
| Manual essay grading workflow | No essay question type in MVP. |
| Grade export to an external SIS | **[F]**. |
| Real-time proctoring, tab-switch detection | **[F]**; documented as an integrity limitation. |
| Student self-registration for a class | Accounts are teacher-created/imported only. **[O]** |

---

## 7. Constraints inherited from the existing repository

- **[C]** Authentication (`PASETO v4` access tokens, refresh rotation, MFA/TOTP, passkeys, OAuth, CSRF double-submit, rate limiting, audit logging) must not be modified.
- **[C]** The `/uploads` static mount serves files publicly; import files must not go there.
- **[C]** `express.json({ limit: '1mb' })` is global; multipart import uploads bypass JSON parsing and need their own multer instance.
- **[C]** TypeScript is not used; new code must be plain ESM JavaScript.
- **[C]** Biome is the linter (no ESLint) in both apps.
- **[C]** Prisma migrations are append-only; a new domain migration must be added, never an edit of an applied migration.

---

## 8. Assumptions

- **[C]** One teacher account exists per deployment (`DEC-3`). Ownership checks still use `ClassGroup.teacherId`/`Assessment.teacherId`, but the data model being able to hold more rows is **not** an authorisation to add teachers, co-teaching or a membership table; that would require a new scope decision.
- **[P]** Student accounts are created by the teacher (manually or by import) and are `isActive = true` from creation. Email delivery for credentials uses the existing email service if available, otherwise the teacher distributes credentials **[O-7]**.
- **[P]** One assessment belongs to exactly one teacher.
- **[P]** An assessment may be assigned to multiple classes; each class gets the same version content.
- **[P]** Academic year, level and program are optional metadata, not filters in MVP.

---

## 9. Open questions (must be answered before Phase 1 code)

| ID | Question | Why it matters | Default if unanswered |
| --- | --- | --- | --- |
| ~~**O-1**~~ | ~~Is the teacher identity the existing `ADMIN` role, or a new `TEACHER` role?~~ **Resolved in Phase 0.1:** the Phase 0 default (`ADMIN`) is **rejected** (least-privilege violation). A dedicated `TEACHER` role is required. | Route gating, frontend shells, and the teacher's capability set. | `TEACHER` role + `authorize('TEACHER')`. Status 2026-11-02: the role row and its 12 owner-approved academic permissions are seeded (`A-1-c`), and `/teacher` routing exists (`A-1-i`). The academic routes that enforce these keys remain unauthorised. |
| **O-2** | Should students be `USER` role only, or a new `STUDENT` role? | Affects `/account` vs `/student` shell and any future permission split. | `USER` + `StudentProfile` (no auth change); residual webhook permission accepted, `STUDENT` deferred (A-12). |
| **O-3** | Which student identifier is authoritative? (Massar code / CNE / internal registration number / none) | Uniqueness constraint, import matching, migration 1's column set. | **CLOSED by `DEC-4` (2026-11-02): an internal, automatically generated student number is authoritative.** `DEC-2` applies unchanged: `studentNumber` for display plus `studentNumberNormalized`, unique deployment-wide. No dedicated `massarCode`/`cne`/`cin` column exists; no government identifier is required or collected. |
| **O-4** | Are scanned PDF class lists a real need in year 1? | Determines whether OCR is planned. | Out of MVP. **CLOSED 2026-11-06 (owner-ratified, option 1): OCR is out of MVP** — scanned/image-only PDFs are rejected explicitly (`BR-3.6`). See `phase_0_2_3_owner_decisions.md` § 17. |
| **O-5** | Fallback when an imported student's email already belongs to an existing `User` with a different role (e.g. an admin)? | Prevents privilege confusion during import. | Refuse the row and report a conflict. **CLOSED 2026-11-06 (owner-ratified, option 1): refuse the row when the email belongs to any existing `User`, inactive accounts included** — never update, reuse or merge it (`BR-3.18a`; `BR-3.18` keeps the privileged hard stop). See § 17. |
| **O-6** | Appeal window length (days) and whether the teacher can reopen it per assessment. | Appeal lifecycle rules. | 7 days from result publication, teacher-adjustable per assessment version. |
| **O-7** | How are student credentials delivered? (email send / printed list / temporary password shown once) | Reuses existing email service; affects security posture. | Teacher sees a one-time temporary password per created student; no bulk email in MVP. **CLOSED 2026-11-06 (owner-ratified, option 1): one-time temporary passwords, with a one-time, non-cacheable credential view/download after import confirmation**; the reset-link handout is **not** adopted for import (`BR-3.25`). See § 17. |
| **O-8** | Language of the UI (French only vs French + Arabic). | Layout/RTL cost. | French only. |
| **O-9** | Is partial credit ever allowed to produce a negative contribution to the question score, or only to reduce to 0? | Grading rule semantics. | Reduce to 0; question floor is 0. |
| **O-10** | Should the teacher be able to manually override an automatically graded answer outside an appeal? | Affects audit requirements. | Yes, with mandatory reason → `GradeHistory` entry (source `TEACHER_OVERRIDE`). |
| ~~**O-11**~~ | ~~To stop a published assessment early, may the teacher update `closeAt` on the frozen version (audited), or must a new version be published?~~ **Resolved 2026-11-29 by owner decision `P0-4`:** neither. Closure is stored in `Assessment.closedAt`, set by the "close now" action; the published version is never mutated and `AssessmentVersion.closeAt` is unchanged. | Conflicts with the immutability rule. | `Assessment.closedAt` set to `now()` by the "close now" action. |
| **O-12** | After an appeal is rejected, may the student file a second appeal for the same question? | Appeal lifecycle and duplicate rules. | No re-appeal in MVP. |

---

## 10. Future enhancements (data model already accommodates)

- ~~Multi-teacher / multi-institution: `ClassGroup.teacherId` → later `Organization` (existing `tenant.middleware.js` extension point) + `OrganizationMember`.~~ **Not an authorised future enhancement.** `DEC-3` fixes the MVP at one teacher and no institution: there is no `Organization`, no tenant column and no additional-teacher plan. The ownership chain stays `ClassGroup.teacherId`/`Assessment.teacherId`; adding teachers or tenancy would require a new product decision.
- Academic years / levels / programs: nullable FKs on `ClassGroup` (see `database_schema.md` D-8).
- Per-student exemptions and retakes: `Attempt.attemptNumber` already permits multiple attempts.
- Grading strategy plugins: `Question.gradingConfig` is validated against a registry keyed by `question.type`; new strategies are additive.
- Re-grading with a newer engine: `AnswerGrade.gradingEngineVersion` + immutable version snapshots make overlay re-grading possible.
- Command question "semantic-ish" matching: richer rule operators (ordered subsequence, alias tables) fit the existing `groups`/`forbid` rule shape.
- OCR import pipeline: `ImportBatch.rawExtraction` + `ImportRow` staging already isolate parsing from persistence.

---

## 11. Traceability summary

| Requirement area | Business rules | API contracts | Roadmap phase |
| --- | --- | --- | --- |
| Classes & enrollment | `business_rules.md` § 2 | `api_contracts.md` § 3 | Phase 2 |
| Import | `business_rules.md` § 3 | `api_contracts.md` § 4 | Phase 3 |
| Assessments & versions | `business_rules.md` § 4 | `api_contracts.md` § 5 | Phase 4 |
| Attempts & autosave | `business_rules.md` § 5 | `api_contracts.md` § 6 | Phase 5 |
| Grading | `business_rules.md` § 6 | `api_contracts.md` § 7 | Phase 5 |
| Appeals & history | `business_rules.md` § 8 | `api_contracts.md` § 9 | Phase 7 |
| Dashboard | `business_rules.md` § 9 | `api_contracts.md` § 10 | Phase 6 |
