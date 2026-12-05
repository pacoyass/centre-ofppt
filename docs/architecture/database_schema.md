# Database Schema — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 design deliverable, reconciled by Phase 0.2.4. **No migration has been created and no database has been modified.**

> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: backend-generated internal `STU-XXXXXXXX` student number, globally unique via `studentNumberNormalized`, never a government identifier); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, NFR-23 (`O-10`) and implementation (`O-11`) remain pending; still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

Conventions inherited from the existing `backend/prisma/schema.prisma`:

- `id String @id @default(uuid())`
- camelCase model fields, `@@map("snake_case_plural")` table names
- explicit `createdAt`/`updatedAt` where an entity is mutable
- explicit `@@index` for every foreign key used in queries
- append-only migrations (`prisma/migrations/…`), never edit an applied migration

---

## 1. Scope of database change

### 1.1 What changes in existing models

**[P]** Only **back-relation fields** are added to `User` (and none to `Authorization`-related models). Example, once the domain models exist:

```prisma
model User {
  // ... existing fields unchanged ...
  studentProfile    StudentProfile?
  taughtClasses     ClassGroup[]      @relation("ClassTeacher")
  gradedAppeals     Appeal[]          @relation("AppealDecider")
  gradeChanges      GradeHistory[]    @relation("GradeActor")
  createdImports    ImportBatch[]     @relation("ImportCreator")
  publishedVersions AssessmentVersion[] @relation("VersionPublisher")
}
```

Back-relations add **no columns** to `users`; the FK lives on the new tables. This keeps the authentication user model structurally intact (no data migration, no downtime, no change to auth behaviour).

### 1.2 What is explicitly NOT changed

- `User`, `Profile`, `RefreshToken`, `BlacklistedToken`, `PasswordResetToken`, `VerificationToken`, `MfaRecoveryCode`, `Authenticator`, `PushSubscription`, `Account`, `UserDevice`, `UserRole`, `Permission`, `RolePermission`, `SecurityBlacklist`, `ApiKey`, `Webhook`, `WebhookLog`, `Subscription`, `TeamInvitation`.
- `AuditLog` and `ActivityLog`: reused as-is. `AuditLog.details` (JSON) carries domain payloads; `action` carries new string constants such as `ASSESSMENT_PUBLISHED`.

### 1.3 Deviation from existing convention: Prisma enums

**[P] D-13** The existing schema uses `String` for status-like fields (`Account.type`, `TeamInvitation.status`, …). The new domain uses **Prisma enums** for closed sets that drive grading and lifecycle correctness.

Rationale: a typo in `Question.type` or `Attempt.status` silently corrupts grades; enums make that impossible at the DB level and give Zod a single source of truth to mirror. Cost: a new convention in an otherwise string-based schema (documented, deliberate). If the team prefers strict convention conformance, the alternative is `String` + `CHECK` constraints in raw SQL — equivalent integrity, more manual work.

---

## 2. Entity catalogue

Legend: **PK** primary key, **FK** foreign key, **UQ** unique, **IX** indexed.

### 2.1 `AcademicYear` — table `academic_years` **[P] create now, no UI in MVP**

| Field | Type | Constraints |
| --- | --- | --- |
| id | String (uuid) | PK |
| teacherId | String | FK → `users.id`, `onDelete: Restrict` |
| label | String | e.g. `2025-2026` |
| startsOn | DateTime | |
| endsOn | DateTime | |
| isActive | Boolean | default `false` |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([teacherId, label])`
- IX: `@@index([teacherId, isActive])`
- Rule: at most one active year per teacher (enforced in service, not DB).

Why include it now: `ClassGroup.academicYearId` is a nullable FK; introducing it in the same migration costs nothing and avoids a later cross-module migration. No UI uses it in MVP.

---

### 2.2 `ClassGroup` — table `class_groups`

Deliberate naming: avoids PostgreSQL's `class` and SQL's `group`; UI copy says "Classe".

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| teacherId | String | FK → `users.id`, `onDelete: Restrict` |
| name | String | trimmed, 1–120 chars |
| nameNormalized | String | `name.trim().toLowerCase()` — written by the service |
| code | String? | teacher's short code (e.g. `SIO-1A`), ≤ 32 chars |
| description | String? | |
| status | `ClassStatus` | `ACTIVE` \| `ARCHIVED`, default `ACTIVE` |
| academicYearId | String? | FK → `academic_years.id`, `onDelete: SetNull` |
| archivedAt | DateTime? | set iff `status = ARCHIVED` |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([teacherId, nameNormalized])` (case-insensitive class names per teacher)
- UQ: `@@unique([teacherId, code])` (PostgreSQL treats NULLs as distinct, so many classes may have no code)
- IX: `@@index([teacherId, status])`, `@@index([academicYearId])`
- Delete: **no hard delete** while enrollments or version assignments exist (`Restrict`). Archive is the supported lifecycle end-state.

**Future-ready extension points (documented, not built):** `level String?`, `programId String?` (training program). `organizationId` is **not authorised** (`DEC-3`: no institution, no tenant) and must stay out of migration 1 and the MVP data model. Adding a nullable column later is a non-breaking migration, but it is not an approved feature.

---

