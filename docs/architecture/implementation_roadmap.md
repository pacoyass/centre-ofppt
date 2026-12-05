# Implementation Roadmap — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 deliverable, amended by Phase 0.1 and reconciled by Phase 0.2.4. **Phase 1 is `GO` — CLOSED FOR DELIVERY (2026-11-05).** `phase_0_2_3_owner_decisions.md` revision 0.2.3.1 § 8 recorded **NO-GO**; that record was **correct when issued** and is preserved as history, and it was **reversed on 2026-11-05** by the sequence of explicit owner decisions recorded in the § 8 addenda (authorisation of items 1.7 / migration 1 / `prisma generate`; scope closure for `O-11` and `A-1-h`; and `A-1-g` ratification). Three isolated remediation streams were authorised — F-4 (`DEC-8`), bounded A-2 (`DEC-7`, existing effective defaults only) and access-token persistence (`DEC-9`) — and none is implemented by this document. Current implementation status, the residual limitations and the remaining explicit owner decisions are separated explicitly at § 2 (line 54). **Criterion 5 remains `PARTIAL — OWNER-ACCEPTED`, `O-11` is not delivered, and the production bootstrap has not been executed.**

> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). `DEC-4` is **CLOSED**: the student number is backend-generated, globally unique and never a government identifier. `DEC-6` has **`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values**, but `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, the NFR-23 correction (`O-10`) and implementation (`O-11`) remain pending; `DEC-6` is still PARTIAL/OPEN. `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**UNDECIDED / BLOCKING**: no technical representation selected) are marked with their current status. No unresolved item is silently decided.

Estimates are engineering ranges for one full-stack developer familiar with the repository; they exclude review latency.

---

## 0. Guiding constraints

1. **[C]** No **unbounded** change to authentication code (`core/middlewares/auth.middleware.js`, `csrf.*`, `rate-limit.*`, `modules/auth/**`, `proxy.js`, `lib/session.js`, `lib/roles.js`). The only authorised exceptions are E-1/E-2/E-3/E-5 (`DEC-7`, existing effective defaults only), the isolated F-4 fix (`DEC-8`) and access-token persistence (`DEC-9`), each within § 6 of revision 0.2.3.3. `T2` = 12 h absolute and Remember Me = 30 d absolute are **approved as values only** and may not be applied; `T1` = 600 s (an approved value that is not applied), `T3`–`T5`, the approved `O-4`/`O-5`/`O-6` designs, the limiter, CSP, CSRF, PASETO, hashing and rotation remain unchanged until their decisions and `O-11` authorise a bounded change. No exception authorises Phase 1 as a whole.
2. **[C]** Additive integration only: new modules, new routers mounted in `index.js`, new schema models/migrations, new route groups in the frontend.
3. **[C]** Migrations are append-only; each phase ships its own migration.
4. **[P]** Every phase ends green on: backend tests, frontend tests, Biome, `next build`, and its own security checklist.
5. **[P]** No phase may merge with a failing security test (BOLA/ownership), even if the feature works.

---

## 1. Phase overview and dependency graph

```mermaid
flowchart TD
    P0[Phase 0<br/>Architecture docs] --> P1[Phase 1<br/>Foundations & schema]
    P1 --> P2[Phase 2<br/>Classes & enrollment]
    P2 --> P3[Phase 3<br/>Student import CSV/PDF]
    P2 --> P4[Phase 4<br/>Assessment authoring & versions]
    P4 --> P5[Phase 5<br/>Attempts + grading engine]
    P5 --> P6[Phase 6<br/>Results & dashboards]
    P5 --> P7[Phase 7<br/>Appeals & grade history]
    P3 --> P6
    P6 --> P8[Phase 8<br/>Hardening & release]
    P7 --> P8
```

Why this order:

- **P2 before P4**: an assessment cannot be assigned without classes; attempts need enrollment.
- **P5 before P6**: there is nothing to display before grading exists.
- **P5 before P7**: appeals require graded, published results.
- **P3 after P2**: import writes students *and* enrollments; both must exist.

Parallelizable: P3 and P4 (different modules, same schema conventions), and within P5 the grading engine (pure) can be built and tested before the HTTP layer.

---

## 2. Phase 1 — Foundations and schema (≈ 4–6 days)

> **Status — three separate facts, do not conflate** *(restructured 2026-11-04)*
>
> **1 · Historical decision (preserved; valid when made).** `phase_0_2_3_owner_decisions.md` revision 0.2.3.1 § 8 recorded **NO-GO for Phase 1 as defined**, and no later record reversed it until **2026-11-05**, when it was reversed by the sequence of explicit owner decisions recorded in the § 8 addenda (authorisation of items 1.7 / migration 1 / `prisma generate`; scope closure for `O-11` and `A-1-h`; and `A-1-g` ratification). It was the correct verdict on the evidence then available: the `A-1-g` one-account representation was unresolved, `A-1-i` did not exist, and migration 1 did not exist.
> **2 · Current implementation status (partly delivered).** The schema and its single initial migration (item 1.1), the `/api/classes` scaffold (item 1.2), the decimal helpers (item 1.4), the ownership middleware (item 1.5) and the data-access modules (item 1.6) are delivered; items 1.7 and 1.8 are present in the code. Item **1.3** is not delivered and was additionally **administratively closed on 2026-11-05** as **`CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`** — closed, **not** delivered, **not** authorised, and **not** technically accepted (`phase_0_2_3_owner_decisions.md` § 8 closure addendum). Items **1.2 and 1.9 are now delivered**: 1.2 as the full `/api/classes` implementation (Feature 1), and 1.9 as the `TOKEN_REFRESH_TTL` exam-sizing guidance in `backend/.env.example` (2026-11-05).
> **3 · Outstanding authorization and acceptance blockers.** Delivery is **not** authorisation. **AUTHORIZED — 2026-11-05:** the owner adopted the **existing** `TEACHER` routing branches in `frontend/lib/roles.js`, the **existing** `TEACHER` routing branch in `frontend/proxy.js`, the **existing** `/teacher` shell, and the **live browser verification** of prerequisite `A-1-i` (see item 1.8 below). **Phase 1 status: `GO` — CLOSED FOR DELIVERY (2026-11-05).** *(**2026-11-05 owner decisions, in sequence:** item **1.7**, **migration 1** and `prisma generate` **AUTHORIZED** and verified; **`A-1-g`** **OWNER-RATIFIED** as the `user_role_assignments` multi-role model (Option A); **`O-11`** moved **out of Phase 1** to an independent **Phase 1.x** and **not delivered**; **`A-1-h`** reclassified as a **pre-deploy / go-live** item whose production execution has **not** been performed; **criterion 5** accepted as `PARTIAL — OWNER-ACCEPTED` with every exclusion retained unchanged. All § 8 conditions are therefore satisfied or resolved by an explicit owner decision — see the 2026-11-05 addenda in `phase_0_2_3_owner_decisions.md` § 8.)* *(**Verified 2026-11-05:** the criteria requiring a **disposable PostgreSQL** — clean apply and idempotent re-run — **were run** and passed, on `topos_phase1_acceptance`; see the exit criteria in § 2.)* Acceptance is also incomplete: `A-1-i`'s live browser verification is only **partially evidenced** — the **2026-11-05 Phase 1.8 controlled live run** on the existing `ofppt-issam` development database produced the status **`PHASE 1.8 — PARTIALLY VERIFIED — NOT ACCEPTED`** (item 1.8 below; full record in `task.md`), because the `ADMIN` scenario was an owner-approved exclusion and the unknown/empty-role scenario was not testable without unauthorised token forging. **Authorisation is not acceptance: partial live verification does not make item 1.8 technically accepted.**
>
> The deliverables are retained as the design baseline for when the blockers in revision 0.2.3.1 § 8 close. **Item 1.3 is excepted:** it is closed owner-deferred (2026-11-05), so it is no longer a retained deliverable awaiting those blockers, and closing it changes none of them.

### Deliverables

| # | Item |
| --- | --- |
| 1.1 | `prisma/schema.prisma`: enums + `AcademicYear`, `ClassGroup`, `StudentProfile`, `Enrollment` + `User` back-relations. `student_profiles` carries the backend-generated `studentNumber` + unique `studentNumberNormalized` (`DEC-4`/`DEC-2`) and no `classId`/`ownerTeacherId`/national-identifier column. Migration **`20261104130342_academic_baseline`** (*name corrected 2026-11-04*: the repository ships a single initial baseline, generated with `prisma migrate diff --from-empty` and applied with `prisma migrate deploy` per `task.md`, which creates the whole schema — auth and academic — rather than a separate academic-domain migration; there is no `add_academic_assessment_domain` directory. Application is documented; an idempotent re-run on a disposable database is **not**). |
| 1.2 | Module scaffolding `backend/src/modules/academics/{routes,controllers,services,schemas}` with an empty mounted router `/api/classes` returning `501`-free `200` list (no data yet is acceptable only inside the phase branch). |
| 1.3 | `backend/src/core/config/index.js`: optional keys `IMPORT_*`, `ATTEMPT_SUBMIT_GRACE_SECONDS`, `APPEAL_WINDOW_DAYS` (**additive**, defaults preserved). **CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED (2026-11-05).** No key was added and no value was approved; the six `system_architecture.md` § 9 values remain **proposals**. Retained as a **design reference only**, not as an authorised or pending work item. |
| 1.4 | `backend/src/core/utils/serialize.js`: `toDecimal`, `roundHalfUp2`, `toDecimalString`, `toServerTimeIso` — **four** exports, verified against source (lines 48, 93, 113, 130). `toDecimal` is not internal: it is imported by `src/modules/academics/domain/grading.js:22` and `src/modules/academics/services/grading.service.js:14`, and `src/__tests__/serialize.test.js` pins the exact export set. Pure functions + tests. |
| 1.5 | `backend/src/modules/academics/middlewares/ownership.middleware.js`: `requireTeacherOwnsClass`, `loadOwnedClass`. |
| 1.6 | Frontend `app/teacher/layout.jsx` + `app/student/layout.jsx` shells (AppShell, nav placeholders), `data-access/api-client.js`, `data-access/dto/decimal.js`. |
| 1.7 | **Role seeding (data only, no DDL) — IMPLEMENTED 2026-11-02.** `npm run seed:roles` (A-1-h, `a1h_role_seed_bootstrap.md`) creates the `TEACHER` role plus its 12 owner-approved academic permissions (`classes:*`, `students:*`, `enrollments:*`, `assessments:*`, `grading:*`, `appeals:*` — `A-1-c`) and their grants, leaving `ADMIN` and `USER` grants untouched; `SUPERADMIN` picks the 12 new keys up through its existing `ALL` rule. `publish-results` → `assessments:write` (`A-1-d`) and appeal decisions → `appeals:write` (B-3) are recorded in `ACADEMIC_OPERATION_PERMISSIONS`. Deferred: `imports:*`, `dashboard:read`, `profile:*` on `TEACHER`. The seed is create-only, idempotent and creates no users or credentials; only the boot-time assertion remains unauthorised. Promoting an account remains `backend/scripts/assign-role.js` (`A-1-g`). |
| 1.8 | **Two additive frontend routing edits:** `frontend/lib/roles.js` gains `TEACHER` in `ROLES` plus `getPostLoginUrl`/`getRoleSecurityUrl` branches; `frontend/proxy.js` gains one `TEACHER → /teacher` branch in the existing authenticated-on-auth-route redirect. Nothing else in either file changes. **Authorisation status: AUTHORIZED — 2026-11-05.** The owner adopted the **existing** `TEACHER` routing branches in `frontend/lib/roles.js`, the **existing** `TEACHER` routing branch in `frontend/proxy.js`, the **existing** `/teacher` shell, and the **live browser verification** of prerequisite `A-1-i`. The dependency is satisfied and both edits are present in `frontend/lib/roles.js` and `frontend/proxy.js`. *(Historical — accurate when recorded, superseded 2026-11-05: `phase_0_2_3_owner_decisions.md` recorded the branches as "Not authorised" (`:936`), listed "authorise the branches" as an open condition (§ 8.4 condition 5, `:1202`), and recorded that the owner **did not authorise** `A-1-i` (`:705`); on that basis this row was then marked **not** authorised and **not** complete.)* **Authorization is not acceptance:** this row is now **authorised but not technically accepted.** *The second sentence of this row is superseded (2026-11-04): a `/teacher` shell now exists.* **Phase 1.8 verification status (2026-11-05):** a controlled live E2E run against the existing `ofppt-issam` development database recorded **`PARTIALLY VERIFIED — NOT ACCEPTED`** — 10 of the 12 required scenarios verified live, the `ADMIN` scenario an owner-approved exclusion, and the unknown/empty-role scenario not verifiable without unauthorised token forging; the official Playwright journey reported 3 passed / 3 failed / 1 did not run, the failures being test/UI locator mismatches, and the degraded-state test was intentionally excluded. Full record in `task.md`. **This authorisation does not change the verification result, and verification is not acceptance:** the authorised routing is verified only **partially** and Phase 1.8 remains **`PARTIALLY VERIFIED — NOT ACCEPTED`**. **An owner decision is still required for technical acceptance and for Phase 1 GO — not for this row's authorisation, which is granted.** |
| 1.9 | `TOKEN_REFRESH_TTL` documented in the deployment env example with the exam-sizing guidance. **`T1` = 600 s, `T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding are approved as values (2026-11-02, `O-1`/`O-2`/`O-3`) but not implemented; `T3`–`T5`, the NFR-23 correction (`O-10`) and implementation (`O-11`) remain pending.** The bounded A-2 work (`DEC-7`, E-2) makes the expiry sites read the configured value while preserving the current effective defaults; that is a code change and is authorised separately from Phase 1. It does not apply the approved values. |

### Exit criteria (acceptance)

> **Item 1.3 note (2026-11-05).** No criterion below covers item 1.3, which defines no acceptance criterion of its own. Item 1.3 is **`CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`**; that closure is **administrative and is not equivalent to technical acceptance**, and no value was approved. Nothing here authorises implementing the six keys.

- Migration applies cleanly to a disposable PostgreSQL and is idempotent on re-run (`migrate deploy` twice → "No pending migrations").
- `npx prisma validate` passes; `prisma generate` succeeds. *(2026-11-05: `validate` verified — exit 0, "The schema at prisma\schema.prisma is valid". `generate` was **not** run, because client regeneration is separately authorised under the global Prisma rules; that half of this criterion therefore remains unverified.)*
- Existing backend suite still passes and frontend suite still passes. *(**Measured 2026-11-05:** backend **639 passed / 13 skipped / 652 total, 0 failed, exit 0** across `34 passed + 2 skipped` files, run against a disposable PostgreSQL; frontend **230 passed across 14 files, 0 failed**. The previous figure of "348 backend / 33 frontend" predates the academic-domain, `A-1-c`, `A-1-g`, `C-10` and Feature 1 suites and is superseded.)*
- `GET /api/teacher-shell-check` is **not** created — no placeholder endpoints in `main`.
- `/teacher` redirects unauthenticated users to `/auth/login` and shows an empty shell for `TEACHER`; a `USER` hitting `/teacher` is redirected (layout gate) and `/api/classes` returns `403` for `USER`.
- A `TEACHER` login lands on `/teacher` and is refused `403` by `/api/admin/*` and `/api/superadmin/*`; an `ADMIN` login still lands on `/admin` and is refused `403` by `/api/classes` (AC-31, AC-32). Self-scoped `/api/users/*` and `/api/webhooks*` stay available (`A-1-f` resolved 2026-11-02: AC-31 corrected, no role gate). `/teacher` and `/teacher/security` now exist (`A-1-i`); the academic-router half of AC-31 **is now executable**, because Feature 1 (2026-11-05) created the real `/api/classes` routes, but it has **not** been exercised against a running server — its `403`-for-`USER` behaviour is currently asserted at the router level with mocked authentication, which is not live evidence. **Partial live evidence (2026-11-05, owner-supplied):** the `TEACHER` half of this criterion was observed live — `TEACHER` login reached `/teacher`, unauthenticated `/teacher` and `/teacher/security` redirected to `/auth/login`, `USER` was denied and settled at `/account/security` without a redirect loop, `SUPERADMIN` alone could not enter `/teacher`, and `SUPERADMIN` + `TEACHER` kept `/superadmin` and could switch. **Still not evidenced:** the `ADMIN` half (`/admin` landing), which was an **owner-approved exclusion** from the Phase 1.8 run, and the live academic-router half. **This criterion is therefore `PARTIAL — OWNER-ACCEPTED` (2026-11-05):** the owner accepted it in that state, with every exclusion and every unverified scenario retained exactly as recorded above. It was **not** upgraded to fully met, and no E2E run or database operation was performed to close it.
- Re-running the seed twice changes nothing (`upsert` by `name`); `SUPERADMIN`/`ADMIN`/`USER` permission sets are byte-identical before and after.
- Decimal helper tests cover: `1.005 → 1.01`, `2.675 → 2.68`, `-0` normalization, string round-trip.

### Risks

- Prisma 7 + `prisma-client-js` generator: confirm the generated client picks up enums before writing services (validate early).
- Back-relations on `User` must not alter the auth DTOs; assert `UserService.getProfile` output shape in a test.

---

## 3. Phase 2 — Classes and enrollment (≈ 5–7 days)

### Deliverables

- `class.service.js`, `enrollment.service.js`, `student.service.js` (single-student creation), `class.controller.js`, `enrollment.controller.js`.
- Zod schemas: `class.schemas.js`, `student.schemas.js`.
- Routes: `GET/POST /api/classes`, `GET/PATCH /api/classes/:id`, `POST /api/classes/:id/archive|restore`, `GET /api/classes/:id/students`, `POST /api/classes/:id/enrollments`, `PATCH /api/enrollments/:id`, `POST /api/students`, `GET/PATCH /api/students/:id`.
- Ownership middleware wired on every route.
- Frontend: `app/teacher/classes/page.jsx` (list + create dialog), `app/teacher/classes/[classId]/page.jsx` (roster, search, status filter, enroll/withdraw), `actions/classes.js`, `data-access/classes/dal.js` + `dto.js`.
- Components: `ClassForm`, `ClassTable`, `RosterTable`, `EnrollmentStatusBadge`, `StudentForm`.

### Exit criteria

- AC-01 … AC-04 green, including: duplicate name (case-insensitive) → 409; archive blocks enrollment (409) but roster reads still work; withdrawal preserves attempts (verified with a fixture attempt).
- BOLA matrix test: teacher B receives 404 for teacher A's class id on every class/student route.
- Manual QA: create class → create student → enroll → search → withdraw → archive → restore.
- No `DELETE` route exists for classes.

---

## 4. Phase 3 — Student import (CSV + PDF) (≈ 7–10 days)

**This is the highest-risk phase.** Budget for parser edge cases, not just UI.

> **Status — Phase 3 entry gates are CLOSED by owner decision (2026-11-06); exactly one slice is authorised.**
> `O-4` (OCR), `O-5` (existing-email conflict) and `O-7` (credential delivery) are owner-ratified, and both
> import dependencies are approved — see § 11 and § 13, and `phase_0_2_3_owner_decisions.md` § 17.
> **Only the isolated CSV parser slice (item 3.2 with its fixtures and unit tests) is authorised to start
> now.** Every other item in this phase remains gated. Database-backed verification is deferred until all
> product features are complete (§ 14).

### Deliverables

| # | Item |
| --- | --- |
| 3.1 | Migration `add_import_staging` (`import_batches`, `import_rows`). |
| 3.2 | `csv-parser.js`: deterministic RFC 4180 subset (delimiter detection, quotes, BOM, CRLF), header alias mapping, per-row raw extraction. Pure, unit-tested with fixtures. **`csv-parse` approved 2026-11-06** — the parser is built on it, not hand-rolled. |
| 3.3 | `pdf-extractor.js`: text-based extraction + line heuristics; explicit `NO_TEXT_LAYER` error. **`pdfjs-dist@5.4.296` approved 2026-11-06 with `isEvalSupported: false`**; OCR is out of MVP (`O-4`), so scanned/image-only PDFs are rejected, never converted. Installation belongs to this item, not to 3.2. |
| 3.4 | `import-validator.js`: field validation, email normalization, duplicate detection (in-file / existing student / already enrolled), resolution defaults, and the row-level refusal of an email already owned by **any** existing `User` — inactive accounts included, and privileged accounts under `BR-3.18`. Pure, unit-tested. *(2026-11-06: email is a refusal key, not a matching key — an owned email never classifies as `EXISTING_STUDENT` and never resolves to `ENROLL_EXISTING`; the surviving existing-student path is the non-email number lookup of `BR-3.14`. See `phase_0_2_3_owner_decisions.md` § 21.)* *(2026-11-07: the two semantics this item's duplicate classification needs are decided — `ALREADY_ENROLLED` takes priority over `EXISTING_STUDENT` for a matched profile already `ACTIVE` in the target class (both defaults therefore live), and the `DEC-10` name comparison is trim + internal-whitespace collapse + lowercase. `phase_0_2_3_owner_decisions.md` § 23.)* *(2026-11-07: the last open classification detail is decided too — an email-conflict row carries `duplicateKind: null`, with no student-profile lookup and no in-file duplicate classification; the implemented validator already behaves this way, so no code changed. `phase_0_2_3_owner_decisions.md` § 24.)* |
| 3.5 | `import.service.js`: batch creation, temp-file handling with TTL + cleanup job, row corrections, bulk resolution, confirm (chunked transactions, CAS), cancel/expire. *(2026-11-07 **implemented** — `backend/src/modules/academics/services/import.service.js`, verified DB-free: 55 focused tests passed, 18 regression suites 753 passed, Biome 143 files / 0 errors / 0 warnings. The four behaviours the 2026-11-07 preflight reported as undefined are owner decisions **F–I**, recorded in `phase_0_2_3_owner_decisions.md` § 25, revision 0.2.3.17: the illegal-resolution message, the transaction-safe reuse of `provisionStudent` (optional transaction client), the `invalidRows` derivation, and PDF rows staged unmapped until the teacher maps them. Supporting edits: the four `IMPORT_*` config values, the cleanup task started from `src/index.js`, and three additive exports from `student.service.js`. Routes stay in 3.7 and the UI in 3.6 — neither was started.)* *(2026-11-07 preflight, retained as the record: **not implemented.** Four behaviours this item requires are undefined in the accepted documents — the exact `resolution` field-message string (`§ 22.4` item 1), a transaction-safe way to reuse the private, self-transacting `provisionStudent()`, the `invalidRows` derivation, and the PDF row-to-field mapping. Each is reported with the smallest decision it needs in `phase_0_2_3_owner_decisions.md` § 24.6 and `task.md`; nothing was guessed to keep the item moving.)* |
| 3.6 | Dedicated multer instance (memory storage, allowlist, magic bytes, size) — **new file**, existing `upload.middleware.js` untouched. |
| 3.7 | Routes per `api_contracts.md` § 4, `importLimiter`, `authorize('TEACHER')` + class ownership. The privileged-email hard stop (BR-3.18), the row-level refusal of an email already owned by any existing `User` (BR-3.18a) and the **one-time temporary-password handoff** (BR-3.25, owner-ratified 2026-11-06 — **not** the reset-link workflow) are part of this phase, not a later hardening pass. The credential-retrieval contract itself is **not yet specified** (`api_contracts.md` § 4). *(Marker note 2026-11-06: the privileged hard stop is enforced as a uniform existing-user conflict — no `PRIVILEGED_EMAIL_CONFLICT`, one generic code `STUDENT_EMAIL_TAKEN` for every owner, no role or status disclosed — per `phase_0_2_3_owner_decisions.md` § 20.2 and `api_contracts.md` § 4.1.)* *(Extension 2026-11-06: an email conflict's only legal resolution is `SKIP`, uniformly for every owner and **including an existing `User` who owns a legitimate `StudentProfile`** — `ENROLL_EXISTING` and `UPDATE_EXISTING` must be refused for it, and the actions offered must not vary by role or status. `phase_0_2_3_owner_decisions.md` § 21, `api_contracts.md` § 4.1.)* *(Extension 2026-11-06, § 22: an illegal resolution on such a row is refused with the existing `400 VALIDATION_FAILED` envelope and a `resolution` field entry — no new code, and no partial write on a bulk request; the conflict also takes precedence over `IN_FILE` and stays decisive over a coincident `ALREADY_ENROLLED`. `phase_0_2_3_owner_decisions.md` § 22.)* |
| 3.8 | Frontend wizard `app/teacher/classes/[classId]/import/page.jsx`: upload → mapping confirm → row table with inline edit → duplicates panel → summary dialog → confirm. Client component; data via server actions. |
| 3.9 | `actions/imports.js`, `data-access/imports/dal.js` + DTO. |

### Exit criteria

- AC-05 … AC-09 green.
- Fixture corpus in `backend/src/__tests__/fixtures/imports/`: `simple.csv`, `semicolon.csv`, `quoted-newline.csv`, `bom-crlf.csv`, `duplicates.csv`, `bad-header.csv`, `oversize-rows.csv`, `list.pdf` (text), `scanned.pdf` (no text layer), `fake.pdf` (HTML bytes).
- Re-confirming the same batch returns stored counts (no duplicate students).
- Re-uploading the same CSV produces `EXISTING_STUDENT`/`ALREADY_ENROLLED` classifications and creates nothing. *(2026-11-06: read as `ALREADY_ENROLLED` plus an email conflict — rows whose email is already owned are refused with `SKIP` only and are **not** classified `EXISTING_STUDENT`; no row is ever enrolled from an email match. `phase_0_2_3_owner_decisions.md` § 21.3.)*
- Uploading an HTML file named `.csv` and a ZIP named `.pdf` both fail before parsing (magic bytes).
- A row whose email already belongs to **any** existing `User` — **inactive accounts included**, and privileged accounts under the privileged-account hard stop — is a **row-level refusal**: nothing is created for it, and the existing account is never updated, reused or merged (`O-5`, owner-ratified 2026-11-06). The refusal is **uniform**: the same `STUDENT_EMAIL_TAKEN` code and generic message for every owner, with no role or activation state in the response (`phase_0_2_3_owner_decisions.md` § 20.2); acceptance also requires that no response body or row field reveals whether the owner was privileged or inactive. *(Added 2026-11-06: acceptance also requires that `SKIP` is the **only** accepted resolution for such a row — `CREATE`, `ENROLL_EXISTING` and `UPDATE_EXISTING` are refused even when the owner holds a legitimate `StudentProfile` — and that the offered action set is identical for every owner, so it cannot disclose privilege, role, activation or deletion state. `phase_0_2_3_owner_decisions.md` § 21.)* *(Added 2026-11-06, § 22: acceptance also requires that (a) submitting a resolution other than `SKIP` for such a row — via `PATCH` or `bulk-resolution` — is rejected with `400 VALIDATION_FAILED` and a `resolution` field entry, with no new error code and no mutation; (b) an email conflict that is also `ALREADY_ENROLLED` is still refused and counted in `skippedCount`, never in `createdCount`/`enrolledCount`; and (c) an email conflict that is also an in-file duplicate keeps the conflict as its primary error and legal resolution, with in-file information unable to override it.)*
- A scanned/image-only PDF is rejected with the explicit "no extractable text" message. OCR is **out of MVP** (`O-4`, owner-ratified 2026-11-06).
- No file lands under `public/uploads` (assert by listing the directory in the test).
- Import of a 1 000-row file completes under 10 s locally; confirm of 300 rows under 5 s **[P]**.

### Dependencies to approve before coding

| Package | Why | Check |
| --- | --- | --- |
| `csv-parse` | RFC 4180 edge cases | **APPROVED 2026-11-06** (`O`/dependency decision 4). Use the library, not a hand-rolled parser. Installed for the authorised CSV parser slice only. |
| `pdfjs-dist@5.4.296` | PDF text extraction | **APPROVED 2026-11-06** with `isEvalSupported: false` (dependency decision 5). Must stay pure-JS and Node-20 compatible; installation belongs to the PDF extraction slice (item 3.3) and is **not** part of the current authorisation. |

---

## 5. Phase 4 — Assessment authoring and versioning (≈ 8–12 days)

### Deliverables

| # | Item |
| --- | --- |
| 4.1 | Migration `add_assessments_and_questions` (`assessments`, `assessment_versions`, `assessment_version_classes`, `questions`, `question_options`, `accepted_answers`). |
| 4.2 | `assessment.service.js`, `version.service.js` (draft creation from published content), publish validation module. |
| 4.3 | Question-type Zod discriminated unions for all seven types (mirrors `database_schema.md` § 2.10). |
| 4.4 | Routes per `api_contracts.md` § 5 (create, draft metadata, draft creation, questions CRUD + reorder, class assignment, publish, close, archive, submissions list). |
| 4.5 | Teacher UI: assessment list, draft editor (metadata panel, question list, per-type editors, live total points, publish checklist), submissions list. |
| 4.6 | Command editor component using the chosen editor package, with a visible limitation banner ("les commandes ne sont jamais exécutées ; listez toutes les formes acceptées"). |
| 4.7 | `actions/assessments.js`, `data-access/assessments/*`. |

### Exit criteria

- AC-10 … AC-12 green.
- Publish validation rejects every one of the ten preconditions with a distinct machine-readable code (unit-tested table).
- Editing a published assessment creates version N+1 with copied content; version N rows are byte-identical afterwards (assert with a snapshot comparison of question/option/accepted-answer fields).
- Draft editor warns when `Σ question.points` differs from the displayed total (derived, never stored while drafting).
- Total points, decimal formatting and validation agree with backend rules (shared test vectors, duplicated deliberately to avoid a shared package).

---

## 6. Phase 5 — Attempts, autosave, grading engine, publication (≈ 10–14 days)

**The correctness core of the product.** Build grading first, HTTP second.

### Deliverables

| # | Item |
| --- | --- |
| 5.1 | Migration `add_attempts_and_grading` (`attempts`, `answers`, `answer_selections`, `answer_grades`, `attempt_results`, `grade_history`). |
| 5.2 | Migration `harden_score_constraints` (raw SQL CHECKs + append-only `grade_history` trigger). |
| 5.3 | `grading/normalize.js`, `grading/engine.js`, five strategies, registry. 100 % pure. |
| 5.4 | `availability.service.js`: the seven availability conditions in one function. |
| 5.5 | `attempt.service.js`: start/resume (idempotent), autosave (batch, revision), expiry detection. |
| 5.6 | `submission.service.js`: CAS submit, grading transaction, idempotent repeat, `EXPIRED` finalize. |
| 5.7 | `result.service.js`: publication rules (`IMMEDIATE`/`AFTER_CLOSE`/`MANUAL`), student-facing projection that hides scores pre-publication. |
| 5.8 | Attempt sweeper: `startAttemptSweeper()` in `core/utils` or module, started from `index.js` like `startTokenCleanupTask`; 60 s interval; idempotent. |
| 5.9 | Routes per `api_contracts.md` § 6–7, new limiters, ownership middleware on attempt/result routes. |
| 5.10 | Next `app/api/attempts/[attemptId]/answers/route.js` autosave proxy. |
| 5.11 | Student UI: assessment list, exam runner (countdown from server time, per-question autosave with debounce/retry, submit confirmation, offline banner), result page with per-question breakdown. |

### Exit criteria

- AC-13 … AC-22 green.
- Grading unit tests: per-strategy truth tables (including the worked examples in `business_rules.md` § 6.4), normalization order, clamping, `NO_ANSWER`, and a property test asserting `0 ≤ awarded ≤ points` over randomized inputs.
- Determinism test: grading the same fixture twice yields identical JSON breakdowns.
- Concurrency test: 10 parallel `POST /submit` on one attempt → exactly one `AttemptResult`, one `AnswerGrade` set, all responses `200`, none `500`.
- Late-write test with a frozen clock: write at `expiresAt + grace + 1s` → `409` + `EXPIRED` + graded.
- Invariant test: `Σ awarded === score` across a 30-attempt fixture set.
- Hidden-score test: student result endpoint before publication returns no numeric score anywhere in the payload (recursive scan).
- Attempt-cost sanity: autosave p95 < 300 ms locally with 100 answers.
- **Exam-session matrix (Phase 0.1, S-1…S-9 from `phase_0_1_review.md` § 5.3):** one refresh per expired-token autosave, zero refresh-token rotation during an attempt, CSRF token survives repeated refreshes, revoked session resumes the same attempt, submit at the deadline boundary, 30-client/one-IP load run, and a full 45-min-idle + exam run proving the configured `TOKEN_REFRESH_TTL` covers the session.
- Same-attempt override racing an appeal decision produces a consistent total (`Σ AnswerGrade === score`) with exactly one ledger row per mutation.

---

## 7. Phase 6 — Results, dashboards, student portal (≈ 5–7 days)

### Deliverables

- `dashboard.service.js` + `GET /api/dashboard/teacher` (indexed aggregates, single round trip per widget).
- Teacher dashboard page (totals, class performance table, recent submissions, pending appeals link).
- Teacher submissions review page (per-question breakdown, override control, publish controls).
- Student home (available / in-progress / results), results list with appeal window display.
- Grade override endpoint + `GradeHistory` append (BR-6.9).
- Publication controls for `MANUAL` visibility.

### Exit criteria

- AC-23 … AC-26 relevant parts (history written on override) green; `dashboard` numbers verified against a seeded fixture dataset (assert exact counts, not "> 0").
- Zero-attempt class renders "—" not `0 %`.
- Dashboard response < 500 ms with 300 students / 20 classes / 1 500 attempts on local Postgres (measure and record the number; do not claim without measuring).
- No N+1: assert a bounded query count via Prisma logging in a test (`$on('query')` counter ≤ 12 for the dashboard).

---

## 8. Phase 7 — Appeals and grade history (≈ 6–8 days)

### Deliverables

- Migration `add_appeals` (`appeals`, `appeal_messages`).
- `appeal.service.js` (create with window + duplicate checks under row lock, message thread, withdraw, decide with adjustments), `grade-history.service.js` (`append` only).
- Routes per `api_contracts.md` § 8, `appealWriteLimiter`, notification on create/decide (existing `Notification` model).
- Student UI: appeal form on a result question/overall, thread view, status timeline.
- Teacher UI: appeals queue, detail with disputed answer + breakdown, decision form with per-answer adjustment and mandatory reason.

### Exit criteria

- AC-23 … AC-26 green exactly as written.
- Duplicate-appeal race test: two parallel `POST /api/appeals` for the same (attempt, question) → one `201`, one `409`.
- Window test with frozen clock: inside → `201`; one second after → `403 APPEAL_WINDOW_CLOSED`.
- Decision test: accept with adjustment → one `GradeHistory` row, `AnswerGrade.source = APPEAL_ACCEPTED`, `AttemptResult.revision` +1, `Σ awarded === score` still true.
- Immutability test: no route/service can mutate `grade_history` (grep-level assertion in review + trigger test that an UPDATE raises).
- Student cannot read `INTERNAL` messages (assert payload absence).

---

## 9. Phase 8 — Hardening and release (≈ 5–7 days)

| Area | Work |
| --- | --- |
| Security | Full BOLA matrix run (student×student, teacher×teacher, unauthenticated, **`TEACHER`×platform-admin**, **`ADMIN`×academic**), CSRF coverage test on every new mutation route, upload fuzz cases, audit-log presence assertions, import privileged-email negative test |
| Performance | Dashboard + roster + attempt load profiling; add missing indexes if the planner disagrees with `database_schema.md` § 7; **classroom load run**: 30 simulated students behind one IP, real autosave cadence, against the limiter — record the measured peak and decide A-3 from evidence |
| Deployment sizing | Confirm `TOKEN_REFRESH_TTL` covers longest exam + login lead time, confirm the seed has run, confirm the `TEACHER` boot assertion fires |
| Accessibility | Labels, focus order, keyboard-only exam runner, `prefers-reduced-motion`, contrast |
| Reliability | Sweeper restart behaviour, Redis-down behaviour (autosave must still work in memory mode), graceful shutdown interaction |
| Docs | Update `/README.md` with the new modules and dev commands; add `docs/architecture/README`-style cross-links only if approved; record the decisions log delta |
| E2E | Playwright: teacher creates class → imports CSV → creates exam → publishes; student takes exam → submits → teacher publishes → student appeals → teacher accepts |
| Release | Migration sequence dry-run on a disposable Postgres, then production `migrate deploy` as a one-shot job (existing `Dockerfile.migrate` pattern) |

### Exit criteria

- All ACs from `software_requirements.md` § 5 pass in an end-to-end run.
- Backend and frontend suites green in **both** modes (memory and Redis where applicable).
- `next build` clean; Biome clean on both apps.
- A written "known limitations" note ships with the release (no command execution, no OCR, no semantic grading, no proctoring).

---

## 10. Testing strategy

### 10.1 Pyramid

```
        E2E (Playwright, ~8 journeys)                 slow, few
      ─────────────────────────────
      Integration (supertest + real Postgres)         medium
    ──────────────────────────────────────
    Unit (pure: grading, parsers, validators, helpers) many, fast
```

### 10.2 Tiers and their guarantees (honest about the existing suite)

| Tier | Where | What it actually proves |
| --- | --- | --- |
| Pure unit | `src/modules/*/…/*.test.js` next to the code | Grading math, normalization, CSV/PDF row extraction, validator rules, decimal rounding. No DB, no HTTP. |
| Service integration | `src/__tests__/*.test.js` | Service behaviour with Prisma mocked (existing repo pattern). Proves branching and transaction call shape, **not** SQL correctness. |
| HTTP integration | `src/__tests__/*.test.js` with `supertest` | Routing, validation, authorization, status codes, envelopes. |
| Database-backed | New suite gated on a disposable Postgres (mirrors `verify-migration-image.sh`) | Constraints, cascades, unique/partial indexes, CHECKs, triggers, real transactions, race conditions. **Required for Phases 5 and 7.** |
| Concurrency | DB-backed | CAS submit, duplicate appeal, duplicate confirm, answer upsert under parallel writes. |
| Contract | Frontend `__tests__` | Decimal-as-string handling, DTO mapping, hidden-score projection, form state shapes. |
| E2E | `backend/e2e` or frontend Playwright | The journeys in Phase 8. |

### 10.3 Required test fixtures (shared, committed)

- 1 teacher, 3 classes, 40 students, 12 enrollments edge cases (withdrawn, duplicate email attempts, generated-number collision/retry, student re-enrolled in another class).
- 1 exercise (3 questions), 1 exam (7 questions covering all seven types, including a `TOKEN_GROUPS` Cisco question with partial credit).
- Attempts: complete, partial, unanswered, expired, voided, with one published and one unpublished result.
- Appeal fixtures: open question appeal, resolved overall appeal, rejected appeal.

### 10.4 Non-negotiable test rules

1. Never assert only `res.status === 200` on a security test — assert the payload does not contain the other user's data.
2. Never weaken a failing authorization test to make the suite green.
3. Concurrency tests must run against a real database; mocked Prisma cannot prove CAS semantics.
4. Determinism tests must compare full JSON, not just totals.
5. Every bug fixed in Phases 2–7 gets a regression test in the same PR.

---

## 11. Dependency approvals

| Package | Phase | Status | Justification |
| --- | --- | --- | --- |
| `csv-parse` | 3 | **APPROVED (2026-11-06)** | RFC 4180 correctness. The hand-rolled fallback was **not** chosen. Installed for the authorised CSV parser slice only (`phase_0_2_3_owner_decisions.md` § 17, decision 4). |
| `pdfjs-dist@5.4.296` (with `isEvalSupported: false`) | 3 | **APPROVED (2026-11-06) — installation deferred** | PDF text layer extraction. Pure-JS, Node-20 compatible, no required native addon, pinned above the `CVE-2024-4367` fix. The rejected alternatives and why are recorded in `phase_0_2_3_owner_decisions.md` § 17 (decision 5). |
| `@uiw/react-codemirror` (+ shell language) | 4 | **Needs approval** | Command input with CSP compatibility (no workers, unlike Monaco). |
| `date-fns` | 5 | Already installed (frontend) | Formatting deadlines in `Africa/Casablanca`. |
| Anything else | — | **Not approved** | No chart library additions (`recharts` already exists), no state library (`@tanstack/react-query` already exists but should stay unused for RSC-first pages), no form library. |

Backend already has `zod`, `multer`, `uuid`, `winston`, `bullmq`, `ioredis`, `pg`, `@prisma/client` — no new backend infrastructure is required.

---

## 12. Effort summary

| Phase | Scope | Estimate |
| --- | --- | --- |
| 0 | Architecture (this) | done |
| 1 | Foundations + schema | 4–6 d |
| 2 | Classes + enrollment | 5–7 d |
| 3 | Import (CSV + PDF) | 7–10 d |
| 4 | Assessment authoring + versioning | 8–12 d |
| 5 | Attempts + grading + publication | 10–14 d |
| 6 | Results + dashboards | 5–7 d |
| 7 | Appeals + history | 6–8 d |
| 8 | Hardening + release | 5–7 d |
| **Total** | | **≈ 50–71 engineering days** |

This excludes: schema churn caused by unanswered open questions (O-1…O-12), OCR, additional teachers/co-teaching (out of MVP under `DEC-3`), and any redesign after user testing.

---

## 13. Blocking decisions before each phase

| Before | Needed |
| --- | --- |
| Phase 1 | **GO — CLOSED FOR DELIVERY (2026-11-05).** `A-1-c` and `A-1-d` are **resolved** (12 academic permissions seeded 2026-11-02) and B-3 is closed. `A-1-f` is closed (AC-31 corrected; no webhook role gate). `DEC-4` is **closed** (2026-11-02). *(**2026-11-05, in sequence:** the role seed (item 1.7), migration 1 and `prisma generate` were **AUTHORIZED** and verified on a disposable PostgreSQL; `C-10` is verified in code; **`A-1-g`** was **OWNER-RATIFIED** as the `user_role_assignments` multi-role model (Option A) — satisfying the last open § 8.4 condition; the owner placed **`O-11`** outside Phase 1 as an independent **Phase 1.x** item and **reclassified `A-1-h`** as a pre-deploy / go-live item; **criterion 5** is `PARTIAL — OWNER-ACCEPTED` with all exclusions retained. Nothing has been applied to `ofppt-issam` or production, and the production bootstrap has **not** been executed.)* See revision 0.2.3.3 § 11 and the § 8 addenda in `phase_0_2_3_owner_decisions.md`. |
| Phase 2 | None from the identifier decision — O-3 is closed by `DEC-4` (generated internal number; import uses it only as a lookup key). Phase 2 still requires Phase 1 GO. |
| Phase 3 | **CLOSED BY OWNER DECISION (2026-11-06).** O-4 → **OCR out of MVP**; O-5 → **refuse the row** when the email belongs to any existing `User`, including inactive accounts (the privileged-account hard stop `BR-3.18` is unchanged); O-7 → **one-time temporary passwords**, not reset links; `csv-parse` **approved**; `pdfjs-dist@5.4.296` **approved** with `isEvalSupported: false` (installation deferred). **Sequencing exception:** only the isolated CSV parser slice (item 3.2 + fixtures + unit tests) is authorised to start; every other item stays gated. **Database-backed verification is deferred** until all product features are complete. See `phase_0_2_3_owner_decisions.md` § 17. |
| Phase 4 | O-8 (UI language), CodeMirror approval. |
| Phase 5 | O-9 (score floor), grace window value, confirmation that `RESULTS_VISIBILITY` defaults are acceptable. |
| Phase 6 | Dashboard metric definitions signed off (average basis, rounding). |
| Phase 7 | O-6 (appeal window), O-10 (manual override), O-12 (re-appeal). |

---

## 14. Definition of done (per phase)

A phase is done only when **all** of these hold:

1. Feature works end-to-end in a browser with a real Postgres.
2. Every AC assigned to the phase has an automated test or a documented manual check.
3. Authorization tests cover the negative cases (wrong role, wrong owner, no session).
4. Audit/`GradeHistory` writes verified where the rules require them.
5. `npm test` backend green; `npm test` frontend green; `npm run lint` green in both apps; `next build` green.
6. Migration verified on a disposable database and documented as append-only.
7. No new TODO/FIXME left in shipped code without an issue reference.
8. `task.md` updated with the phase outcome and verification evidence.

> **Owner deferral (2026-11-06 — Phase 3 sequencing and database decisions, options 2).** Database access and
> **database-backed verification are deferred until all product features are complete.** While the deferral
> stands, items **1** and **6** above are **not** satisfied by any slice, and no end-to-end, migration or
> live-database claim may be made for it. Item 5's backend half is measured by the established DB-free run
> (the four suites that open a real `pg` connection at import are excluded); items 2, 3, 4 and 7 continue to
> apply unchanged. The deferral lifts nothing retroactively and authorises no migration.
