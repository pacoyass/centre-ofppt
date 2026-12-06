# Business Rules — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 design deliverable, reconciled by Phase 0.2.4.
These rules are normative for implementation and tests. Requirement IDs (`FR-*`, `AC-*`, `NFR-*`) refer to `software_requirements.md`.

> **Revision 0.2.3.17 (2026-11-07) — Phase 3.5 (`import.service.js`) behaviours: counters, PDF staging, illegal-resolution message, chunk-safe provisioning.** Four behaviours the item needed are now decided: the illegal-resolution refusal carries one fixed message and is raised through the shared validation-error factory (`BR-3.17a`); `invalidRows` counts the rows whose stored `validationErrors` is non-empty **after** validation and is recomputed on every correction, with `validRows = totalRows − invalidRows` (`BR-3.19a`); a PDF row is staged **unmapped** — its extracted `cells` stay in `raw`, its four field columns stay `null`, and it counts as invalid until the teacher fills it in (`BR-3.12a`); and `provisionStudent` may join the caller's chunk transaction without changing what it writes (`BR-3.23a`). Row numbering, the outcome→counter mapping and the absence of an import-specific audit action are also recorded (`BR-3.13a`, `BR-3.24a`, `BR-3.24b`). Decisions: `phase_0_2_3_owner_decisions.md` § 25.

> **Revision 0.2.3.16 (2026-11-07) — an email-conflict row carries no duplicate classification.** `duplicateKind` is `null` for such a row: no student-profile lookup and no in-file duplicate classification are performed for it, so neither a coincident `ALREADY_ENROLLED` label nor a secondary in-file label is emitted. Email ownership stays the decisive conflict and `SKIP` its only legal resolution, with no role or status disclosed, and the non-email student-number rules are unchanged (`BR-3.16`). Decision: `phase_0_2_3_owner_decisions.md` § 24.
>
> **Revision 0.2.3.15 (2026-11-07) — Phase 3.4 preflight: `ALREADY_ENROLLED` precedence and the `DEC-10` name comparison.** On the surviving non-email number lookup, a matched profile already `ACTIVE` in the target class classifies `ALREADY_ENROLLED` (default `SKIP`); a matched profile that is not already active in that class classifies `EXISTING_STUDENT` (default `ENROLL_EXISTING`, subject to `DEC-10`) — so both classifications and both `BR-3.17` defaults are live (`BR-3.16`). The `DEC-10` name comparison is trim + internal-whitespace collapse + lowercase, applied to `firstName` and `lastName`; both must agree (`BR-3.17`). Decision: `phase_0_2_3_owner_decisions.md` § 23.
>
> **Revision 0.2.3.14 (2026-11-06) — illegal resolutions, coincident duplicates, precedence.** A resolution other than `SKIP` submitted for an email-conflict row is **rejected** through the existing `400 VALIDATION_FAILED` mechanism — no new error code (`BR-3.17`). The email conflict stays decisive when the row is also `ALREADY_ENROLLED` and cannot be bypassed (`BR-3.18a`). Email-ownership validation takes precedence over `IN_FILE` classification for the row's primary error and legal resolution (`BR-3.16`). Decision: `phase_0_2_3_owner_decisions.md` § 22.
>
> **Revision 0.2.3.13 (2026-11-06) — email conflict is `SKIP`-only, never a match.** An email owned by any existing `User` — including one that holds a legitimate `StudentProfile` — refuses the row, and `SKIP` is its **only** legal resolution: `CREATE`, `ENROLL_EXISTING` and `UPDATE_EXISTING` are excluded, and the same set applies to every role and status so the offered actions disclose nothing. This supersedes the email-based `EXISTING_STUDENT → ENROLL_EXISTING` wording of `BR-3.16`/`BR-3.17` and withdraws `phase_0_1_review.md` `R-7`'s `ENROLL_EXISTING` exception; the existing-student path survives only through the non-email number lookup of `BR-3.14`. Decision: `phase_0_2_3_owner_decisions.md` § 21.
>
> **Revision 0.2.3.12 (2026-11-06) — Phase 3.4 import email conflict.** `BR-3.18`'s `PRIVILEGED_EMAIL_CONFLICT` marker, the role lookup it required and its verbatim reporting are **withdrawn**, because naming the marker discloses that the account owner is staff. The refusal is now the uniform existing-user conflict of `BR-3.18a`: any existing `User` — active, inactive, soft-deleted, any role — blocks the row with one generic code, `STUDENT_EMAIL_TAKEN`, and the response reveals neither role nor activation state. The hard stop both rules protected is unchanged. Owner decision: `phase_0_2_3_owner_decisions.md` § 20.2. No other rule is affected.
>
> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: backend-generated internal student number, globally unique; `Enrollment` is the only membership); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, NFR-23 (`O-10`) and implementation (`O-11`) remain pending; still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

Legend: **[C]** confirmed requirement, **[P]** proposed rule (requires approval), **[O]** depends on an open question.

---

## 0. Universal rules

| ID | Rule |
| --- | --- |
| BR-0.1 | **[C]** Every rule in this document is enforced by Express. Frontend checks are UX only. |
| BR-0.2 | **[C]** The caller's identity always comes from `req.user.userId`; no request body, query or header may supply a user or profile id. |
| BR-0.3 | **[P]** All domain datetimes are stored as UTC `timestamptz`; the UI renders in `Africa/Casablanca`. Comparisons always use `new Date()` server-side. |
| BR-0.4 | **[P]** Score arithmetic uses fixed-point decimals (§ 6.10). Rounding is half-up to 2 decimal places, applied only at defined boundaries. |
| BR-0.5 | **[P]** Every state transition is a compare-and-set on a status column or a unique-constraint-guarded insert, so retries and races converge instead of duplicating. |
| BR-0.6 | **[P]** Every rejected mutation returns `400` (invalid input), `403` (authorization/ownership), `404` (not visible to caller), `409` (state conflict) or `429` (rate limit). Never `200` with an error payload. |
| BR-0.7 | **[P]** Any action that changes academic records writes an `AuditLog` row; any action that changes a score additionally writes a `GradeHistory` row. |
| BR-0.8 | **[P]** Archived entities (`ClassGroup`, `Assessment`) are read-only for mutation, never deleted. |

---

## 1. Class lifecycle

| ID | Rule |
| --- | --- |
| BR-1.1 | **[C]** A class belongs to exactly one teacher (`ClassGroup.teacherId`). |
| BR-1.2 | **[P]** Class name is required, 1–120 characters after trimming, and unique per teacher **case-insensitively** (enforced via `nameNormalized`). |
| BR-1.3 | **[P]** `code` is optional, ≤ 32 chars, unique per teacher when present. |
| BR-1.4 | **[P]** A class is created `ACTIVE`. |
| BR-1.5 | **[C]** Archiving sets `status = ARCHIVED` and `archivedAt = now()`. It is allowed even when the class has students and graded attempts. |
| BR-1.6 | **[P]** While `ARCHIVED`: no new enrollment, no new assessment assignment, no new attempt start. Existing reads (roster, results, appeals) keep working. |
| BR-1.7 | **[P]** Restoring sets `status = ACTIVE` and clears `archivedAt`; history is untouched. |
| BR-1.8 | **[C]** A class can never be hard-deleted through the API. |
| BR-1.9 | **[P]** Renaming a class is allowed while active, subject to BR-1.2. A rename never affects assessment versions, attempts or results (they reference ids). |
| BR-1.10 | **[P]** Editing class description/code is allowed while active. |

---

## 2. Enrollment and membership

| ID | Rule |
| --- | --- |
| BR-2.1 | **[C]** Membership is represented only by `Enrollment`. No `classId` column on `StudentProfile`/`User`, and no `ownerTeacherId` on `StudentProfile` (`DEC-1`). Academic ownership is `ClassGroup.teacherId` / `Assessment.teacherId`. |
| BR-2.2 | **[P]** A pair `(studentProfileId, classGroupId)` is unique: a student cannot have two simultaneous enrollments in the same class. |
| BR-2.3 | **[P]** Enrollment states: `ACTIVE` → `WITHDRAWN` or `COMPLETED`. Transitions set `endedAt`; reactivation resets `status = ACTIVE` and clears `endedAt`. *Amended 2026-11-06 (Option 2, owner-approved):* **`COMPLETED` is terminal** — `COMPLETED → ACTIVE` is refused, so `WITHDRAWN → ACTIVE` is the only reactivation path. The allowed set is `ACTIVE → WITHDRAWN`, `ACTIVE → COMPLETED` and `WITHDRAWN → ACTIVE`; `WITHDRAWN → COMPLETED`, `COMPLETED → WITHDRAWN` and `COMPLETED → ACTIVE` are refused with `409 INVALID_ENROLLMENT_TRANSITION`. Asking for the status the row already holds is a `200` no-op that preserves the original `endedAt` and writes no audit row. The status change is a compare-and-set on the status the request observed, so a transition committed concurrently fails the request instead of being overwritten. A transition is committed **only if it is audited**: the lifecycle is the one audited operation that uses strict auditing, so an audit insert failure aborts the change rather than leaving an unrecorded one (every other audited feature keeps the default, where an audit failure is logged and swallowed). |
| BR-2.4 | **[C]** Withdrawing a student preserves every attempt, answer, grade and appeal. It never deletes records. |
| BR-2.5 | **[P]** A withdrawn student cannot start a **new** attempt (403). An attempt already `IN_PROGRESS` when the withdrawal happens may still be submitted: the work is already issued and the teacher can `VOID` it if desired. |
| BR-2.6 | **[P]** "Student is a member of class X" for authorization purposes means an `Enrollment` with `status = ACTIVE` **at the moment of the check**, except for attempt-time checks which use the `enrollmentId` stored on the attempt (historical proof). |
| BR-2.7 | **[P]** A student may belong to multiple active classes (e.g. two modules). |
| BR-2.8 | **[P]** Enrolling a student who is not yet a user happens only through account creation or import; the enrollment endpoint requires an existing `StudentProfile`. |
| BR-2.9 | **[C]** The teacher may enroll only students reachable through the academic ownership chain: the class is owned by `ClassGroup.teacherId`, and the student exists as a `StudentProfile` with an `Enrollment`. There is no profile owner column (`DEC-1`). The MVP has one teacher (`DEC-3`); no additional-teacher or co-teaching rule is authorised. |

