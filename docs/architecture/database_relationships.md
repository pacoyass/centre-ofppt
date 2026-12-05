# Database Relationships — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 design deliverable, reconciled by Phase 0.2.4. Mermaid diagrams are the normative view of cardinalities; `database_schema.md` is the normative view of fields and constraints.

> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: every student has a backend-generated internal student number, globally unique; `Enrollment` remains the only membership); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, NFR-23 (`O-10`) and implementation (`O-11`) remain pending; still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

---

## 1. Core ERD (MVP)

```mermaid
erDiagram
    USER ||--o| STUDENT_PROFILE : "has (1:0..1)"
    USER ||--o{ CLASS_GROUP : "teaches (1:N)"
    USER ||--o{ AUDIT_LOG : "acts (1:N)"

    ACADEMIC_YEAR ||--o{ CLASS_GROUP : "scopes (1:N)"
    CLASS_GROUP ||--o{ ENROLLMENT : "has (1:N)"
    STUDENT_PROFILE ||--o{ ENROLLMENT : "enrolled via (1:N)"

    CLASS_GROUP ||--o{ IMPORT_BATCH : "imports into (1:N)"
    IMPORT_BATCH ||--o{ IMPORT_ROW : "contains (1:N)"
    STUDENT_PROFILE o|--o{ IMPORT_ROW : "matched to (0..1:0..N)"

    USER ||--o{ ASSESSMENT : "owns (1:N)"
    ASSESSMENT ||--o{ ASSESSMENT_VERSION : "versions (1:N)"
    ASSESSMENT_VERSION ||--o{ ASSESSMENT_VERSION_CLASS : "assigned to (1:N)"
    CLASS_GROUP ||--o{ ASSESSMENT_VERSION_CLASS : "receives (1:N)"

    ASSESSMENT_VERSION ||--o{ QUESTION : "contains (1:N)"
    QUESTION ||--o{ QUESTION_OPTION : "options (1:N)"
    QUESTION ||--o{ ACCEPTED_ANSWER : "accepted answers (1:N)"

    ASSESSMENT_VERSION ||--o{ ATTEMPT : "attempted as (1:N)"
    STUDENT_PROFILE ||--o{ ATTEMPT : "takes (1:N)"
    ENROLLMENT ||--o{ ATTEMPT : "authorizes (1:N)"

    ATTEMPT ||--o{ ANSWER : "collects (1:N)"
    QUESTION ||--o{ ANSWER : "answered by (1:N)"
    ANSWER ||--o{ ANSWER_SELECTION : "selects (1:N)"
    QUESTION_OPTION ||--o{ ANSWER_SELECTION : "chosen in (1:N)"

    ANSWER ||--o| ANSWER_GRADE : "graded as (1:0..1)"
    ATTEMPT ||--o{ ANSWER_GRADE : "aggregates (1:N)"
    QUESTION ||--o{ ANSWER_GRADE : "scored against (1:N)"

    ATTEMPT ||--o| ATTEMPT_RESULT : "results in (1:0..1)"
    STUDENT_PROFILE ||--o{ ATTEMPT_RESULT : "receives (1:N)"

    ATTEMPT ||--o{ APPEAL : "appealed via (1:N)"
    STUDENT_PROFILE ||--o{ APPEAL : "files (1:N)"
    ANSWER o|--o{ APPEAL : "targets (0..1:0..N)"
    APPEAL ||--o{ APPEAL_MESSAGE : "thread (1:N)"
    USER ||--o{ APPEAL_MESSAGE : "writes (1:N)"

    ATTEMPT ||--o{ GRADE_HISTORY : "ledger (1:N)"
    ANSWER o|--o{ GRADE_HISTORY : "changes (0..1:0..N)"
    APPEAL o|--o{ GRADE_HISTORY : "justifies (0..1:0..N)"
    USER o|--o{ GRADE_HISTORY : "acts (0..1:0..N)"
```

### 1.1 Attribute-level view of the central chain

