# Phase 0.2.2 — Owner Decision Pack

**Project:** OFPPT Réseaux — assessment platform
**Date:** 2026-11-01
**Status:** `[OWNER DECISION REQUIRED]` — nothing in this document is approved, and no decision below has been taken.
**Scope:** documentation only. This pack contains no code change, no schema change, no migration and no test run. Phase 1 has not started.

---

## 0. How to read this document

### 0.1 What this pack is for

Phase 0.2 produced a decision-closure report. Phase 0.2.1 appended an addendum that disproved one of its central proposals (`StudentProfile.ownerTeacherId`) and corrected three supporting claims. Both documents state what is *undecided*; neither asks the owner for anything in a form the owner can answer.

This pack converts that material into **ten decisions the owner can sign or reject individually**, plus a plain-language status of the three Phase 1 blockers and one live security defect. It adds no new architecture. Where it disagrees with an earlier document, it says so explicitly and cites the line.

### 0.2 The three kinds of open item — do not confuse them

The earlier documents mix three categories that require different people to act. This pack separates them everywhere, and § 5 does so explicitly.

| Kind | Who acts | What it means | Example in this pack |
| --- | --- | --- | --- |
| **Decision** | The owner | Two or more defensible options; the documents do not choose; code cannot reveal intent | DEC-1…DEC-10 |
| **Bug** | Engineering | One correct behaviour is already defined by the documents (or by basic security); code is wrong or missing | F-4 (cross-user token disclosure) |
| **Evidence gap** | Engineering, then owner | The question is empirical (volume, cadence); no amount of discussion settles it | Autosave load under 30 clients |

A bug is never presented here as a decision, and a decision is never presented as a bug. Where the same topic contains both, they are split into separate rows with separate owners (for example A-2 is a decision about token lifetimes **plus** a bug in the deduplication code).

### 0.3 Labels

| Label | Meaning in this document |
| --- | --- |
| `[VERIFIED]` | Checked against the current file at the path and line cited. Reproducible by opening that file. |
| `[PROPOSED]` | A recommendation from this pack. Not approved, not binding, not implemented. |
| `[OWNER DECISION REQUIRED]` | Blocks work until the owner answers in writing. Silence is **not** approval. |
| `[UNVERIFIED]` | Believed but not checked, or empirical and unmeasured. Never used to justify a change on its own. |

### 0.4 How to approve

Each decision ends with an **approval statement**: one sentence, self-contained, that can be copied into a reply or signed as-is. Rules the owner should hold this pack to:

1. **One statement approves one decision.** Approving DEC-1 does not approve DEC-2, even though both concern the same table.
2. **An approval is not a licence to change the architecture documents.** Approving a decision authorises the *implementation* of that decision; the documents are then edited to match, in a later task, with the owner able to read the diff.
3. **Rejection is a valid answer** and is recorded as such. A rejected DEC-1 leaves the contradiction standing and Phase 1 blocked; it does not silently fall back to a default.
4. **Deferral is not approval.** If a decision is deferred, the row stays `OPEN` and the Phase 1 blocker stays in place.

### 0.5 What is already settled and is not asked again

`[VERIFIED]` These are constraints from the seven architecture documents. This pack does not reopen them, and no recommendation below contradicts them.

| Settled | Source |
| --- | --- |
| Class membership is expressed **only** by `Enrollment` | `database_relationships.md` § 3.4, § 5; `database_schema.md` § 2.4 |
| The academic domain adds **no** new relationship to the identity tables | `database_relationships.md` § 3.10 |
| Teacher ownership flows through `ClassGroup.teacherId` / `Assessment.teacherId` | `database_relationships.md` § 3.10 |
| A `TEACHER` role exists, with no platform-administration capability, and `ADMIN` gains no academic capability | `software_requirements.md` § 1, NFR-21 |
| Refresh during an attempt is non-rotating (`access_only`) and an attempt survives token expiry | NFR-22 |
| One optional `studentNumber`, unique when present, no format assumption | `database_schema.md` § 2.3; `software_requirements.md` O-3 (line 364) |
| No institutional hierarchy in the MVP | `software_requirements.md` § 1 |

---

## 1. Sources and what was verified

### 1.1 Documents read in full for this pack

`phase_0_2_decision_closure.md` (all 1 090 lines, including Addendum A), `software_requirements.md`, `system_architecture.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`, `phase_0_1_review.md`, `task.md`.

### 1.2 Implementation inspected (read-only)

| File | Why |
| --- | --- |
| `backend/prisma/schema.prisma` | Whether any academic model or forbidden column exists (23 models; none academic) |
| `backend/prisma/migrations/` (10 migrations, `20260607055531_starter` … `20260927120000_aa3_hash_recovery_tokens`) | Whether a migration ever created a student column |
| `backend/src/core/middlewares/auth.middleware.js` | `req.user` shape, role and permission resolution, `authorize`/`requirePermission` semantics |
| `backend/src/modules/auth/services/auth.service.js` | Six session-expiry sites; `refreshAccessOnly` |
| `backend/src/modules/auth/controllers/auth.controller.js` | Cookie setters; login response shape; WebAuthn overrides |
| `backend/src/modules/auth/services/admin.service.js` | Role-assignment guards |
| `frontend/data-access/auth/dal.js` | Refresh deduplication (F-4) |
| `frontend/lib/session.js` | Cookie lifetimes; `decrypt` mapping (F-4) |
| `frontend/proxy.js`, `frontend/app/api/**` | Whether a refreshed token is ever persisted |

### 1.3 What was executed

`[VERIFIED]` Nothing was built, installed, migrated or tested for this pack. All findings come from reading files and from `grep`/`sed` extraction of exact lines. No Prisma command was run. No database was contacted. This matters because several claims below are about code paths that no test covers today; they are verified by inspection, not by execution, and are labelled as such.

---

## 2. Erratum first: the "forbidden column in migration 1" claim

This inconsistency had to be resolved before any decision could be written, because the two statements imply different amounts of work.

### 2.1 The two statements

`[VERIFIED]` Both are in `phase_0_2_decision_closure.md`:

| Line | Text | What it implies |
| --- | --- | --- |
| 1 051 (S-1) | "`student_profiles` with `studentNumber` + `studentNumberNormalized`, global unique, **no** `ownerTeacherId`, **no** `massarCode`" | Migration 1 will be created without the columns |
| 1 076 | "migration 1 still contains a column the architecture forbids" | A column already exists somewhere and must be removed |

Read literally, the second sentence says the repository is contaminated today. It is not.

### 2.2 Search performed

`[VERIFIED]` The names `ownerTeacherId`, `massarCode`, `studentNumber`, `studentNumberNormalized`, `StudentProfile` and `Enrollment` were searched across the schema, every migration, `backend/src` and `frontend`.

| Location searched | Result |
| --- | --- |
| `backend/prisma/schema.prisma` | **Absent.** The file defines 23 models (`User`, `Profile`, `UserDevice`, `Account`, `RefreshToken`, `BlacklistedToken`, `PasswordResetToken`, `VerificationToken`, `MfaRecoveryCode`, `Authenticator`, `PushSubscription`, `UserRole`, `Permission`, `RolePermission`, `AuditLog`, `ActivityLog`, `Webhook`, `WebhookLog`, `ApiKey`, `Subscription`, `TeamInvitation`, `Notification`, `SecurityBlacklist`). No academic model of any kind. |
| `backend/prisma/migrations/**` (10 directories, all `migration.sql`) | **Absent.** No student, class, enrollment or teacher-ownership column was ever created. |
| `backend/src/**` | **Absent.** No academic module exists. |
| `frontend/**` | **Absent.** No academic route or data access exists. |
| `docs/**` | **Present, and only here.** `phase_0_2_decision_closure.md` lines 468, 476, 478, 486, 504, 506, 516, 519, 521, 524, 611, 640, and the quotation of those lines inside Addendum A (738, 742). |

### 2.3 Resolution

`[VERIFIED]` The column is **an architecture proposal only**. It appears in exactly one place: the schema sketch in `phase_0_2_decision_closure.md` § 5 (lines 516-524) and its companion items (line 476 and line 640 P-5). It describes what migration 1 *would have contained* if the report's proposal had been followed.

Line 1 076 therefore uses "migration 1" to mean **the proposed migration 1 of § 5**, not an existing migration. The sentence is imprecise, and in a decision document that imprecision is itself a defect: it tells the owner there is something to undo when there is only something not to write.

**Erratum E-1 `[PROPOSED]`.** Line 1 076 should read:

> A-1, A-2 and A-4 unsigned; F-4 unfixed; the report's § 5 schema sketch (lines 516-524) still specifies a column the architecture forbids, although no such column exists in `schema.prisma` or in any migration.

### 2.4 Effect on the verdict

`[VERIFIED]` None. The verdict stays **BLOCKED / NO-GO**, for a different and smaller reason than line 1 076 implies:

- There is nothing to *remove*: no academic model exists anywhere in the codebase, so migration 1 starts from a clean schema.
- There is still something to *decide*: A-4 must state uniqueness scope and institution assumptions, because those choices are baked into the index that migration 1 creates and changing them later is a migration on live data.
- The contradiction in § 5 is a **documentation** defect, not a code defect. It does not block migration 1's construction; the owner's signature does.