### 2.3 `StudentProfile` — table `student_profiles`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| userId | String | FK → `users.id`, `onDelete: Cascade`, **UQ** (1:1 identity) |
| firstName | String | ≤ 100 chars |
| lastName | String | ≤ 100 chars |
| studentNumber | String | **generated by the backend** at profile creation: `STU-` + 8 base32 characters (e.g. `STU-7K4M2QC9`); display form; **not accepted from any client request** (`DEC-4`) |
| studentNumberNormalized | String | `trim`, collapse internal whitespace, uppercase (`DEC-2`); **unique deployment-wide**; written from `studentNumber` in the same insert (`DEC-4`) |
| notes | String? | teacher-only |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([userId])`, `@@unique([studentNumberNormalized])`
- IX: `@@index([lastName, firstName])` for roster search/sort
- Delete: **never** hard-deleted. `User.deletedAt` (existing soft delete) is the only deletion path; the profile row remains for historical results.

`DEC-1` forbids a teacher foreign key on this table and forbids `classId`/any class-membership relation. `DEC-4` (closed 2026-11-02) forbids `massarCode`, `cne`, `cin`, `nationalId` or any government-issued identifier column, and makes `studentNumber` a **backend-generated, stable, globally unique internal identifier**: it is never supplied, corrected or overridden by a client or an import row. The value is written **once** at creation by the student service (`crypto.randomInt`, 8 draws from a 32-character ambiguity-free alphabet), stored in both columns, and the `@@unique([studentNumberNormalized])` index is the sole uniqueness authority. Concurrency: the insert races are resolved by that index; a `P2002` scoped to it triggers a fresh candidate (max 5 attempts) inside the same transaction, and exhaustion rolls the whole creation back. Numbers are never reused because profile rows are never hard-deleted (soft delete via `User.deletedAt`, `Restrict` foreign keys). Full rationale: `phase_0_2_3_owner_decisions.md` § 10.

**Email is not duplicated here** — `User.email` is already `@unique` and is the identity key for import matching and login. `User.name` receives `"${firstName} ${lastName}"` for shell display.

---

### 2.4 `Enrollment` — table `enrollments`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| studentProfileId | String | FK → `student_profiles.id`, `onDelete: Restrict` |
| classGroupId | String | FK → `class_groups.id`, `onDelete: Restrict` |
| status | `EnrollmentStatus` | `ACTIVE` \| `WITHDRAWN` \| `COMPLETED`, default `ACTIVE` |
| enrolledAt | DateTime | default `now()` |
| endedAt | DateTime? | set on withdraw/complete |
| createdByUserId | String? | FK → `users.id`, `onDelete: SetNull` |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([studentProfileId, classGroupId])`
- IX: `@@index([classGroupId, status])`, `@@index([studentProfileId, status])`
- Decision: one enrollment row per (student, class). Status transitions preserve history in-place; leaving and rejoining the same class reuses the row (documented limitation: intermediate membership periods are not modelled). Alternative — allowing multiple historical rows — requires a partial unique index on active enrollments, which Prisma cannot express declaratively; it is documented in § 8 as an optional raw-SQL enhancement.

Enrollment is the sole authority for "is this student in this class" — no `classId` column exists on `StudentProfile` or `User`. Allocating a student number, or changing a student's class, never writes to this table's siblings: a class change adds/updates an `Enrollment` row and leaves the number untouched. "Create student in this class" writes `User` + `StudentProfile` + `Enrollment` in **one transaction** (`business_rules.md` BR-2.10), so a failed enrollment cannot leave a profile behind.

---

### 2.5 `ImportBatch` — table `import_batches`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| classGroupId | String | FK → `class_groups.id`, `onDelete: Restrict` |
| createdByUserId | String | FK → `users.id`, `onDelete: Restrict` |
| fileName | String | sanitized display name only (≤ 255) |
| fileType | `ImportFileType` | `CSV` \| `PDF` |
| fileSize | Int | bytes, ≤ configured limit |
| fileSha256 | String | hex digest, for duplicate-upload detection |
| status | `ImportStatus` | `PARSED` \| `CONFIRMED` \| `CANCELLED` \| `EXPIRED` \| `FAILED` |
| totalRows / validRows / invalidRows | Int | default 0 |
| createdCount / enrolledCount / skippedCount | Int? | set at confirmation *(doc note 2026-11-06: an email-conflict row is never created or enrolled and its outcome is `SKIPPED`, so it contributes to `skippedCount` only; `invalidRows` above is a separate parse-time measure, so a row counted in both is not double counted — `phase_0_2_3_owner_decisions.md` § 22.2. No field or derivation changed.)* |
| summary | Json? | parser metadata (delimiter, header mapping, page count) |
| expiresAt | DateTime | staging TTL (`IMPORT_REVIEW_TTL_MINUTES`) |
| createdAt / updatedAt / confirmedAt | DateTime | |

- IX: `@@index([classGroupId, createdAt])`, `@@index([status, expiresAt])`
- File bytes are **not** stored in the DB and **not** written under `public/uploads`. A pending file may live in `IMPORT_TEMP_DIR` until review completes or `expiresAt` passes, then it is deleted.

---