```mermaid
erDiagram
    ASSESSMENT {
        string id PK
        string teacherId FK
        enum type
        enum status
        datetime archivedAt
    }
    ASSESSMENT_VERSION {
        string id PK
        string assessmentId FK
        int versionNumber
        string draftKey UK
        string title
        int durationMinutes
        datetime openAt
        datetime closeAt
        enum resultsVisibility
        int appealWindowDays
        decimal totalPoints
        datetime publishedAt
    }
    QUESTION {
        string id PK
        string versionId FK
        int position
        enum type
        string prompt
        decimal points
        json gradingConfig
    }
    QUESTION_OPTION {
        string id PK
        string questionId FK
        string key
        string label
        boolean isCorrect
        int position
    }
    ACCEPTED_ANSWER {
        string id PK
        string questionId FK
        string value
        string normalizedValue
        int position
    }
    ATTEMPT {
        string id PK
        string assessmentVersionId FK
        string studentProfileId FK
        string enrollmentId FK
        int attemptNumber
        enum status
        datetime startedAt
        datetime expiresAt
        datetime submittedAt
        int revision
    }
    ANSWER {
        string id PK
        string attemptId FK
        string questionId FK
        string textAnswer
    }
    ANSWER_SELECTION {
        string id PK
        string answerId FK
        string optionId FK
    }
    ANSWER_GRADE {
        string id PK
        string answerId FK
        string attemptId FK
        string questionId FK
        decimal awardedPoints
        decimal maxPoints
        json breakdown
        enum source
    }
    ATTEMPT_RESULT {
        string id PK
        string attemptId FK
        decimal score
        decimal maxScore
        decimal percentage
        int revision
        datetime publishedAt
    }
    GRADE_HISTORY {
        string id PK
        string attemptId FK
        string answerId FK
        string appealId FK
        enum source
        decimal previousScore
        decimal newScore
        string reason
    }

    ASSESSMENT ||--o{ ASSESSMENT_VERSION : "1:N"
    ASSESSMENT_VERSION ||--o{ QUESTION : "1:N"
    QUESTION ||--o{ QUESTION_OPTION : "1:N"
    QUESTION ||--o{ ACCEPTED_ANSWER : "1:N"
    ASSESSMENT_VERSION ||--o{ ATTEMPT : "1:N"
    ATTEMPT ||--o{ ANSWER : "1:N"
    QUESTION ||--o{ ANSWER : "1:N"
    ANSWER ||--o{ ANSWER_SELECTION : "1:N"
    QUESTION_OPTION ||--o{ ANSWER_SELECTION : "1:N"
    ANSWER ||--o| ANSWER_GRADE : "1:0..1"
    ATTEMPT ||--o| ATTEMPT_RESULT : "1:0..1"
    ATTEMPT ||--o{ GRADE_HISTORY : "1:N"
```

---

## 2. Cardinalities and their justification

| Relationship | Cardinality | Justification |
| --- | --- | --- |
| `User` → `StudentProfile` | 1 : 0..1 | A student is an auth identity plus a profile. Teachers have no profile row. |
| `User` → `ClassGroup` (`teacherId`) | 1 : N | One teacher owns many classes; a class has exactly one owner in MVP. Additional teachers and a membership table are **out of MVP scope** (`DEC-3`) and are not an authorised extension point. |
| `ClassGroup` ↔ `StudentProfile` | N : M via `Enrollment` | Explicit requirement: membership is a relation, not a `classId` column. Enrollment carries status/dates. |
| `AcademicYear` → `ClassGroup` | 1 : 0..N | Optional in MVP; nullable FK keeps classes usable without a year. |
| `ClassGroup` → `ImportBatch` | 1 : N | Repeated imports into the same class must remain individually auditable. |
| `ImportBatch` → `ImportRow` | 1 : N | Row-level validation results and corrections are preserved. |
| `Assessment` → `AssessmentVersion` | 1 : N | Immutability requirement. Exactly one draft at a time (`draftKey`), N published versions. |
| `AssessmentVersion` ↔ `ClassGroup` | N : M via `AssessmentVersionClass` | Assignment belongs to the frozen version, so reassigning to another class publishes a new version rather than mutating history. |
| `AssessmentVersion` → `Question` | 1 : N | Questions are version-scoped: the same "question" edited after publication exists twice, once per version. |
| `Question` → `QuestionOption` / `AcceptedAnswer` | 1 : N | Choice options and acceptable text/command alternatives. |
| `AssessmentVersion` → `Attempt` | 1 : N | Many students attempt the same version; each student has `attemptNumber` attempts (1 in MVP). |
| `Enrollment` → `Attempt` | 1 : N | The attempt records which membership authorized it. |
| `Attempt` → `Answer` | 1 : N, unique per question | One stored answer per question per attempt (idempotent autosave). |
| `Answer` → `AnswerSelection` | 1 : N | Multiple-choice needs a set; single-choice is a set of size 1. |
| `Answer` → `AnswerGrade` | 1 : 0..1 | Grading writes exactly one grade row per answer; it is updated only via audited adjustments. |
| `Attempt` → `AttemptResult` | 1 : 0..1 | Created on grading; single row per attempt, `revision` increments on change. |
| `Attempt` → `Appeal` | 1 : N | A student may appeal several questions and the overall grade. |
| `Answer` → `Appeal` | 0..1 : 0..N | Question appeals reference the answer they dispute; overall appeals do not. |
| `Appeal` → `AppealMessage` | 1 : N | Threaded conversation, append-only. |
| `Attempt` → `GradeHistory` | 1 : N | Complete ledger of every score change. |