`[UNVERIFIED]` Whether earlier versions of `schema.prisma` (before the committed history in this workspace) contained these columns. The committed migration chain contains no trace, and the repository root is not a git repository, so pre-history cannot be inspected. Nothing in the current tree depends on this.

---

## 3. The ten decisions

Order: DEC-1…DEC-4 gate **migration 1** (student identity). DEC-5…DEC-10 gate **Phase 1 code** (roles, sessions, security, imports). Every decision stands alone.

---

### DEC-1 — Is `StudentProfile.ownerTeacherId` adopted or withdrawn?

**Question `[OWNER DECISION REQUIRED]`.** Does the student profile carry a `ownerTeacherId` column (plus `@@unique([ownerTeacherId, studentNumberNormalized])`) as proposed in `phase_0_2_decision_closure.md` § 5, or is that proposal withdrawn in favour of the documented model where access is derived from `Enrollment`?

**Constraints `[VERIFIED]`.**

| Source | Exact wording |
| --- | --- |
| `database_relationships.md` § 3.10 | "The academic domain adds **no** new relationship to the identity tables." … "a teacher owns academic rows through `ClassGroup.teacherId` / `Assessment.teacherId` (the existing ownership chain)" |
| `database_relationships.md` § 5 | `StudentProfile.class` — "Explicitly forbidden: membership must be `Enrollment`." |
| `database_relationships.md` § 3.4 | "No `StudentProfile.classId`. No `User.classId`." |
| `database_schema.md` § 2.4 (line 135) | "Enrollment is the sole authority for \"is this student in this class\" — no `classId` column exists on `StudentProfile` or `User`." |
| `database_schema.md` § 2.3 (line 100, 110) | `userId … **UQ** (1:1 identity)`; `@@unique([userId])` |

**Evidence `[VERIFIED]`.**

1. The proposal exists only as text: `phase_0_2_decision_closure.md` line 476 (justification), 516 and 524 (sketch), 640 (P-5 acceptance step). No schema model, no migration, no code contains it (§ 2.2 above).
2. **It cannot achieve its stated purpose.** The sketch gives `StudentProfile.userId` a unique constraint (already true today: `database_schema.md` § 2.3, line 110). A second teacher therefore cannot create a second profile row for the same `User`, so the composite unique index never has two rows to differentiate. Per-teacher scoping is unreachable for any student who already has a profile.
3. It creates an authority link from an academic table to `users`, which is the category § 3.10 excludes; and it models "which teacher's roster this student belongs to" as a profile property, which is the pattern § 5 excludes one level down for classes.
4. `[VERIFIED]` Adopting it would require amending § 3.4, § 3.10, § 5 and `database_schema.md` § 2.3-§ 2.4 — i.e. changing the identity/access model, not adding a column.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **A-α** Keep `ownerTeacherId` (the § 5 proposal) | Profile is teacher-owned; uniqueness scoped per teacher | Would allow identical numbers in two teachers' rosters | Contradicts three documented rules (§ 3.4, § 3.10, § 5); unreachable under `userId @unique`; adds undefined transfer and offboarding workflows (who may reassign a profile? what happens to enrollments and past results?); every read path needs an extra ownership check |
| **A-β** Institution-owned profile (`organizationId`) | Profile belongs to an institution | Correct long-term model for multi-institution | Requires `Organization` + `OrganizationMember` now, which `software_requirements.md` § 1 excludes and § 10 defers; premature for one-institution MVP |
| **A-γ** Shared profile, access via `Enrollment` (documented model) | One profile per `User`; teacher reaches students only through classes they own; numbers institution-wide | Needs no new column; matches three documents verbatim; teacher hand-off is an ordinary enrollment, already modelled | Two teachers cannot each keep an independent numbering scheme — resolved by DEC-2/DEC-3 |
| **A-δ** A-γ but with a teacher-scoped number in a separate table | Numbers live in a per-teacher table, profile stays shared | Keeps isolation without touching the profile | New table for a cosmetic need; import matching becomes two-step; no requirement asks for it |

**Consequences.**

| Area | Effect |
| --- | --- |
| Database schema | A-γ: `student_profiles` keeps `userId` (UQ) and `studentNumber` only. No teacher FK. |
| Migration 1 | One table, one index. A-α would add a NOT NULL FK to `users` — every later teacher transfer becomes a data migration. |
| Authorization | A-γ: authority = `ClassGroup.teacherId` + `Assessment.teacherId` (D-4 guards). A-α: every student read must additionally compare `ownerTeacherId`, and a co-teacher cannot see a shared class's students without a second exception. |
| Security | A-γ has one authority source, so no path can disagree. A-α creates two authorities (`Enrollment` for the class, `ownerTeacherId` for the roster) that can contradict — the exact failure § 3.4 prevents. |
| UX | Under A-γ, a teacher who takes over a class sees its students immediately after enrollment changes; no transfer screen is required. Under A-α, an owner-less or stale `ownerTeacherId` yields a student the class teacher cannot open (404). |
| Roadmap | A-γ: no new work item. A-α: adds a transfer workflow and a backfill, in Phase 2 at the earliest. |

**Recommendation `[PROPOSED]`.** **A-γ, and withdraw `ownerTeacherId` entirely** (not "defer the column to Phase 2" — deferring it would leave the contradiction open and invite its return). Rationale: it violates § 3.10/§ 3.4/§ 5, and even if those rules were amended it is unreachable under `userId @unique`, so the owner would be amending three documents to buy nothing.

**Approval statement — copy verbatim.**

> I approve DEC-1. `StudentProfile.ownerTeacherId` is not adopted. The proposal in `phase_0_2_decision_closure.md` § 5 (lines 476, 516, 524, 640) is withdrawn. Student access is derived from `Enrollment`, and teacher authority from `ClassGroup.teacherId` and `Assessment.teacherId`.

**Does not approve:** uniqueness scope (DEC-2), institution assumptions (DEC-3), national identifier (DEC-4), or any change to the architecture documents.

---

### DEC-2 — What is the uniqueness scope of `studentNumber`?

**Question `[OWNER DECISION REQUIRED]`.** Is `studentNumber` unique across the whole deployment (U-1), unique per academic year (U-2), or unique per owning teacher (U-3)?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `database_schema.md` § 2.3 (line 106, 110) | `studentNumber String?` — "unique when present (O-3: Massar/CNE/internal — no format assumed)"; `UQ: @@unique([studentNumber])` |
| `software_requirements.md` O-3 (line 364) | "Optional `studentNumber` (unique when present), no format assumption." |
| `api_contracts.md` § 3 | PATCH must keep the value "unique when non-null". |
| `database_schema.md` § 2.2 | `ClassGroup.academicYearId` is **nullable** |
| `software_requirements.md` § 10 (line 379) | Multi-institution is a future extension: "`ClassGroup.teacherId` → later `Organization` … + `OrganizationMember`" |
| `business_rules.md` BR-3.14 (line 92) | `studentNumber` is optional |

**Evidence `[VERIFIED]`.**

1. Today the schema is globally unique on the raw value, with no normalisation. Two inputs `"12345678"` and `" 12345678 "` are different strings, so the constraint can be bypassed by whitespace while still refusing a legitimate duplicate.
2. Prisma cannot express a case-insensitive unique constraint without a `citext` extension that no document adopts, hence a normalised column rather than a functional index.
3. **U-2 is not implementable as a key today:** `academicYearId` is nullable on `ClassGroup` (§ 2.2), and a `student_profiles` row has no year of its own — a student persists across years, so the year would have to be denormalised onto the profile, where it becomes wrong the following September.
4. **U-3 is unreachable** for the reason DEC-1 documents: one profile per `User`, so there is never a second row to scope.
5. `[VERIFIED]` Import matching depends on this choice: BR-3.16 matches a row to an existing student by email, and the identifier is the second signal. Under global uniqueness a number identifies exactly one person forever; under a scoped scheme the same number can mean two people.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **U-1** Global unique on `studentNumberNormalized` | One number = one student, deployment-wide | Matches the current document; simplest import rule; makes "never reassign" enforceable by the database | Breaks the day a second institution joins, or if two schools genuinely reuse numbers — requires a data migration at that point |
| **U-2** Unique per academic year | `(academicYearId, number)` | Would tolerate reuse across years | `academicYearId` is nullable and belongs to `ClassGroup`, not the student; same person over three years would need three rows or a mutable year; more complex than the problem |
| **U-3** Unique per teacher | `(ownerTeacherId, number)` | Would tolerate two numbering schemes | Requires DEC-1's rejected column; unreachable under `userId @unique`; import cannot resolve a number without knowing the teacher first |

**Consequences (U-1).**

| Area | Effect |
| --- | --- |
| Schema | Add `studentNumberNormalized String?` with `@@unique`, keep `studentNumber String?` for display. Two nullable columns, one index. |
| Migration 1 | Two columns, no data to backfill (greenfield). |
| Import | A number match is globally decisive → `IDENTIFIER_CONFLICT` is a real, reportable state (DEC-10). |
| Security | Prevents attaching one person's history to another by number reuse. |
| UX | A teacher who mistypes an existing number is told so at entry, not at report time. |
| Roadmap | If multi-institution ever happens, this becomes one migration plus a reconciliation report — accepted cost, stated in DEC-3. |