### 2.6 `ImportRow` — table `import_rows` (staging + audit)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| batchId | String | FK → `import_batches.id`, `onDelete: Cascade` |
| rowNumber | Int | 1-based, as shown to the teacher |
| raw | Json | the extracted cells exactly as parsed |
| firstName / lastName | String? | teacher-correctable |
| email | String? | teacher-correctable |
| studentNumber | String? | lookup key for an existing profile only; never written to `StudentProfile.studentNumber` (`DEC-4`) |
| validationErrors | Json? | `[{ field, code, message }]` |
| duplicateKind | `ImportDuplicateKind?` | `NONE` \| `IN_FILE` \| `EXISTING_STUDENT` \| `ALREADY_ENROLLED` *(doc note 2026-11-06: no value denotes an email conflict — that conflict is carried in `validationErrors` as `STUDENT_EMAIL_TAKEN` (`phase_0_2_3_owner_decisions.md` § 22.2). Whether a refused conflict row also carries a duplicate kind is deliberately unspecified; the enum is single-valued and **unchanged**, and no value was added.)* |
| existingStudentProfileId | String? | FK → `student_profiles.id`, `onDelete: SetNull` |
| resolution | `ImportRowResolution` | `PENDING` \| `CREATE` \| `ENROLL_EXISTING` \| `UPDATE_EXISTING` \| `SKIP`, default `PENDING` |
| outcome | `ImportRowOutcome?` | `CREATED` \| `ENROLLED` \| `UPDATED` \| `SKIPPED` \| `FAILED` |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([batchId, rowNumber])`
- IX: `@@index([batchId, resolution])`
- Rows are the durable record of what was imported and why a row was rejected (FR-D-11/13).

---

### 2.7 `Assessment` — table `assessments` (identity container)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| teacherId | String | FK → `users.id`, `onDelete: Restrict` |
| type | `AssessmentType` | `EXERCISE` \| `EXAM` |
| status | `AssessmentStatus` | `DRAFT` \| `PUBLISHED` \| `ARCHIVED`, default `DRAFT` |
| createdAt / updatedAt / archivedAt | DateTime | |
| closedAt | DateTime? | set by the teacher's "close now" action (BR-4.15); `NULL` = not closed early. Independent of `archivedAt`, and never cleared automatically |

- IX: `@@index([teacherId, status])`, `@@index([teacherId, type, updatedAt])`
- Content lives in versions (§ 2.8). `status` is a denormalized convenience mirror of the latest version state, maintained by the service inside the same transaction.
- `closedAt` is the assessment-wide early stop (BR-4.15). Availability compares it with the version's own `closeAt` and the earlier non-null value wins (§ 2.8). It is not a status: `AssessmentStatus` has no `CLOSED` value, so closure leaves `status` unchanged. It is also independent of `archivedAt` (§ 2.7 above, BR-4.14) — archiving blocks new starts while leaving existing attempts submittable, whereas `closedAt` ends availability for the assessment as a whole.

**D-5** One model for both exercises and exams: they share questions, grading, availability, assignment and results. Separate tables would duplicate five relations and the entire grading path. Differentiation is data (`type`, attempt limits, results visibility), not shape.

---

### 2.8 `AssessmentVersion` — table `assessment_versions` (immutable snapshot)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| assessmentId | String | FK → `assessments.id`, `onDelete: Restrict` |
| versionNumber | Int | starts at 1 |
| draftKey | String? | **UQ**; equals `assessmentId` while draft, `NULL` once published |
| title | String | 1–200 chars (snapshot) |
| description | String? | |
| instructions | String? | shown to students before starting |
| durationMinutes | Int? | null ⇒ untimed, deadline = `closeAt` |
| openAt | DateTime? | null ⇒ open immediately |
| closeAt | DateTime? | null ⇒ no hard close |
| maxAttempts | Int | default `1` (MVP enforces 1; column allows future retakes) |
| resultsVisibility | `ResultsVisibility` | `IMMEDIATE` \| `AFTER_CLOSE` \| `MANUAL`, default `MANUAL` |
| appealWindowDays | Int | default `7` |
| totalPoints | `Decimal(7,2)` | sum of question points, computed at publish |
| publishedAt | DateTime? | set once, never changed |
| publishedByUserId | String? | FK → `users.id`, `onDelete: SetNull` |
| createdByUserId | String | FK → `users.id`, `onDelete: Restrict` |
| createdAt | DateTime | |

- UQ: `@@unique([assessmentId, versionNumber])`
- **UQ on `draftKey`** guarantees at most one editable draft per assessment (a nullable unique column is the portable way to express a partial unique constraint Prisma cannot declare).
- IX: `@@index([assessmentId, publishedAt])`, `@@index([openAt, closeAt])`
- Immutability: once `publishedAt IS NOT NULL` the row and its children are never updated (application-enforced; see § 8 for the optional DB-level guard).

**D-6** Immutable versions satisfy FR-E-09 and AC-11: an attempt points at a version, so editing an assessment cannot retroactively change a taken exam's questions, points or grading rules.

`currentVersion` is **derived** (`MAX(versionNumber)` where `publishedAt IS NOT NULL`) rather than stored as a self-reference, avoiding a circular FK between `assessments` and `assessment_versions`.

---

### 2.9 `AssessmentVersionClass` — table `assessment_version_classes`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| versionId | String | FK → `assessment_versions.id`, `onDelete: Cascade` |
| classGroupId | String | FK → `class_groups.id`, `onDelete: Restrict` |
| assignedAt | DateTime | default `now()` |
| assignedByUserId | String? | FK → `users.id`, `onDelete: SetNull` |

- UQ: `@@unique([versionId, classGroupId])`
- IX: `@@index([classGroupId])`
- Cascade on version delete is acceptable **because published versions are never deleted**; the cascade only matters for abandoned drafts.

---

### 2.10 `Question` — table `questions` (belongs to a version, not to the assessment)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| versionId | String | FK → `assessment_versions.id`, `onDelete: Cascade` |
| position | Int | 1-based display/answer order |
| type | `QuestionType` | see enum list |
| prompt | String | ≤ 5 000 chars |
| points | `Decimal(6,2)` | `> 0` (CHECK constraint, § 8) |
| gradingConfig | Json | discriminated by `type`; Zod-validated at publish |
| explanation | String? | optional teacher note shown after results publication |
| createdAt | DateTime | |

- UQ: `@@unique([versionId, position])`
- IX: `@@index([versionId])`
- **D-7** Grading config is embedded JSON rather than a `GradingConfig` table: it is 1:1 with a question, always read as a whole during grading, and its shape is type-specific. A relational table would need either a wide nullable row or an EAV pattern; both are worse for validation and review. `AcceptedAnswer` remains relational because it is a list with per-entry behaviour.

`gradingConfig` shapes (validated by `question.schemas.js`, mirrored in `business_rules.md` § 6):

```jsonc
// SINGLE_CHOICE / MULTIPLE_CHOICE
{ "distractorPenalty": "NONE" | "SUBTRACT_PER_WRONG", "partialCredit": "ALL_OR_NOTHING" | "PROPORTIONAL" }

// TRUE_FALSE
{}

// SHORT_TEXT
{ "caseSensitive": false, "trimWhitespace": true, "collapseWhitespace": true,
  "unicodeNormalize": "NFKC", "stripAccents": false, "matchMode": "EXACT_AFTER_NORMALIZATION" }