---

## 3. Important relational decisions

### 3.1 Content is versioned; attempts are pinned (D-6)

```
Assessment (mutable identity)
  └── AssessmentVersion #1 (published, immutable) ──< Attempt (student A)
  └── AssessmentVersion #2 (published, immutable) ──< Attempt (student B)
```

- Editing a published assessment creates version N+1 with a full copy of questions/options/accepted answers/total points.
- An attempt references `assessmentVersionId` and never `assessmentId`.
- Consequence: the teacher can fix a typo, change points, or change accepted answers without altering grades already awarded (FR-E-09, AC-11).
- Cost: duplicated question rows per version. Accepted: content is small (hundreds of rows) and storage is cheap compared to correctness.

### 3.2 `Question` belongs to a version, not to the assessment

This is why `Question.versionId` is the FK and there is no `Question.assessmentId`. It removes any path by which a late edit could reach a graded attempt.

### 3.3 Assignment is per version

`AssessmentVersionClass` references `versionId` + `classGroupId`, not `assessmentId`. A version published to class A is unaffected when the teacher later publishes version 2 to classes A and B. Attempts therefore never need to re-resolve availability.

### 3.4 Enrollment is the single source of class membership

- No `StudentProfile.classId`.
- No `User.classId`.
- No `StudentProfile.ownerTeacherId` (`DEC-1`); academic ownership is `ClassGroup.teacherId` / `Assessment.teacherId`.
- Availability check = `EXISTS (enrollment ACTIVE for classGroupId in version.assignedClasses)`.

This keeps results correct after a student changes class: old attempts stay tied to the enrollment that authorized them. Enrollment history is never overwritten: one row per `(studentProfileId, classGroupId)` keeps its `status`/`endedAt`, and a student's class changes never touch the student profile — in particular the backend-generated, globally unique `studentNumber` (`DEC-4`) is independent of every enrollment and of `ClassGroup`. Creating a student inside a class writes `User`, `StudentProfile` and `Enrollment` in one transaction (`business_rules.md` BR-2.10).

### 3.5 Score split: `AnswerGrade` (detail) and `AttemptResult` (summary)

- `AnswerGrade` is the authoritative per-question record with the grading breakdown.
- `AttemptResult` is a denormalized summary recomputed from the grade rows inside the same transaction.
- Invariant test: `SUM(AnswerGrade.awardedPoints) == AttemptResult.score`. A mismatch is a bug, not an acceptable state.

### 3.6 `GradeHistory` is a ledger, not a log

- Every change appends; nothing is mutated.
- It records `previous*`/`new*` values so the timeline is reconstructible without replaying the engine.
- `AUTO_GRADING` writes one ledger row per attempt (the initial grading event) in addition to the per-answer grades, so the ledger is a complete story from 0 to the current score.
- Rationale for not deriving history from `AuditLog`: `AuditLog` is a platform security log (admin UI, retention policy, free-form JSON); grade history is a student-facing academic record with typed score fields and must be queryable per attempt.

### 3.7 Appeals reference answers, not grades

`Appeal.answerId` points at the student's answer (evidence), not at `AnswerGrade` (current judgment). If the grade is later adjusted, the appeal still points at the same answer and the change is visible in `GradeHistory` (`appealId` back-reference). This avoids dangling appeal→grade relations when a grade row is replaced by a correction path.