### 2.1 Student identity (`DEC-4`, closed 2026-11-02)

| ID | Rule |
| --- | --- |
| BR-2.10 | **[C]** **Generated number.** Every `StudentProfile` receives an internal `studentNumber` at creation, generated by the backend — `STU-` + 8 characters from the ambiguity-free base32 alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (e.g. `STU-7K4M2QC9`) — and stored in both `studentNumber` (display) and `studentNumberNormalized` (`DEC-2` normalization). The value is opaque: it encodes no name, date, class, email or national identifier. It is **not** `CIN`, Code Massar, `CNE` or any government-issued identifier, and no such column exists. |
| BR-2.11 | **[C]** **Global uniqueness.** `studentNumberNormalized` is unique deployment-wide (`DEC-2`); that index is the only authority. A candidate that collides on that index is discarded and regenerated, max 5 attempts, inside the creating transaction (`P2002` scoped to the `studentNumberNormalized` index only — an email or enrollment conflict is never retried as a number collision). Exhaustion rolls the creation back with a distinct allocation error; it never yields a blank, client-supplied or weaker number. |
| BR-2.12 | **[C]** **Never client-supplied, never editable.** No request body, query, header, import row or teacher correction sets or changes a student number (`BR-0.2`). `POST /api/students` and `PATCH /api/students/:studentProfileId` reject it; `UPDATE_EXISTING` import touches names only. It is written once and is stable for the profile's lifetime: enrollment, withdrawal, completion, class change, class archive and academic-year changes never alter it. |
| BR-2.13 | **[C]** **Never reused.** `StudentProfile` rows are never hard-deleted (soft delete via `User.deletedAt`; academic rows use `Restrict`), so the number stays reserved after deactivation or archival. Nothing re-issues an existing value. |
| BR-2.14 | **[C]** **Atomic creation inside a class.** "Create student in this class" writes `User` + `StudentProfile` (with the generated number) + `Enrollment` in **one transaction**. If the enrollment cannot be written (archived class, ownership failure, duplicate `(studentProfileId, classGroupId)`), the whole operation rolls back and returns that error: no profile exists without the requested enrollment, and no number is consumed. |

---

## 3. Student import

### 3.1 File acceptance

| ID | Rule |
| --- | --- |
| BR-3.1 | **[C]** Accepted types: CSV and PDF only. Max size from `IMPORT_MAX_FILE_BYTES` (default 5 MB). |
| BR-3.2 | **[P]** Validation order: declared MIME allowlist (`text/csv`, `text/plain`, `application/pdf`) → magic bytes (`%PDF-` for PDF; no NUL bytes / valid UTF-8 or Windows-1252 for CSV) → size → parse. |
| BR-3.3 | **[P]** Files are parsed from memory (`multer.memoryStorage`). Nothing is written under `public/uploads`. A pending file may be cached in `IMPORT_TEMP_DIR` only until the staging batch expires, then deleted. |
| BR-3.4 | **[P]** Max `IMPORT_MAX_ROWS` data rows (default 1 000). Exceeding the cap aborts the parse with a clear error; nothing is persisted. |
| BR-3.5 | **[P]** Max cell length 200 characters; over-long cells mark the row invalid. |
| BR-3.6 | **[C]** **Owner-ratified 2026-11-06 (`O-4`, option 1: OCR is out of MVP).** Scanned/image-only PDFs (no extractable text layer) are rejected with `422`-style message "PDF contains no extractable text — OCR is not supported". No OCR in the MVP. |

### 3.2 CSV parsing

| ID | Rule |
| --- | --- |
| BR-3.7 | **[C]** Deterministic RFC 4180 subset: `,` and `;` delimiter detection (from the header line, majority of separators), `"` quoting with doubled `""` escapes, CRLF and LF line endings, UTF-8 with BOM stripped. |
| BR-3.8 | **[P]** First non-empty line is the header. Column mapping is inferred from known aliases (`nom`, `prénom`, `prenom`, `name`, `email`, `e-mail`, `n°`, `numero`) and can be corrected by the teacher before confirmation. Legacy `massar`/`code`/`cne` headers may be recognised as a **number-lookup** column only (BR-3.14); they never create a national-identifier field, because none exists (`DEC-4`). |
| BR-3.9 | **[P]** Missing required columns abort the batch with a mapping error (no silent partial import). |
| BR-3.10 | **[P]** Rows with a different field count than the header are invalid rows, never auto-padded or merged. |

### 3.3 PDF extraction

| ID | Rule |
| --- | --- |
| BR-3.11 | **[P]** Text is extracted per page, then split into lines; a line is considered a candidate row when it contains an email **or** at least two whitespace-separated name tokens plus a tabular separator consistent with the header. |
| BR-3.12 | **[P]** PDF extraction is best-effort and always goes through the preview/validation/confirmation flow. The teacher must confirm each page's mapping; ambiguous lines are shown as invalid rows with `raw` content. |
| BR-3.12a | **[C]** *(Added 2026-11-07, item 3.5, owner decision § 25.5 of `phase_0_2_3_owner_decisions.md`.)* Until the teacher maps them, PDF rows are staged **unmapped**: the extracted `cells` are kept in `ImportRow.raw`, the `firstName`/`lastName`/`email`/`studentNumber` columns are stored `null`, no duplicate classification is computed, and every such row counts as invalid (`validationErrors` non-empty). A staged PDF row therefore never carries a `duplicateKind` or a default resolution, and it must be corrected through the same re-validating row path as a CSV row before it can be confirmed. `validRows` for a freshly created PDF batch is therefore `0`. |
| BR-3.13 | **[P]** Extracted rows are limited by the same `IMPORT_MAX_ROWS` cap and cell-length cap. |
| BR-3.13a | **[C]** *(Added 2026-11-07, item 3.5.)* `ImportRow.rowNumber` is the row's **line number in the source file**, taken from the accepted parser/extractor unchanged and used verbatim in previews, row lists and error reports. For a CSV file that means the header line is row 1 and the first data row is row 2, so numbering is 1-based over lines, not over data rows. It is unique per batch (`@@unique([batchId, rowNumber])`). |

### 3.4 Row validation and duplicate handling