// POWERSHELL / LINUX_SHELL / CISCO_CLI
{ "caseSensitive": false, "matchMode": "EXACT_ONE_OF" | "TOKEN_GROUPS",
  "groups": [ { "id": "g1", "points": 2, "anyOf": ["interface gi0/1", "int gi0/1"] } ],
  "forbidden": [ { "id": "f1", "patterns": ["shutdown"], "penalty": 1 } ],
  "allowExtraTokens": true }
```

---

### 2.11 `QuestionOption` — table `question_options`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| questionId | String | FK → `questions.id`, `onDelete: Cascade` |
| key | String | ≤ 8 chars, e.g. `A`, `B`, `T`, `F` |
| label | String | ≤ 1 000 chars |
| isCorrect | Boolean | default `false` |
| position | Int | |

- UQ: `@@unique([questionId, key])`, `@@unique([questionId, position])`
- Used by `SINGLE_CHOICE`, `MULTIPLE_CHOICE`, `TRUE_FALSE` (two fixed options).
- Integrity rule (validated at publish): `SINGLE_CHOICE` has ≥ 2 options and exactly 1 correct; `MULTIPLE_CHOICE` has ≥ 2 options and ≥ 1 correct; `TRUE_FALSE` has exactly 2 options, one correct.

---

### 2.12 `AcceptedAnswer` — table `accepted_answers`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| questionId | String | FK → `questions.id`, `onDelete: Cascade` |
| value | String | ≤ 2 000 chars, as authored |
| normalizedValue | String | computed at publish with the question's normalization policy (serves `EXACT_ONE_OF`) |
| position | Int | |
| isPrimary | Boolean | default `false` (display/reference only; all rows are equally accepted) |

- UQ: `@@unique([questionId, position])`
- IX: `@@index([questionId])`
- Used by `SHORT_TEXT`, `POWERSHELL`, `LINUX_SHELL`, `CISCO_CLI`. `TOKEN_GROUPS` grading uses `gradingConfig.groups`, so `AcceptedAnswer` may be empty for such questions.

---

### 2.13 `Attempt` — table `attempts`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| assessmentVersionId | String | FK → `assessment_versions.id`, `onDelete: Restrict` |
| studentProfileId | String | FK → `student_profiles.id`, `onDelete: Restrict` |
| enrollmentId | String | FK → `enrollments.id`, `onDelete: Restrict` |
| attemptNumber | Int | default `1` |
| status | `AttemptStatus` | `IN_PROGRESS` \| `SUBMITTED` \| `GRADED` \| `EXPIRED` \| `VOID` |
| startedAt | DateTime | default `now()` |
| expiresAt | DateTime? | server-computed: `startedAt + durationMinutes`, clamped by `closeAt`; null ⇒ `closeAt` or no limit |
| submittedAt | DateTime? | |
| gradedAt | DateTime? | |
| lastSavedAt | DateTime? | |
| revision | Int | default `0`; incremented on every accepted answer write (optimistic-concurrency token) |
| createdAt / updatedAt | DateTime | |

- UQ: `@@unique([assessmentVersionId, studentProfileId, attemptNumber])` — with `maxAttempts = 1` this means exactly one attempt per student per version.
- IX: `@@index([studentProfileId, status])`, `@@index([assessmentVersionId, status])`, `@@index([status, expiresAt])` (deadline sweeper), `@@index([enrollmentId])`
- `enrollmentId` is stored (not derived) so the enrollment that authorized the attempt is auditable forever, even if the student is later withdrawn.
- `EXPIRED` is a terminal state written by the sweeper/first late request; it still grades from saved answers (FR-H-10). `VOID` is teacher-only and excluded from statistics.

---

### 2.14 `Answer` — table `answers`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| attemptId | String | FK → `attempts.id`, `onDelete: Restrict` |
| questionId | String | FK → `questions.id`, `onDelete: Restrict` |
| textAnswer | String? | ≤ 2 000 chars; exclusive with selections |
| savedAt | DateTime | `@updatedAt` |
| createdAt | DateTime | |

- UQ: `@@unique([attemptId, questionId])` — one answer row per question per attempt; makes autosave an idempotent upsert.
- IX: `@@index([questionId])`
- Application invariant: `questionId` must belong to `attempt.assessmentVersionId` (checked before write; prevents injecting foreign questions).
- Integrity rule: text questions use `textAnswer`; choice questions use `AnswerSelection` rows and must have `textAnswer = NULL`.

---

### 2.15 `AnswerSelection` — table `answer_selections`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| answerId | String | FK → `answers.id`, `onDelete: Cascade` |
| optionId | String | FK → `question_options.id`, `onDelete: Restrict` |

- UQ: `@@unique([answerId, optionId])`
- IX: `@@index([optionId])`
- Cascade on answer delete is fine (only an in-progress answer can be rewritten); options are immutable after publish.

---

### 2.16 `AnswerGrade` — table `answer_grades` (current state per answer)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| answerId | String | FK → `answers.id`, `onDelete: Restrict`, **UQ** |
| attemptId | String | FK → `attempts.id`, `onDelete: Restrict` (denormalized for fast reads) |
| questionId | String | FK → `questions.id`, `onDelete: Restrict` |
| awardedPoints | `Decimal(6,2)` | `0 ≤ awardedPoints ≤ maxPoints` (CHECK) |
| previousPoints | `Decimal(6,2)?` | **BR-8.16 (2026-12-03).** The award this answer had before its **first** appeal-driven change. Written once, never overwritten; `NULL` until an appeal changes the answer. Added by migration `20261203011200_appeal_previous_state`. |
| maxPoints | `Decimal(6,2)` | snapshot of `question.points` at grading time |
| gradingStrategy | String | e.g. `MULTIPLE_CHOICE_V1` |
| gradingEngineVersion | String | e.g. `1` |
| breakdown | Json | rule-level detail for appeals and teacher review |
| source | `GradeSource` | `AUTO` \| `TEACHER_OVERRIDE` \| `APPEAL_ACCEPTED`, default `AUTO` |
| gradedAt | DateTime | default `now()` |
| lastModifiedAt | DateTime? | |
| lastModifiedByUserId | String? | FK → `users.id`, `onDelete: SetNull` |

- UQ: `@@unique([answerId])`
- IX: `@@index([attemptId])`, `@@index([questionId])`
- Holds the *current* score only. Every change also appends a `GradeHistory` row (§ 2.18).

---

### 2.17 `AttemptResult` — table `attempt_results`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| attemptId | String | FK → `attempts.id`, `onDelete: Restrict`, **UQ** |
| studentProfileId | String | FK → `student_profiles.id`, `onDelete: Restrict` (denormalized) |
| assessmentVersionId | String | FK → `assessment_versions.id`, `onDelete: Restrict` (denormalized) |
| score | `Decimal(7,2)` | `0 ≤ score ≤ maxScore` (CHECK) |
| previousScore | `Decimal(7,2)?` | **BR-8.16 (2026-12-03).** The attempt total before its **first** appeal-driven change. Written once, never overwritten; `NULL` until an appeal changes the score. The per-decision before/after totals live on that decision's `GradeHistory` rows. Added by migration `20261203011200_appeal_previous_state`. |
| maxScore | `Decimal(7,2)` | snapshot of `version.totalPoints` |
| percentage | `Decimal(5,2)` | `0 ≤ percentage ≤ 100` (CHECK), computed as `score/maxScore*100` rounded to 2 dp |
| revision | Int | default `1`; incremented on every score change; monotonic per attempt and used as the causal ordering key for history |
| gradingEngineVersion | String | |
| computedAt / updatedAt | DateTime | |
| publishedAt | DateTime? | null ⇒ hidden from the student |

- UQ: `@@unique([attemptId])`
- IX: `@@index([studentProfileId, publishedAt])`, `@@index([assessmentVersionId])`
- Exactly one result per graded attempt (AC-18). Score changes mutate this row **and** append history; they never create a second result.

---

### 2.18 `GradeHistory` — table `grade_history` (append-only)

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| attemptId | String | FK → `attempts.id`, `onDelete: Restrict` |
| answerId | String? | FK → `answers.id`, `onDelete: Restrict` |
| questionId | String? | FK → `questions.id`, `onDelete: Restrict` |
| studentProfileId | String | FK → `student_profiles.id`, `onDelete: Restrict` |
| assessmentVersionId | String | FK → `assessment_versions.id`, `onDelete: Restrict` |
| source | `GradeChangeSource` | `AUTO_GRADING` \| `TEACHER_OVERRIDE` \| `APPEAL_ACCEPTED` \| `REGRADE` |
| previousPoints / newPoints | `Decimal(6,2)?` | question-level changes |
| previousScore / newScore | `Decimal(7,2)?` | attempt-level changes |
| resultRevisionAfter | Int | **Phase 0.1 addition.** `AttemptResult.revision` after this change. Causal ordering key — `createdAt` alone can invert rows written in the same millisecond, and UUID ids are not monotonic. |
| reason | String? | required by service for any manual change |
| actorUserId | String? | FK → `users.id`, `onDelete: SetNull` |
| appealId | String? | FK → `appeals.id`, `onDelete: SetNull` |
| createdAt | DateTime | default `now()` |

- IX: `@@index([attemptId, resultRevisionAfter])`, `@@index([studentProfileId, createdAt])`, `@@index([appealId])`
- **Ordering:** an attempt's history is read `ORDER BY resultRevisionAfter ASC, createdAt ASC`. Every grade mutation takes the attempt row lock, computes `nextRevision = current + 1`, writes `AttemptResult.revision = nextRevision` and copies it into `resultRevisionAfter`, so the ledger is totally ordered without relying on clock resolution.
- **Append-only invariant:** no route, service or admin endpoint updates or deletes these rows. No Prisma `update`/`delete` call exists for this model; a DB trigger can enforce it (§ 8).
- One row per grade mutation. An appeal acceptance that changes one answer produces exactly one row (AC-25).

---

### 2.19 `Appeal` — table `appeals`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| attemptId | String | FK → `attempts.id`, `onDelete: Restrict` |
| studentProfileId | String | FK → `student_profiles.id`, `onDelete: Restrict` |
| scope | `AppealScope` | `QUESTION` \| `OVERALL` |
| answerId | String? | FK → `answers.id`, `onDelete: Restrict` (required iff `scope = QUESTION`) |
| questionId | String? | FK → `questions.id`, `onDelete: Restrict` (denormalized for display) |
| status | `AppealStatus` | `SUBMITTED` \| `UNDER_REVIEW` \| `ACCEPTED` \| `REJECTED` \| `WITHDRAWN` \| `CLOSED` |
| studentMessage | String | 20–4 000 chars |
| createdAt / updatedAt | DateTime | |
| decidedAt | DateTime? | |
| decidedByUserId | String? | FK → `users.id`, `onDelete: SetNull` |
| decisionMessage | String? | teacher's explanation (required on decide) |
| resolutionGradeHistoryId | String? | FK → `grade_history.id`, `onDelete: SetNull` |

- UQ: `@@unique([attemptId, scope, answerId])` — prevents duplicate appeals for the same question. **Caveat:** PostgreSQL treats `NULL` values as distinct, so `OVERALL` appeals (`answerId = NULL`) are not covered by this constraint; the service enforces "one open appeal per attempt/source" inside a transaction using `SELECT … FOR UPDATE` on the attempt row (documented honestly as an application-level guarantee, optional raw-SQL partial unique index in § 8).
- IX: `@@index([status, createdAt])`, `@@index([studentProfileId, createdAt])`, `@@index([attemptId])`

---

### 2.20 `AppealMessage` — table `appeal_messages`

| Field | Type | Constraints |
| --- | --- | --- |
| id | String | PK |
| appealId | String | FK → `appeals.id`, `onDelete: Cascade` |
| authorUserId | String | FK → `users.id`, `onDelete: Restrict` |
| authorSide | `AppealAuthorSide` | `STUDENT` \| `TEACHER` |
| body | String | 1–4 000 chars |
| visibility | `AppealMessageVisibility` | `STUDENT_VISIBLE` \| `INTERNAL`, default `STUDENT_VISIBLE` |
| createdAt | DateTime | |

- IX: `@@index([appealId, createdAt])`
- Thread messages are append-only; edits are not supported in MVP.

---

## 3. Enumerations

```prisma
enum ClassStatus            { ACTIVE ARCHIVED }
enum EnrollmentStatus       { ACTIVE WITHDRAWN COMPLETED }
enum AssessmentType         { EXERCISE EXAM }
enum AssessmentStatus       { DRAFT PUBLISHED ARCHIVED }
enum ResultsVisibility      { IMMEDIATE AFTER_CLOSE MANUAL }
enum QuestionType           { SINGLE_CHOICE MULTIPLE_CHOICE TRUE_FALSE SHORT_TEXT POWERSHELL LINUX_SHELL CISCO_CLI }
enum AttemptStatus          { IN_PROGRESS SUBMITTED GRADED EXPIRED VOID }
enum GradeSource            { AUTO TEACHER_OVERRIDE APPEAL_ACCEPTED }
enum GradeChangeSource      { AUTO_GRADING TEACHER_OVERRIDE APPEAL_ACCEPTED REGRADE }
enum AppealScope            { QUESTION OVERALL }
enum AppealStatus           { SUBMITTED UNDER_REVIEW ACCEPTED REJECTED WITHDRAWN CLOSED }
enum AppealAuthorSide       { STUDENT TEACHER }
enum AppealMessageVisibility{ STUDENT_VISIBLE INTERNAL }
enum ImportFileType         { CSV PDF }
enum ImportStatus           { PARSED CONFIRMED CANCELLED EXPIRED FAILED }
enum ImportDuplicateKind    { NONE IN_FILE EXISTING_STUDENT ALREADY_ENROLLED }
enum ImportRowResolution    { PENDING CREATE ENROLL_EXISTING UPDATE_EXISTING SKIP }
enum ImportRowOutcome       { CREATED ENROLLED UPDATED SKIPPED FAILED }
```

---

## 4. Decimal precision

| Field | Type | Rationale |
| --- | --- | --- |
| `Question.points` | `Decimal(6,2)` | Up to 9 999.99; increments of 0.25 points are common in OFPPT grading |
| `AnswerGrade.awardedPoints` / `maxPoints` | `Decimal(6,2)` | Must match `Question.points` exactly |
| `AssessmentVersion.totalPoints` | `Decimal(7,2)` | Sum of up to ~200 questions |
| `AttemptResult.score` / `maxScore` | `Decimal(7,2)` | Same |
| `AttemptResult.percentage` | `Decimal(5,2)` | 0.00–100.00 |
| `GradeHistory.*` | as above (nullable) | Reflects the changed scope |

Rules:

- Never `Float`/`Double` for scores (binary rounding error is unacceptable for grades).
- Arithmetic uses Prisma `Decimal` (decimal.js). Rounding: half-up to 2 dp **only** at the boundaries (`awardedPoints`, `score`, `percentage`); intermediate sums stay exact.
- JSON contract: Express serializes `Decimal` as a **string** (`"12.50"`) to avoid float drift. The frontend DAL converts to `number` for arithmetic/display only. This must be a contract test, because `Decimal` objects do not survive RSC serialization.

---

## 5. Referential integrity and deletion behaviour

| Relation | onDelete | Why |
| --- | --- | --- |
| `StudentProfile → User` | Cascade | Deleting the auth identity removes the profile shell; historical academic rows are protected by the profile's own `Restrict` dependants — therefore the effective policy is: **user deletion is blocked while academic history exists** (soft delete via `User.deletedAt` is the supported path). |
| `Enrollment → StudentProfile` / `ClassGroup` | Restrict | Academic history must not vanish. |
| `Attempt → StudentProfile` / `AssessmentVersion` / `Enrollment` | Restrict | Same. |
| `Answer → Attempt` | Restrict | Answers are grading evidence. |
| `AnswerSelection → Answer` | Cascade | Selections have no meaning without the answer (only writable pre-submission). |
| `AnswerSelection → QuestionOption` | Restrict | Published options are immutable. |
| `AnswerGrade → Answer` / `Attempt` | Restrict | Audit evidence. |
| `AttemptResult → Attempt` | Restrict | Audit evidence. |
| `GradeHistory → *` | Restrict | Immutable ledger. |
| `Appeal → Attempt` | Restrict | Immutable evidence; appeals are closed, not deleted. |
| `AppealMessage → Appeal` | Cascade | Thread belongs to the appeal; appeals are never deleted in MVP, so this is defensive only. |
| `AssessmentVersion → Assessment` | Restrict | Never orphan content. |
| `Question → AssessmentVersion` | Cascade | Draft deletion only (published versions are never deleted). |
| `QuestionOption` / `AcceptedAnswer` → `Question` | Cascade | Same. |
| `AssessmentVersionClass → AssessmentVersion` / `ClassGroup` | Cascade / Restrict | Assignment is not history; a class with assignments cannot be deleted. |
| `ImportRow → ImportBatch` | Cascade | Staging data. |

**No `onDelete: SetNull` on required academic FKs.** Nullable-by-design references (`actorUserId`, `publishedByUserId`, `assignedByUserId`, `existingStudentProfileId`, `resolutionGradeHistoryId`) use `SetNull` so user removal does not destroy the ledger while losing only the actor pointer.

---

## 6. Transactions and concurrency

| Operation | Transaction boundary | Mechanism |
| --- | --- | --- |
| Publish assessment | create `AssessmentVersion` + `Question*` + `AcceptedAnswer*` + `AssessmentVersionClass*` + `AuditLog` + `Assessment.status` | `prisma.$transaction` (interactive); publish re-validated inside the transaction |
| Save answers (autosave) | upsert `Answer` (+ replace `AnswerSelection`) | `upsert` on `(attemptId, questionId)`; `revision` incremented; no long transaction |
| Submit attempt | validate state → `UPDATE attempts SET status='SUBMITTED' WHERE id=? AND status='IN_PROGRESS'` (must affect 1) → write grades/result → `UPDATE … SET status='GRADED' WHERE status='SUBMITTED'` | compare-and-set (mirrors the existing refresh-rotation fix). Loser of the race reads the existing result instead of grading again. |
| Grade attempt | lock attempt row → write all `AnswerGrade` + `AttemptResult` + `GradeHistory(AUTO_GRADING)` rows | one interactive transaction beginning with `SELECT id FROM attempts WHERE id = $1 FOR UPDATE`; row count must equal question count |
| Teacher override | lock attempt row → update `AnswerGrade` → recompute total from `AnswerGrade` → bump `AttemptResult.revision` → append `GradeHistory(TEACHER_OVERRIDE)` | same lock discipline as appeal decisions; **all** score-mutating paths serialize on the attempt row, not just appeals |
| Confirm import | batch status CAS `PARSED→CONFIRMED`; create `StudentProfile`+`User`+`Enrollment` in chunks of ≤ 100 rows; update `ImportRow.outcome` & counters | chunked transactions with idempotent upserts; partial failure marks the batch `FAILED` with a per-row report (no silent partial success) |
| Appeal decision | lock attempt row → update `AnswerGrade` and/or `AttemptResult`, recompute total from `AnswerGrade` rows, append **one `GradeHistory` row per adjusted answer** (`APPEAL_ACCEPTED`, all sharing the decision's `resultRevisionAfter` and its before/after totals), bump `AttemptResult.revision` once, update `Appeal` (`resolutionGradeHistoryId` = first row), `AuditLog` after commit | single interactive transaction with `SELECT … FOR UPDATE` on the attempt row; an override racing an appeal decision therefore blocks rather than interleaves. **No unique constraint on GradeHistory.appealId**: a multi-answer decision writes several rows, all linked by `appealId (BR-8.12/BR-8.17, corrected 2026-12-03) |
| Deadline sweeper | `UPDATE attempts SET status='EXPIRED' … WHERE status='IN_PROGRESS' AND expiresAt < now()` then grade per attempt | `updateMany` returns ids (via a follow-up select) so grading is idempotent |