### 3.8 `ImportRow` is staging *and* audit

Rows are kept after confirmation so:
- the teacher can see exactly what was imported and what was rejected;
- re-importing the same file can be diagnosed (`fileSha256`);
- rejected rows are explainable months later (FR-D-11/13).

### 3.9 Denormalized foreign keys on result/grad tables

`AnswerGrade.attemptId`, `AttemptResult.studentProfileId`, `AttemptResult.assessmentVersionId`, `GradeHistory.studentProfileId` duplicate paths that already exist via joins. Justification: the dashboard and student results list are the hottest read paths (NFR-10) and the values are immutable for the life of the row. They are written by the service inside the same transaction as their parent, and a consistency test asserts they match.

### 3.10 Multi-role membership; no new identity relationships (A-1-g implemented)

`User ↔ UserRole` is a **many-to-many** relationship through `user_role_assignments` (A-1-g, migration `20261102090000_a1g_multi_role_assignments`): one account may hold `SUPERADMIN` and `TEACHER` simultaneously, with `UNIQUE (userId, roleId)`. `users.roleId` no longer exists. A user's effective permissions are the union of its roles' `role_permissions`; the `TEACHER` role row exists and holds the 12 owner-approved academic permissions (`A-1-c`, seeded 2026-11-02); it holds no platform permission. The academic domain adds **no** further relationship to the identity tables: a teacher owns academic rows through `ClassGroup.teacherId` / `Assessment.teacherId`, while platform-admin capability stays in the untouched `ADMIN` permission set. No academic table references a role, and no query in this document filters by role name — authorization is decided in Express, not in the schema. No membership, tenant or institution table is authorised (`DEC-3`).

### 3.11 User deletion vs academic history

`User.deletedAt` (existing soft delete) deactivates access. Academic rows use `Restrict`, so a hard user delete fails while history exists — the intended behaviour. A future GDPR-style erasure request needs an explicit anonymization job (documented, out of scope).

---

## 4. Query shapes the schema must serve well

| Screen | Query |
| --- | --- |
| Teacher dashboard | `classGroup.count({ teacherId, status: ACTIVE })`, `enrollment.count({ classGroupId in …, status: ACTIVE })`, `attempt.count` and `attemptResult.aggregate` grouped by version, `appeal.count({ status: SUBMITTED })` |
| Class roster | `enrollment.findMany({ classGroupId, include: { studentProfile, }, orderBy })` with `status` filter and name search |
| Student home | `assessmentVersion.findMany({ assignedClasses.some.classGroupId in myActiveClassIds, publishedAt not null })` joined with own `attempt` |
| Attempt screen | `attempt.findUnique({ include: { assessmentVersion: { include: { questions: { include: options, acceptedAnswers } } }, answers: { include: selections } } })` — one round trip |
| Result screen | `attemptResult.findUnique({ include: { attempt: { include: { assessmentVersion: { include: questions }, answers: { include: answerGrade } } } } })` |
| Appeals queue | `appeal.findMany({ status: SUBMITTED, attempt.assessmentVersion.assessment.teacherId: me })` ordered by `createdAt` |

Every one of these maps to an index listed in `database_schema.md` § 7.

---

## 5. Explicit non-relationships (and why)

| Not modelled | Why |
| --- | --- |
| `ClassGroup.parentClass` / filière hierarchy | Requirement forbids institutional hierarchy in MVP; adding `level`/`programId` later is additive. |
| `StudentProfile.class` / `StudentProfile.classId` | Explicitly forbidden: membership must be `Enrollment`. |
| `StudentProfile.studentNumber` derived from a class | Explicitly forbidden (`DEC-4`): the number is generated once at profile creation, opaque and class-independent. |
| `Assessment.questionIds[]` | Versioned questions make an array meaningless and unenforceable. |
| `Attempt.score` column | Score lives in `AttemptResult` so that publication state and revision history have a single home. |
| `Answer.isCorrect` | Correctness is a grading judgment that carries points and rules; it belongs in `AnswerGrade`. |
| `Question.gradingConfig` → separate table | See `database_schema.md` D-7. |
| `Appeal.gradeId` | Appeals target answers, not mutable grade rows (§ 3.7). |
| `User.studentNumber` | Student-specific data belongs in `StudentProfile`, keeping the auth user model untouched. |