**Recommendation `[PROPOSED]`.** **U-1**, with normalisation (trim, collapse internal whitespace, uppercase) and `studentNumber` stored raw for display. It is what the documents already say, it is the only option implementable without additional columns, and the multi-institution cost is a known, one-time migration rather than a permanent modelling error.

**Approval statement — copy verbatim.**

> I approve DEC-2. `studentNumber` is unique across the deployment on its normalised form (`studentNumberNormalized`), and the raw value is stored for display. Numbers are institution-wide and are never reassigned from one student to another.

**Does not approve:** the institution assumption (DEC-3) — although DEC-2 is only coherent if DEC-3 is also approved. If the owner approves DEC-2 and rejects DEC-3, this pack must be revisited before migration 1.

---

### DEC-3 — Is one deployment one institution?

**Question `[OWNER DECISION REQUIRED]`.** Does the owner confirm that, for the MVP and the foreseeable life of this deployment, one installation serves exactly one institution — so that student numbers, classes and teachers are all institution-wide — and that multi-institution is explicitly out of scope?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `software_requirements.md` § 1 | "There is no institutional hierarchy (Filière → Niveau → Groupe) in the MVP. Classes are independent groups." |
| `software_requirements.md` § 10 (line 379) | Multi-teacher / multi-institution is listed under future extensions via `Organization` + `OrganizationMember`. |
| `system_architecture.md` § D-1 / `tenant.middleware.js` | A tenant extension point exists in the starter but is not used by any academic concept. |

**Evidence `[VERIFIED]`.**

1. No academic document defines an institution entity, an owner of an institution, or a screen that would create one. `Organization` appears only as a future extension.
2. Every proposed uniqueness rule (DEC-2) and every import rule (DEC-10) silently assumes institution-wide numbering.
3. `[VERIFIED]` `tenant.middleware.js` exists in the starter and resolves nothing today; nothing in the academic design reads it. A multi-institution MVP would therefore require wiring it, which no phase plan contains.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **One institution, stated** | Document the assumption; keep the schema simple | No new table, no new permission, matches § 1 and § 10; keeps migration 1 to one table | A second institution means a migration and a data reconciliation; the assumption can be forgotten unless written down |
| **Add `Organization` now** | Institution table + membership + scoping | Future-proof | Contradicts § 1's "no institutional hierarchy in the MVP"; adds a permission dimension to every route; delays Phase 1 for a requirement nobody asked for |
| **Leave implicit** (status quo) | Neither state nor implement | No work today | The schema silently encodes one answer while the roadmap implies another; this is precisely the contradiction that produced DEC-1 |

**Consequences.**

| Area | Effect |
| --- | --- |
| Documentation | One sentence in `database_schema.md` § 2.3 and `software_requirements.md` § 10: one deployment = one institution; multi-institution is a post-MVP migration. |
| Migration | None. |
| Roadmap | Multi-institution becomes an explicit post-MVP item with a stated migration cost, instead of an unstated implication. |
| UX | No change. |
| Operations | Deployment guidance notes that one installation = one institution, and that a second institution needs a separate deployment, not a new tenant. |

**Recommendation `[PROPOSED]`.** Confirm **one institution per deployment**, stated explicitly, with separate deployments for separate institutions. It preserves every existing rule, requires no work, and makes the future migration a known quantity.

**Approval statement — copy verbatim.**

> I approve DEC-3. One deployment serves one institution. Student numbers, classes and teachers are institution-wide, and multi-institution support is explicitly post-MVP, to be delivered via `Organization` with a planned data migration.

**Does not approve:** a national identifier (DEC-4), or any tenant wiring now.

---

### DEC-4 — Is a national identifier (`massarCode` / CNE) collected in the MVP?

**Question `[OWNER DECISION REQUIRED]`.** Does the MVP store a national student identifier in a dedicated column, reuse `studentNumber` to hold whatever identifier the institution uses, or collect none?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `software_requirements.md` O-3 (line 364) | "Optional `studentNumber` (unique when present), no format assumption." |
| `database_schema.md` § 2.3 (line 106) | "unique when present (O-3: Massar/CNE/internal — no format assumed)" — i.e. the column is deliberately identifier-agnostic |
| `business_rules.md` BR-3.14 (line 92) | Required fields for creation: `firstName`, `lastName`, `email`. No identifier required. |
| `database_relationships.md` § 3.11 | Erasure is deferred to an out-of-scope anonymisation job — no documented erasure path today |

**Evidence `[VERIFIED]`.**