Isolation: PostgreSQL default `READ COMMITTED` is sufficient because every conflict point is guarded by a compare-and-set on a status column, an attempt-row lock, or a unique constraint. No `SERIALIZABLE` requirement.

**Grade-total invariant.** Any transaction that changes an `AnswerGrade` must, before committing, recompute `score = Σ AnswerGrade.awarded` and assert `0 ≤ score ≤ maxScore`. The total is never adjusted incrementally, so a lost update cannot produce a score that does not match its parts.

---

## 7. Indexing strategy

| Query pattern | Index |
| --- | --- |
| Teacher class list | `class_groups (teacherId, status)` |
| Roster of a class | `enrollments (classGroupId, status)` + `student_profiles (lastName, firstName)` |
| Student's own enrollments | `enrollments (studentProfileId, status)` |
| Assessments by teacher/state | `assessments (teacherId, status)` |
| Available assessments for a class | `assessment_version_classes (classGroupId)` + `assessment_versions (openAt, closeAt)` |
| Questions of a version (ordered) | `questions (versionId)` + unique `(versionId, position)` |
| Student's attempts | `attempts (studentProfileId, status)` |
| Attempts per assessment (teacher review) | `attempts (assessmentVersionId, status)` |
| Deadline sweeper | `attempts (status, expiresAt)` |
| Answers of an attempt | unique `(attemptId, questionId)` |
| Grades of an attempt | `answer_grades (attemptId)` |
| Student results list | `attempt_results (studentProfileId, publishedAt)` |
| Pending appeals | `appeals (status, createdAt)` |
| Appeal thread | `appeal_messages (appealId, createdAt)` |
| Grade history per attempt | `grade_history (attemptId, createdAt)` |
| Import staging | unique `(batchId, rowNumber)` + `(batchId, resolution)` |