| ID | Rule |
| --- | --- |
| BR-3.14 | **[P]** Required fields: `firstName`, `lastName`, `email`. `studentNumber` is **never an import field**: the application generates it per BR-2.10, and no imported value is adopted as the number. A number-like column in a file is at most a **lookup key for matching an existing profile**, and only an existing committed `studentNumberNormalized` can match. No `massarCode`/`cne`/`cin`/`nationalId` column exists or is assumed (`DEC-4`, closed 2026-11-02). |
| BR-3.15 | **[P]** Email must match a conservative pattern and be ≤ 254 chars; it is lowercased and trimmed before use. |
| BR-3.16 | **[P]** Duplicate detection runs in this order and sets `duplicateKind`: `IN_FILE` (same email/studentNumber appearing earlier in the same batch) → `EXISTING_STUDENT` (matching `User.email` with a `StudentProfile`) → `ALREADY_ENROLLED` (matching profile already `ACTIVE` in the target class). Under `DEC-10`, an `EXISTING_STUDENT` match whose name **or** student number disagrees with the existing profile is **not** merged or auto-enrolled: it becomes a manual conflict and no default resolution is applied. *(Amended 2026-11-06, owner decisions § 21.1–21.3 of `phase_0_2_3_owner_decisions.md`: `EXISTING_STUDENT` is **no longer reachable from an email match**. A row whose email belongs to any existing `User` is an **email conflict** (BR-3.18a) — a distinct thing from an existing-student duplicate — and its only legal resolution is `SKIP`, even when that account owns a legitimate `StudentProfile`. The surviving `EXISTING_STUDENT` trigger is the independently documented **non-email** one of BR-3.14: a number-like column in the file that matches an existing committed `studentNumberNormalized`. `ALREADY_ENROLLED` is unchanged.)* *(Amended 2026-11-06, owner decision § 22.3 of `phase_0_2_3_owner_decisions.md` — **precedence**: existing-email ownership validation precedes `IN_FILE` classification for the row's externally visible primary error and legal resolution. The detection order above describes how duplicates are classified, not which condition decides a row that is an email conflict: such a row is always invalid with `STUDENT_EMAIL_TAKEN` and `SKIP` only, and in-file duplicate information must not override, hide or weaken that refusal. Emitting secondary in-file information alongside the conflict is not defined by the contract and is therefore unspecified.)* *(Amended 2026-11-07, owner decision § 23.2 of `phase_0_2_3_owner_decisions.md` — **`ALREADY_ENROLLED` precedence**: for a row matched by the non-email number lookup, a matched profile that is already `ACTIVE` in the target class classifies `ALREADY_ENROLLED` and a matched profile that is not classifies `EXISTING_STUDENT`. The order above describes the order of checks (`IN_FILE` before the profile lookup); the `EXISTING_STUDENT`/`ALREADY_ENROLLED` choice is a refinement of the single profile match, so both classifications and both `BR-3.17` defaults remain live. `IN_FILE` still takes priority over the profile lookup, and the email conflict still takes priority over everything.)* *(Amended 2026-11-07, owner decision § 24 of `phase_0_2_3_owner_decisions.md` — **no classification for an email-conflict row**: such a row carries `duplicateKind: null`, and neither a student-profile lookup nor an in-file duplicate classification is performed for it, so neither a coincident `ALREADY_ENROLLED` label nor secondary in-file information is emitted. Email ownership remains decisive and `SKIP` remains its only legal resolution. The non-email classifications in this rule are unchanged.)* |
| BR-3.17 | **[P]** Default resolutions: `IN_FILE` → `SKIP`; `EXISTING_STUDENT` → `ENROLL_EXISTING` **only when the name and any recorded student number agree**; `ALREADY_ENROLLED` → `SKIP`. A disagreeing email match is a manual conflict (`DEC-10`) with no default. The teacher may override to `SKIP`, `ENROLL_EXISTING`, `UPDATE_EXISTING` or `CREATE` (where legal), except where BR-3.18 forbids it. *(Amended 2026-11-06: the `EXISTING_STUDENT → ENROLL_EXISTING` default now applies **only** to the non-email number-lookup match of BR-3.16. It never applies to an email match, which is an email conflict whose only legal resolution is `SKIP` (BR-3.18a); no teacher override may set `CREATE`, `ENROLL_EXISTING` or `UPDATE_EXISTING` on such a row, and the actions offered must not differ by the owner's role or status.)* *(Extended 2026-11-06, owner decision § 22.1 of `phase_0_2_3_owner_decisions.md` — **rejection of an illegal resolution**: a request that submits any resolution other than `SKIP` for an email-conflict row is refused with the existing `400 VALIDATION_FAILED` mechanism (a `resolution` field entry), not a new error code and not `STUDENT_EMAIL_TAKEN`. The refusal discloses no role, status or identity, and mutates no `User`, `StudentProfile`, `Enrollment` or stored resolution. `PENDING` is refused as well, because it would leave the row without the required resolution.)* *(Amended 2026-11-07, owner decision § 23.3 of `phase_0_2_3_owner_decisions.md` — **the `DEC-10` name comparison**: the row's `firstName` and `lastName` are compared with the matched profile's after trim + internal-whitespace collapse + lowercase, and **both** must agree for the `ENROLL_EXISTING` default; a disagreement in either leaves the row with **no** default resolution (manual conflict). On this path the number clause is satisfied by construction — the row matched because its `DEC-2`-normalized number equals the profile's committed `studentNumberNormalized` — so no second number comparison is introduced. Accents, punctuation and token order are not normalized.)* |
| BR-3.18 | **[C]** **Privileged-account hard stop (Phase 0.1, R-7).** Before any resolution is offered, each candidate email is looked up against `users` — including soft-deleted rows — *with its role*. If it matches an `ADMIN`, `SUPERADMIN` or `TEACHER` account, the row is marked `PRIVILEGED_EMAIL_CONFLICT` and **no resolution is legal except `SKIP`**. There is no teacher override, no "convert to student", no role change, no password reset for that email. The conflict is reported verbatim in the preview and in the confirmation summary. *(Amended 2026-11-06, owner decision § 20.2 of `phase_0_2_3_owner_decisions.md`: the `PRIVILEGED_EMAIL_CONFLICT` marker, the role lookup and the verbatim reporting are **withdrawn**, because naming the marker discloses that the owner is staff. The **hard stop itself stands** — such a row is refused, only `SKIP` is legal, and there is no teacher override, no convert-to-student, no role change and no password reset — but it is now enforced by the uniform existing-user conflict of BR-3.18a, which reads no role at all.)* |
| BR-3.18a | **[C]** **Owner-ratified 2026-11-06 (`O-5`, option 1).** `CREATE` is illegal when the email already exists as any `User` — **including inactive accounts** — so the row is invalid and reported as a conflict. The existing account is **never** updated, reused or merged. This covers the residual case where the account has no privileged role. *(Amended 2026-11-06, owner decision § 20.2 of `phase_0_2_3_owner_decisions.md`: the conflict is **uniform for every owner** — active, inactive, soft-deleted, any role — and carries one generic code and message (`STUDENT_EMAIL_TAKEN`, "A user with this email already exists") with no role or status anywhere in the response, so the existing account's privilege and activation state are never disclosed. This rule now also subsumes the privileged case of BR-3.18.)* *(Extended 2026-11-06, owner decisions § 21.1–21.3: the rejection holds **even when the existing `User` owns a legitimate `StudentProfile`**, so an email match can never yield `ENROLL_EXISTING`, linking, reuse, updating or merging (this withdraws the exception recorded in `phase_0_1_review.md` R-7). The resolution set is **uniform for every owner** — `SKIP` is the only legal resolution whether the account is privileged, a student, active, inactive or soft-deleted — and no offered action may reveal which of those it is. An **email conflict** (this rule: blocking, `SKIP` only, generic code) is therefore distinct from an **existing-student match** established by the non-email identifier path of BR-3.16, which may still resolve to `ENROLL_EXISTING`.)* *(Extended 2026-11-06, owner decisions § 22.1–22.3 of `phase_0_2_3_owner_decisions.md`: the conflict stays **decisive** when the row is also an in-file duplicate or a profile already enrolled in the targeted class — the already-enrolled condition cannot bypass the refusal — and any resolution other than `SKIP` submitted for such a row is rejected with the standard request-validation error rather than a new code.)* |
| BR-3.17a | **[C]** *(Added 2026-11-07, item 3.5, owner decision § 25.2 of `phase_0_2_3_owner_decisions.md`.)* A resolution is **submitted**, never pre-filled for a conflicted row: staging keeps the validator's defaults (`IN_FILE`/`ALREADY_ENROLLED` → `SKIP`, an agreeing `EXISTING_STUDENT` → `ENROLL_EXISTING`, everything else `PENDING`), so an email-conflict row is stored `PENDING` and `SKIP` remains only its *legal* value. `PENDING` may never be submitted by a client, for any row. Any submitted resolution that is illegal for the row — including a non-`SKIP` value on an email-conflict row, or `PENDING` anywhere — is refused with the published `400 VALIDATION_FAILED` envelope carrying exactly one `resolution` entry with the message `This resolution is not allowed for this row.`; nothing is written. A row correction re-validates the corrected values and recomputes the classification; the teacher's stored resolution survives unless the correction moved the classification (a row that became an email conflict can never keep an illegal value — it is reset to the recomputed default), and a correction that fixes an invalid row leaves it resolved only if it was resolved. |
| BR-3.19 | **[C]** Invalid rows are never persisted as students. They remain in `ImportRow` with `validationErrors` and are reported (FR-D-11). |
| BR-3.19a | **[C]** *(Added 2026-11-07, item 3.5, owner decision § 25.4 of `phase_0_2_3_owner_decisions.md`.)* `invalidRows` is the number of staged rows whose stored `validationErrors` is non-empty **after validation**, and `validRows = totalRows − invalidRows`; an email-conflict row is invalid and is therefore counted. These are write-time counters, so a correction recomputes both from the rows as they now stand, and `BR-3.23`'s per-confirmation outcome counters are a separate, later measure. Structural parse-time errors are kept on the row alongside the validator's own findings rather than being overwritten, so an invalid row stays explainable after a partial correction. |
| BR-3.20 | **[P]** Colour/legend semantics in the UI: valid & pending, valid & resolved, invalid (blocking), skipped. Confirmation is disabled while any *valid but unresolved* row remains; invalid rows do not block confirming the rest, and the confirmation dialog states exactly how many rows will be skipped. |

### 3.5 Confirmation

| ID | Rule |
| --- | --- |
| BR-3.21 | **[C]** Confirmation is explicit and idempotent: batch status CAS `PARSED → CONFIRMED`. A second confirm returns the stored counts (200) instead of re-importing. |
| BR-3.22 | **[P]** Persistence per row: `CREATE` → create `User` (`isActive: true`, role `USER`, cryptographically random 32-byte password hashed with the existing hasher, revealed **once** to the teacher as the one-time temporary credential and never again — **not** through a reset link, which the owner refused for this path: `O-7`, owner-ratified 2026-11-06) + `StudentProfile` with its **generated** number (BR-2.10) + `Enrollment`; `ENROLL_EXISTING` → `Enrollment` only, never a password or role change; `UPDATE_EXISTING` → names only + `Enrollment` (the student number is never written, BR-2.12). There is **no** `mustSetPassword` column and none may be assumed (R-8). *Only the credential clause is owner-ratified; the rest of this rule remains proposed.* *(Restricted 2026-11-06, owner decisions § 21.1–21.3: neither `ENROLL_EXISTING` nor `UPDATE_EXISTING` is ever legal for an **email conflict** row, so both clauses apply only to an existing student established through the non-email identifier path of BR-3.16. An email conflict is resolved `SKIP` or not at all.)* |
| BR-3.23 | **[P]** Chunked transactions of ≤ 100 rows. A failing chunk marks the batch `FAILED`, keeps already-committed rows (each `ImportRow.outcome` is truthful), and returns a per-row error report. No rollback of successfully imported students (the teacher sees exact counts and can retry the rest). |
| BR-3.23a | **[C]** *(Added 2026-11-07, item 3.5, owner decision § 25.3 of `phase_0_2_3_owner_decisions.md`.)* `provisionStudent` is the **only** write path for an imported student and now accepts the caller's transaction client, so a chunk commits its rows in one transaction while still writing exactly the same `User` + `StudentProfile` + initial `Enrollment` (and the same audit entries) it writes for a single created student: no account creation, number generation, password hashing, placeholder email or enrollment logic is duplicated in the import service, and the plaintext temporary password never leaves the confirmation response — it is hashed before the transaction opens, never stored on a row or a batch, and never logged. Re-using it required no change to the accepted student behaviour. |
| BR-3.24 | **[P]** `createdCount` / `enrolledCount` / `skippedCount` are stored on the batch and are derived from row outcomes, not from optimistic math. *(Annotated 2026-11-06, owner decision § 22.2 of `phase_0_2_3_owner_decisions.md`: a row refused as an email conflict is not persisted and its outcome at confirmation is `SKIPPED`, so it contributes to **`skippedCount`** and never to `createdCount` or `enrolledCount`. It is also counted in the batch's `invalidRows`, a separate parse-time measure of rows carrying `validationErrors` (`BR-3.19`) — the two are different measures, not one counter counting twice. This annotates the existing derivation; no counter definition or batch field is changed.)* |
| BR-3.24a | **[C]** *(Added 2026-11-07, item 3.5.)* The outcome→counter mapping is fixed per row: `CREATE` → `CREATED` and `createdCount`; `ENROLL_EXISTING` → `ENROLLED` and `enrolledCount`; `UPDATE_EXISTING` → `UPDATED` and neither `createdCount` nor `enrolledCount` (no new student and no new enrollment is created); `SKIP` or any row that is never provisioned → `SKIPPED` and `skippedCount`; a row whose chunk failed → `FAILED`. `failedCount` is **derived at read time** from the rows whose outcome is `FAILED`, because the batch record has no such column and no schema change is authorised. Counts are written when confirmation finishes; a second confirm returns the stored values unchanged. |
| BR-3.24b | **[C]** *(Added 2026-11-07, item 3.5 — recorded observation, not a new requirement.)* There is **no import-specific `AuditAction`** value and none may be added without a schema change, so batch creation, correction, resolution, confirmation, cancellation and expiry write **no batch-level audit entry**; the student-level entries (`STUDENT_CREATED`, `ENROLLMENT_CREATED`) still come from `provisionStudent` on each provisioned row, and `UPDATE_EXISTING` writes `STUDENT_UPDATED` for the profile fields it changed. `FAILED` is a **terminal** batch state: no transition out of it is defined, so BR-3.23's "retry the rest" can only mean a new import of the remaining rows. |
| BR-3.25 | **[C]** **Credential handoff — owner-ratified 2026-11-06 (`O-7` / `A-5`, option 1).** Import **never sends bulk email**. Each created student receives a cryptographically random temporary password, hashed at rest, which is revealed to the teacher **exactly once** through a one-time, non-cacheable credential view/download. The plaintext credential is never stored, never logged, never included in a batch export. This **replaces** the reset-link handout previously specified here; the hashed `password_reset_tokens` reset-link mechanism itself is unchanged everywhere else in the application. |
| BR-3.25a | **[C]** The one-time credential view is personal data: each credential is shown once, never logged, never included in batch exports, and the view is not cacheable — the same `Cache-Control: no-store` treatment the project already applies to one-time secrets. |
| BR-3.26 | **[P]** Import never modifies an existing student's attempts/results; `UPDATE_EXISTING` touches only profile fields. |
| BR-3.27 | **[P]** A batch not confirmed within `IMPORT_REVIEW_TTL_MINUTES` becomes `EXPIRED`; staging rows stay readable for audit but cannot be confirmed. |

---

## 4. Assessment lifecycle

### 4.1 Authoring

| ID | Rule |
| --- | --- |
| BR-4.1 | **[C]** `type` is `EXERCISE` or `EXAM` and is immutable after creation. |
| BR-4.2 | **[P]** An assessment starts as a `DRAFT` with exactly one draft version (`versionNumber = 1`, `publishedAt = NULL`, `draftKey = assessmentId`). |
| BR-4.3 | **[P]** Only the owning teacher can read or mutate the assessment and its versions. |
| BR-4.4 | **[P]** Questions are editable only while the version is a draft. Ordering is `position` (1-based, contiguous); deleting a question renumbers. |
| BR-4.5 | **[P]** Question points must be `> 0` and `≤ 9 999.99` with at most 2 decimals. |
| BR-4.6 | **[P]** Grading rules are stored in `gradingConfig` and validated against the schema for the question type at **write** time (reject invalid early) and again at **publish** time (a question added earlier cannot slip through after a rule change). |
| BR-4.7 | **[P]** Assignment to classes happens on the draft version; a class must be owned by the same teacher and `ACTIVE`. |

### 4.2 Publish validation (all must pass)

1. Title non-empty.
2. At least one question.
3. Every question has a registered grading strategy for its `type`.
4. Choice questions: option counts/correct-option rules per `database_schema.md` § 2.11.
5. Text/command questions: at least one `AcceptedAnswer` **or** a `TOKEN_GROUPS` config with ≥ 1 group whose points sum to `question.points`.
6. `TOKEN_GROUPS` questions: `SUM(groups[].points) === question.points` (full credit must be reachable).
7. At least one class assigned.
8. Availability sane: `closeAt > openAt` when both present; `durationMinutes` in `1..600` when present.
9. `openAt` in the future is allowed; publishing an already-closed window is rejected.
10. `totalPoints > 0`.

Failure returns `400` with a machine-readable list of violations; nothing is published.

### 4.3 Publishing

| ID | Rule |
| --- | --- |
| BR-4.8 | **[C]** Publishing makes the current draft immutable and visible to assigned classes. |
| BR-4.9 | **[P]** Publish is a single transaction: set `publishedAt`, clear `draftKey`, snapshot `totalPoints`, write `AuditLog(ASSESSMENT_PUBLISHED)`, set `Assessment.status = PUBLISHED`. |
| BR-4.10 | **[P]** Published versions are never mutated: no update/delete of `AssessmentVersion`, `Question`, `QuestionOption`, `AcceptedAnswer`, `AssessmentVersionClass` rows with `publishedAt IS NOT NULL`. |
| BR-4.10a | **[C]** Immutability is enforced at **two** levels: no write path in the service, and a database trigger rejecting `UPDATE`/`DELETE` when `published_at IS NOT NULL` (`database_schema.md` § 8). A single-service-only guarantee is rejected — an accidental `UPDATE` would silently rewrite the content a graded attempt was based on, which is unrecoverable. |
| BR-4.10b | **[C]** Every attempt pins `assessmentVersionId` (and `enrollmentId`) at start. Grading, results, review, appeals and exports read **only** the pinned version; publishing a later version cannot change or re-interpret an existing score (AC-11). |
| BR-4.11 | **[P]** Editing a published assessment creates a **new draft** (`versionNumber = max + 1`) pre-filled with a copy of the latest published content, with `draftKey = assessmentId`. Nothing visible changes until the new version is published. |
| BR-4.12 | **[P]** Publishing version N+1 does not affect attempts on versions < N+1 (AC-11). |
| BR-4.13 | **[P]** A version can be assigned to a subset of classes different from the previous version. |
| BR-4.14 | **[C]** Archiving an assessment (`status = ARCHIVED`) blocks new attempt starts. Existing attempts may still be submitted and graded; results and appeals remain available. |
| BR-4.15 | **[C]** Unpublishing is not supported. To stop an assessment early, a dedicated "close now" action sets `Assessment.closedAt = now()` and audit-logs it. It creates no new version and **never writes to the published version**, so BR-4.10 holds with no exception. `AssessmentVersion.closeAt` keeps its own meaning — the version's availability window end — and closure does not change it. `closedAt` is independent of `archivedAt` (BR-4.14) and is never cleared automatically: a closed assessment does not reopen. **Owner decision `P0-4`, approved 2026-11-29.** The earlier proposal — an audited `closeAt`-only update on the published version (`O-11`) — was rejected because it contradicts immutability. |

### 4.4 Availability (student view)

An assessment version is **available** to student S when all hold:

1. `publishedAt IS NOT NULL` and `Assessment.status = PUBLISHED`;
2. the version is assigned to a class where S has an `ACTIVE` enrollment;
3. the owning class is `ACTIVE`;
4. `openAt IS NULL OR now >= openAt`;
5. `closeAt IS NULL OR now <= closeAt`;
6. S's attempt count for this version `< maxAttempts` **or** S has an `IN_PROGRESS` attempt (resume);
7. effective closure has not passed: both `Assessment.closedAt` and `AssessmentVersion.closeAt` are `NULL`, or `now <=` the **earlier** of the two non-null values. `closedAt` is the assessment-wide stop (BR-4.15); `closeAt` is the version's own window end (condition 5).

If 1–6 pass but an attempt exists in `SUBMITTED`/`GRADED`, the student sees the result view, not a start button.

---

## 5. Attempt lifecycle

```mermaid
stateDiagram-v2
    [*] --> IN_PROGRESS : start (server sets startedAt/expiresAt)
    IN_PROGRESS --> IN_PROGRESS : autosave (revision++)
    IN_PROGRESS --> SUBMITTED : submit (CAS) | deadline sweeper
    SUBMITTED --> GRADED : grading transaction (CAS)
    IN_PROGRESS --> EXPIRED : deadline passed, no submit
    EXPIRED --> GRADED : grading from saved answers
    GRADED --> GRADED : audited score adjustment (revision++)
    IN_PROGRESS --> VOID : teacher voids
    [*] --> IN_PROGRESS : resume existing IN_PROGRESS attempt (idempotent)
```

| ID | Rule |
| --- | --- |
| BR-5.1 | **[P]** Starting is idempotent: if an `IN_PROGRESS` attempt exists for (student, version), it is returned with the remaining time instead of creating a second one. |
| BR-5.2 | **[P]** `startedAt = now()` (server). `expiresAt = min(startedAt + durationMinutes, closeAt)` when a duration exists; otherwise `closeAt` (possibly `NULL` = untimed). |
| BR-5.3 | **[P]** The client is told `serverTime` and `expiresAt`; the countdown is display-only. Every write is validated against the server clock. |
| BR-5.4 | **[C]** An attempt records `enrollmentId` proving class membership at start. |
| BR-5.5 | **[P]** `maxAttempts = 1` in MVP; a second start after submission returns `409` with the existing result/attempt id (no information leak beyond the student's own data). |
| BR-5.6 | **[P]** Attempts are only startable while the assessment is available (§ 4.4). |
| BR-5.7 | **[P]** `VOID` (teacher-only, reason required) excludes the attempt from statistics; the row and its answers are retained. |
| BR-5.8 | **[P]** A sweeper runs every 60 seconds: attempts `IN_PROGRESS` with `expiresAt < now()` are transitioned to `EXPIRED` and graded. Grading is idempotent so a duplicate sweep is harmless. **Not implemented (owner decision, 2026-12-03): no sweeper runs.** The same transition happens **on demand** — see BR-5.9/BR-5.17 — so an overdue attempt is finalized by the first save or submission that reaches it. The rule's own requirement (grading is idempotent, so a repeated trigger is harmless) is what makes the on-demand path safe, and it is implemented that way. |

### 5.1 Autosave

| ID | Rule |
| --- | --- |
| BR-5.9 | **[P]** Allowed only when `status = IN_PROGRESS` and `now <= expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS`. Otherwise `409` and the attempt is finalized. *(**`ATTEMPT_SUBMIT_GRACE_SECONDS = 30`, owner decision 2026-12-03.** The bound is **inclusive**: a save arriving exactly at `expiresAt + 30s` is accepted, one 1 ms later is not. `expiresAt = NULL` means untimed, so the window never closes. If the attempt has no deadline, no grace applies. **Finalization is on demand, not by a sweeper** — see BR-5.8.)* |
| BR-5.10 | **[P]** Payload is a batch: `answers: [{ questionId, selectedOptionIds?, textAnswer? }]`. All question ids must belong to the attempt's version; unknown ids reject the whole batch with `400` (atomic batch, no partial writes). |
| BR-5.11 | **[P]** Choice questions: `selectedOptionIds` must be a subset of that question's options; `SINGLE_CHOICE`/`TRUE_FALSE` accept at most 1; `textAnswer` must be absent. |
| BR-5.12 | **[P]** Text/command questions: `textAnswer` required when present in the batch, ≤ 2 000 chars; `selectedOptionIds` must be absent/empty. |
| BR-5.13 | **[P]** Saving replaces the previous answer state for that question (`upsert` + replace selections). Cleared selections/text delete the answer row (question unanswered). |
| BR-5.14 | **[P]** The attempt's `revision` increments once per accepted batch and is returned. The client sends `baseRevision`; if it is lower than the stored revision, the server still accepts the batch (last write wins per question) but returns `conflict: true` so the client can re-render the authoritative state. Optimistic rejection is deliberately avoided — losing an answer is worse than an out-of-order save. |
| BR-5.15 | **[P]** Autosave never grades and never returns correctness. |

### 5.2 Submission

| ID | Rule |
| --- | --- |
| BR-5.16 | **[C]** Submission is server-authoritative and idempotent: CAS `IN_PROGRESS → SUBMITTED`; a concurrent second request that does not win the CAS reads and returns the same result (no `500`, no duplicate grading). |
| BR-5.17 | **[P]** Submission is accepted until `expiresAt + grace`. After that the request returns `409` with `{ finalized: true }` after the sweeper/on-demand finalization has graded the saved answers. *(**Grace = `ATTEMPT_SUBMIT_GRACE_SECONDS = 30`; the same inclusive bound as BR-5.9**, owner decision 2026-12-03. Finalization is **on demand** — BR-5.8's sweeper does not run. The order is: finalize (grading the saved answers, which commits), **then** refuse, so the student's stored work is never lost behind the `409`. Finalization is idempotent: a repeat finds the attempt already graded and writes no second result and no audit row. The `{ finalized: true }` payload is **not emitted** — the shared error envelope carries field-level detail only as an array, so the status and code carry the state; recorded in § 1.2.)* |
| BR-5.18 | **[P]** Unanswered questions receive `0` and are recorded as graded answers with `breakdown.reason = "NO_ANSWER"` so the result sum is complete (AC-19). |
| BR-5.19 | **[P]** A submitted attempt is immutable: no answer writes afterwards (409). |
| BR-5.20 | **[P]** Grading runs inside the submission path for exams with `resultsVisibility = IMMEDIATE`; otherwise it still runs immediately (the score exists) but stays unpublished. Grading is never deferred to the student's next request. |

---

## 6. Grading rules

### 6.1 Engine contract

```js
// pure, synchronous, no I/O, no clock
gradeAnswer({ question, answer, policy }) → {
  awarded: Decimal,          // clamped to [0, question.points]
  strategy: 'MULTIPLE_CHOICE_V1',
  breakdown: [ { ruleId, description, expected, actual, points, satisfied } ]
}
```

- **[P]** Strategies are registered by `question.type`; an unregistered type is a publish-time error (never a grading-time crash).
- **[P]** The engine receives a **frozen snapshot** (version content), never live edited content.
- **[P]** No randomness, no current time, no locale-sensitive calls (`toLowerCase`, never `toLocaleLowerCase`).

### 6.2 Shared text normalization

Applied identically to the student answer and to each accepted answer, in this order, controlled by `gradingConfig`:

1. Unicode `NFKC` (if `unicodeNormalize`).
2. Strip diacritics (if `stripAccents`) — NFD + remove combining marks.
3. Trim ends (if `trimWhitespace`).
4. Collapse internal whitespace runs to a single space, convert NBSP to space (if `collapseWhitespace`).
5. Case-fold to lowercase (if `!caseSensitive`).

Never applied: stemming, synonym expansion, punctuation removal beyond the explicit options, fuzzy/Levenshtein matching, semantic similarity.

### 6.3 Single-choice and True/False

```
C = {option.id | option.isCorrect}         // exactly 1
S = answer.selectedOptionIds               // 0 or 1
awarded = (S.size === 1 && S ⊆ C) ? question.points : 0
```

- Exactly one correct option is validated at publish; a second correct flag is a publish error.
- No partial credit is possible or configurable.
- `TRUE_FALSE` is the same strategy with two fixed options (`T`, `F`).

### 6.4 Multiple-choice

```
C = {correct option ids}                   // |C| >= 1
S = submitted option ids
S+ = S ∩ C
S- = S \ C

ALL_OR_NOTHING:
  awarded = (S+ === C && S- === ∅) ? points : 0

PROPORTIONAL:
  base = points × |S+| / |C|
  if distractorPenalty === 'SUBTRACT_PER_WRONG':
      awarded = points × (|S+| − |S-|) / |C|
  else:
      awarded = base
  awarded = round(awarded, 2)               // half-up
  awarded = clamp(awarded, 0, points)       // floor 0, per O-9 default
```

Worked examples (`points = 4`, `C = {A,B,C}`):

| Submission | PROPORTIONAL / NONE | PROPORTIONAL / SUBTRACT |
| --- | --- | --- |
| `{A,B,C}` | 4.00 | 4.00 |
| `{A,B}` | 2.67 | 2.67 |
| `{A,D}` | 1.33 | 0.00 |
| `{D,E}` | 0.00 | 0.00 |
| `{}` | 0.00 | 0.00 |

- **[P]** `ALL_OR_NOTHING` is the default; the teacher must opt into proportional credit.
- **[P]** Points awarded are always ≤ `question.points` (AC-15).

### 6.5 Short text

```
normalize(text) → N
awarded = acceptedAnswers.some(a => normalize(a.value) === N) ? points : 0
```

- **[P]** Full credit only; no partial credit for "close" answers (avoids the false impression of semantic grading).
- **[P]** Empty/whitespace-only answer after normalization → `0`, `breakdown.reason = "EMPTY"`.
- **[P]** `matchMode = EXACT_AFTER_NORMALIZATION` is the only supported mode in MVP.
- **[C]** The UI must state that matching is exact-after-normalization, not semantic.

### 6.6 Command questions (PowerShell / Linux shell / Cisco CLI)

**Fundamental limitation (documented in-product):** the engine never executes commands and has no model of shell/CLI semantics (no pipes, no variables, no device state, no abbreviation rules). It can only check textual properties that the teacher explicitly declared. Consequently:

- The teacher must list every acceptable form (`anyOf`), including abbreviation variants (`int gi0/1`, `interface GigabitEthernet0/1`).
- A semantically equivalent answer the teacher did not list is graded **0**. The UI must say so next to the accepted-answer editor.
- No command is ever sent to a shell, device or container (FR-F-09).

#### Command normalization

1. Trim, collapse whitespace runs to one space, convert NBSP and tabs to spaces.
2. Replace typographic quotes (`“ ” ‘ ’`) with ASCII quotes.
3. Optionally lowercase (`!caseSensitive`).
4. Optionally strip a single trailing `;` or `\` and trailing comma (config flags).
5. **Never** reorder tokens, never remove tokens, and **never strip comments** — including `#`, `//` and Cisco `!`. The `stripComments` key was withdrawn on 2026-12-02 (option B of the Phase 2 Slice 2 review): comment removal is not implemented for any question type, and Cisco `!` was already excluded because it is also a negation operator inside commands. A `stripComments` key found in an existing `gradingConfig` is a **legacy key**: it stays in storage untouched for forward compatibility and has **no effect on matching**. It is no longer part of the validated field list, so a client sending it gets it stored as an unknown key rather than honoured.

#### Mode A — `EXACT_ONE_OF`

```
awarded = acceptedAnswers.some(a => normalizeCommand(a.value) === normalizeCommand(text))
            ? points : 0
```
Appropriate for single-line commands and syntax drills.

#### Mode B — `TOKEN_GROUPS` (supports partial credit)

Config:

```jsonc
{ "matchMode": "TOKEN_GROUPS",
  "groups": [
    { "id": "g1", "points": 2, "anyOf": ["interface gi0/1", "int gigabitethernet0/1"] },
    { "id": "g2", "points": 1, "anyOf": ["ip address 192.168.1.1 255.255.255.0"] },
    { "id": "g3", "points": 1, "anyOf": ["no shutdown"] }
  ],
  "forbidden": [ { "id": "f1", "sequences": ["shutdown"], "penalty": 1 } ],
  "allowExtraTokens": true }
```

Algorithm:

1. Tokenize the normalized answer: split on whitespace, keeping quoted substrings as single tokens.
2. For each group, the group is **satisfied** if any `anyOf` alternative appears as a **contiguous ordered token subsequence** of the answer.
   - `allowExtraTokens = true`, or the key absent: tokens around a matched group are ignored. Each group is an independent requirement and no ordering is enforced between groups. The run a satisfied group records — the run used by the forbidden rule below — is chosen **independently of the order the alternatives were authored in**: among all contiguous matches of all its `anyOf` entries, take the earliest start, then the longest span. Without that rule the forbidden verdict would change when a teacher reordered `anyOf`.
   - `allowExtraTokens = false`: the satisfied groups must **completely cover** the answer. Coverage is defined operationally in step 2a. There is **no single-group restriction**; the mode is defined for any number of groups.

   2a. **Complete coverage (`allowExtraTokens = false`).** Tokenize the answer into positions `0..N-1`. A *cover* assigns each contributing group one `anyOf` alternative that matches at some position `p` and therefore occupies the span `[p, p + len)`. The cover is valid when **all** of the following hold:
   - every span lies inside the answer;
   - no two spans overlap;
   - the union of the spans is exactly `0..N-1` — no gap, no token left outside.
   Only a group that contributes a span to a valid cover is satisfied; a group whose alternative is not in the cover earns nothing. Tokens are never reordered or dropped to make a cover fit.
   Any **subset** of the groups may form a cover: a group that contributes a span is satisfied and earns its points, a group that is not in the cover earns nothing. Requiring every group would turn `allowExtraTokens = false` into all-or-nothing and destroy partial credit.
   If **no** valid cover exists, no group is satisfied for that answer and the result is `0` with `reason: COVER_INCOMPLETE`; the breakdown names which requirement failed (a gap, an overlap, or a token outside every alternative).
   When several valid covers exist, choose the one with the **highest total points**. To break a points tie, compare the covers span by span from the left: the earlier start wins, then the longer span, then the position of the group in `groups`. That comparator is total, so the chosen cover is unique.
   The search for the best cover is bounded by an explicit node budget, because the problem is a weighted exact cover and no bound on answer length exists yet. Exceeding it is **not a score**: it is `COVER_SEARCH_EXHAUSTED`, and the submit path must abort the attempt with a clear, retryable failure before any `AnswerGrade` or `AttemptResult` row is written. Recording `0` for that answer would silently misgrade a student because of an engine limit, which BR-6.13 ("no hidden scoring") forbids. The engine itself never invents an answer-length cap; that belongs to the submit layer as defence in depth, together with the measurements in the Phase 5 grading review.
3. `awarded = Σ points(group satisfied)`.
4. For each `forbidden` entry, the penalty applies **only when that sequence has at least one occurrence outside the spans of the satisfied groups chosen alternatives**. An occurrence fully contained inside a satisfied alternative is **not** penalised — `shutdown` inside an accepted `no shutdown` costs nothing. However many external occurrences exist, the penalty is subtracted **exactly once** (Phase 0.1: per pattern, not per occurrence).
5. `awarded = clamp(round(awarded, 2), 0, question.points)`.

**Authoring length limit (owner decision, 2026-12-02).** Each `groups[].anyOf[]` string and each `forbidden` sequence/pattern is limited to **500 characters**. The limit is enforced on **new or changed** values only: a config that already stores a longer string stays readable and editable as long as that string is unchanged, because `PATCH` replaces `gradingConfig` wholesale and a hard reject would strand the question. A violation answers `400 GRADING_CONFIG_TOO_LONG` naming the offending path.

The limit exists because measurement showed the dominant cost of this mode is not the cover search but tokenizing the authored alternatives on every grade call (`groups × alternatives × altTokens`): at 20 groups × 20 alternatives a 2000-character alternative costs roughly 50 ms per submission even when nothing matches. A 500-character cap cuts the worst case by about 4×.

**Student answer length.** A `textAnswer` limit of **2000 characters** is decided, but belongs to the submit schema and is not enforced anywhere yet.

Publish-time validation requires `Σ groups[].points === question.points`, so a fully correct answer earns full credit.
#### Forbidden and coverage, worked

With the config above (`points = 4`)—

| Answer | Groups satisfied | Forbidden `shutdown` | Awarded |
| --- | --- | --- | --- |
| `interface gi0/1` / `ip address 192.168.1.1 255.255.255.0` / `no shutdown` | g1, g2, g3 | appears **only inside** the accepted `no shutdown` — no deduction | **4.00** |
| `interface gi0/1` / `shutdown` | g1 | one **external** occurrence — deducted once | **1.00** |
| `interface gi0/1` / `shutdown` / `shutdown` | g1 | two external occurrences — still one deduction | **1.00** |
| `interface gi0/1` / `no shutdown` / `shutdown` | g1, g3 | once inside an accepted alternative, once outside — **one** deduction for the external one | **2.00** |

The third row is the point of the rule: repetition must not multiply the deduction. The fourth row is the mixed case: protection is per occurrence, so an accepted `no shutdown` does not shield a separate `shutdown` elsewhere in the answer.

**Tie-break, worked.** `points = 3`, groups `g1 anyOf ["a"] = 1`, `g2 anyOf ["b"] = 1`, `g3 anyOf ["a b"] = 1`, and `allowExtraTokens = false`. The answer `a b` admits two valid covers:

| Cover | Spans | Points |
| --- | --- | --- |
| `g3` | `[0,2)` | 1 |
| `g1` + `g2` | `[0,1)` + `[1,2)` | **2** |

The second cover wins on total points, so the answer scores 2 — not 1. Both covers are legitimate partitions of the same tokens, which is exactly why the comparator is written down instead of being left to an implementation.

A subset is enough: with `g1`, `g2`, `g3` all worth 1 and an answer of `a` alone, only `g1` can contribute, so the result is 1 with `g2` and `g3` unsatisfied — partial credit, not a failed cover.

For coverage (`allowExtraTokens = false`) the same first answer earns 4.00 because its tokens are exactly the three groups concatenated. `enable` / `interface gi0/1` / `ip address ...` / `no shutdown` earns nothing: the leading `enable` is a token outside every group, so no valid cover exists and the answer is not complete — it is not partially credited either, because coverage is all-or-nothing by definition.

Ordering is *not* enforced across groups in MVP (they are independent requirements). An ordered variant (`mode: "TOKEN_GROUPS_ORDERED"`) is a documented future strategy, not MVP.

#### Explicitly rejected approaches

| Approach | Why rejected |
| --- | --- |
| Raw `===` string comparison only | Contradicts FR-F-08 ("do not rely exclusively on raw string equality") and fails on whitespace/casing/quote variance. |
| Normalized exact-only | Rejected as the *only* mode: gives no partial credit for multi-line configuration commands. Kept as Mode A. |
| Teacher-authored regex for **scoring** | **Rejected outright in Phase 0.1 (D-22).** Phase 0 half-allowed it while also calling it non-scoring — an ambiguous rule that would end up in the grading path with a ReDoS surface. Regex may appear only as a non-normative hint next to an accepted answer, never as an award or penalty rule. |
| Semantic equivalence, parser, or abbreviation inference | Rejected: no parser exists, and claiming equivalence the engine cannot verify is worse than a transparent zero. |
| Execution / dry-run | Out of scope and unsafe. |
| LLM/semantic judging | Forbidden in MVP (FR-G-09). |

### 6.7 Attempt-level aggregation

```
perQuestion = gradeAnswer(...) for every question in the version
                (missing answer → 0 with reason NO_ANSWER)
score    = Σ perQuestion.awarded
maxScore = version.totalPoints
percentage = maxScore > 0 ? round(score / maxScore × 100, 2) : 0
```

| ID | Rule |
| --- | --- |
| BR-6.1 | **[C]** `0 ≤ score ≤ maxScore`; no negative totals. |
| BR-6.2 | **[P]** The breakdown for each answer is stored in `AnswerGrade.breakdown` (rule ids, expected vs actual, points) — required for teacher review and appeals. |
| BR-6.3 | **[P]** `AnswerGrade.maxPoints` snapshots `question.points` at grading time; a later version never changes it. |
| BR-6.4 | **[P]** Invariant: `Σ AnswerGrade.awardedPoints === AttemptResult.score`, enforced by an assertion inside the grading transaction and covered by a test. |
| BR-6.5 | **[P]** Grading is idempotent: re-running it for an already graded attempt is rejected by the CAS and by the unique constraint on `AnswerGrade.answerId`. |
| BR-6.6 | **[C]** No client-supplied points are ever accepted. |
| BR-6.7 | **[P]** `gradingEngineVersion` is stored per grade row and per result. |
| BR-6.8 | **[P]** Decimal arithmetic uses Prisma `Decimal`; floats are never used. Intermediate values are exact; rounding happens only at the two documented boundaries. |

### 6.8 Manual and appeal-driven adjustments

| ID | Rule |
| --- | --- |
| BR-6.9 | **[P]** The teacher may override a single answer's awarded points (O-10 default: yes) with a mandatory reason; the override sets `AnswerGrade.source = TEACHER_OVERRIDE`, updates `lastModified*`, recomputes the attempt total, increments `AttemptResult.revision`, and appends one `GradeHistory` row (`source = TEACHER_OVERRIDE`). |
| BR-6.10 | **[P]** No arbitrary total override in MVP: an overall-appeal acceptance must adjust one or more answers so that `Σ answers === score` remains true. This protects AC-19/BR-6.4. |
| BR-6.11 | **[P]** An override cannot push an answer above `question.points` or below `0`. |
| BR-6.12 | **[C]** **Serialization (Phase 0.1, R-9).** Every score-mutating transaction — auto-grading, teacher override, appeal decision, any future regrade — begins with `SELECT id FROM attempts WHERE id = $1 FOR UPDATE` and recomputes the total from `AnswerGrade` inside that transaction. Phase 0 only required this for appeal decisions, which allowed an override racing an appeal to interleave and break `Σ AnswerGrade = score`. |
| BR-6.13 | **[C]** **No hidden scoring.** The result view shows, per question, the awarded points and the rule that produced them. A question scoring 0 with no matching breakdown entry is a defect, not a display choice. |
| BR-6.14 | **[C]** **Disclosure.** Wherever accepted answers are authored, and on the student's result, the interface states that comparison is textual after normalization, that commands are never executed, and that an equivalent form not listed by the teacher scores 0 (FR-F-09). |
| BR-6.15 | **[C]** Free-text answers whose correctness cannot be decided by a closed accepted-answer list are **not gradable** in MVP. There is no semantic or "closeness" scoring; the teacher must either list acceptable answers or grade manually after submission. |

---

## 7. Results publication

| ID | Rule |
| --- | --- |
| BR-7.1 | **[P]** `resultsVisibility` is snapshotted on the version: `IMMEDIATE` (`publishedAt = grading time`), `AFTER_CLOSE` (sweeper publishes when `closeAt` passes; if `closeAt` is null, it is published immediately), `MANUAL` (teacher publishes). |
| BR-7.2 | **[P]** `MANUAL` supports publishing a whole version (all graded attempts) or individual attempts; publication sets `AttemptResult.publishedAt` (idempotent). |
| BR-7.3 | **[C]** Until published, student endpoints return attempt state and submission timestamp **without** score, percentage or per-answer correctness. |
| BR-7.4 | **[P]** After publication, the student sees per-question awarded points and the grading breakdown fields that are safe to disclose (expected answers for auto-graded questions). Breakdown internals with teacher notes stay hidden. |
| BR-7.5 | **[P]** Changing `resultsVisibility` on a published version is not allowed (immutability); the teacher publishes manually instead. |
| BR-7.6 | **[P]** Unpublishing is not supported; corrections are visible immediately once the result exists. |
| BR-7.7 | **[P]** A grade change after publication bumps `AttemptResult.revision` and is visible to the student from then on. |
| BR-7.8 | **[P]** Results of archived assessments remain readable by their students forever. |

---

## 8. Appeals

### 8.1 Student rules

| ID | Rule |
| --- | --- |
| BR-8.1 | **[C]** A student can appeal a specific question's grade or the overall grade of an attempt they own. |
| BR-8.2 | **[P]** Preconditions: attempt `GRADED`, result `publishedAt` set, no `VOID`, within the appeal window. |
| BR-8.3 | **[P]** Appeal window: `[result.publishedAt, result.publishedAt + version.appealWindowDays]`. Default 7 days (**[O-6]**). |
| BR-8.4 | **[P]** One open appeal per `(attempt, QUESTION, answer)` and one per `(attempt, OVERALL)`. Rejected with `409` while a previous one is `SUBMITTED` or `UNDER_REVIEW`. After `REJECTED`/`CLOSED`/`WITHDRAWN`, a new appeal is **never** allowed: **a decision is final** (owner decision 2026-12-06, closing `O-12`). There is no teacher-facing re-appeal toggle and none is planned; `@@unique([attemptId, scope, answerId])` enforces the same answer at the storage layer. |
| BR-8.5 | **[P]** `studentMessage` is required (20–4 000 chars). |
| BR-8.6 | **[P]** The student may append messages while the appeal is `SUBMITTED`/`UNDER_REVIEW` and may withdraw while `SUBMITTED`. *(**Implemented 2026-12-03, owner decisions:** a message is **1–4 000 characters**; **both sides** may write while `SUBMITTED`/`UNDER_REVIEW` and every other status answers `409 APPEAL_NOT_DECIDABLE`; a student writes `STUDENT_VISIBLE` only and asking for `INTERNAL` is **refused** (`403`), while the teacher may choose either (BR-8.15); `authorSide` comes from the session, never the body. Withdrawal is `SUBMITTED` only — `UNDER_REVIEW` included in the refusal — answers `409 APPEAL_NOT_WITHDRAWABLE` otherwise, and `WITHDRAWN` is terminal: it frees **no** scope, so `@@unique([attemptId, scope, answerId])` still refuses a second appeal for that scope, the same default O-12 gives a rejection.)* |
| BR-8.7 | **[P]** A student may never change the score or the appeal status. |

### 8.2 Teacher rules

| ID | Rule |
| --- | --- |
| BR-8.8 | **[P]** The teacher can only see/resolve appeals for assessments they own. |
| BR-8.9 | **[P]** Transitions: `SUBMITTED → UNDER_REVIEW → ACCEPTED | REJECTED`. `SUBMITTED → REJECTED` is allowed directly. Terminal states are final. |
| BR-8.10 | **[P]** A decision requires `decisionMessage` (≤ 4 000 chars). |
| BR-8.11 | **[P]** `ACCEPTED` without a score change is allowed when the appeal is accepted in principle but the grading was already correct (no ledger row; the decision itself is audited). `ACCEPTED` **with** a change requires explicit `adjustments: [{ answerId, awardedPoints, reason }]`. |
| BR-8.12 | **[P]** Each adjustment produces exactly one `GradeHistory` row with `source = APPEAL_ACCEPTED` and `appealId`; the result total is recomputed and its revision incremented **once per decision**, in one transaction. *(Clarified 2026-12-03 by owner decision — see BR-8.16/BR-8.17 for what each row carries.)* |
| BR-8.13 | **[P]** `resolutionGradeHistoryId` stores **the first** ledger row created by the decision (if any) for fast appeal→ledger navigation; a decision with several adjustments produces several rows, all linked through `GradeHistory.appealId`. *(Clarified 2026-12-03 by owner decision.)* |
| BR-8.14 | **[P]** Rejecting an appeal never modifies grades. |
| BR-8.15 | **[P]** The teacher may add `INTERNAL` messages that are never returned to the student API. |
| BR-8.16 | **[C]** **Original and revised grades are both preserved (Phase 0.1).** Recording a decision never overwrites the pre-appeal state: `AnswerGrade.previousPoints` (the answer's award before its first appeal-driven change) and `AttemptResult.previousScore` (the attempt total before its first appeal-driven change) are kept on the row and are **set once** — a later decision leaves them untouched. The full prior value set of a decision lives in its `GradeHistory` rows: **one row per adjusted answer**, each carrying that answer's `previousPoints`/`newPoints` and the decision's `previousScore`/`newScore`. The decision message is immutable once submitted. The appeal view shows "note initiale → note révisée" side by side, and the student's result page distinguishes an auto-graded score from one revised after appeal. A second decision on the same appeal is impossible (terminal states). *(Row shape clarified 2026-12-03 by owner decision.)* |
| BR-8.17 | **[C]** Two decisions on the same appeal cannot race: the attempt row is locked (`SELECT … FOR UPDATE`) and the `Appeal` status transition is a compare-and-set, so exactly **one decision** wins. Its ledger rows — **one per grade change** (BR-8.12) — share one `resultRevisionAfter` and one `appealId`, and `AttemptResult.revision` is incremented once for the whole decision. There is deliberately **no unique constraint** on `GradeHistory.appealId`: a decision may legitimately record several changes. *(Corrected 2026-12-03 by owner decision — the earlier "exactly one row per decision + unique index" wording contradicted BR-8.12 for a multi-answer decision, which is exactly what an OVERALL appeal can produce.)* |

### 8.3 Appeal state machine

```mermaid
stateDiagram-v2
    [*] --> SUBMITTED : student files appeal
    SUBMITTED --> UNDER_REVIEW : teacher opens
    SUBMITTED --> REJECTED : teacher rejects
    SUBMITTED --> WITHDRAWN : student withdraws
    UNDER_REVIEW --> ACCEPTED : teacher accepts (optional adjustment)
    UNDER_REVIEW --> REJECTED : teacher rejects
    ACCEPTED --> [*]
    REJECTED --> [*]
    WITHDRAWN --> [*]
    CLOSED --> [*]
```

`CLOSED` is reserved for system closure (e.g. assessment archived + window expired, **[P]**) and is not settable by the student.

---

## 9. Grade history

| ID | Rule |
| --- | --- |
| BR-9.1 | **[C]** Every grade modification appends exactly one `GradeHistory` row. |
| BR-9.2 | **[P]** No API, service or migration endpoint updates or deletes `GradeHistory` rows; the only operation is `append` inside a score-changing transaction. |
| BR-9.3 | **[P]** Required content per row: scope (answer and/or attempt), previous values, new values, `source`, `reason` (mandatory for `TEACHER_OVERRIDE` and `APPEAL_ACCEPTED`), `actorUserId` (null for automatic grading), `appealId` when appeal-driven. |
| BR-9.4 | **[P]** The initial automatic grading writes one row with `source = AUTO_GRADING`, `previousScore = 0`, `newScore = computed`. |
| BR-9.5 | **[P]** The history is visible to the student (own attempt only) as a readable timeline; internal messages are excluded. |
| BR-9.6 | **[P]** ~~Ordering is by `createdAt` then `id`~~ **Phase 0.1 correction:** ordering is by `resultRevisionAfter`, then `createdAt`. `createdAt` alone can invert two rows written in the same millisecond and UUID ids are not monotonic, so a timeline could show the new score before the old one. Each row stores the `AttemptResult.revision` that resulted from it, which is monotonic per attempt because every grade mutation holds the attempt lock (`database_schema.md` § 2.18). |
| BR-9.7 | **[P]** Re-grading with a new engine version (`source = REGRADE`) is future work; the ledger already supports it. |
| BR-9.8 | **[C]** The ledger records the *causal* previous values, not values re-read at display time: an override after an appeal shows `previousPoints` = the appeal-revised value, so the chain is auditable end to end. |

---

## 10. Dashboard and statistics

| ID | Rule |
| --- | --- |
| BR-10.1 | **[P]** All dashboard numbers are computed by Express from owner-scoped queries, never by the client and never across teachers. |
| BR-10.2 | **[P]** "Total students" counts distinct `StudentProfile` with an `ACTIVE` enrollment in at least one active class of the teacher. |
| BR-10.3 | **[P]** Averages include only `GRADED` and published results unless a teacher-only filter says otherwise; `VOID` attempts are always excluded. |
| BR-10.4 | **[P]** Pending appeals count `status IN ('SUBMITTED','UNDER_REVIEW')`. |
| BR-10.5 | **[P]** Recent submissions are ordered by `submittedAt DESC`, limited (default 10), including student name, assessment title (from the version snapshot), score if graded, and publication state. |
| BR-10.6 | **[P]** A class with zero graded attempts shows "—" for average, never `0 %`. |
| BR-10.7 | **[P]** Percentages are rounded to 1 decimal for display, from the 2-decimal stored value (no re-derivation from rounded inputs). |

---

## 11. Lifecycle interactions (edge cases that must be decided now)

| Situation | Rule |
| --- | --- |
| Student is withdrawn mid-attempt | Attempt may be submitted (BR-2.5); no new attempt. |
| Class archived mid-attempt | Existing attempt submittable; no new starts (BR-1.6). |
| Assessment archived mid-attempt | Same as class archive (BR-4.14). |
| Version edited while attempts exist | Impossible by design (BR-4.10); a new version is created instead. |
| Teacher edits accepted answers after grading | Impossible for a published version; a new version does not affect graded attempts. |
| Result already published, teacher changes a grade | Allowed via audited override/appeal; revision bumps (BR-7.7). |
| Appeal filed, then teacher publishes nothing new | No effect; appeal window still runs from `publishedAt`. |
| Attempt expired but never graded (crash) | Sweeper grades it; a manual "finalize" admin action is available to the owning teacher. |
| Two teachers (future) | Every query is scoped by `teacherId`; no cross-teacher read path exists. |
| Student deleted (soft) | Login blocked by existing auth; academic rows remain; teacher keeps history. |

---

## 12. Open questions referenced by these rules

| ID | Question | Affects |
| --- | --- | --- |
| **O-6** | Appeal window default and whether it is per assessment or global | BR-8.3 |
| **O-9** | Question-score floor: `0` (chosen) vs allowing negative question scores | BR-6.4, § 6.4 |
| **O-10** | Manual override outside appeals | BR-6.9 |
| **O-11** | ~~"Close now" mutating `closeAt` on a published version vs always creating a new version~~ — **resolved 2026-11-29 by owner decision `P0-4`**: neither. Closure is stored in `Assessment.closedAt`; the published version is never mutated | BR-4.15 |
| **O-12** | ~~Re-appeal after rejection~~ — **closed 2026-12-06: a decision is final, no re-appeal and no toggle** | BR-8.4 |
| **O-3** | ~~Student identifier authority~~ — **closed by `DEC-4` (2026-11-02)**: backend-generated internal student number, no government identifier | BR-2.10…BR-2.13, BR-3.14 |
| **O-7** | Credential delivery for imported students | BR-3.22, BR-3.25 |