1. A Massar/CNE value is a **national identifier**: it is personal data tied to a state registry. The documents contain no legal basis, retention period, erasure procedure or access restriction for it. `database_relationships.md` § 3.11 pushes anonymisation out of scope, so a subject-access or erasure request involving a national identifier has no implementation path.
2. Nothing in the flow needs it. Creation requires name and email (BR-3.14); import matches on email first (BR-3.16); `studentNumber` is explicitly permitted to *be* the Massar code if the institution uses it that way (O-3's "Massar/CNE/internal").
3. `[VERIFIED]` The report's § 5 proposed a separate `massarCode String? @unique` column (line 468, 519) while its own P-5 step (line 640) accepted a migration containing it. Addendum A withdrew it (S-1, line 1 051). No schema or migration contains it (§ 2.2).
4. Collecting an identifier that is not required, without a retention rule, is a liability that grows with every import file — and import files are exactly where such columns appear.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **X-1** No separate column; `studentNumber` holds whatever the institution uses | One identifier field, institution-defined | Matches O-3 verbatim; no new personal-data category; no format validation to maintain | Cannot distinguish "Massar number" from "internal number" in data; if a report ever needs the national one specifically, it is not labelled |
| **X-2** Separate nullable `massarCode`, globally unique when present | Explicit national identifier | Cleaner reporting; explicit consent scope | Needs a legal basis, retention and erasure policy that do not exist; adds a second unique namespace to import matching; increases breach impact |
| **X-3** Separate `massarCode`, collected only when already present in the file | Optional capture | Minimal teacher effort | Same legal exposure as X-2 with less control; the retention question is unchanged |

**Consequences (X-1).**

| Area | Effect |
| --- | --- |
| Schema | No `massarCode`. `studentNumber` + normalised column only. |
| Migration 1 | One column fewer; no ambiguous second unique index. |
| Import | One identifier signal, so DEC-10's conflict rules stay tractable. |
| Security / privacy | No national identifier stored, so no new retention or erasure obligation is created by this MVP. |
| UX | Teachers enter one number, as they do today in spreadsheets. |
| Roadmap | If a national identifier is later mandated, it is an additive nullable column with its own legal review — not a Phase 1 prerequisite. |

**Recommendation `[PROPOSED]`.** **X-1.** `studentNumber` is the only external identifier in the MVP. A dedicated national-identifier column is a data-protection decision that no document supports, and it is not needed by any requirement.

**Approval statement — copy verbatim.**

> I approve DEC-4. The MVP stores no dedicated national-identifier column. `studentNumber` is the only external student identifier, and it may hold a Massar/CNE value if the institution uses it as its registration number.

**Does not approve:** any change to the import conflict rules (DEC-10), or any retention policy (none is proposed).

---

### DEC-5 — Who may grant or revoke `TEACHER` on another account?

**Question `[OWNER DECISION REQUIRED]`.** May an `ADMIN` grant or revoke the `TEACHER` role on **another** user's account, or is that reserved to `SUPERADMIN`?

> **Scope note.** The addendum's DEC-5 bundled this with "nobody may change their own role". Those are separate: self-assignment is a **bug** under an existing rule (see § 5, B-2), not a policy choice. This pack splits them, and DEC-5 asks only the question the documents genuinely leave open.

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `software_requirements.md` § 1 | Teacher: "**No platform-administration capability.**" Institution administrator (`ADMIN`): "**No academic data access.**" |
| `software_requirements.md` NFR-21 (line 199) | "No teacher-accessible route may read or mutate platform users, roles, invitations, API keys, webhooks or audit logs. `ADMIN` gains no academic capability." |
| `software_requirements.md` AC-31 (line 295) | "an `ADMIN` token receives `403` from every academic router" |
| `backend/src/modules/auth/services/admin.service.js` (148-190) | Role changes are guarded so only `SUPERADMIN` may touch `SUPERADMIN` accounts; no rule mentions `TEACHER`. |

**Evidence `[VERIFIED]`.**

1. `[VERIFIED]` `User.roleId` is single-valued in `schema.prisma` (`User` model, `roleId` FK → `user_roles.id`). One person therefore cannot hold `ADMIN` and `TEACHER` simultaneously.
2. `[VERIFIED]` Role resolution is DB-driven per request (`auth.middleware.js` loads `user.userRole` and its permissions into `req.user`), and `authorize(...)` is a strict allowlist while `requirePermission` bypasses for `ADMIN`/`SUPERADMIN`. A `TEACHER` row therefore works with no code change; an `ADMIN` cannot pass `authorize('TEACHER')`.
3. `[VERIFIED]` `admin.service.js:148-190` currently permits an `ADMIN` to assign any non-`SUPERADMIN` role to any non-`SUPERADMIN` account — including `TEACHER`, and including its own account (B-2).
4. `[VERIFIED]` No test suite covers role assignment (`backend/src/__tests__` has none; `frontend/__tests__` holds one component test).
5. `[OWNER DECISION REQUIRED]` The documents never state who is allowed to *create* a teacher account. The bootstrap case is also unaddressed: `seed.js` refuses to run in production (documented in `phase_0_2` as F-15), so the first teacher must be promoted through the admin API.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **R-1** `SUPERADMIN` only | `ADMIN` sees 403 on `TEACHER` grants/revocations | Mirrors the existing `SUPERADMIN`-only guard; keeps the institution administrator strictly non-academic; one auditable path | Every teacher onboarding needs the platform operator — a real operational cost in a school with 40 teachers |
| **R-2** `ADMIN` may grant/revoke `TEACHER`, never on self | Institution administrator manages its own staff | Operationally sane; no platform operator in the loop | An `ADMIN` can create a teacher account and then read academic data through it (an indirect route around NFR-21) unless the created account is audited and its credentials are not visible to the `ADMIN` |
| **R-3** Status quo | No restriction | No work | Contradicts NFR-21 in spirit; leaves the escalation path undocumented and untested; a decision by inaction |

**Consequences.**

| Area | Effect |
| --- | --- |
| Authorization | R-1: one guard clause. R-2: same guard plus an audit requirement and a rule that `ADMIN` never learns the new account's credentials. |
| Security | R-1 has the smaller attack surface: teacher creation is a privileged, rare, auditable act. R-2 accepts a documented indirect path to academic data. |
| UX / operations | R-1 adds an operator step per teacher. R-2 removes it. Both need a documented promotion runbook either way. |
| Roadmap | Either way: one code change in `admin.service.js` (E-6) + eight tests, in Phase 1 — because a `TEACHER` role that cannot be created in production is not shippable. |

**Recommendation `[PROPOSED]`.** **R-1** (`SUPERADMIN` only) for the MVP, with a written runbook. Teacher creation is rare, and NFR-21's intent — the institution administrator never reaches academic data — is only enforceable if that administrator cannot mint an academic identity.

**Approval statement — copy verbatim.**

> I approve DEC-5. Only `SUPERADMIN` may grant or revoke the `TEACHER` role on any account. An `ADMIN` attempting it receives 403, and the teacher-onboarding runbook is documented.

**Does not approve:** self-assignment (fixed as a bug, B-2), the `TEACHER` permission list (A-1, § 5), or any change to `ADMIN`'s own permissions.
---

### DEC-6 — What are the session and token lifetimes (T1–T5)?

**Question `[OWNER DECISION REQUIRED]`.** Are the durations T1 = 10 min (access token), T2 = 12 h (session, absolute), T3 = 180 min (exam cap), T4 = 60 min (login lead), T5 = 30 s (submit grace) approved as deployment defaults, and is NFR-23's "8 h" corrected to match?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `software_requirements.md` NFR-22 (line 200) | "An attempt must survive access-token expiry, refresh, network loss and re-authentication… Server-side refresh during an attempt is non-rotating (`access_only`)." |
| `software_requirements.md` NFR-23 (line 201) | "`TOKEN_REFRESH_TTL` must exceed the longest exam plus login lead time (default deployment value 8 h)" |
| `system_architecture.md` § 5.3 (line 278) | "A server-side refresh cannot persist cookies, so the browser keeps its expired `accessToken` cookie and refreshes again on the next request. Correct, but it adds a refresh hop to every exam request — budget for it in autosave latency." |
| `backend/.../auth.service.js` (446, 659, 897, 1 237, 1 521, 1 731) | Six sites compute expiry as `rememberMe ? 30 d : 2 h` |
| `backend/.../auth.controller.js` (21-31, 73-81) | Cookie `maxAge` hardcoded 2 h / 30 d; the **access** cookie receives the **refresh** lifetime |
| `frontend/lib/session.js` (32-45) | Frontend cookies hardcoded 2 h / 15 min |

**Evidence `[VERIFIED]`.**

1. **T2 = 2 h today is too short for a 180-minute exam plus a 60-minute login lead:** 4 h is the bare arithmetic minimum, and the documented 8 h already exceeds today's implementation by 4×, so the document and the code disagree before any new value is chosen.
2. **The 2 h value is not one value; it is nine.** Six database-expiry sites, three cookie setters (backend, `frontend/lib/session.js`, `proxy.js`), plus the PASETO lifetime. Changing one leaves a session that expires at a different moment depending on which path refreshes it.
3. `[VERIFIED]` `refreshAccessOnly` rejects on the DB clock (`auth.service.js:985`), so raising `TOKEN_REFRESH_TTL` alone changes nothing while the stored `expiresAt` is 2 h. This is why A-2 could not be closed by configuration.
4. `[VERIFIED]` `refreshAccessOnly` reuses the same `sessionId` (line 1 018), so increasing T1 does not fragment a session.
5. `[VERIFIED]` The login response returns `user`, `accessToken`, `refreshToken`, `rememberMe` and **no expiry** (`auth.controller.js:83-91`), so a frontend cannot know T2 without an additive field. `[UNVERIFIED]` whether any client currently depends on the 2 h figure — none does, because no client reads an expiry at all.
6. `[VERIFIED — derived]` With T1 = 10 min and token persistence (DEC-9), refreshes fall from ~180 to ~9 per 90-minute exam; without persistence, T1 has no effect because every autosave refreshes independently.

**Alternatives for T2.**

| Value | Covers 180 min exam + 60 min lead? | Margin | Assessment |
| --- | --- | --- | --- |
| 2 h (today) | No | −2 h | Broken: an exam starting 60 min after login cannot finish |
| 4 h | Exactly | 0 min | Correct on paper, no tolerance for a late start or a slow invigilation |
| 8 h (NFR-23) | Yes | 4 h | Acceptable; a full school day of exposure for one token |
| **12 h (recommended)** | Yes | 8 h | Covers login at 08:00 to a 15:30 exam end with margin; still absolute (non-sliding), so it does not extend on use |

**Alternatives for T1.**

| Value | Refreshes per 90-min exam (with DEC-9) | Replay window if a token leaks |
| --- | --- | --- |
| 5 min | ~18 | 5 min |
| **10 min (recommended)** | ~9 | 10 min |
| 15 min (`frontend/lib/session.js` today) | ~6 | 15 min |

**Consequences.**

| Area | Effect |
| --- | --- |
| Configuration | One value per layer (`TOKEN_ACCESS_TTL`, `TOKEN_REFRESH_TTL`), documented with the T3 + T4 minimum, in `.env.example` and the deployment guide. |
| Code | Applies at nine sites (DEC-7). No schema change. |
| Security | Longer T2 widens the window for a stolen refresh token; mitigated because the token is `httpOnly`, revocation is checked in the DB, and expiry is absolute rather than sliding. Shorter T1 narrows the replay window for access tokens at the cost of more refreshes. |
| UX | No visible change for a student who logs in an hour before an exam; a 2 h session currently logs them out mid-exam, which is the defect being fixed. |
| Documentation | NFR-23's "8 h" must be corrected to the approved value, or the config and the requirement will disagree again. |
| Roadmap | Item 1.9 ("no code change") is falsified — see DEC-7. |

**Recommendation `[PROPOSED]`.** Approve **T1 = 10 min, T2 = 12 h absolute, T3 = 180 min, T4 = 60 min, T5 = 30 s**, and correct NFR-23 to 12 h. T2 is safe only because it is absolute and the refresh token is revocable; T1 = 10 min is justified because role, permissions and revocation are re-read from the database on every request, so T1 widens only the replay window and never the authority window.

**Approval statement — copy verbatim.**

> I approve DEC-6. T1 (access token) = 10 minutes, T2 (session, absolute and non-sliding) = 12 hours, T3 (exam cap) = 180 minutes, T4 (login lead) = 60 minutes, T5 (submit grace) = 30 seconds. NFR-23 is corrected from 8 h to 12 h.

**Does not approve:** the code changes required to apply these values (DEC-7), or token persistence (DEC-9).

---

### DEC-7 — Are the A-2 code changes authorised, against the roadmap's "no change" constraint?

**Question `[OWNER DECISION REQUIRED]`.** Are five additive edits to authentication code authorised in Phase 1 (E-1…E-5), given that `implementation_roadmap.md` § 0.1 constraint 1 and item 1.9 both state that authentication code and session logic are not modified?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `implementation_roadmap.md` item 1.9 (line 60) | "`TOKEN_REFRESH_TTL` documented in the deployment env example with the exam-sizing guidance (value set by the operator per A-2; **no code change**)." |
| `implementation_roadmap.md` § 0.1 constraint 1 | Authentication/CSRF/session/refresh logic is out of scope — with one exception, the two routing branches in item 1.8. |
| `phase_0_2_decision_closure.md` line 37 | "A-2 must be re-scoped from \"config only\" to \"config plus four additive code edits\", which the roadmap currently forbids and which therefore needs explicit owner authorization." |
| `system_architecture.md` § 5.3 | States the persistence limitation plainly; it does not authorise changing it |

**Evidence `[VERIFIED]`.**

1. Configuration-only is disproved by the code: six DB expiry sites and three cookie setters are literals (`auth.service.js` 446/659/897/1 237/1 521/1 731; `auth.controller.js:21-31`; `frontend/lib/session.js:32-45`; `proxy.js` ~169). Item 1.9 as written cannot deliver A-2.
2. The changes are **additive and bounded**: read one config value instead of a literal (E-1, E-2, E-3), persist a refreshed token in the handlers that already exist (E-5), and fix a deduplication key (E-4, which is DEC-8).
3. `[VERIFIED]` The backend sets the access cookie with the refresh token's lifetime (`auth.controller.js:73-82`), so E-1 also removes an existing inconsistency rather than introducing a new behaviour.
4. `[VERIFIED]` WebAuthn challenge cookies override `maxAge` to 5 minutes after spreading the shared options (`auth.controller.js:553-593`); a naive shared helper would break them. This is a constraint on the implementation, not on the decision.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **Y-1** Authorise E-1…E-3, E-5 (DEC-6/9 values and persistence) | Bounded edits, listed files only | Makes the approved lifetimes real; removes the 2 h exam failure | Widens the diff into auth files; needs the cookie-assertion tests |
| **Y-2** Configuration only (status quo) | Change env values | No code diff | Does not work: literals ignore config; an exam still dies at 2 h. Would leave the project claiming a fix it does not have |
| **Y-3** Defer A-2 entirely to Phase 5 | Do nothing now | Keeps Phase 1 strictly academic | Phase 1 sessions cannot survive a 180-minute exam; the constraint is discovered during exam testing, at the worst moment |

**Consequences.**

| Area | Effect |
| --- | --- |
| Code | Five edits in five files: `auth.controller.js`, `auth.service.js` + config, `frontend/lib/session.js` + `frontend/actions/auth.js` (+ `proxy.js`), `frontend/data-access/auth/dal.js`, and the route handlers. |
| Security | No change to CSRF, PASETO, hashing or rotation logic. The refresh path stays `access_only` and non-rotating. |
| Regression risk | Cookie attributes must match exactly between proxy and route handlers, or two cookies will disagree; the WebAuthn 5-minute override must survive. Covered by the tests listed in `phase_0_2` A8.2 (E-1…E-5). |
| Roadmap | Item 1.9 is rewritten as "config + bounded code edits"; § 0.1 constraint 1 is narrowed to "no changes to CSRF, PASETO or rotation logic". |
| Documentation | NFR-23 value corrected; `system_architecture.md` § 5.3's "cannot persist cookies" becomes "persists in route handlers; server-component renders still cannot". |

**Recommendation `[PROPOSED]`.** **Y-1.** Authorise the bounded edits. The alternative is a documented fix that does not work, and the roadmap sentence "no code change" is already false against the current implementation.

**Approval statement — copy verbatim.**

> I approve DEC-7. The A-2 remedy is authorised as a documented exception to roadmap § 0.1: edits E-1, E-2, E-3 and E-5, limited to the listed files, with no change to CSRF, PASETO, hashing or refresh-rotation logic.

**Does not approve:** T1–T5 values (DEC-6), the F-4 fix (DEC-8), or the limiter design (A-3).

---

### DEC-8 — Is F-4 fixed in Phase 1 or deferred to Phase 5?

**Question `[OWNER DECISION REQUIRED]`.** Is the F-4 cross-user token-disclosure defect fixed in Phase 1 — before any academic route renders data behind `getUser()` — or carried to Phase 5 as the roadmap currently implies?

> **Nature of the item.** The fix itself is a **bug fix**, not a policy choice: no document permits one user's token to reach another user's request. What remains a decision is **sequencing**, because moving it into Phase 1 changes that phase's scope. The technical detail is in § 4.

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `phase_0_2_decision_closure.md` § 8 (A-2 row) | F-4 was assigned to Phase 5 |
| `software_requirements.md` NFR-22 (line 200) | Saved answers are never lost; re-login resumes the same attempt |
| `software_requirements.md` NFR-21 (line 199) | Least privilege: a teacher's routes may not read another user's data |

**Evidence `[VERIFIED]`.**

1. `dal.js:90` calls `dedupeRefresh(accessDecoded.id, …)`, and `accessDecoded` never has `id` — the payload carries `userId` (`auth.middleware.js:106-114`). The map key is therefore `String(undefined)` for every caller.
2. `inFlightRefresh` is module-scoped (`dal.js:15`), so that single key is shared across all users and sessions.
3. The first caller's refresh result resolves for every waiter, and `getUser()` then loads **that** user's profile (`session.js:107` also maps `userId: decoded.id`, which is `undefined`).
4. Trigger: two concurrent proactive refreshes inside the 15-second window — ordinary when a class logs in together and expires together.
5. `[VERIFIED]` Phase 1 is the first phase that renders academic data behind `getUser()`. Leaving the defect open means the first phase that shows student records is also the phase that can show the wrong student's records.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **Z-1** Fix in Phase 1, first commit | Key on `sessionId`; no dedupe without it; fix the `userId` mapping; add the seven tests | Removes the defect before any academic UI exists; cheap now | Adds ~1 file + 1 test file to Phase 1 |
| **Z-2** Defer to Phase 5 (status quo) | Leave as is | Phase 1 stays minimal | Every phase between 1 and 5 runs with a live cross-user disclosure; fixing later means re-verifying every route built on top |
| **Z-3** Disable deduplication now, fix properly later | Remove the optimisation | Removes the cross-user path immediately | Increases refresh traffic per request; does not fix `session.js:107`, so `userId` stays `undefined` and downstream code inherits the wrong value |

**Consequences.**

| Area | Effect |
| --- | --- |
| Code | `frontend/data-access/auth/dal.js` (key + no-dedupe fallback + timeout), `frontend/lib/session.js` (`userId` mapping). No backend change required for the correctness fix. |
| Security | Closes a High-severity confidentiality and integrity defect (wrong-user data rendered; mutations executed as the first user). |
| UX | A student sees their own data. No visible feature change. |
| Roadmap | F-4 moves from Phase 5 to Phase 1 as a prerequisite, listed before the first academic route. |

**Recommendation `[PROPOSED]`.** **Z-1.** It is a bug with a small, well-understood fix; deferring it means knowingly shipping the defect into the phase that first displays student records.

**Approval statement — copy verbatim.**

> I approve DEC-8. F-4 is fixed in Phase 1, before any academic route renders user data, using the `sessionId`-keyed design; it is removed from Phase 5.

**Does not approve:** token persistence (DEC-9) or the limiter design (A-3).

---

### DEC-9 — Must a refreshed access token be persisted from route handlers?

**Question `[OWNER DECISION REQUIRED]`.** Do the `verifySession` route handlers persist the refreshed access token in their response, so that T1 actually reduces exam-path refresh volume, or is the current per-request refresh accepted?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `system_architecture.md` § 5.3 (line 278) | "A server-side refresh cannot persist cookies, so the browser keeps its expired `accessToken` cookie and refreshes again on the next request. Correct, but it adds a refresh hop to every exam request — budget for it in autosave latency." |
| `software_requirements.md` NFR-23 (line 201) | "the aggregate request rate of one classroom behind a single NAT must stay below the global limiter… documented, measured before release, and never assumed" |
| `software_requirements.md` AC-33 (line 297) | "Autosave issued with an expired access token completes successfully after exactly one server-side refresh, and creates no new refresh-token row" |

**Evidence `[VERIFIED]`.**

1. `[VERIFIED]` `frontend/proxy.js` excludes `/api` from its matcher, and the five existing route handlers (`app/api/auth/csrf`, `auth/session-check`, `notifications/*`) never set `accessToken`. A refresh performed inside a route handler is therefore discarded, and the cookie stays expired.
2. `[VERIFIED — derived]` Consequence: after expiry, **every** autosave performs one `/auth/refresh` plus its business call. 30 students × 2 saves/min × 2 requests = **120 req/min ≈ 1 800 per 15-minute window** against a global budget of 2 000, before page loads. At a 10-second cadence it is ≈ 5 400 and the class receives `429`.
3. `[VERIFIED — derived]` With persistence and T1 = 10 min, refreshes fall to ≈ 9 per student per 90-minute exam (270 per class), roughly halving the window to ≈ 900 and restoring margin.
4. `[VERIFIED]` AC-33 is satisfied either way (exactly one refresh per autosave), which is why the defect was invisible to the acceptance criteria: they check that refresh *happens*, not that its result is *retained*.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **P-1** Persist in route handlers | Handler sets the same `accessToken` cookie the proxy sets, on the response | Makes T1 effective; halves exam-path load; keeps autosave a plain route handler | Cookie attributes must match the proxy exactly; two writers to one cookie need one helper |
| **P-2** Move autosave behind the proxy (server action) | Let the proxy persist | No new writer | `proxy.js` deliberately excludes `/api`; server actions are a poor fit for a 30-second autosave loop and complicate the CSRF story |
| **P-3** Accept per-request refresh and raise the limiter | Leave code alone, loosen limits | No code change | Weakens abuse protection globally to accommodate a defect; NFR-23 forbids assuming the rate is safe without measuring |

**Consequences.**

| Area | Effect |
| --- | --- |
| Code | A shared cookie helper used by the proxy and by each handler; applied to the existing handlers and to the two added in Phase 1. |
| Configuration | None beyond DEC-6's values. |
| Security | The cookie keeps `httpOnly`, `sameSite` and `secure` as today; no token is exposed to JavaScript. |
| Performance | Halves exam-path request volume in the modelled scenario; `[UNVERIFIED]` until a 30-client run measures it. |
| Roadmap | Becomes a Phase 1 item; the "90 → 10 refreshes" claim in `phase_0_2` § 4.5 is corrected to depend on it. |

**Recommendation `[PROPOSED]`.** **P-1**, with a single helper so proxy and handlers cannot drift, and with a measurement before the limiter is tuned (A-3).

**Approval statement — copy verbatim.**

> I approve DEC-9. Refreshed access tokens are persisted from `verifySession` route handlers, using the same cookie attributes as the proxy, so that T1 reduces exam-path refresh volume.

**Does not approve:** limiter thresholds (A-3) or the T1–T5 values (DEC-6).

---

### DEC-10 — Does an email match with a disagreeing name or identifier import automatically?

**Question `[OWNER DECISION REQUIRED]`.** When an imported row matches an existing account by email but its name or student number disagrees, does the row enroll automatically (BR-3.17's default), or is it held for manual review?

**Constraints `[VERIFIED]`.**

| Source | Wording |
| --- | --- |
| `business_rules.md` BR-3.14 (line 92) | Required: `firstName`, `lastName`, `email`; `studentNumber` optional |
| `business_rules.md` BR-3.16 (line 94) | Order: `IN_FILE` → `EXISTING_STUDENT` (matching `User.email` with a `StudentProfile`) → `ALREADY_ENROLLED` *(superseded 2026-11-06 — an email match is a conflict, not a duplicate kind; see the note below)* |
| `business_rules.md` BR-3.17 (line 95) | "`EXISTING_STUDENT` → `ENROLL_EXISTING`" by default *(superseded 2026-11-06 for email matches — `SKIP` only; see the note below)* |
| `business_rules.md` BR-3.18 / 3.18a (lines 96-97) | Privileged emails: hard stop. `CREATE` illegal when the email exists as any `User` |
| `business_rules.md` BR-3.22 (line 106) | `ENROLL_EXISTING` → "`Enrollment` only, never a password or role change" |
| `database_schema.md` § 2.3 | `User.email` is `@unique`; `StudentProfile` does not duplicate email |

> **Superseded in part — 2026-11-06** (`phase_0_2_3_owner_decisions.md` § 21). The two rows quoting BR-3.16 and BR-3.17 describe the pre-decision behaviour and are preserved as the record of what this pack examined. Since the owner decisions of 2026-11-06: an email match is a **blocking conflict**, never an `EXISTING_STUDENT` classification and never an `ENROLL_EXISTING` resolution — `SKIP` is its only legal resolution, uniformly for every role and status; `EXISTING_STUDENT` survives only through the non-email number lookup of BR-3.14. Option **G-1** remains the adopted one, but its email branch is now a refusal rather than a conflict gate.

**Evidence `[VERIFIED]`.**

1. `User.email` is unique, so **two siblings cannot both have accounts with the same address**, and BR-3.18a blocks creating the second. A family-shared address therefore collapses two people into one account.
2. BR-3.16 matches on email first and BR-3.17 enrolls by default. A row for a sibling carrying the shared address is therefore enrolled into the **first** sibling's profile, with no name check anywhere in the rules.
3. An identifier match has the mirror problem: a mistyped number that happens to belong to another student attaches the row to that student's profile.
4. `[VERIFIED]` Nothing in BR-3.16-BR-3.22 compares names, or compares the row's number with the matched profile's number. Both checks are absent, not merely mis-ordered.
5. Neither outcome is recoverable by the teacher after confirmation: `ImportRow` records the outcome, but an enrollment into the wrong profile looks like a successful import.

**Alternatives.**

| Option | What it means | Advantages | Disadvantages |
| --- | --- | --- | --- |
| **G-1** Conflict gates (six-step table, `phase_0_2` A6.3) | Email + name consistency + identifier consistency must all agree, else the row is reported `IDENTITY_CONFLICT` / `IDENTIFIER_CONFLICT` | Prevents silent merges; keeps BR-3.16's order; every decision is auditable | More manual review rows on real, messy files |
| **G-2** Status quo (email-first, auto-enroll) | BR-3.16/3.17 as written | No new rule; fewest prompts | Silently enrolls a second person into the first person's profile — the worst failure mode in the whole import flow |
| **G-3** Never auto-enroll an existing student | All `EXISTING_STUDENT` rows go to manual review | Maximum safety | Turns a 30-row import into 30 manual decisions even when the data is clean |

**Consequences.**

| Area | Effect |
| --- | --- |
| Rules | BR-3.16 gains a conflict gate; BR-3.17's default applies only when the gate passes. |
| Import (Phase 2) | New conflict codes surfaced in the preview and the confirmation summary (BR-3.18's pattern). |
| Security / integrity | Prevents one student's grades and appeals from being attached to another person. |
| UX | Some rows need a decision; the teacher is told exactly why, per row. |
| Data | A sibling with no distinct email **cannot** be added as a student under the current rules — a product limitation the owner must acknowledge rather than a bug to work around. |

**Recommendation `[PROPOSED]`.** **G-1.** Silently merging two people is unrecoverable and affects grades; a manual review row is recoverable in seconds. G-3 over-corrects and makes the feature tedious for clean data.

**Approval statement — copy verbatim.**

> I approve DEC-10. An email match whose name or student number disagrees with the existing profile is not merged; the row is reported as a conflict and resolved manually. I acknowledge that a sibling without a distinct email address cannot be added as a student under the current rules.

**Does not approve:** the identifier scheme itself (DEC-2/DEC-4) or any change to BR-3.18's privileged hard stop. *(Superseded in part 2026-11-06: the owner later amended that hard stop's marker and reporting in `phase_0_2_3_owner_decisions.md` § 20.2, and extended the email rule to all existing accounts in § 21 — recorded there as separate, later decisions, not as part of this approval.)*
---

## 4. Critical security issue F-4

This section exists separately because F-4 is **not a decision**. It is a defect in shipped code, it is exploitable by ordinary timing, and it must not be traded against any of the ten decisions above.

### 4.1 Reported root cause

`[VERIFIED]` Four facts combine:

| # | Fact | Evidence |
| --- | --- | --- |
| 1 | The session payload carries `userId`, not `id` | `backend/src/core/middlewares/auth.middleware.js` 106-114 (`req.user = { userId: user.id, …, sessionId: decoded.sessionId }`) |
| 2 | `decrypt()` maps `userId: decoded.id`, which is `undefined` | `frontend/lib/session.js:107` |
| 3 | The refresh map is keyed on `accessDecoded.id`, also `undefined` | `frontend/data-access/auth/dal.js:90` (`dedupeRefresh(accessDecoded.id, …)`) |
| 4 | The map is module-scoped, so one key serves the whole process | `frontend/data-access/auth/dal.js:15` (`const inFlightRefresh = new Map()`) |

`[VERIFIED]` The key is therefore the literal string `"undefined"` for every user and every session. `dedupeRefresh` stores the first caller's promise under it, and every concurrent caller receives **that** promise's result.

**Aggravating factors `[VERIFIED]`.**

- Deduplication is applied only in the proactive branch (`dal.js`, Case 3). Cases 1 and 2 refresh with no coordination at all.
- `refreshAccessOnly` itself calls `decrypt`, producing an extra `/auth/session-status` request per refresh.
- There is no test for any of this; `frontend/__tests__` contains one component test (`ModeToggle.test.jsx`).

### 4.2 Affected code paths

| Path | Uses the leaked token? | How |
| --- | --- | --- |
| Server component render via `verifySession()` | Yes | `getUser()` runs with whatever `accessToken` the session object holds |
| Route handler `/api/*` (autosave, notifications, session-check) | Yes | No proxy in front (`proxy.js` matcher excludes `/api`), so the handler refreshes and reads directly |
| Server action via the proxy | Yes | Proxy refreshes through the same `dal.js` path |
| Client-side fetch that receives the token | Yes | The token is placed in the session object returned to the caller; whether it reaches client JavaScript depends on the call site, which is why the confidential-data path must be treated as exposed |
| Direct browser → Express | Not applicable | No such path exists in the current app |

### 4.3 Potential cross-user impact

`[VERIFIED — derived]` When the defect triggers:

1. **Confidentiality.** The waiter's request executes as the first user. A student's dashboard renders another student's name, class, and (once they exist) grades and attempts. A teacher's route may render a student's view or vice versa if the two refreshes belong to different roles.
2. **Integrity.** Any mutation issued from that request — an autosave, an answer save, an appeal submission — is written **as the first user**. Answers can land in the wrong attempt; an appeal can be filed on someone else's result. This is worse than disclosure because it corrupts records that are then graded.
3. **Attribution.** Audit and activity logs record the first user's identity for the waiter's action, so a post-incident review would attribute an action to the wrong person.
4. **Trigger probability.** Two proactive refreshes within the same 15-second window, from a process serving a class that logs in together and expires together. This is the normal exam-morning pattern, not an edge case.

`[UNVERIFIED]` Whether it has already occurred in a deployed instance. There is no logging of the dedupe path, and the starter has no production traffic in this workspace, so absence of evidence is expected and is not evidence of absence.

**Severity: High.** Confidentiality and integrity, ordinary trigger, no user action required beyond using the app.

### 4.4 Proposed `sessionId`-based correction

`[PROPOSED]`

| Change | Detail |
| --- | --- |
| Key | `dedupeRefresh(accessDecoded.sessionId, fn)`. `sessionId` is present in the payload, is per session, and is stable across `access_only` refreshes (`auth.service.js:1 018` reuses it) |
| Why not `userId` | Two sessions of one user (two tabs after re-login, or a shared device) would share a promise; the identifier must distinguish sessions, not people |
| Why not a refresh-token fingerprint | Would require hashing a secret on every call and would change on rotation |
| Missing key | If `sessionId` is absent, **do not dedupe** — call `fn()` directly. Never fall back to a constant |
| Lifecycle | Delete the entry in `finally` (already done), never cache a rejection, and add a bounded timeout so a hung refresh cannot pin the entry |
| Mapping | Fix `session.js:107` to `userId: decoded.userId` |
| Backend (optional) | Have `refreshAccessOnly` return `userId` and `sessionId` so the caller never re-derives them |
| Optional extension | Dedupe Cases 1-2 with the same key — a volume optimisation, not part of the correctness fix |

### 4.5 Required regression tests

`[PROPOSED]` Seven tests, frontend Vitest, no framework beyond `vi.fn`:

1. Two concurrent calls with **different** `sessionId` → two fetches, each caller receives its own token.
2. Two concurrent calls with the **same** `sessionId` → one fetch, both callers receive the same token.
3. A payload with no `sessionId` → two calls, two fetches (no dedupe).
4. A rejected refresh is not cached; the next call retries.
5. `decrypt` maps `userId` correctly and `verifySession` exposes it.
6. Case 3 with `result.success === false` does not return a stale token as success.
7. A refresh whose `/auth/session-status` follow-up fails does not leak the previous user's identity.

Test 1 is the one that would have caught the defect: it fails today, on the shared `"undefined"` key.

### 4.6 Can this be fixed in isolation?

`[VERIFIED]` **Yes.** The fix touches only `frontend/data-access/auth/dal.js` and `frontend/lib/session.js`, plus a new test file. It requires:

- no schema change, no migration, no academic model;
- no decision from DEC-1…DEC-10 (it does not depend on uniqueness scope, institution assumptions, identifiers, lifetimes or role policy);
- no change to the backend, since `sessionId` is already in the payload.

Two honest qualifications:

1. **It does not unblock Phase 1.** A-1, A-2 and A-4 still require the owner's signatures. Fixing F-4 removes one blocker; it does not create permission to start.
2. **It must be a standalone commit with its own tests**, not bundled into a feature branch. If it ships mixed with other changes, the "was the token ever crossed?" question becomes unanswerable.

`[PROPOSED]` Sequence: fix F-4 → prove test 1 fails before and passes after → only then begin Phase 1 work.

---

## 5. A-1, A-2 and A-4 — owner-facing summary

Each blocker mixes three kinds of item. They are separated here so that a bug is not approved as a policy and a policy is not fixed as a bug.

### 5.1 A-1 — `TEACHER` role and authorization boundaries

**What is already decided `[VERIFIED]`.**

- A dedicated `TEACHER` role exists, with no platform-administration capability (`software_requirements.md` § 1, NFR-21).
- The role carries **15 academic permissions** and the 2 existing account permissions `profile:read` / `profile:write` — 17 granted in total (`phase_0_2` § 3.3, lines 145-165). The earlier phrase "17 academic permissions" is a count error; the academic set is 15.
- `ADMIN` receives 403 from every academic router (AC-31, line 295); this already holds because `authorize(...)` is a strict allowlist.
- Role resolution is DB-driven per request, so adding the role needs no middleware change.

**Decisions requiring the owner `[OWNER DECISION REQUIRED]`.** Nine sub-questions, `A-1-a` … `A-1-i` (`phase_0_2` § 3.8 plus § 7, line 590). The earlier "eight" counted only the § 3.8 table. In brief:

| ID | Question | Recommended |
| --- | --- | --- |
| A-1-a | May `SUPERADMIN` ever access academic data (break-glass)? | No; promote temporarily and audited |
| A-1-b | Who grants `TEACHER`? | See DEC-5 (this is the same question at policy level) |
| A-1-c | Do `enrollments:read` / `enrollments:write` exist as permissions? | Yes — the permission list omits them, so `requirePermission('enrollments:write')` would always fail |
| A-1-d | Is `publish-results` gated on `assessments:write` or `grading:write`? | `assessments:write` (it changes visibility, not score) |
| A-1-e | May a teacher read audit logs for own classes? | No |
| A-1-f | Is the `USER`/`TEACHER` residual on `/api/webhooks` acceptable? | Accept for MVP, documented |
| A-1-g | May one person hold both `ADMIN` and `TEACHER`? | No — `User.roleId` is single-valued; record as a limitation |
| A-1-h | How is the first teacher bootstrapped in production? | Idempotent seed + runbook |
| A-1-i | Must `/teacher/security` exist before `getRoleSecurityUrl` points at it (F-32 redirect loop)? | Yes — the page ships in the Phase 1 shell |

`[VERIFIED]` **Why the count is nine and not eight.** `phase_0_2` § 3.8 tabulates `A-1-a`…`A-1-h` (line 282 is its last row), and `A-1-i` appears only in the § 7 code-edit list (line 590). Both line 620's "eight sub-decisions" and A-1's own "A-1-a…A-1-i" were counting a real set — from different tables. The nine items above are the union, and each still needs its own answer.

**Bugs — engineering, not owner decisions `[VERIFIED]`.**

| ID | Defect | Evidence | Why it is a bug, not a decision |
| --- | --- | --- | --- |
| **B-2** | `ADMIN` can assign `TEACHER` to its own account, gaining academic access | `admin.service.js:148-190` has no `TEACHER` guard and no self-guard; `User.roleId` is single-valued | NFR-21 already states "`ADMIN` gains no academic capability"; the code permits exactly that, so the rule exists and is violated |
| **B-3** | The permission table gates `publish-results` and `appeals/decide` on `grading:write` in `api_contracts.md` § 1.1, while the permission list describes `assessments:write` / `appeals:write` | `api_contracts.md` matrix rows for `/api/results*`, `/api/appeals*` | Two documents disagree about one name; someone must choose one spelling before routes exist. No security difference today because `TEACHER` holds all three |
| **B-4** | The teacher verbs on `/api/attempts*` (override, void, finalize) appear in the teacher column of the matrix while the report treats attempts as student-only | `api_contracts.md` § 1.1 | Both can be true (teacher routes exist; student routes are self-scoped). The matrix must say so explicitly, or Phase 1 will implement one and test the other |

**Evidence gaps.** None for A-1; every question above is answerable from the documents once the owner chooses.

### 5.2 A-2 — authentication and session lifecycle

**Decisions `[OWNER DECISION REQUIRED]`.** DEC-6 (durations), DEC-7 (authorising the code edits), DEC-9 (token persistence). All three are independent.

**Bugs — engineering `[VERIFIED]`.**

| ID | Defect | Evidence | Effect |
| --- | --- | --- | --- |
| **B-1** | F-4 cross-user token disclosure | § 4 above | High; see § 4 |
| **B-5** | The backend sets the **access** cookie with the **refresh** lifetime | `auth.controller.js:73-81` | The access cookie outlives the token it carries; a stale cookie is sent and rejected, producing an avoidable refresh |
| **B-6** | `loginWithOAuth(…, rememberMe = true)` has a default that would mint a 30-day session, though every current caller passes an explicit boolean | `auth.service.js:659` | Dead today, a trap tomorrow: one new caller creates a 30-day session silently |
| **B-7** | `refreshAccessOnly` calls `decrypt`, causing an extra `/auth/session-status` request per refresh | `auth.service.js` refresh path | Doubles the cost of every exam refresh; contributes to the limiter pressure described in DEC-9 |
| **B-8** | NFR-23 says "default deployment value 8 h"; the code hardcodes 2 h; roadmap item 1.9 says "no code change" | `software_requirements.md` line 201; `implementation_roadmap.md` line 60 | Documentation and reality disagree on all three points; corrected by DEC-6/DEC-7 |

**Evidence gaps — require measurement, not opinion.**

| ID | Question | How to settle it |
| --- | --- | --- |
| **M-1** | What is the real exam-path request volume for 30 students behind one NAT? | A measured 30-client run at the intended autosave cadence, before any limiter change |
| **M-2** | At what cadence will autosave actually run? | Product decision measurable in a pilot; 30 s and 10 s differ by 3× in load |

`[UNVERIFIED]` Both M-1 and M-2 are unmeasured. The 1 800/2 000 figure in DEC-9 is derived arithmetic, and it is labelled as such everywhere it appears.

### 5.3 A-4 — student identity

**Decisions `[OWNER DECISION REQUIRED]`.** DEC-1 (withdraw `ownerTeacherId`), DEC-2 (uniqueness scope), DEC-3 (one institution), DEC-4 (national identifier). DEC-10 governs the import behaviour that consumes those identifiers, but it lands in Phase 2.

**Bugs.** None. `[VERIFIED]` There is no academic code, so nothing can be wrong yet. This is the cleanest blocker in the set: it is pure decision.

**Documentation defects `[VERIFIED]`.**

| ID | Defect | Evidence |
| --- | --- | --- |
| **D-1** | § 5 proposes a column that contradicts § 3.4/§ 3.10/§ 5 of `database_relationships.md` and § 2.4 of `database_schema.md` | `phase_0_2_decision_closure.md` 476, 516, 524; the contradiction is analysed in Addendum A § A2 |
| **D-2** | The verdict line says migration 1 "still contains a column the architecture forbids" although no such column exists anywhere | `phase_0_2_decision_closure.md:1 076`; resolved in § 2 and erratum E-1 above |

**Product limitation the owner must acknowledge `[VERIFIED]`.** Because `User.email` is unique and BR-3.18a blocks creating a second account with an existing address, **a sibling without a distinct email cannot be added as a student**. Placeholder emails are not an acceptable workaround (they create unreachable accounts and a second identity space). This is stated in DEC-10's approval statement.

---

## 6. Final decision table

One row per item. "Blocks first migration" refers to the **first academic migration**, which does not exist yet (§ 2).

| ID | Decision or issue | Current status | Recommended action | Owner approval required? | Blocks Phase 1? | Blocks first migration? |
| --- | --- | --- | --- | --- | --- | --- |
| **DEC-1** | Adopt or withdraw `StudentProfile.ownerTeacherId` | `OPEN` — proposal contradicts three rules and is unreachable under `userId @unique` | Withdraw it; adopt the shared-profile model (A-γ) | **Yes** | **Yes** | **Yes** (decides whether the column exists) |
| **DEC-2** | Uniqueness scope of `studentNumber` | `OPEN` — schema says global, report proposed per-teacher | Global unique on the normalised value (U-1) | **Yes** | No | **Yes** (index definition) |
| **DEC-3** | One deployment = one institution? | `OPEN` — assumed everywhere, stated nowhere | Confirm and document the assumption | **Yes** | No | **Yes** (coherence with DEC-2) |
| **DEC-4** | National identifier (`massarCode`/CNE) in the MVP? | `OPEN` — proposed in report § 5, withdrawn in Addendum A | No dedicated column; `studentNumber` only | **Yes** | No | **Yes** (column set) |
| **DEC-5** | Who may grant/revoke `TEACHER` on another account | `OPEN` — code lets any `ADMIN` do it | `SUPERADMIN` only (R-1) | **Yes** | **Yes** | No |
| **DEC-6** | T1–T5 lifetimes | `OPEN` — NFR-23 says 8 h, code does 2 h | T1 10 min, T2 12 h, T3 180 min, T4 60 min, T5 30 s | **Yes** | **Yes** | No |
| **DEC-7** | Authorise A-2 code edits despite the "no code change" constraint | `OPEN` — roadmap forbids, code requires | Authorise E-1…E-3, E-5 (bounded) | **Yes** | **Yes** | No |
| **DEC-8** | F-4 fixed in Phase 1 or deferred to Phase 5 | `OPEN` — currently Phase 5 | Fix in Phase 1, before any academic route | **Yes** | **Yes** | No |
| **DEC-9** | Persist refreshed token from route handlers | `OPEN` — never persisted today | Persist via one shared cookie helper | **Yes** | **Yes** (exam path) | No |
| **DEC-10** | Import: merge on email when name/identifier disagrees? | `OPEN` — BR-3.17 auto-enrolls | Add conflict gates; report the row instead of merging | **Yes** | No | No (Phase 2) |
| **A-1** | `TEACHER` role, permissions, assignment policy | `MIXED` — role/permissions decided; 9 sub-questions open; B-2/B-3/B-4 open | Sign A-1-a…A-1-i (DEC-5 covers the "who"); fix B-2 and the two matrix defects | **Yes** | **Yes** | No |
| **A-2** | Session lifecycle | `MIXED` — decisions DEC-6/7/9; bugs B-1/B-5/B-6/B-7; measurements M-1/M-2 | Approve DEC-6/7/9; fix the bugs; measure before tuning the limiter | **Yes** (for the three DECs) | **Yes** | No |
| **A-4** | Student identity | `MIXED` — four decisions, no code, two documentation defects (D-1/D-2) | Approve DEC-1…DEC-4; erratum E-1 | **Yes** | **Yes** | **Yes** |
| **F-4** | Cross-user access-token disclosure | `BUG — OPEN`, High severity, unscheduled impact | Fix before Phase 1 work begins; seven regression tests; standalone commit | No (bug fix is mandated by NFR-21/NFR-22) | **Yes** | No |

`[PROPOSED]` Reading of the table: **four** items (DEC-1…DEC-4) decide the shape of migration 1; **five** (DEC-5…DEC-9) decide Phase 1 behaviour; DEC-10 is deferred to Phase 2 by design. F-4 and B-2 are the only pure bugs, and both are fixed by engineering as soon as they are scheduled.

---

## 7. Compliance with the Phase 0.2.2 constraints

| Constraint | Status |
| --- | --- |
| No code modifications | `[VERIFIED]` No file under `backend/` or `frontend/` was written. `git -C backend status --short` is empty; frontend modifications present in the working tree predate this task. |
| No schema modifications | `[VERIFIED]` `backend/prisma/schema.prisma` was read only. |
| No migrations | `[VERIFIED]` No migration directory was created or altered; no Prisma command was run. |
| No test execution | `[VERIFIED]` No test runner was invoked. |
| No dependency changes | `[VERIFIED]` No package manager ran; no lockfile changed. |
| No changes to the seven architecture documents | `[VERIFIED]` All seven retain their pre-task modification times; only this new file was created. |
| No owner decision marked approved | `[VERIFIED]` Every decision above is labelled `[OWNER DECISION REQUIRED]` and every recommendation is labelled `[PROPOSED]`. |
| Phase 1 not started | `[VERIFIED]` No Phase 1 file, route, model or seed was created. |
| No proposed column described as implemented | `[VERIFIED]` § 2 resolves this explicitly: `ownerTeacherId` and `massarCode` appear only in report prose (lines 468-524, 640) and are absent from the schema, all ten migrations and all code. |

### 7.1 Verification performed for this pack

- Every quoted sentence was extracted from its file with `sed`/`grep` at the cited line, not recalled from a summary.
- The absence claims in § 2 were produced by searching the schema, every migration, `backend/src` and `frontend` for the six identifiers and reporting the per-location result.
- The model count in `schema.prisma` was enumerated (23 models), so "no academic model exists" is a counted statement.
- The F-4 code facts were re-read at the exact lines cited in § 4.1 (`dal.js:15`, `dal.js:90`, `session.js:107`, `auth.middleware.js:106-114`).
- No build, test, lint, Prisma or database command was run, because this phase produces a decision document and changes no executable file.

### 7.2 Known limitation of this pack

`[UNVERIFIED]` Real exam-path volume (M-1) and real autosave cadence (M-2). The volume arithmetic in DEC-9 is derived, not measured, and is labelled as derived. Any limiter change must wait for that measurement; the decision to persist tokens does not.

---

## 8. Exactly what the owner must decide before the project can proceed

**Sign or reject these ten statements (each independently):**

1. **DEC-1** — withdraw `StudentProfile.ownerTeacherId`; adopt the shared-profile model.
2. **DEC-2** — `studentNumber` globally unique on its normalised form; never reassigned.
3. **DEC-3** — one deployment serves one institution; multi-institution is post-MVP.
4. **DEC-4** — no dedicated national-identifier column in the MVP.
5. **DEC-5** — only `SUPERADMIN` may grant or revoke `TEACHER`.
6. **DEC-6** — T1 10 min / T2 12 h absolute / T3 180 min / T4 60 min / T5 30 s, and NFR-23 corrected.
7. **DEC-7** — authorise the bounded A-2 code edits as an exception to the roadmap's "no code change" rule.
8. **DEC-8** — fix F-4 in Phase 1, not Phase 5.
9. **DEC-9** — persist refreshed access tokens from route handlers.
10. **DEC-10** — do not merge an email match whose name or identifier disagrees; report it instead. *(Extended 2026-11-06: no email match is merged at all — see `phase_0_2_3_owner_decisions.md` § 21.2.)*

**Answer these nine authorization sub-questions** (`A-1-a` … `A-1-i`, § 5.1), including `enrollments:*` permissions, `publish-results` gating, break-glass access, bootstrap and the `/teacher/security` page.

**Acknowledge these two consequences:**

- **L-1** — a sibling without a distinct email cannot be added as a student under the current rules (DEC-10).
- **L-2** — one person cannot hold `ADMIN` and `TEACHER` simultaneously while `User.roleId` is single-valued (A-1-g).

**Then, and only then, does Phase 1 become GO**, with this first-commit order fixed by the decisions above:

1. Fix F-4 with its seven regression tests (DEC-8) — standalone commit, no feature work mixed in.
2. Apply DEC-6's values at all nine sites and persist tokens (DEC-7, DEC-9), with cookie assertions.
3. Fix B-2 (self-assignment) and the two matrix defects (B-3, B-4), then seed the `TEACHER` role per A-1-c/A-1-h.
4. Create migration 1 with `student_profiles` exactly as DEC-1…DEC-4 specify.

Until every one of those ten statements is answered, the verdict from Phase 0.2.1 stands unchanged: **Phase 1 is BLOCKED (NO-GO).**