Anti-patterns to avoid (called out for review):

- No index on `answers.textAnswer` or `questions.prompt` in MVP. Full-text search on student answers is not a requirement; adding `pg_trgm` later is an additive migration.
- No denormalized `studentCount` on `ClassGroup`; dashboard aggregates use `COUNT` with the indexes above (NFR-10). If profiling shows a problem, add a materialized counter with transactional maintenance.

---

## 8. Raw-SQL hardening (documented here; adopted with their tables, never executed in this phase)

Prisma cannot express these declaratively; each is a small `ALTER TABLE` in the domain migration if approved:

```sql
-- Non-negative, bounded scores
ALTER TABLE questions        ADD CONSTRAINT questions_points_positive CHECK (points > 0);
ALTER TABLE answer_grades    ADD CONSTRAINT answer_grades_bounds CHECK (awarded_points >= 0 AND awarded_points <= max_points);
ALTER TABLE attempt_results  ADD CONSTRAINT attempt_results_bounds CHECK (score >= 0 AND score <= max_score);
ALTER TABLE attempt_results  ADD CONSTRAINT attempt_results_percentage CHECK (percentage >= 0 AND percentage <= 100);

-- Exactly one open OVERALL appeal per attempt (the nullable-unique caveat)
CREATE UNIQUE INDEX appeals_one_open_overall
  ON appeals (attempt_id)
  WHERE scope = 'OVERALL' AND status IN ('SUBMITTED','UNDER_REVIEW');

-- Append-only grade history
CREATE OR REPLACE FUNCTION forbid_grade_history_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'grade_history is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER grade_history_no_update BEFORE UPDATE OR DELETE ON grade_history
  FOR EACH ROW EXECUTE FUNCTION forbid_grade_history_mutation();

-- Published versions are immutable
CREATE OR REPLACE FUNCTION forbid_published_version_edit() RETURNS trigger AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'published assessment version is immutable'; END IF;
  RETURN NEW; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER assessment_versions_no_edit AFTER UPDATE ON assessment_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_published_version_edit();
```

**Phase 0.1 revision of this recommendation:** adopt all of the above **in the same migration that introduces the owning tables** — score `CHECK`s, append-only trigger, the `appeals_one_open_overall` partial unique index with the assessment appeals feature, and the version-immutability trigger with `AssessmentVersion` (Phase 4), **not** "once the editing workflow is stable". Rationale: an accidental `UPDATE` on a published version silently rewrites the content students were graded on, and that is unrecoverable — a hard error during development is the cheaper failure. Local/dev databases may drop the trigger explicitly if it obstructs editing; production keeps it.

The `Result` "one open per-answer appeal" guarantee remains application-level (attempt-row lock) in addition to the partial index, because the index only covers `OVERALL`.

---

## 9. Migration plan (proposed, not executed)

1. **Migration 1 — `add_academic_assessment_domain`** (Phase 2): enums, `academic_years`, `class_groups`, `student_profiles`, `enrollments`, plus the back-relations on `users` (no column changes). Ship with classes/enrollment API. **Not authorised yet.** It must contain no `ownerTeacherId`, no `StudentProfile.classId`/`User.classId`, no `massarCode`/`cne`/`cin`, and it must use `studentNumber` (backend-generated `STU-XXXXXXXX`) plus `studentNumberNormalized` with a deployment-wide unique index (`DEC-1`/`DEC-2`/`DEC-3`/`DEC-4`). **The `DEC-4` column set is final (2026-11-02); the migration itself is still unauthorised.**
2. **Migration 2 — `add_import_staging`** (Phase 3): `import_batches`, `import_rows`.
3. **Migration 3 — `add_assessments_and_attempts`** (Phase 4–5): `assessments`, `assessment_versions`, `assessment_version_classes`, `questions`, `question_options`, `accepted_answers`, `attempts`, `answers`, `answer_selections`, `answer_grades`, `attempt_results`, `grade_history`.
4. **Migration 4 — `add_appeals`** (Phase 7): `appeals`, `appeal_messages`.
5. **Migration 5 — `harden_score_constraints`** (Phase 5, optional raw SQL): CHECKs + append-only triggers.

Why not one migration: each phase must be deployable and reversible in isolation; a single 20-table migration has a larger blast radius and makes partial rollout impossible. Migrations remain append-only once applied.

Seeding (**[P]**, Phase 1, **data only — no DDL**): Phase 0 said "no new roles with D-2"; Phase 0.1's D-2′ proposes a `TEACHER` role. **The `TEACHER` role row is seeded** by migration `20261102090000_a1g_multi_role_assignments` and by `prisma/seed.js` (`isSystem: true`), and **its 12-permission academic set is approved and seeded (2026-11-02)** by `npm run seed:roles`. The grant list is, via `permissions` + `role_permissions`:

`classes:read`, `classes:write`, `students:read`, `students:write`, `enrollments:read`, `enrollments:write`, `assessments:read`, `assessments:write`, `grading:read`, `grading:write`, `appeals:read`, `appeals:write` (12 academic permissions — owner-approved 2026-11-02, `academic_permission_policy_mvp_proposal.md`). Publishing results is covered by `assessments:write` (`A-1-d`) and appeal decisions by `appeals:write` (B-3). Not granted: `users:*`, `roles:*`, `permissions:*`, `invitations:*`, `audit-logs:read`, `security:*`, `webhooks:*`, `settings:*`, and also no `dashboard:read`, no `imports:*` (deferred to Phase 3) and no `profile:*`. The rows are created by the create-only seed (`npm run seed:roles`, `A-1-c`/`A-1-h`), which never updates or deletes an existing role, grant or `user_role_assignments` row.

Not granted: `users:*`, `roles:read`, `invitations:*`, `audit-logs:read`, `webhooks:*`, `settings:read`. `SUPERADMIN`, `ADMIN` and `USER` grants stay untouched. The seed is idempotent (`upsert` by `name`), safe to re-run, and must run before any teacher can use the system (boot check + `implementation_roadmap.md` Phase 1). **Role membership lives in `user_role_assignments` (A-1-g); `users.role_id` no longer exists.** Every domain user needs at least one assignment: `authenticate` treats an empty set as `USER` with no permissions, so an unassigned teacher has no teacher capability.

---

## 10. Data-integrity rules that must be enforced by the service layer

These cannot be expressed (portably) as DB constraints and must be covered by tests:

1. `Answer.questionId` belongs to `Attempt.assessmentVersionId`.
2. `AnswerSelection.optionId` belongs to the same question as the answer, and only for choice-type questions.
3. `AssessmentVersionClass.classGroupId.teacherId === Assessment.teacherId`.
4. `Attempt.studentProfileId` has an `ACTIVE` enrollment in at least one class assigned to the version, at attempt start.
5. Sum of `Question.points === AssessmentVersion.totalPoints` at publish.
6. Sum of `AnswerGrade.awardedPoints === AttemptResult.score` at grading and after every adjustment.
7. Every publish/override/appeal decision writes an `AuditLog` row; every score change writes a `GradeHistory` row.
8. No `Question`, `QuestionOption` or `AcceptedAnswer` row is updated for a version with `publishedAt IS NOT NULL`.
