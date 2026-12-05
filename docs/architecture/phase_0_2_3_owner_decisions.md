# Phase 0.2.3 — Owner Decisions, A-1 Re-evaluation and Phase 1 Readiness

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Date:** 2026-11-01
**Revision:** 0.2.3.17 (2026-11-07) — **Phase 3.5 preflight decisions.** The four undefined behaviours reported in § 24.6 are decided: the refusal message for an illegal resolution is `This resolution is not allowed for this row.` (raised through the existing `createValidationError` factory); `provisionStudent()` is exported with an optional transaction client so chunked confirmation (BR-3.23) reuses accepted provisioning instead of duplicating it; `invalidRows` counts rows whose `validationErrors` is non-empty after validation and is recomputed on correction; PDF rows are staged unmapped (`cells` in `raw`, fields `null`) and stay invalid until the teacher supplies them. See § 25. Documentation plus the two code files § 25.6 names: no schema, migration, enum, counter field or database change.
**Revision:** 0.2.3.16 (2026-11-07) — **Email-conflict rows carry no duplicate classification.** The owner decided the value § 22.2/§ 22.4 had left open: an email-conflict row has `duplicateKind: null`, receives no student-profile lookup and no in-file classification, stays decisive and `SKIP`-only, discloses no role or status, and the non-email student-number rules are unchanged. Recorded in § 24, which also notes that the item 3.4 module already conforms (verified, not changed) and lists the four Phase 3.5 preflight items that remain undefined (§ 24.6). No code, schema, migration, enum, counter definition or database was changed.
**Revision:** 0.2.3.15 (2026-11-07) — **Phase 3.4 preflight decisions: `ALREADY_ENROLLED` precedence and the DEC-10 name comparison.** Two semantics that § 21.4/§ 22.4 had left unstated were found to be load-bearing for roadmap item 3.4's duplicate classification; the owner decided both on 2026-11-07. See § 23. Documentation and the item 3.4 module only: no schema, migration, enum, counter definition or database was changed.
**Revision:** 0.2.3.14 (2026-11-06) — **The three remaining import ambiguities of § 21.4 are decided**: an illegal resolution on an email-conflict row is refused through the existing `400 VALIDATION_FAILED` mechanism (no new error code), the email conflict stays decisive when it coincides with `ALREADY_ENROLLED`, and email ownership takes precedence over `IN_FILE` for the row's primary error and its legal resolution. See § 22. Documentation only: no code, test, schema, migration, enum, counter definition or database was changed.
**Revision:** 0.2.3.13 (2026-11-06) — **Email conflict is `SKIP`-only and never a match**: an email owned by any existing `User` (including one that holds a legitimate `StudentProfile`) is refused with `SKIP` as its only legal resolution, never `ENROLL_EXISTING`/`UPDATE_EXISTING`/`CREATE`, and the resolution set is uniform for every role and status so the available actions disclose nothing. This supersedes the older email-based `EXISTING_STUDENT → ENROLL_EXISTING` wording and withdraws the `ENROLL_EXISTING` exception recorded in `phase_0_1_review.md` R-7. See § 21. Documentation only: no code, test, schema, migration or database was changed.
**Revision:** 0.2.3.12 (2026-11-06) — **Phase 3.4 import email conflict owner decisions**: `STUDENT_EMAIL_TAKEN` is the single public code for the conflict (no `IMPORT_EMAIL_CONFLICT`, and the same code whether the conflict came from the pre-check or a uniqueness race), and the conflict is **uniform and privacy-preserving** for every existing `User` — role and status are never disclosed — which supersedes `BR-3.18`'s `PRIVILEGED_EMAIL_CONFLICT` reporting. See § 20. Documentation only: no code, test, schema, migration or database was changed.
**Revision:** 0.2.3.9 (2026-11-06) — **Phase 3 entry-gate owner ratifications**: `O-4` (OCR out of MVP), `O-5` (existing-email conflict → refuse the row), `O-7` (imported credentials → one-time temporary passwords), both import dependencies (`csv-parse`; `pdfjs-dist@5.4.296`), the isolated CSV-first implementation exception, and the deferral of database-backed verification. See § 17. § 16 records the earlier 0.2.3.8 placeholder-email / temporary-credential ratification. No Phase 1 or Phase 2 status is altered.
**Revision:** 0.2.3.7 (2026-11-02) — `C-10` APPROVED and IMPLEMENTED: session-bound authentication enforcement, with distinct `401` codes and a request-time session-expiry check. See § 15. `DEC-6` remains **PARTIAL / OPEN** (`O-11` pending); Phase 1 remains **NO-GO**.
**Revision:** 0.2.3.6 (2026-11-02) — `DEC-6` owner statements `O-10` (NFR-23) and `O-12` (`S-1`) approved as design decisions; `T3`–`T5` (`O-7`–`O-9`) deferred to the academic domain; `O-11` remains pending. See § 14. `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**.
**Revision:** 0.2.3.5 (2026-11-02) — `DEC-6` owner statements `O-4` (refresh-cookie persistence), `O-5` (browser-cookie ownership and `SameSite`) and `O-6` (CSRF lifecycle) approved as design decisions; implementation remains unauthorised (`O-11`). See § 13. `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. The 0.2.3.1–0.2.3.4 text below is preserved.
**Revision:** 0.2.3.4 (2026-11-02) — `DEC-6` owner statement `O-1` (`T1`) approved at 600 seconds, value only. See § 12. The effective runtime lifetime remains 60 seconds and implementation is not authorised (`O-11`). `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. The 0.2.3.1–0.2.3.3 text below is preserved.
**Revision:** 0.2.3.3 (2026-11-02) — `DEC-6` owner statements `O-2` (`T2`) and `O-3` (Remember Me) approved. See § 11. `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. No implementation is authorised. The 0.2.3.1 and 0.2.3.2 text below is preserved.
**Revision:** 0.2.3.2 (2026-11-02) — `DEC-4` closed by owner decision. See § 10. The 0.2.3.1 text below is preserved, including its original timestamps and its then-current status statements.
**Revision:** 0.2.3.1 (2026-11-01) — consistency and decision corrections applied. See § 9. No owner decision was reopened or reinterpreted.
**Status:** Documentation deliverable. No application code, authentication code, Prisma schema, migration, test, dependency or database was changed. The seven architecture documents and the three prior phase reports are untouched.

> **Revision 0.2.3.2 amendment (2026-11-02) — `DEC-4` is CLOSED.** The owner approved an automatically generated **internal student number** as the primary human-facing student identifier: globally unique, stable, never a government identifier (`CIN`/Code Massar/`CNE`), with class membership represented only by `Enrollment` and **no** `StudentProfile.classId`. The full record, format, uniqueness/normalization and concurrency behaviour are in **§ 10**. Every 0.2.3.1 sentence in this document that describes `DEC-4` as *pending*, *unknown* or *not final* is superseded **only as to `DEC-4`**; all other content, statuses and timestamps are unchanged. `DEC-6` remains **partial/open** and Phase 1 remains **NO-GO**.

> **Revision 0.2.3.3 amendment (2026-11-02) — `DEC-6` `O-2` and `O-3` are APPROVED; everything else in `DEC-6` is not.** The owner approved two values only:
>
> - **`O-2` — `T2` = 12 hours**, absolute and non-sliding, measured from authentication. Refresh-token rotation inherits the original session's absolute expiration deadline and **never** computes a new expiration as `now + 12 hours`; refreshing or using the session does not extend it.
> - **`O-3` — Remember Me = 30 days** when the user explicitly selects it, also absolute and non-sliding. Rotation inherits the original 30-day deadline; Remember Me does **not** create an indefinitely valid session.
>
> `T1`, `T3`, `T4`, `T5`, `DEC-6-R` (refresh-cookie persistence), `O-5`, `O-6`, `O-10` (NFR-23 correction), `O-11` (implementation authorisation) and `O-12` (`S-1`) remain **pending/unapproved**. `DEC-6` remains **PARTIAL / OPEN** and Phase 1 remains **NO-GO**. No code, cookie, token lifetime, configuration, schema, migration or database change is authorised or made. The `O-3` approval covers the 30-day absolute ceiling only; the pack's accompanying sentence that "persistence itself no longer depends on it" is part of `DEC-6-R` (`O-4`) and is **not** approved.

> **Revision 0.2.3.4 amendment (2026-11-02) — `DEC-6` `O-1` (`T1`) is APPROVED at the value level only; everything else in `DEC-6` remains as previously recorded.**
>
> - **`O-1` — `T1` = 600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (equivalently `600s`). The value takes effect only after a separately authorised implementation under `O-11`. Until that implementation is authorised and completed, the effective runtime value remains **60 seconds** (`TOKEN_ACCESS_TTL=1m`).
> - **C-10 implementation requirement (unresolved, not fixed).** When session-lifecycle work is eventually authorised, an authenticated request must not be accepted merely because its access token is cryptographically valid; the associated session must also be valid and unexpired, and an expired or revoked session must be rejected even if the access token has not reached its own `exp`. This must be tested at the session-expiration boundary. C-10 remains an open defect and is **not** fixed by this approval.
> - `T3` = 180 min, `T4` = 60 min, `T5` = 30 s, `DEC-6-R` (`O-4`), `O-5`, `O-6`, `O-10`, `O-11` and `O-12` (`S-1`) remain **pending/unapproved**. `T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding remain approved **as values only** and unimplemented.
> - `DEC-6` remains **PARTIAL / OPEN** and Phase 1 remains **NO-GO**. No code, token-lifetime, configuration, environment, cookie, schema, migration or database change is authorised or made. Every 0.2.3.1–0.2.3.3 sentence that describes `T1` as pending or unapproved is superseded **only as to `T1`**; all other content, statuses and timestamps are unchanged.

> **Revision 0.2.3.5 amendment (2026-11-02) — `DEC-6` `O-4`, `O-5` and `O-6` are APPROVED as design decisions; implementation is still not authorised.**
>
> - **`O-4` — refresh-cookie persistence.** Persistent by default; `Max-Age` = the **remaining absolute** session lifetime; Remember Me raises the ceiling to 30 d and is **not** required for persistence; rewrites and rotations inherit the original deadline and never extend it.
> - **`O-5` — browser-cookie ownership.** Next.js is the **sole writer** of browser cookies through one shared helper; the backend remains the token issuer and must not emit or relay browser-cookie attributes for the web app; approved attributes and lifetimes in § 13.3.
> - **`O-6` — CSRF lifecycle.** Session-scoped cookie bound to `sha256(refreshToken)` with the `ps-anon-id` fallback; a fresh token per mutating request through the internal handshake; `403 EBADCSRFTOKEN` means **exactly one handshake and one retry**, never a logout and never an unbounded loop.
> - **Invariant `INV-S1` (§ 13.2).** Cookie `Max-Age`, `refresh_tokens.expiresAt` and the PASETO refresh `exp` are **one absolute deadline**; every rewrite uses the remaining lifetime, never a freshly calculated TTL.
> - `T1`, `T2` and Remember Me remain approved **as values only** and unimplemented; `T3`–`T5` (`O-7`–`O-9`), `O-10` (NFR-23), `O-11` (implementation) and `O-12` (`S-1`) remain **pending/unapproved**. `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. No code, cookie, CSRF, configuration, schema, migration or database change is authorised or made.

> **Revision 0.2.3.6 amendment (2026-11-02) — `O-10` and `O-12` approved as design decisions; `T3`–`T5` deferred; `C-10` explicitly excluded.**
>
> - **`O-10` — NFR-23:** corrected from 8 h to **12 h** and defined explicitly as the **normal absolute session lifetime** (`T2`). Remember Me remains a separate 30-day absolute ceiling. `T2` itself is unchanged and no runtime implementation is authorised; NFR-23's text is not edited here.
> - **`O-12` — `S-1`:** approved **as a design only** — a `purpose` claim on both token classes, enforced in **both** verifiers; `sessionId` on refresh tokens; `authenticate` rejecting any non-access token; regression tests for purpose separation and legitimate flows. **Not implemented** (`O-11` pending).
> - **`C-10` is explicitly excluded from `O-12`:** rejecting an access token because its session expired, and enforcing `refresh_tokens.expiresAt` per request, remain separate `C-10` requirements requiring their own approval. The `O-12` and `C-10` test suites are separated in § 14.2.
> - **`T3`/`T4`/`T5` (`O-7`–`O-9`) deferred to the academic domain.** They are exam product parameters — maximum exam duration, pre-exam login lead, submission grace — **not** authentication session parameters, and are **no longer `DEC-6` closure criteria**. Proposed destination documents are recorded in § 14.3; nothing was moved or rewritten.
> - The idle-timeout, concurrent-session-cap and rotation-grace concepts stay separate and must not carry the `T3`/`T4`/`T5` labels.
> - `O-11` remains **PENDING**; `DEC-6` now depends on `O-11` alone for closure and remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**. No code, test, configuration, schema, migration or database change is authorised or made.

**Purpose:** Record the owner's Phase 0.2.2 decisions (`DEC-1`…`DEC-10`), re-evaluate `A-1-a`…`A-1-i` against the owner's actual product context, separate approved work from pending decisions, and issue an updated Phase 1 readiness verdict.

**Sources read for this report:** `task.md`; `phase_0_2_2_owner_decision_pack.md`; `phase_0_2_decision_closure.md` including Addendum A; `phase_0_1_review.md`; `software_requirements.md`; `system_architecture.md`; `database_schema.md`; `database_relationships.md`; `business_rules.md`; `api_contracts.md`; `implementation_roadmap.md`. Code facts were re-checked statically in `backend/prisma/schema.prisma`, `backend/src/core/middlewares/auth.middleware.js`, `backend/src/modules/auth/services/admin.service.js`, `backend/prisma/seed.js`, `frontend/lib/roles.js`, `frontend/lib/session.js` and `frontend/data-access/auth/dal.js`. No test suite was run and no database was contacted.

---

## 1. Executive summary

The owner answered ten decisions. Seven are approved (`DEC-1`, `DEC-2`, `DEC-3`, `DEC-7`, `DEC-8`, `DEC-9`, `DEC-10`), one is partial (`DEC-6`), one is a clarification rather than an option selection (`DEC-5`). `DEC-4`, recorded as pending in revision 0.2.3.1, was **closed by a later owner decision on 2026-11-02** (§ 10).

The owner also supplied the product context that the decision pack did not have: **this is a personal application for the owner's brother, not an institution product.** There is one teacher, no institution, no multi-tenant scope, and no second person to approve or grant roles. The brother must work from **one account that is both `SUPERADMIN` and `TEACHER`**.

That context settles the student-identity core (`DEC-1`…`DEC-3`), authorises a narrow set of session/security remediations (`DEC-7`…`DEC-9`), and settles the import conflict policy for Phase 2 (`DEC-10`). It does **not** unblock Phase 1:

1. **The single-role schema cannot satisfy the one-account requirement.** `User.roleId` is single-valued (`schema.prisma:16`, relation at `:39`). `authorize(...)` compares one role (`auth.middleware.js:137`). `requirePermission` bypasses `ADMIN`/`SUPERADMIN` (`:123-126`). A `SUPERADMIN` account is therefore refused by `authorize('TEACHER')`; a `TEACHER` account is refused by the platform routers. The owner's requirement is a **capability requirement** that the current model cannot express. This is the central technical design issue and the main Phase 1 blocker.
2. **`DEC-4` was closed on 2026-11-02 (revision 0.2.3.2).** The owner approved an automatically generated, globally unique **internal student number** as the primary human-facing identifier; it is explicitly **not** `CIN`, Code Massar, `CNE` or any government identifier, and no national-identifier column exists (§ 10). It no longer blocks migration 1's *column set*; migration 1 itself remains unauthorised.
3. **`T1`, `T2` and Remember Me are approved as values; `T3`–`T5` are not.** On 2026-11-02 the owner approved `O-2` (`T2` = 12 h absolute, non-sliding, inherited by rotation) and `O-3` (Remember Me = 30 d absolute, non-sliding, inherited by rotation) — § 11 — and `O-1` (`T1` = 600 s = 10 min, **value only**; the effective runtime value remains 60 s) — § 12. On the same day the owner also approved `O-4` (persistent refresh cookie with one absolute deadline), `O-5` (Next owns browser-cookie writing) and `O-6` (session-scoped CSRF with a per-mutation handshake) as **design decisions** — § 13 — with implementation still unauthorised. `T3` = 180 min, `T4` = 60 min and `T5` = 30 s are **not approved**; `O-10`, `O-11` and `O-12` are also pending. The existing 2 h / 30 d / 60 s behaviour must not be replaced until implementation is authorised (`O-11`).
4. **A-1 has not been signed as a whole.** The owner's clarification makes `A-1-b` **deferred and not applicable** (no second approver, no role-grant/onboarding workflow) and creates the `A-1-g` requirement, but it does not approve the remaining sub-decisions. `A-1-a` and `A-1-g` need a design decision; `A-1-c`, `A-1-d`, `A-1-h` and `A-1-i` need engineering/authorisation closure; `A-1-f` needs a policy choice. `A-1-e` is **settled by NFR-21 and the existing design** — no teacher-scoped audit endpoint is required and no engineering work is needed.
5. **The A-1 role seed/routing and migration 1 are not authorised.** Only the A-2, F-4 and token-persistence remediations are authorised, and only within the boundaries in § 6.

**Verdict:** **Phase 1 remains NO-GO (blocked).** Three isolated remediation streams are **GO** and may proceed before Phase 1: the F-4 cross-user token fix (`DEC-8`), the bounded A-2 configuration changes (`DEC-7`), and secure token persistence (`DEC-9`). These streams do not authorise the academic domain, the role seed/routing, or migration 1.

| Question | Answer |
| --- | --- |
| Are the owner's product decisions recorded? | Yes — `DEC-1`…`DEC-10`, with status and boundaries. |
| Is the student identity core settled? | Yes — `DEC-1`/`DEC-2`/`DEC-3` and, since 2026-11-02, `DEC-4` (§ 10). |
| Is the session/security remediation authorised? | Yes — `DEC-7`/`DEC-8`/`DEC-9`, within § 6. |
| Is the import conflict policy settled? | Yes — `DEC-10`, for Phase 2. |
| Is the one-account `SUPERADMIN`+`TEACHER` requirement satisfied? | **No.** It needs a design decision; no option is authorised. |
| Is Phase 1 ready? | **No — NO-GO.** |
| Is any code changed by this report? | **No.** |

---

## 2. Owner/product context

### 2.1 What the owner established

- The product is a **personal application for the owner's brother**, who is the teacher and the operator.
- **One teacher.** There is no second teacher, no co-teacher, and no institution administration.
- **No institution and no multi-tenant scope.** There is no `Organization`, no tenant column, no institution entity, and no plan to add one in the MVP.
- **One account.** The brother is both `SUPERADMIN` and `TEACHER`; he must be able to do platform-administration work and teacher work from that one account.
- **No second approver.** There is no other person from whom a role grant or approval is required. An onboarding/role-grant workflow is unnecessary for the MVP.
- **Student identifier unknown.** The owner does not yet know whether the brother uses CIN, Code Massar, an internal number, or something else. Do not assume any of them.
- **Persistent login.** The brother wants to stay logged in across browser close.
- **Import is deferred.** The import feature is Phase 2 work; `DEC-10` fixes its conflict policy for when it is built.

### 2.2 Scope implications

| Dimension | MVP scope (owner's context) | Explicitly not in MVP |
| --- | --- | --- |
| Tenancy | One deployment, one operator, one teacher | `Organization`, tenant IDs, multi-institution, multi-tenant wiring |
| Teachers | One teacher account | Additional teachers, co-teaching, membership tables |
| Roles | One account that must perform both `SUPERADMIN` and `TEACHER` work | A general multi-role administration system; role-grant/onboarding workflows |
| Institution | None | Institution entity, institution admin, institution-wide reporting |
| Student identifier | Automatically generated internal `studentNumber` (`STU-XXXXXXXX`), globally unique, primary human-facing identifier (`DEC-4`, closed 2026-11-02) | `massarCode`, `cne`, `cin`, or any government-issued identifier, and any client-supplied or client-editable student number |
| Import | Phase 2 | Import code now; silent email merges; automatic privileged-account conversion |
| Academic domain | Phases 2–8, not started | Any academic schema, route, UI or migration now |

### 2.3 Relationship to the seven architecture documents

The seven documents describe an **OFPPT class and online assessment platform** with institution-wide assumptions and a future multi-teacher extension. The owner's `DEC-3` answer narrows the MVP to a personal app for one teacher. The documents remain the technical baseline, but their institution/multi-teacher language is **superseded for MVP scope** by `DEC-3`:

- `software_requirements.md` § 10 and `database_relationships.md` § 3.10 describe future multi-teacher/multi-institution extensions. They are **not authorised** for this product.
- `DEC-2`'s approval statement uses the phrase "institution-wide". For this product, read that as **deployment-wide**: one number identifies one student across the whole installation. There is no institution entity to scope it to.
- The documents' "teacher hand-off" and "two teachers" scenarios are out of scope. The shared-profile model from `DEC-1` is still correct, but the hand-off rationale does not apply.

This is a **documentation drift**, not a code defect. The seven documents are not amended in this phase. A future documentation pass should reconcile the institution/multi-teacher wording with `DEC-3`; until then, this report is the authoritative record of the MVP scope.

### 2.4 The one-account requirement in plain terms

The owner is not asking for "a `SUPERADMIN` who can also see academic data" in the abstract. The owner is asking for **one login** that can:

- perform the platform-administration tasks the brother needs (account/role management, audit/security settings, whatever the platform side exposes); and
- perform teacher work (classes, students, enrollments, assessments, grading, appeals, dashboard).

The current schema stores one `roleId` per user. The current `authorize(...)` helper compares one `req.user.role` against an allowlist. The current `requirePermission` helper bypasses the permission check for `ADMIN`/`SUPERADMIN` but is not called by any production route. Therefore:

- if the account is `SUPERADMIN`, `authorize('TEACHER')` refuses it;
- if the account is `TEACHER`, `/api/admin/*` and `/api/superadmin/*` refuse it;
- if the account is `ADMIN`, it has neither the full platform capability nor academic access;
- there is no third state.

This is a **design gap**, not a bug that can be fixed by changing one string. It is discussed in § 7.1 and is the reason `A-1-g` is marked blocking.

---

## 3. DEC register

### 3.1 Status legend

| Status | Meaning |
| --- | --- |
| **APPROVED** | The owner selected an option. The decision is recorded; implementation may proceed only within the stated boundaries and only where separately authorised. |
| **PARTIAL** | Part of the decision is approved; the remainder is pending. Do not treat the pending part as approved. |
| **PENDING** | No answer. Do not assume a default, and do not implement a choice. |
| **CLARIFICATION** | The owner supplied context, not an option selection. It changes how a question must be answered; it does not approve a policy. |

The owner's option letters (`A`, `B`, …) are recorded as given. They are **not** the same labels as the pack's alternative IDs (`A-α`, `U-1`, `X-1`, etc.). The substance of each answer controls.

### 3.2 Summary table

| ID | Question (short) | Owner answer | Status | Primary consequence |
| --- | --- | --- | --- | --- |
| `DEC-1` | Adopt or withdraw `StudentProfile.ownerTeacherId`? | A — reject the column | **APPROVED** | Student access derives from `Enrollment`; no `ownerTeacherId` in migration 1. |
| `DEC-2` | Uniqueness scope of `studentNumber`? | A — global unique on `studentNumberNormalized` | **APPROVED** | Raw value stored for display; normalized value unique deployment-wide; numbers never reassigned. |
| `DEC-3` | One deployment = one institution? | A — personal app for the brother; one teacher; no institution/multi-tenant | **APPROVED** | No `Organization`, no tenant wiring, no additional teachers, no institution entity. |
| `DEC-4` | National identifier (`massarCode`/CNE) in MVP? | Internal, automatically generated student number; no government identifier | **APPROVED (2026-11-02, § 10)** | `studentNumber` is generated by the backend, globally unique via `studentNumberNormalized`, never client-supplied; no national-identifier column; `Enrollment` is the only membership. |
| `DEC-5` | Who may grant/revoke `TEACHER`? | Clarification — brother is `SUPERADMIN`+`TEACHER` on one account; no other approver; the one-account representation is a design issue | **CLARIFICATION** | No onboarding workflow; the single-role conflict must be designed; the pack's "SUPERADMIN only" policy is not approved. |
| `DEC-6` | Session/token lifetimes T1–T5? | Partial — persistent-login requirement; `T1`/`T2`/Remember Me approved as values (`O-1`–`O-3`); `O-4`/`O-5`/`O-6`/`O-10`/`O-12` approved as design decisions; `T3`–`T5` (`O-7`–`O-9`) **deferred to the academic domain**; `O-11` (implementation) pending | **PARTIAL** | Decisions recorded, none implemented; the runtime `T1` remains 60 s and cookies remain 2 h / 30 d; Phase 1 still blocked. |
| `DEC-7` | Authorise A-2 code changes? | Approved — bounded A-2 changes + regression tests | **APPROVED** | E-1, E-2, E-3, E-5 authorised within § 6; E-4 is `DEC-8`; the limiter and all new session values are not authorised (including implementation of `T2`/Remember Me). |
| `DEC-8` | Fix F-4 in Phase 1 or defer? | Approved — isolated F-4 fix; `sessionId` design + seven tests documented only | **APPROVED** | F-4 fix authorised as Phase 1 work; this phase documents the design/tests, does not implement them. |
| `DEC-9` | Persist refreshed access token from route handlers? | Approved — secure persistence with isolation/CSRF/rotation/no cross-user sharing/tests | **APPROVED** | Token persistence authorised within § 6; the limiter and all new session values are not authorised. |
| `DEC-10` | Merge on email when name/identifier disagrees? | Approved — no silent merge; conflicts stopped; import deferred to Phase 2 | **APPROVED** | Email match with disagreement becomes a manual conflict; privileged hard stop remains; no import code now. |

### 3.3 `DEC-1` — `StudentProfile.ownerTeacherId`

**Question.** Does the student profile carry an `ownerTeacherId` column (plus `@@unique([ownerTeacherId, studentNumberNormalized])`) as proposed in `phase_0_2_decision_closure.md` § 5, or is that proposal withdrawn in favour of the documented model where access is derived from `Enrollment`?

**Recorded owner answer.** **A — reject `ownerTeacherId`.** The column is not adopted. Student access is derived from `Enrollment`; teacher authority comes from `ClassGroup.teacherId` and `Assessment.teacherId`.

**Status.** **APPROVED.**

**What it settles.**

- `student_profiles` has no teacher foreign key. The shared-profile model is adopted.
- `StudentProfile.userId` remains `@unique` (1:1 identity). One user has at most one student profile.
- Class membership is represented only by `Enrollment`; there is no `StudentProfile.classId` or `User.classId`.
- The Phase 0.2 proposal in `phase_0_2_decision_closure.md` § 5 (lines 476, 516, 524, 640) is withdrawn.
- Migration 1 must not contain `ownerTeacherId`.

**Consequences.**

| Area | Effect |
| --- | --- |
| Schema | `student_profiles`: `userId` (UQ), `firstName`, `lastName`, `studentNumber`, `studentNumberNormalized`, `notes`, timestamps. No teacher FK. |
| Authorization | Teacher authority is `ClassGroup.teacherId` / `Assessment.teacherId`, enforced by the D-4 ownership guards. |
| Import | A student is matched by email/identifier, not by "which teacher owns the profile". |
| Multi-teacher | A future hand-off would be an ordinary enrollment change, not a profile transfer. This scenario is out of MVP scope under `DEC-3`, but the model is still correct. |

**What it does not authorise.** `DEC-2`'s uniqueness scope, `DEC-3`'s tenancy scope, `DEC-4`'s identifier column, any schema/migration change, or any edit to the seven architecture documents.

### 3.4 `DEC-2` — uniqueness scope of `studentNumber`

**Question.** Is `studentNumber` unique across the whole deployment, unique per academic year, or unique per owning teacher?

**Recorded owner answer.** **A — global uniqueness on `studentNumberNormalized`.** The raw value is stored for display; the normalized value is unique; numbers are never reassigned from one student to another.

**Status.** **APPROVED.**

**What it settles.**

- `student_profiles` gains `studentNumberNormalized String?` with a unique constraint, alongside `studentNumber String?` for display.
- Normalization is trim, collapse internal whitespace, and uppercase (per the pack's recommendation). The exact normalization function must be shared by validation and import.
- A number identifies one student for the life of the deployment. Reassignment is forbidden.
- Import matching can treat a number match as globally decisive; an identifier conflict is a real, reportable state (`DEC-10`).

**Terminology note.** The pack's approval statement says "institution-wide". Under `DEC-3` there is no institution entity; the correct reading for this product is **deployment-wide**. The constraint is still global; only the wording changes.

**Consequences.**

| Area | Effect |
| --- | --- |
| Schema | Two nullable columns, one unique index. `@@unique([studentNumberNormalized])`; `studentNumber` remains raw. **Nullability superseded 2026-11-02 by `DEC-4` (§ 10.3):** both columns are `NOT NULL` because every student receives a generated number. |
| Migration 1 | Greenfield, no backfill. The schema document currently shows only `studentNumber` and `@@unique([studentNumber])` (`database_schema.md` § 2.3, lines 106/110); it must be amended in a future documentation pass to add the normalized column. |
| Import | A number match is decisive; a disagreeing name/identifier is a conflict, not a merge (`DEC-10`). |
| UX | A mistyped existing number is rejected at entry, not discovered at report time. |
| Privacy | `studentNumber` holds the generated internal number (`DEC-4`, closed 2026-11-02): it is identifier-agnostic and never a national identifier. |

**What it does not authorise.** A national identifier (`DEC-4`), an institution entity (`DEC-3`), import code (Phase 2), or a schema/migration change in this phase.

### 3.5 `DEC-3` — one deployment, one institution, or a personal app?

**Question.** Does the owner confirm that one installation serves exactly one institution, so that student numbers, classes and teachers are institution-wide, and that multi-institution is out of scope?

**Recorded owner answer.** **A — this is a personal application for the owner's brother; one teacher; no institution and no multi-tenant scope.**

**Status.** **APPROVED.**

**Important difference from the pack's template.** The pack's proposed statement was "one deployment serves one institution" with a future `Organization` migration. The owner's answer is narrower: there is **no institution at all** in the product. This is not a rejection of the one-deployment simplicity; it is a stronger scope reduction. The pack's "future multi-institution via `Organization`" language is **not authorised** by this answer.

**What it settles.**

- No `Organization` table, no `organizationId`, no tenant middleware wiring, no institution admin.
- One teacher account. Additional teachers, co-teaching, membership tables and teacher onboarding are out of scope, not merely "post-MVP".
- `AcademicYear` remains an optional grouping for classes; it is not an institution-scoped entity.
- The product is deployed for one person's classroom use, not sold or operated as an institution platform.
- `DEC-2`'s global uniqueness is deployment-wide.

**Consequences.**

| Area | Effect |
| --- | --- |
| Schema | No tenant/organization columns. `ClassGroup.teacherId` still references the one teacher's `User`. |
| Roles | One teacher/operator account; no role-grant workflow; see `DEC-5`. |
| Documentation | The seven documents' institution/multi-teacher language is superseded for MVP scope; reconcile in a future pass. |
| Roadmap | Multi-teacher and multi-institution work is removed from the MVP plan, not deferred to a later phase. |
| Operations | One installation serves one classroom; a second classroom would be a separate deployment, not a new tenant. |

**What it does not authorise.** A national identifier (`DEC-4`), a multi-role schema, any academic code, or any change to the seven documents in this phase.

### 3.6 `DEC-4` — national identifier

> **CLOSED 2026-11-02 (revision 0.2.3.2).** The owner approved an automatically generated internal student number and rejected any government identifier. The final record is **§ 10**; the 0.2.3.1 pending record below is preserved verbatim as the state of the decision on 2026-11-01.

**Question.** Does the MVP store a national student identifier in a dedicated column, reuse `studentNumber` to hold whatever identifier the institution uses, or collect none?

**Recorded owner answer (2026-11-01).** **PENDING.** The owner does not yet know which identifier the brother uses. Do not assume CIN or Code Massar.

**Status (2026-11-01).** **PENDING** — superseded 2026-11-02 by § 10.

**What this meant at 0.2.3.1.**

- No `massarCode`, `cne`, `cin`, `nationalId` or equivalent column may be added by assumption.
- `studentNumber` remains the only external identifier, optional, identifier-agnostic.
- The owner's answer may later be "no dedicated column" (the pack's recommended X-1), "use `studentNumber` for the national value", or "add a dedicated column". None is selected.
- Migration 1's column set is not final. The conservative variant — `studentNumber` + `studentNumberNormalized`, no national identifier — is consistent with the current documents, but it is **not authorised** until the owner either answers `DEC-4` or explicitly accepts that variant with a future additive migration.
- Import identity resolution (Phase 2) must not assume a national identifier.

**What it does not authorise.** Any identifier column, any retention policy, any import matching rule beyond email/`studentNumber`, or migration 1.

### 3.7 `DEC-5` — who may grant/revoke `TEACHER`?

**Question.** Who may grant or revoke the `TEACHER` role on another account: any `ADMIN`, or `SUPERADMIN` only?

**Recorded owner answer.** **Clarification, not an option selection.** The brother is both `SUPERADMIN` and `TEACHER` on one account. There is no other person from whom approval is required. The single-role `User.roleId` model is a documented technical design issue.

**Status.** **CLARIFICATION.**

**What it settles.**

- There is no second approver and no onboarding workflow in the MVP. The pack's "SUPERADMIN only" policy is **not** approved as a product policy; it is simply irrelevant when there is only one operator.
- The one account must be able to perform both platform and teacher work. That is a requirement, not a schema decision.
- The single-role limitation is acknowledged by the owner and must be treated as a design issue, not hidden.

**What it does not settle.**

- How one account holds both roles. `User.roleId` is single-valued; `authorize` compares one role. The requirement cannot be met by the current model without a design change (§ 7.1).
- Which platform capabilities the brother actually needs. `SUPERADMIN` is stated, but the product may not need every platform-admin surface. That is a scope question, not an approval.
- The `ADMIN` self-assignment defect (`admin.service.js:148-207`, B-2). The owner's clarification does not fix it; it remains a documented code defect, separate from A-1-b and not authorised by this clarification.
- `A-1-b`'s original policy question. It is **deferred and not applicable** to the MVP: there is no second approver and no role-grant/onboarding workflow. The separate B-2 code defect remains; it is not an A-1 decision.

**What it does not authorise.** A multi-role schema, a composite role, `SUPERADMIN` access to academic routers, a role-grant workflow, or any auth code change.

### 3.8 `DEC-6` — session and token lifetimes

**Question.** Are the durations T1 = 10 min (access token), T2 = 12 h (session, absolute), T3 = 180 min (exam cap), T4 = 60 min (login lead), T5 = 30 s (submit grace) approved as deployment defaults, and is NFR-23's "8 h" corrected to match?

**Recorded owner answer (2026-11-01).** **PARTIAL.** The requirement to stay logged in across browser close is approved. The T1–T5 numbers are not approved. *(Superseded for `T2`/Remember Me on 2026-11-02 — § 11 — and for `T1` — § 12.)*

**Status (2026-11-02).** **PARTIAL.** Persistent-login requirement plus `O-1`/`O-2`/`O-3` approved as values and `O-4`/`O-5`/`O-6`/`O-10`/`O-12` approved as design decisions; `T3`–`T5` deferred to the academic domain; `O-11` (implementation) and `C-10` remain open.

> **Revision 0.2.3.4 (2026-11-02) — `O-1` approved at the value level.** `T1` = **600 seconds (10 minutes)**, configured as `TOKEN_ACCESS_TTL=10m` (or `600s`). This is a **value decision only**: implementation is not authorised (`O-11`), and the effective runtime value remains **60 seconds** until it is. The C-10 session-expiry requirement recorded in § 12.2 is an unresolved implementation requirement for that later work. `O-1` does not change `T3`–`T5`, `DEC-6-R`, `O-5`, `O-6`, `O-10`, `O-11` or `O-12`.

> **Revision 0.2.3.5 (2026-11-02) — `O-4`, `O-5` and `O-6` approved as design decisions.** Refresh-cookie persistence is persistent by default with one absolute deadline (`INV-S1`); Next.js is the sole browser-cookie writer; CSRF stays session-scoped with a per-mutation handshake and a single retry. Full record: § 13. Implementation is **not** authorised (`O-11`) and the runtime behaviour is unchanged: 2 h / 30 d cookies, `T1` 60 s.

> **Revision 0.2.3.6 (2026-11-02) — `O-10` and `O-12` approved; `T3`–`T5` deferred.** NFR-23 is decided as **12 h** defined as the normal absolute session lifetime (`T2` unchanged); the `S-1` fix is decided **as a design only** (token-purpose separation, `sessionId` on refresh tokens, middleware rejection of non-access tokens) and is not implemented. `T3`/`T4`/`T5` are exam product parameters, **deferred out of `DEC-6`** (§ 14.3). `O-11` and `C-10` remain open.

> **Revision 0.2.3.3 (2026-11-02) — `O-2` and `O-3` approved; `DEC-6` is still open.** The owner approved **`O-2`**: `T2` = **12 hours**, **absolute and non-sliding**, measured from authentication; refresh-token rotation inherits the original absolute deadline and never computes `now + 12 h`; refreshing or using the session does not extend it. The owner also approved **`O-3`**: when Remember Me is explicitly selected, the session lifetime is **30 days**, also **absolute and non-sliding**; rotation inherits the original 30-day deadline; it is not an indefinitely valid session. These are **value decisions only**. `T1`, `T3`, `T4`, `T5`, `DEC-6-R`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain pending, and no implementation is authorised. Full record: § 11.

**What is approved.**

- The product requirement: a login should survive a browser close; the brother should not have to log in again every time he reopens the browser.
- This is a **persistence** requirement, not a specific duration. It may imply a persistent refresh cookie (Max-Age) rather than a session cookie, but the exact mechanism is a design question.
- **`O-2` (approved 2026-11-02):** `T2` = 12 h absolute, non-sliding, inherited by rotation, with no idle timeout. This is a **value and shape** decision; it does not authorise the schema, cookie or rotation code changes that would implement it (`O-11` remains pending).
- **`O-1` (approved 2026-11-02):** `T1` = 600 s (10 min), configured as `TOKEN_ACCESS_TTL=10m` or `600s`. This is a **value decision only**; the runtime value remains 60 s, and no token-lifetime or configuration change is authorised (`O-11` remains pending). See § 12.
- **`O-3` (approved 2026-11-02):** Remember Me = 30 d absolute, non-sliding, inherited by rotation. The 30-day ceiling applies only when the user explicitly selects Remember Me; it is not an indefinite session. The pack's related sentence that persistence no longer depends on Remember Me is **`DEC-6-R` (`O-4`)** and is **not** approved.
- **`O-4` (approved 2026-11-02):** the refresh cookie is **persistent by default**, `Max-Age` = the remaining absolute lifetime; Remember Me only raises the ceiling to 30 d; rewrites and rotations never extend the deadline (`INV-S1`, § 13.2). Design only — no cookie change is authorised.
- **`O-5` (approved 2026-11-02):** Next.js is the **sole browser-cookie writer** through one shared helper; the backend is the token issuer only; attributes and lifetimes per § 13.3. Design only.
- **`O-6` (approved 2026-11-02):** the CSRF cookie stays **session-scoped**, bound to `sha256(refreshToken)` with the `ps-anon-id` fallback; exactly one handshake and one retry on `403 EBADCSRFTOKEN`, never a logout. Design only.

**What is not approved.**

- T3 = 180 min, T4 = 60 min, T5 = 30 s. None of these values may be applied. (`T1` = 600 s is now approved as a value only; it is still not applied.)
- ~~`DEC-6-R`~~ **DECIDED 2026-11-02 (`O-4`, § 13)** — persistent by default with one absolute deadline (`INV-S1`); implementation not authorised.
- ~~`O-5`~~ and ~~`O-6`~~ **DECIDED 2026-11-02 (§ 13)** — Next owns browser-cookie writing; CSRF stays session-scoped with a per-mutation handshake. Still pending: `O-10` (NFR-23 correction), `O-11` (implementation change set) and `O-12` (`S-1` fix).
- NFR-23's correction from 8 h to 12 h. `O-10` remains pending; the NFR-23 text is not changed by `O-2`.

**Consequences — four separate concerns.**

| Concern | Status | What it means | What may proceed now |
| --- | --- | --- | --- |
| Persistent login across browser restarts | **APPROVED requirement** (`DEC-6`, partial) | The brother should not have to log in again after closing the browser. This is a product requirement, not a duration. | `T2` and Remember Me are decided as values (12 h / 30 d absolute) and the persistence mechanism is decided (`O-4`, 2026-11-02), but nothing implements them; implementation is not authorised (`O-11`). |
| Exact T1–T5 values | **T1, T2 and Remember Me APPROVED as values; T3–T5 NOT APPROVED** | `T1` = 600 s (10 min; runtime still 60 s), `T2` = 12 h absolute and Remember Me = 30 d absolute are approved (2026-11-02). T3 = 180 min, T4 = 60 min and T5 = 30 s are proposals only. NFR-23 stays "8 h" until `O-10`. | No implementation. The approved values may be used for design and test planning only; the current 2 h / 30 d / 60 s code behaviour must be preserved until `O-11`. |
| Bounded configuration changes (`DEC-7`: E-1, E-2, E-3, E-5) | **APPROVED, existing defaults only** | Make the lifetimes read configuration and fix the access-cookie lifetime. | May proceed with the current effective lifetimes preserved at every site; the mechanism does not itself choose a new lifetime. |
| Secure access-token persistence (`DEC-9`) | **APPROVED within its security constraints** | Write the refreshed access-token cookie from the `verifySession` handlers. | May proceed; it reduces refresh volume. It does **not** by itself implement persistent login across browser restarts. |

The refresh-cookie lifetime and browser-persistence semantics are **separate** from access-token persistence. `DEC-9` writes the access-token cookie; it does not change the refresh cookie's `Max-Age` or whether the refresh cookie survives a browser restart. `DEC-6`'s approved requirement is therefore not satisfied by `DEC-9` alone. The `T2`/Remember Me decision does not change this: a persistent cookie and its alignment are still `DEC-6-R`.

The exam-session analysis in the pack (a 2 h session fails a 180-minute exam plus a 60-minute lead) remains valid. `T2` = 12 h is now approved, so that arithmetic fits, but `T3`/`T4` are still pending and no code implements the session change. `T1` = 600 s is likewise approved as a value only and is not applied.

**What it does not authorise.** Any implementation of `T1`/`T2`/Remember Me or of the approved `O-4`/`O-5`/`O-6` designs, any `T3`/`T4`/`T5` value, any change to NFR-23, any cookie-lifetime or `SameSite` change, or any code change beyond `DEC-7`/`DEC-9`'s bounded scope.

> **Pointer (2026-11-02) — `O-4`/`O-5`/`O-6` decided.** The verification is in `dec_6_persistent_login_owner_decision_pack.md` **§ 12**; the owner approved all three as design decisions on 2026-11-02 — see **§ 13** for the exact scope, the `INV-S1` deadline invariant, the approved cookie attributes and the continuing non-authorisation of implementation (`O-11`).

### 3.9 `DEC-7` — bounded A-2 code changes

**Question.** Are five additive edits to authentication code authorised in Phase 1 (E-1…E-5), given that `implementation_roadmap.md` § 0.1 constraint 1 and item 1.9 both state that authentication code and session logic are not modified?

**Recorded owner answer.** **APPROVED.** The bounded A-2 changes and their regression tests are authorised.

**Status.** **APPROVED.**

**Authorised scope (the pack's Y-1).**

| Edit | What it changes | File(s) |
| --- | --- | --- |
| **E-1** | Cookie lifetimes read configuration instead of literals; the access cookie no longer receives the refresh lifetime (B-5). | `backend/src/modules/auth/controllers/auth.controller.js` |
| **E-2** | The six database expiry sites read `TOKEN_ACCESS_TTL` / `TOKEN_REFRESH_TTL` instead of the `rememberMe ? 30 d : 2 h` literal. | `backend/src/modules/auth/services/auth.service.js` + config |
| **E-3** | Frontend cookie lifetimes read configuration instead of the 2 h / 15 min literals. | `frontend/lib/session.js`, `frontend/actions/auth.js` (+ `proxy.js` where the cookie is written) |
| **E-5** | Refreshed access tokens are persisted from `verifySession` route handlers (also `DEC-9`). | Route handlers + a shared cookie helper |

**Not authorised by `DEC-7`.**

- **E-4** (the F-4 deduplication key). It is `DEC-8`, not `DEC-7`.
- `T1`/`T3`–`T5` values, and implementation of the approved `T2`/Remember Me values (`O-11`).
- The A-3 limiter design or any limiter threshold.
- Any change to CSRF, PASETO, hashing or refresh-rotation logic.
- Any schema, migration, dependency, or academic-domain change.

**Defaults.** `DEC-7` authorises the configuration mechanism, not new values. Every effective lifetime must remain what it is today until the remaining `DEC-6` session decisions and the implementation authorisation (`O-11`) are given. `T2` = 12 h and Remember Me = 30 d are approved as values only; `DEC-7` does **not** implement them, and it does **not** implement persistent login across browser restarts, which depends on the refresh-cookie semantics in § 3.8.

**Consequences.** The roadmap's "no code change" sentence is falsified and must be rewritten in a future documentation pass. The changes are additive and bounded; the refresh path stays `access_only` and non-rotating. The WebAuthn challenge-cookie 5-minute override (`auth.controller.js:553-593`) must survive any shared cookie helper.

### 3.10 `DEC-8` — F-4 fix sequencing

**Question.** Is the F-4 cross-user token-disclosure defect fixed in Phase 1 — before any academic route renders data behind `getUser()` — or carried to Phase 5 as the roadmap currently implies?

**Recorded owner answer.** **APPROVED.** The F-4 fix is isolated in Phase 1; the `sessionId` design and the seven tests are documented.

**Status.** **APPROVED.**

**What it settles.**

- F-4 is a Phase 1 prerequisite, not Phase 5 work.
- The fix is a standalone commit with its own tests, not mixed into feature work.
- The design is the `sessionId`-keyed deduplication described in § 6.2; the seven tests are listed there.
- In this phase, only the design and tests are documented. No code is changed.

**Why it matters.** The current key is `accessDecoded.id`, which is `undefined`; the map is module-scoped, so every user shares the key `"undefined"`. Two concurrent proactive refreshes can make one user's request execute as another user. Phase 1 is the first phase that renders academic data behind `getUser()`, so the defect must be closed before that.

**What it does not authorise.** Token persistence (`DEC-9`), limiter changes (A-3), a backend change (the correctness fix needs none), or any feature work in the same commit.

### 3.11 `DEC-9` — token persistence

**Question.** Do the `verifySession` route handlers persist the refreshed access token in their response, so that T1 actually reduces exam-path refresh volume, or is the current per-request refresh accepted?

**Recorded owner answer.** **APPROVED.** Secure token persistence is authorised, with isolation, CSRF, rotation, no cross-user sharing, and tests.

**Status.** **APPROVED.**

**What it settles.**

- A refreshed access token is written to the response from the route handlers that already perform `verifySession`, using the same cookie attributes as the proxy.
- A single shared cookie helper is required so the proxy and the handlers cannot drift.
- The cookie keeps `httpOnly`, `sameSite` and `secure` as today; no token is exposed to JavaScript.
- Security constraints are part of the approval: per-session isolation, CSRF semantics unchanged, refresh rotation unchanged, no cross-user sharing, and tests for each.
- This is E-5; `DEC-7` authorises the bounded edit, `DEC-9` specifies the persistence and its security requirements.
- **Boundary:** this is access-token persistence, not persistent login across browser restarts. The refresh cookie's lifetime and browser-persistence semantics are `DEC-6` concerns and remain unchanged (§ 3.8).

**What it does not authorise.** Limiter thresholds (A-3), `T1`/`T3`–`T5` values or implementation of the approved `T2`/Remember Me values (`DEC-6`, `O-11`), CSRF/PASETO/hashing/rotation logic changes, or any academic-domain work.

### 3.12 `DEC-10` — import conflict policy

**Question.** When an imported row matches an existing account by email but its name or student number disagrees, does the row enroll automatically (BR-3.17's default), or is it held for manual review?

**Recorded owner answer.** **APPROVED.** There is no silent email merge. A conflict is stopped and reported; the import feature is deferred to Phase 2.

**Status.** **APPROVED.**

**What it settles.**

- An email match whose name or student number disagrees with the existing profile is **not** merged and **not** auto-enrolled. The row is reported as a conflict and resolved manually.
- BR-3.17's default `EXISTING_STUDENT → ENROLL_EXISTING` is overridden for the disagreeing case. *(Extended 2026-11-06 by § 21.2: the override is no longer limited to the disagreeing case — **no** email match enrols, agrees or not, and `EXISTING_STUDENT`/`ENROLL_EXISTING` survive only for the non-email number lookup of `BR-3.14`.)*
- BR-3.18's privileged-account hard stop remains: an `ADMIN`/`SUPERADMIN`/`TEACHER` email is `PRIVILEGED_EMAIL_CONFLICT`, only `SKIP` is legal, and there is no override. *(Amended 2026-11-06 — the marker `PRIVILEGED_EMAIL_CONFLICT` is withdrawn; the refusal now arrives as the uniform `STUDENT_EMAIL_TAKEN` conflict of § 20.2, and `SKIP`-only still holds.)*
- The import feature is Phase 2. No import code, schema or route is created now.
- The known limitation remains: a sibling without a distinct email cannot be added as a student under the current rules. The owner acknowledged this in the decision pack's approval statement.

**What it does not authorise.** The identifier scheme (`DEC-2`/`DEC-4`), a change to BR-3.18, import code now, or any edit to `business_rules.md` in this phase.

### 3.13 Cross-DEC consistency notes

1. **`DEC-1` and `DEC-2` are coherent; `DEC-3` changes their vocabulary.** The shared-profile model and the global normalized number are compatible. `DEC-3`'s personal-app scope means "global" is deployment-wide, not institution-wide. Do not reintroduce an institution entity to justify the word "institution".
2. **`DEC-2` and `DEC-4` are separate.** `DEC-2` settles the uniqueness of `studentNumberNormalized`; `DEC-4` settles whether a *separate* national identifier exists. Approving `DEC-2` does not approve a national identifier.
3. **`DEC-3` and `DEC-5` are coherent but incomplete.** One teacher and no second approver are consistent. The one-account `SUPERADMIN`+`TEACHER` requirement is not satisfied by the single-role schema; that is the open design issue.
4. **`DEC-6`, `DEC-7` and `DEC-9` are related but distinct.** `DEC-6` has an approved *requirement* (stay logged in across browser close), approved *values* for `T1`, `T2` and Remember Me (`O-1`/`O-2`/`O-3`, 2026-11-02), unapproved *values* for T3–T5, and a decided-but-unimplemented cookie/CSRF design (`O-4`/`O-5`/`O-6`, 2026-11-02, § 13). `DEC-7` authorises the configuration mechanism for the existing lifetimes. `DEC-9` authorises secure access-token persistence from route handlers. The mechanism can be built with existing defaults, but no new defaults may be implemented until `O-11`, and `DEC-9` does not by itself implement browser-restart persistence.
5. **`DEC-8` and `DEC-9` are separate fixes.** F-4 is the deduplication key and `userId` mapping; token persistence is the cookie write from route handlers. They touch overlapping frontend files but solve different defects. Do not bundle them into one commit if separability can be preserved.
6. **`DEC-10` is Phase 2.** It does not unblock Phase 1 and does not authorise import code. It fixes the policy that Phase 2 must implement.
7. **No DEC approves the academic domain.** The approvals are about identity, sessions, and import policy. They do not authorise classes, assessments, attempts, grading, results, appeals or dashboards.

---

## 4. A-1-a…A-1-i review

### 4.1 Reading rules (count discipline)

- **A-1 has nine sub-decisions:** `A-1-a` … `A-1-i`. The earlier "eight" counted only the § 3.8 table; `A-1-i` appears in the § 7 code-edit list. The correct count is nine.
- **The eight-row table is not the sub-decision list.** The "Platform permissions — explicitly NOT granted to `TEACHER`" table has eight rows (`users`, `roles`, `permissions`, `invitations`, `audit-logs`, `security`, `settings`, `webhooks`). It is a permission-exclusion table, not the nine A-1 questions.
- **The `TEACHER` grant is 15 academic + 2 account permissions = 17 total.** It is not "17 academic". The 15 academic permissions are `classes:read/write`, `students:read/write`, `enrollments:read/write`, `imports:read/write`, `assessments:read/write`, `grading:read/write`, `appeals:read/write`, `dashboard:read`; the 2 account permissions are `profile:read/write`.
- **The owner's clarification does not approve all nine.** It makes `A-1-b` **deferred and not applicable** (no second approver, no role-grant/onboarding workflow) and creates the `A-1-g` requirement (one account, both capabilities). It does not answer `A-1-a`, `A-1-c`, `A-1-d`, `A-1-f`, `A-1-h` or `A-1-i`, and it does not approve the pack's recommended answers. `A-1-e` is settled by NFR-21 and the existing design, not by an owner approval.
- **A-1 as a whole is not signed.** The nine items are assessed below; none should be described as "owner-approved" unless this report says so explicitly.

### 4.2 Summary table

| ID | Short question | Status | Blocking Phase 1? | Single-role conflict? |
| --- | --- | --- | --- | --- |
| `A-1-a` | May `SUPERADMIN` access academic data? | **UNDECIDED / NEEDS DESIGN** | **Yes** | **Yes** — the answer determines whether the one account can reach academic routes. |
| `A-1-b` | Who may grant/revoke `TEACHER`? | **DEFERRED / NOT APPLICABLE FOR MVP (NO OWNER ACTION)** | No | Indirect — bootstrap depends on `A-1-g`; B-2 is a separate code defect. |
| `A-1-c` | Do `enrollments:*` permissions exist? | **NEEDS WORK (ENGINEERING)** | Yes (role seed) | No |
| `A-1-d` | Is `publish-results` `assessments:write` or `grading:write`? | **NEEDS WORK (CONSISTENCY)** | Yes (route design) | No |
| `A-1-e` | May a teacher read audit logs scoped to own classes? | **SATISFIED — NO ACTION (NFR-21 / EXISTING DESIGN)** | No | Indirect — platform audit access depends on `A-1-g`, not on A-1-e. |
| `A-1-f` | Is the `USER`/`TEACHER` webhook residual acceptable? | **UNDECIDED (DOC/TEST CONTRADICTION)** | No (but must be settled before AC-31 tests) | No |
| `A-1-g` | May one person hold both `ADMIN` and `TEACHER`? | **UNDECIDED / BLOCKING** | **Yes** | **Yes** — the owner requires `SUPERADMIN`+`TEACHER`; the schema allows one role. |
| `A-1-h` | How is the first teacher bootstrapped in production? | **NEEDS WORK (OPS/ENGINEERING)** | Yes | **Yes** — which role(s) to assign at bootstrap. |
| `A-1-i` | Must `/teacher/security` exist before the redirect points at it? | **NEEDS WORK (PREREQUISITE)** | Yes | No (but depends on the role design). |

### 4.3 `A-1-a` — `SUPERADMIN` access to academic data

**Original sub-question (verbatim).**

> May `SUPERADMIN` access academic data (support/break-glass), or is `authorize('TEACHER')` absolute?

**Current behaviour.**

- `authorize(...allowedRoles)` is a strict allowlist: it compares `req.user.role` against the supplied roles (`auth.middleware.js:137`). `authorize('TEACHER')` does **not** admit `SUPERADMIN`.
- `requirePermission(name)` bypasses the permission check for `ADMIN` and `SUPERADMIN` (`auth.middleware.js:123-126`). No production route calls `requirePermission`; the only call sites are `__tests__/middleware.test.js`.
- Academic routers do not exist yet, so there is no live route to test.
- `api_contracts.md` § 1.1 says `ADMIN`/`SUPERADMIN` receive 403 from academic endpoint groups. `phase_0_2_decision_closure.md` R-11 expects the same for `SUPERADMIN`.

**Actual product requirement.**

The owner's clarification says the brother is `SUPERADMIN` **and** `TEACHER` on one account. If the account's role is `SUPERADMIN`, strict `authorize('TEACHER')` denies him academic access. If the account's role is `TEACHER`, he loses the platform-admin capability. The requirement is not "let every `SUPERADMIN` into academic data"; it is "make this one account able to do both". The pack's recommended "strict exclusion for the MVP; support = temporary audited promotion" does **not** satisfy the owner's one-account requirement, because a temporary promotion would replace the account's `SUPERADMIN` role (single-valued) rather than supplement it.

**Status.** **UNDECIDED / NEEDS DESIGN.** This is not a simple yes/no. The real question is the one-account representation in § 7.1.

**Single-role conflict.** **Yes.** The answer cannot be implemented without deciding how one account holds both capabilities.

**What would close it.** A design decision on the one-account representation (§ 7.1), followed by explicit authorisation of the chosen authorization mechanism. Two accounts are not an acceptable solution under the owner's requirement and are not considered here.

### 4.4 `A-1-b` — who may grant/revoke `TEACHER`

**Original sub-question (verbatim).**

> Who may grant/revoke `TEACHER`: any `ADMIN`, or `SUPERADMIN` only?

**Current behaviour (verified).**

- `AdminService.updateUserRole` (`admin.service.js:148-207`) has exactly two role guards: it refuses to assign the `SUPERADMIN` role unless `actorRole === 'SUPERADMIN'` (`:158-162`), and it refuses to modify a target whose current role is `SUPERADMIN` unless `actorRole === 'SUPERADMIN'` (`:173-178`).
- There is no `TEACHER` guard and no self-assignment guard. An `ADMIN` can assign `TEACHER` to any non-`SUPERADMIN` target, including its own account; because `User.roleId` is single-valued, this **replaces** the target's role rather than stacking capabilities.
- A `SUPERADMIN` can assign `TEACHER` to a `SUPERADMIN` target (including itself), and can demote another `SUPERADMIN`. There is no last-`SUPERADMIN` guard.
- `PATCH /api/admin/users/:id/role` is gated `authorize('ADMIN','SUPERADMIN')` (`admin.routes.js:21-22`); `PATCH /api/superadmin/users/:id/role` is gated `authorize('SUPERADMIN')` (`superadmin.routes.js:31`). Both call the same service. The full matrix is in § 7.8.

**Actual product requirement.**

There is one operator and no second approver (`DEC-5`). A role-grant/onboarding workflow is **deferred and not applicable** to the MVP. The role can be seeded or assigned during the one-time bootstrap. The original policy question ("who may grant/revoke `TEACHER`") therefore needs no owner answer. The code defect B-2 is a **separate engineering item**: it covers self-assignment, the single-role capability swap, and the last-`SUPERADMIN` lockout. It is not an A-1 decision and is not authorised by `DEC-7`/`DEC-8`/`DEC-9`.

**Status.** **DEFERRED / NOT APPLICABLE FOR MVP — NO OWNER ACTION.** The role-grant/onboarding workflow is deferred. B-2 remains documented, not fixed.

**Single-role conflict.** Indirect. The bootstrap path depends on `A-1-g` (which role(s) the one account receives).

**What would close it.** Nothing on the product side: no role-grant workflow is needed for the MVP. B-2 needs its own engineering authorisation and tests if the owner wants it fixed. Do not implement the pack's "`SUPERADMIN` only" policy as if the owner approved it, and do not treat B-2 as an A-1 approval.

### 4.5 `A-1-c` — `enrollments:*` permissions

**Original sub-question (verbatim).**

> Do `enrollments:*` permissions exist, or do enrollment writes ride on `classes:write`/`students:write`?

**Current behaviour.**

- The Phase 0.1 permission list omits `enrollments:read`/`enrollments:write`; the corrected Phase 0.2 matrix includes them.
- `system_architecture.md` line 246 still lists the `TEACHER` permissions without `enrollments:*`.
- `requirePermission('enrollments:write')` would always fail if the permission row does not exist. No production route calls `requirePermission` today, so the defect is latent.

**Actual product requirement.**

Enrollment writes are core teacher work. The permission set must be internally consistent: either the routes use `enrollments:*`, or they explicitly ride on `classes:write`/`students:write`. The pack recommends adding `enrollments:read`/`enrollments:write`, which brings the academic set to 15. This is an engineering consistency decision, not a product decision.

**Status.** **NEEDS WORK (ENGINEERING).** The corrected matrix includes the permissions; the seed and the `system_architecture.md` list must match.

**Single-role conflict.** No.

**What would close it.** Add `enrollments:read`/`enrollments:write` to the role seed and update the permission list in the architecture document during a future documentation pass. Authorise the role seed as part of A-1.

### 4.6 `A-1-d` — `publish-results` permission

**Original sub-question (verbatim).**

> Is `publish-results` `assessments:write` or `grading:write`?

**Current behaviour.**

- `api_contracts.md` § 1.1 groups `/api/results*` with `grading:write` for the teacher's publish action.
- `phase_0_2_decision_closure.md` § 3.3/§ 3.4/§ 3.8 and the Phase 0.2 pack recommend `assessments:write` because publishing changes visibility, not score. `phase_0_1_review.md` § 3.3 instead groups `publish-results` with the `grading:write` score-changing endpoints, so it does not support that recommendation.
- No route exists, so there is no runtime conflict yet.

**Actual product requirement.**

Publishing results changes visibility, not the score. `assessments:write` is the semantically correct permission. This is a documentation/route-design consistency decision.

**Status.** **NEEDS WORK (CONSISTENCY).** Choose one spelling before the route is implemented; the recommendation is `assessments:write`.

**Single-role conflict.** No.

**What would close it.** Amend `api_contracts.md` § 1.1 in a future documentation pass and use `assessments:write` in the route. No owner product decision is needed.

### 4.7 `A-1-e` — teacher-scoped audit logs

**Original sub-question (verbatim).**

> May a teacher read audit logs scoped to own classes?

**Current behaviour (verified).**

- There is no teacher-scoped audit-log endpoint. `audit-logs:read` is a platform permission, and `/api/admin/*` is gated `authorize('ADMIN','SUPERADMIN')` (`admin.routes.js:21-22`). A `TEACHER`-only account is refused.
- A `SUPERADMIN` can read the platform audit log through the admin surface; the one account's access depends on the role design (`A-1-g`), not on a teacher-scoped endpoint.
- NFR-21 states: "No teacher-accessible route may read or mutate platform users, roles, invitations, API keys, webhooks or audit logs." The original A-1-e recommendation was "No" (no `audit-logs:read`, even scoped).

**Actual requirement — three separate questions.**

1. **Is a teacher-scoped audit endpoint required for this MVP?** **No.** No product requirement asks for one; audit logs are an operator/security function, and NFR-21 forbids a teacher-accessible audit-log route. The original A-1-e recommendation is "No".
2. **Does the current design already satisfy that requirement?** **Yes.** There is no scoped endpoint, `audit-logs:read` is platform-only, and `TEACHER` is refused by the platform admin router. A `SUPERADMIN` retains the platform audit view.
3. **Is any engineering work necessary?** **No.** No endpoint, permission, seed, route or test is needed for A-1-e. The only related question is whether the one account retains platform audit access under the chosen role design (`A-1-g`), which is a role-design consequence, not an A-1-e task.

**Status.** **SATISFIED — NO ACTION (SETTLED BY NFR-21 / EXISTING DESIGN).** This is not an owner decision and must not be listed as pending.

**Single-role conflict.** Indirect. Platform audit access depends on whether the account holds `SUPERADMIN` (`A-1-g`); it does not create a teacher-scoped audit requirement.

**What would close it.** Nothing. If the owner later asks for a teacher-scoped audit view, that is a new feature request with its own scope and authorisation, not this A-1 item.

### 4.8 `A-1-f` — `USER`/`TEACHER` webhook residual

**Original sub-question (verbatim).**

> Is the `USER`/`TEACHER` residual on `/api/webhooks` acceptable?

**Current behaviour.**

- `/api/webhooks` has no role gate; a `TEACHER` reaches it today (F-11). The same residual was accepted for students (A-12).
- `software_requirements.md` AC-31 says a `TEACHER` token receives `403` from `/api/webhooks`. That is **not true today**: the endpoint has no role gate. The pack's A-1-f asks whether to accept the residual, but AC-31 still states the opposite.
- `system_architecture.md` line 246 explicitly does **not** grant `webhooks:*` to `TEACHER`, but the endpoint never checks permissions, so the exclusion does not deny access.

**Actual product requirement.**

Webhooks are an integration feature, not academic work. For a one-operator app, the practical risk is low, and the brother as `SUPERADMIN` can access webhooks anyway. But the documentation and the acceptance criterion must agree. There are two coherent outcomes:

1. **Accept the residual** for `TEACHER` and amend AC-31 to say so (the pack's recommendation).
2. **Deny it** with a role gate on `/api/webhooks`, which is a change outside the minimal A-1 design.

**Status.** **UNDECIDED (DOC/TEST CONTRADICTION).** The owner did not answer A-1-f, and AC-31 currently asserts a 403 that the code does not produce.

**Single-role conflict.** No.

**What would close it.** Choose option 1 or 2. If option 1, amend AC-31 and document the residual; if option 2, authorise the route change. Do not write an AC-31 test against the current code without resolving the contradiction.

### 4.9 `A-1-g` — one person holding both roles

**Original sub-question (verbatim).**

> May one person hold both `ADMIN` and `TEACHER`?

**Current behaviour.**

- `User.roleId` is `String?` and the relation is single-valued (`schema.prisma:16`, `:39`). A user has exactly one `UserRole`.
- `authenticate` resolves one role and its permissions per request; `authorize` compares `req.user.role` against the allowlist.
- `requirePermission` bypasses `ADMIN`/`SUPERADMIN`, but no production route uses it.
- Today the answer to the literal question is **no**. The pack recommended accepting that "no" for the MVP and recording the limitation.

**Actual product requirement.**

The owner requires the brother to be **`SUPERADMIN` and `TEACHER` on one account**. This is stronger than the original `ADMIN`+`TEACHER` question: the account needs the highest platform privilege and the teacher capability. The pack's recommended "accept no" is now **incompatible** with the owner's requirement. The requirement cannot be satisfied by the current schema, and it cannot be satisfied by "temporarily promoting" the account because the role is single-valued.

**Status.** **UNDECIDED / BLOCKING.** This is the central technical design issue.

**Single-role conflict.** **Yes — blocking.**

**What would close it.** A design decision among the options in § 7.1, followed by explicit authorisation. The decision must specify:
- how the one account's roles/capabilities are represented;
- how `authorize` and `requirePermission` treat the combined account;
- whether any other account could receive the same combination (separation-of-duties);
- how the role is bootstrapped and audited.

### 4.10 `A-1-h` — first teacher bootstrap in production

**Original sub-question (verbatim).**

> How is the first teacher bootstrapped in production?

**Current behaviour.**

- `backend/prisma/seed.js` refuses production outright (`NODE_ENV === 'production'` throws) and requires `ALLOW_DEMO_SEED=true` outside production (`seed.js:346-351`).
- There is no production-safe role seed or account-bootstrap path.
- `PATCH /api/admin/users/:id/role` requires an existing `ADMIN`/`SUPERADMIN` session. With one account, there is a chicken-and-egg problem: the account must exist before it can be promoted, and the promoter must already have a role.

**Actual product requirement.**

A single production account must be created and given the required role(s) without a demo seed. This is an ops/engineering requirement, not a product decision. The bootstrap must be idempotent and documented, and it must not create demo users.

**Status.** **NEEDS WORK (OPS/ENGINEERING).** The pack recommends a separate idempotent role seed plus a promotion runbook. That is still the right shape, but it depends on `A-1-g` (which role(s) to assign).

**Single-role conflict.** **Yes.** The bootstrap cannot assign "both" roles until the one-account representation is settled.

**What would close it.** Authorise a production-safe role seed and a one-time account bootstrap (CLI or documented runbook). Specify the exact role(s) and the audit trail. Do not use `seed.js` in production.

### 4.11 `A-1-i` — `/teacher/security` page

**Original sub-question (verbatim, § 7 code-edit list).**

> `/teacher/security` must exist before `getRoleSecurityUrl` points at it (F-32 loop)

**Question form used in the decision pack (§ 5.1).**

> Must `/teacher/security` exist before `getRoleSecurityUrl` points at it (F-32 redirect loop)?

**Current behaviour.**

- `frontend/lib/roles.js` defines only `SUPERADMIN`, `ADMIN`, `USER` (`roles.js:1-5`).
- `getRoleSecurityUrl` returns `/superadmin/security` for `SUPERADMIN`, `/admin/security` for `ADMIN`, and `/account/security` for everything else (`roles.js:20-25`).
- `getPostLoginUrl` returns `/superadmin`, `/admin`, or `/account` (`roles.js:27-32`). A `TEACHER` falls through to `/account`.
- `/account` gates on `[ROLES.USER]` only. A `TEACHER` redirected to `/account/security` is re-gated by the same layout → self-redirect loop (F-32).
- There is no `frontend/app/teacher/**` directory (glob returned no files). `/account/security` exists, but it is not a valid landing page for a `TEACHER`.

**Actual product requirement.**

If the `TEACHER` role is used, the security page must exist before `getRoleSecurityUrl` points at it. This is a prerequisite, not a product choice. The Phase 1 shell must include `/teacher/security` (and the `/teacher` layout) before the routing helper gains the `TEACHER` branch.

**Status.** *(Updated 2026-11-05 — supersedes the earlier status preserved below.)* **DELIVERED; AUTHORIZED — 2026-11-05.** The `/teacher` shell and `/teacher/security` page now exist, and on **2026-11-05** the owner **authorised** the **existing** `TEACHER` routing branches, the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. **Authorisation is not acceptance:** live verification remains **`PARTIALLY VERIFIED — NOT ACCEPTED`**. *(Historical — accurate when recorded: "`NEEDS WORK (PREREQUISITE). The page does not exist; the routing branch is not authorised.`")*

**Single-role conflict.** No direct conflict, but the route depends on the role design and the A-1 routing authorisation.

**What would close it.** Authorise the Phase 1 shell and create `/teacher/security` before adding the `TEACHER` branch to `getRoleSecurityUrl`/`getPostLoginUrl`. Add a regression test that a `TEACHER` lands on `/teacher`, not in a redirect loop.

### 4.12 Cross-cutting A-1 findings

1. **`authorize` is a strict allowlist; `requirePermission` is a bypass.** `authorize('TEACHER')` excludes `SUPERADMIN`. `requirePermission` admits `ADMIN`/`SUPERADMIN` before checking the permission. No production route calls `requirePermission`, so the second layer is currently unexercised. Any academic router must use `authorize('TEACHER')` first, then `requirePermission` for high-risk actions; a router protected only by `requirePermission` would admit any `ADMIN`/`SUPERADMIN`.
2. **The permission count is 15 academic + 2 account = 17.** `system_architecture.md` line 246 omits `enrollments:*`; the corrected Phase 0.2 matrix includes them. The seed must match the corrected matrix.
3. **AC-31 contradicts the webhook residual.** The criterion says `TEACHER` gets 403 from `/api/webhooks`; the endpoint has no role gate. Resolve before writing the test.
4. **`User.roleId` is single-valued.** The owner's `SUPERADMIN`+`TEACHER` requirement is not expressible today. This is the main blocker, not a detail.
5. **`/teacher/security` is absent.** The routing helper cannot safely point at it until the page exists.
6. **The production seed is demo-only.** A production-safe bootstrap is missing.
7. **The owner's clarification is not an A-1 signature.** It defers `A-1-b`, creates the `A-1-g` requirement, and leaves `A-1-a`, `A-1-c`, `A-1-d`, `A-1-f`, `A-1-h` and `A-1-i` open; `A-1-e` is settled by the existing design. It does not approve the nine items.

### 4.13 What the owner's clarification does and does not resolve

| A-1 item | Does `DEC-5` resolve it? | Why |
| --- | --- | --- |
| `A-1-a` | **No.** | It creates the requirement (one account needs academic access) but not the mechanism. The break-glass question is replaced by the one-account representation question. |
| `A-1-b` | **Deferred / not applicable.** | There is no second approver and no role-grant/onboarding workflow. B-2 is a separate code defect, not an A-1 decision. |
| `A-1-c` | **No.** | A permission-name/seed detail; the owner did not address it. |
| `A-1-d` | **No.** | A permission-name/route detail; the owner did not address it. |
| `A-1-e` | **Settled by existing design.** | NFR-21 denies teacher-accessible audit-log reads; no scoped endpoint is required and no engineering work is needed. The operator's platform access depends on `A-1-g`. |
| `A-1-f` | **No.** | The webhook residual is a security/doc decision; the owner did not address it. |
| `A-1-g` | **It defines the requirement, not the answer.** | The owner requires `SUPERADMIN`+`TEACHER` on one account; the schema cannot express it. This is the blocking design issue. |
| `A-1-h` | **No.** | The bootstrap path depends on `A-1-g`; the owner did not specify it. |
| `A-1-i` | **No.** *(Historical — the 2026-11-01 position; preserved verbatim.)* | The page is a prerequisite; the owner did not authorise it. *(**Superseded 2026-11-05:** the owner **authorised** the **existing** `/teacher` shell and the **live browser verification** of `A-1-i`. The reversal covers the shell and the verification workflow only — it does **not** authorise the `TEACHER` role seed, migration 1, or any source-code change.)* |

---

## 5. Approved vs pending vs deferred

### 5.1 Approved product decisions

| ID | Approved decision | Evidence / boundary |
| --- | --- | --- |
| `DEC-1` | Reject `StudentProfile.ownerTeacherId`; use `Enrollment` for membership and `ClassGroup.teacherId`/`Assessment.teacherId` for authority. | § 3.3; no teacher FK in migration 1. |
| `DEC-2` | `studentNumber` unique on `studentNumberNormalized`, deployment-wide; raw value for display; never reassigned. | § 3.4; two columns, one unique index. |
| `DEC-3` | Personal app for the brother; one teacher; no institution; no multi-tenant. | § 3.5; no `Organization`, no tenant wiring, no additional teachers. |
| `DEC-7` | Bounded A-2 changes E-1, E-2, E-3, E-5 + regression tests. | § 3.9; no E-4, no new session values, no limiter changes. |
| `DEC-8` | Isolated F-4 fix in Phase 1; `sessionId` design + seven tests. | § 3.10; standalone commit; no feature work mixed in. |
| `DEC-9` | Secure access-token persistence from `verifySession` route handlers. | § 3.11; isolation, CSRF, rotation, no cross-user sharing, tests. Does not by itself implement persistent login across browser restarts. |
| `DEC-10` | No silent email merge; conflicts stopped; import deferred to Phase 2. | § 3.12; BR-3.18 hard stop remains. |
| `DEC-6` (partial) | The requirement to stay logged in across browser close; `T1`/`T2`/Remember Me as values (`O-1`–`O-3`); persistent refresh cookie with one absolute deadline, Next-owned cookie writing and a session-scoped CSRF lifecycle (`O-4`/`O-5`/`O-6`, § 13); NFR-23 = 12 h as the normal absolute session lifetime (`O-10`, § 14); token-purpose separation (`O-12`, § 14) — 2026-11-02. `T3`–`T5` deferred to the academic domain. | § 3.8, §§ 11–14; values and designs only — implementation is not authorised (`O-11`), the runtime `T1` remains 60 s and cookies remain 2 h / 30 d. |

**Not in this list:** `DEC-5` (clarification, not a policy approval), `DEC-6`'s T3–T5, refresh-cookie semantics and implementation (pending), and every A-1 item (not signed). `DEC-4` was recorded as pending in 0.2.3.1 and is now approved and closed; its final record is § 10. `A-1-b` is deferred and `A-1-e` is settled by the existing design; neither is an approved owner decision.

### 5.2 Pending owner decisions

| Item | What is pending | Why it matters | What the owner must provide |
| --- | --- | --- | --- |
| ~~`DEC-4`~~ | **CLOSED 2026-11-02 (§ 10)** — automatically generated internal student number; no government identifier. | Migration 1's identifier columns are now settled. | Nothing further; migration 1 still needs separate authorisation. |
| ~~`DEC-6` — `T3`–`T5`~~ | **DEFERRED 2026-11-02 (§ 14.3)** — academic-domain parameters (max exam duration, pre-exam login lead, submission grace). They are not authentication parameters and are no longer `DEC-6` closure criteria. | They never blocked `DEC-6`; the proposals (180 min / 60 min / 30 s) remain unapplied. | Decide them with the academic domain, at the destinations proposed in § 14.3. |
| ~~`DEC-6-R` + `O-5`/`O-6`~~ | **DECIDED 2026-11-02 (§ 13)** — persistent refresh cookie by default with one absolute deadline (`INV-S1`), Next as sole browser-cookie writer with `SameSite=Lax`, session-scoped CSRF with a per-mutation handshake. | The persistent-login requirement now has a decided mechanism. | Nothing further at the decision level; implementation is `O-11`. |
| ~~`DEC-6` — NFR-23 correction (`O-10`)~~ | **DECIDED 2026-11-02 (§ 14.1)** — NFR-23 = 12 h, defined as the normal absolute session lifetime; the text edit itself is still to be applied. | The requirement will match the approved session value once edited. | Apply the approved wording (documentation only). |
| `DEC-6` — implementation (`O-11`) | No implementation change set is authorised; this is the **only** remaining `DEC-6` closure item. | Every approved value and design remains unenforced. | Authorise the bounded implementation change set. |
| ~~`S-1` (`O-12`)~~ | **DECIDED as a design 2026-11-02 (§ 14.1)** — token-purpose separation; implementation not authorised. | A refresh token can still be used as an access token until implemented. | Authorise implementation when ready. |
| `C-10` — session-expiry enforcement | **Unresolved implementation requirement** — explicitly excluded from `O-12` (§ 14.2). | A valid access token can outlive an expired session. | Its own explicit approval. |
| `A-1-a` / `A-1-g` | How one account holds both `SUPERADMIN` and `TEACHER` capabilities; whether/how that account reaches academic routes. | **Main Phase 1 blocker.** | A design decision among the options in § 7.1 (not two accounts) and authorisation of the chosen mechanism. |
| `A-1-f` | Webhook residual vs AC-31. | AC-31 currently asserts a 403 the code does not produce. | Accept the residual and amend AC-31, or authorise a role gate. |

**Not pending:** `A-1-b` is deferred and not applicable (no role-grant/onboarding workflow; no second approver). `A-1-e` is settled by NFR-21 and the existing design (no teacher-scoped endpoint; no engineering work). B-2 is a separate code defect, not an owner decision.

### 5.3 Pending engineering authorisations

These are **not owner product decisions**. They are engineering/consistency/ops tasks that need explicit authorisation before implementation.

| Item | What is needed | Why it is not an owner decision |
| --- | --- | --- |
| `A-1-c` | Add `enrollments:read`/`enrollments:write` to the role seed and the architecture permission list. | Permission-name/seed consistency; the corrected matrix already includes them. |
| `A-1-d` | Use `assessments:write` for `publish-results`, not `grading:write`. | Route-design consistency; publishing changes visibility, not score. |
| `A-1-h` | Production-safe role seed + one-time account bootstrap (CLI/runbook, audit trail, lockout recovery). | Ops/engineering; depends on the `A-1-a`/`A-1-g` design. |
| `A-1-i` | Create `/teacher/security` (and the `/teacher` shell) before adding the routing branch. | Prerequisite; prevents the F-32 redirect loop. |
| Migration 1 | Authorise the academic schema/migration. | Schema authorisation only; `DEC-1`/`DEC-2`/`DEC-3`/`DEC-4` now settle the student-identity core. |
| A-1 role seed/routing | Authorise the `TEACHER` seed and the two routing branches. | Phase 1 items 1.7/1.8; depends on `A-1-a`/`A-1-g` and `A-1-i`. |
| B-2 fix (optional) | Fix the role-assignment control flow and add the pack's eight tests. | Code defect; not covered by `DEC-7`/`DEC-8`/`DEC-9`; needs its own authorisation. |

### 5.4 Authorised engineering (summary)

| Stream | Authority | Scope | Status in this phase |
| --- | --- | --- | --- |
| F-4 fix | `DEC-8` | `frontend/data-access/auth/dal.js`, `frontend/lib/session.js`, seven tests | **Authorised for Phase 1; documented only here.** |
| A-2 bounded changes | `DEC-7` | E-1, E-2, E-3, E-5 + regression tests, **existing effective defaults only** | **Authorised; not implemented here.** |
| Token persistence | `DEC-9` | `verifySession` route handlers + shared cookie helper + security tests | **Authorised; not implemented here. Does not by itself implement persistent login across browser restarts.** |

See § 6 for the detailed boundaries. These three streams do **not** authorise the academic domain, the role seed/routing, migration 1, or Phase 1 as a whole.

### 5.5 Deferred features

| Feature | Why deferred | When/if it returns |
| --- | --- | --- |
| Additional teachers / co-teaching | `DEC-3`: one teacher; no institution. | Not in the MVP; would require a new scope decision and a membership model. |
| Role-grant / onboarding workflow (`A-1-b`) | `DEC-5`: no second approver; not applicable to the one-person MVP. | Not needed for this product. |
| Student import (CSV/PDF) | Phase 2; `DEC-10` fixes the conflict policy for when it is built. | Phase 2, after Phase 1. |
| Multi-institution / `Organization` / tenant wiring | `DEC-3`: no institution, no multi-tenant. | Not in the MVP; would be a separate product decision. |
| National identifier column | **Rejected by `DEC-4` (2026-11-02).** | Never in the MVP; would be a new owner decision and an additive migration. |
| Academic domain (classes, assessments, attempts, grading, results, appeals, dashboards) | Phases 2–8; not authorised. | After Phase 1 GO and the blockers in § 8 close. |
| A-3 limiter changes | Not approved; requires measurement (M-1/M-2). | After a measured 30-client run; not part of `DEC-7`/`DEC-9`. |
| `T3`/`T4`/`T5` — exam duration cap, pre-exam login lead, submission grace | **Deferred 2026-11-02 out of `DEC-6`** — academic product parameters, not authentication parameters (§ 14.3). | With the academic domain (assessment/attempt models); proposed destinations in § 14.3. |
| Multi-role schema / composite role | A technical design issue, not an approved feature. | Only after `A-1-g` is decided and authorised. |

### 5.6 Technical design questions

| Issue | Nature | Blocking? | Where addressed |
| --- | --- | --- | --- |
| One account holding `SUPERADMIN`+`TEACHER` despite single-role `User.roleId` | Design gap; needs a schema/authorization decision | **Yes** | § 7.1 |
| Session persistence across browser restarts | Requirement approved; `T2`/Remember Me approved as values; mechanism decided (`O-4`/`O-5`/`O-6`, § 13); implementation not authorised | Partly (implementation only) | § 7.2, § 7.3, § 13 |
| Exact T1–T5 values | `T1` = 600 s, `T2` = 12 h and Remember Me = 30 d approved as values; `T3`–`T5` deferred to the academic domain (§ 14.3) | Partly (implementation only) | § 7.3, § 14.3 |
| A-1-c/d/f/h/i details | Engineering/consistency/ops decisions | Some (role seed/routing) | § 7.4 |
| `DEC-4` identifier | **Closed 2026-11-02** — internal generated number | No (settled) | § 7.5, § 10 |
| Production bootstrap of the one account | Ops/engineering gap | Yes (Phase 1 item 1.7) | § 7.6 |
| `requirePermission` usage / two-layer authorization | Design consistency | No, but must be settled before routes | § 7.7 |
| B-2 role-assignment control flow | Code defect; not authorised to fix | No (residual) | § 7.8 |

### 5.7 Evidence gaps

| Gap | Why it is unresolved | Consequence |
| --- | --- | --- |
| ~~`DEC-4` student identifier~~ | **Closed 2026-11-02** (§ 10): generated internal number. | Not an evidence gap; import matching uses the number as a lookup key only. |
| T1, T3–T5 values | `T1` = 600 s, `T2` and Remember Me are approved as values only; `T3`–`T5` are **deferred to the academic domain** and not approved (their proposals are unapplied). | The runtime `T1` remains 60 s, session lifetimes remain at the current values, and NFR-23 stays "8 h" until `O-10`. |
| `T2`/Remember Me implementation | The values are approved (12 h / 30 d absolute), but `O-11` does not authorise any code, cookie or schema change. | The current effective 2 h / 30 d behaviour remains in force; nothing enforces the approved values yet. |
| ~~Refresh-cookie persistence semantics~~ | **Decided 2026-11-02 (`O-4`, § 13):** persistent by default, `Max-Age` = remaining absolute lifetime, Remember Me raises the ceiling only. | Not an evidence gap any more; implementation is `O-11`. |
| `A-1-a`/`A-1-g` representation | No design decision among the options in § 7.1. | Phase 1 role seed/routing and academic authorization remain blocked. |
| `A-1-f` webhook policy | The owner has not chosen accept-residual vs role-gate; AC-31 contradicts the code. | The AC-31 test cannot be written; doc/code mismatch remains. |
| A-3 limiter measurement | No measured 30-client load run (M-1/M-2). | Limiter changes cannot be justified or authorised. |
| Production bootstrap | No production-safe seed/runbook exists. | The one account cannot be created safely; Phase 1 item 1.7 is blocked. |
| Seven-document drift | The documents were not amended in this phase. | Institution/multi-teacher wording, `studentNumberNormalized`, `enrollments:*`, `publish-results`, AC-31, NFR-23 and the roadmap's "no code change" sentence remain stale. |

`A-1-e` is **not** an evidence gap: NFR-21 and the existing design settle it.

### 5.8 Explicitly not approved / do not start

- Do **not** create the academic schema, migration 1, academic modules, routes, UI or tests.
- Do **not** implement the `TEACHER` role seed, the `/teacher` shell, or the `frontend/lib/roles.js`/`proxy.js` branches.
- Do **not** add `ownerTeacherId`, `massarCode`, `cne`, `cin`, `Organization`, tenant columns or a multi-role table.
- Do **not** apply the approved `T1` = 600 s value, the proposed `T3`/`T4`/`T5` values, or the NFR-23 wording edit (approved in § 14.1 but not yet applied). `T1`/`T2`/Remember Me are values only; `O-4`/`O-5`/`O-6`/`O-10`/`O-12` are designs only; no code, cookie, CSRF, schema or documentation-requirement change implements any of them until `O-11`. `T3`–`T5` are deferred to the academic domain.
- Do **not** change the limiter thresholds.
- Do **not** merge the F-4 fix with feature work or with the A-2 changes if separability can be preserved.
- Do **not** mark `DEC-5`, `DEC-6`'s `T3`–`T5`, or any A-1 item as approved, and do **not** treat the `O-4`/`O-5`/`O-6` approval as an implementation authorisation (`O-11` pending). (`DEC-4` closed 2026-11-02 — § 10. `DEC-6` `O-1`–`O-3` approved as values — §§ 11–12. `O-4`/`O-5`/`O-6` approved as design decisions — § 13. C-10 remains an unfixed defect; § 12.2.)
- Do **not** edit the seven architecture documents in this phase.

---

## 6. Authorised engineering work and boundaries

> **Scope note.** Everything in this section is **authorised for a future engineering phase**, not performed in Phase 0.2.3. This report is documentation only. The authorisation comes from `DEC-7`, `DEC-8` and `DEC-9`; it does not come from A-1 or from any academic-domain decision.

### 6.1 A-2 bounded changes under `DEC-7`

**Purpose.** Make the session/token lifetimes real instead of hardcoded, and remove the existing access-cookie/refresh-lifetime inconsistency, without changing CSRF, PASETO, hashing or rotation logic.

| Edit | Required change | Constraints |
| --- | --- | --- |
| **E-1** | `auth.controller.js` cookie setters read the configured access/refresh lifetimes; the access cookie no longer receives the refresh lifetime. | Preserve the WebAuthn challenge-cookie 5-minute override (`auth.controller.js:553-593`). Preserve `httpOnly`, `sameSite`, `secure`. |
| **E-2** | The six `auth.service.js` expiry sites read `TOKEN_ACCESS_TTL` / `TOKEN_REFRESH_TTL` instead of `rememberMe ? 30 d : 2 h`. | Do not change the rotation logic. `refreshAccessOnly` stays `access_only` and non-rotating. The current effective 2 h / 30 d refresh-token expiry must be preserved until the approved `T2`/Remember Me values are implemented under `O-11`. |
| **E-3** | `frontend/lib/session.js` and `frontend/actions/auth.js` (and the proxy where it writes the cookie) read the configured lifetimes instead of the 2 h / 15 min literals. | Cookie attributes must match the backend/proxy exactly. |
| **E-5** | Persist refreshed access tokens from `verifySession` route handlers (see § 6.3). | Same cookie attributes as the proxy; shared helper; no token exposure to JavaScript. |

**What can proceed with existing defaults vs what is blocked.**

| Work | Status | Default/value constraint |
| --- | --- | --- |
| E-1, E-2, E-3, E-5 mechanism | **Can proceed** | Preserve every current effective lifetime; do not introduce a new TTL value. |
| `T1` application (and every other approved value/design) | **Blocked** (`O-11`) | No value or design may be applied, including `T1` = 600 s, until `O-11` is authorised. |
| `T3`–`T5` | **Deferred** (academic domain) | Proposals only (180 min / 60 min / 30 s); not `DEC-6` items any more (§ 14.3). |
| NFR-23 wording | **Approved (`O-10`), not yet applied** | 12 h, normal absolute session lifetime; the file still says 8 h until a documentation-only edit lands. |
| `T2` = 12 h / Remember Me = 30 d | **Value approved 2026-11-02; implementation BLOCKED** (`O-11`) | The values are decided but no cookie, schema, rotation or configuration change may adopt them yet. |
| Persistent login across browser restarts | **Design decided 2026-11-02; implementation BLOCKED** (`O-11`) | Mechanism approved (`O-4`/`O-5`/`O-6`, § 13); `T2` alone does not deliver it, E-5 does not either, and no code may adopt the design until `O-11`. |

**Required regression tests.**

- Cookie attribute assertions for access and refresh cookies (name, `httpOnly`, `sameSite`, `secure`, `path`, `maxAge`).
- The WebAuthn challenge cookie still expires in 5 minutes.
- `access_only` refresh creates no new refresh-token row (non-rotation).
- CSRF token minted before a refresh is still accepted after it.
- The configured value is applied at every site; no literal remains on the changed paths.
- A route-handler refresh persists the new access token and the next request does not refresh again.

**Not authorised.** E-4 (F-4; `DEC-8`), `T1`/`T3`–`T5` values, implementation of the approved `T2`/Remember Me values (`O-11`), limiter changes (A-3), any CSRF/PASETO/hashing/rotation logic change, any schema/migration/dependency change.

### 6.2 F-4 fix under `DEC-8`

**Defect.** `dal.js:90` calls `dedupeRefresh(accessDecoded.id, …)`, but the access payload carries `userId`, not `id`; the key is `String(undefined)` for every caller. `inFlightRefresh` is module-scoped (`dal.js:15`), so the first caller's refresh promise resolves for every waiter. `session.js:107` also maps `userId: decoded.id`, which is `undefined`.

**Required change.**

| Change | Detail |
| --- | --- |
| Key | `dedupeRefresh(accessDecoded.sessionId, fn)`. `sessionId` is per session and stable across `access_only` refreshes. |
| Missing key | If `sessionId` is absent, **do not dedupe**; call `fn()` directly. Never fall back to a constant. |
| Mapping | Fix `session.js:107` to `userId: decoded.userId`. |
| Lifecycle | Delete the entry in `finally` (already done), never cache a rejection, and add a bounded timeout so a hung refresh cannot pin the entry. |
| Optional extension | Dedupe Cases 1–2 with the same key is a volume optimisation, not part of the correctness fix. |

**Seven required tests (frontend Vitest, `vi.fn` only).**

1. Two concurrent calls with **different** `sessionId` → two fetches; each caller receives its own token.
2. Two concurrent calls with the **same** `sessionId` → one fetch; both callers receive the same token.
3. A payload with **no** `sessionId` → two calls, two fetches (no dedupe).
4. A rejected refresh is not cached; the next call retries.
5. `decrypt` maps `userId` correctly and `verifySession` exposes it.
6. Case 3 with `result.success === false` does not return a stale token as success.
7. A refresh whose `/auth/session-status` follow-up fails does not leak the previous user's identity.

Test 1 is the one that fails today on the shared `"undefined"` key. It must fail before the fix and pass after it.

**Boundaries.** `frontend/data-access/auth/dal.js`, `frontend/lib/session.js`, and a new test file. No backend change, no schema/migration, no academic model. Standalone commit; no feature work mixed in. This fix removes one blocker but does not authorise Phase 1.

### 6.3 Token persistence under `DEC-9`

**Purpose.** Reduce refresh volume by retaining the refreshed access token instead of discarding it after a route-handler refresh. This is **access-token persistence**, not persistent login across browser restarts.

**Required change.**

- A single shared cookie helper writes the `accessToken` cookie with the same attributes as `proxy.js`.
- Apply it to the existing `verifySession` route handlers (`app/api/auth/csrf`, `app/api/auth/session-check`, `app/api/notifications/*`) and to the two handlers added in Phase 1.
- The cookie keeps `httpOnly`, `sameSite` and `secure`; no token is exposed to JavaScript.
- **Not delivered:** the refresh cookie's lifetime and browser-persistence semantics are unchanged. `DEC-9` does not by itself keep the user logged in across browser restarts; that remains a `DEC-6` concern.

**Required security tests.**

- **Isolation:** two concurrent sessions/users never share a token or a refresh promise.
- **CSRF:** a CSRF token minted before persistence remains valid after it; the `ps-csrf-token`/`ps-anon-id` binding is unchanged.
- **Rotation:** persistence does not create a new refresh-token row; the refresh path stays `access_only` and non-rotating.
- **No cross-user sharing:** a refresh performed for user A cannot write a cookie or return a token for user B.
- **Cookie parity:** the helper and the proxy produce the same attributes; no duplicate/conflicting `Set-Cookie`.
- **Failure:** a failed refresh does not persist a stale token.

**Boundaries.** No limiter changes (A-3), no `T1`/`T3`–`T5` values and no implementation of the approved `T2`/Remember Me values (`DEC-6`, `O-11`), no CSRF/PASETO/hashing/rotation logic change, no academic-domain work.

### 6.4 Common boundaries

| Boundary | Rule |
| --- | --- |
| Code changes in this phase | **None.** This report is documentation only. |
| Schema / migration | Not authorised by `DEC-7`/`DEC-8`/`DEC-9`. |
| Dependencies | No new packages. |
| Academic domain | Not authorised. |
| Phase 1 start | Not authorised until § 8.4 closes. |
| Test weakening | Forbidden. A failing authorization/security test must not be relaxed to green. |
| Documentation | Do not edit the seven architecture documents in this phase; record drift in § 7.9. |
| Commit hygiene | F-4 standalone; A-2/token persistence separate; no feature work mixed in. |

### 6.5 Sequencing

1. **F-4 first** (`DEC-8`): standalone commit; prove test 1 fails before and passes after.
2. **A-2 config + token persistence** (`DEC-7`/`DEC-9`): implement with existing defaults; do not invent `T1`/`T3`–`T5` values and do not implement the approved `T2`/Remember Me values (`O-11` pending); add the cookie/CSRF/rotation tests. This does **not** deliver persistent login across browser restarts; that remains blocked on `DEC-6-R` (`O-4`).
3. **Then stop.** The academic domain, role seed/routing and migration 1 wait for § 8.4.

This order is deliberate: F-4 is a live cross-user defect; A-2 is a correctness/durability fix; neither requires the academic schema.

### 6.6 Explicit non-authorisations

| Item | Status | Why |
| --- | --- | --- |
| Migration 1 (`student_profiles`, `class_groups`, `enrollments`, `academic_years`) | **Not authorised** | Migration 1 go-ahead not given; `DEC-4` is closed (2026-11-02) and the `studentNumberNormalized` doc gap is corrected in `database_schema.md`. |
| `TEACHER` role seed | **Not authorised** | A-1-c/d/g/h unresolved; the one-account design is blocking. |
| `/teacher` shell and routing branches | **Not authorised** *(Historical — accurate when recorded, 2026-11-01.)* → **AUTHORIZED — 2026-11-05** | A-1-i page absent; role design unresolved. *(The page now exists; on **2026-11-05** the owner **authorised** the **existing** `/teacher` shell, the **existing** `TEACHER` routing branches, and the **live browser verification** of `A-1-i`. **The separate `TEACHER` role seed row above remains NOT AUTHORISED**, and migration 1 is unaffected.)* |
| Academic modules/routes/UI | **Not authorised** | Phase 1 not GO. |
| Import code | **Not authorised** | Phase 2; `DEC-10` policy only. |
| Limiter changes | **Not authorised** | A-3; measurement required. |
| Multi-role schema/composite role | **Not authorised** | A design decision, not an approved change. |
| B-2 fix | **Not authorised** | Code defect; owner has not scheduled it. |

---

## 7. Remaining technical design questions

### 7.1 One account with `SUPERADMIN`+`TEACHER` capabilities

**The non-negotiable requirement.** **The brother must use one account with both `SUPERADMIN` and `TEACHER` capabilities, without requiring approval from another person for his own teaching work.** This is a capability requirement, not a request for two identities and not a request for a general multi-tenant role system.

**The gap.** `User.roleId` is a single foreign key (`schema.prisma:16`, relation at `:39`). `authenticate` resolves one role and its permissions (`auth.middleware.js:45-115`); `authorize` compares one `req.user.role` against an allowlist (`:137-150`); `requirePermission` bypasses the permission check for `ADMIN`/`SUPERADMIN` (`:123-135`) but has no production call sites. The current model cannot express one account with two independently usable capability sets.

**Two distinct technical shapes.**

- **Multi-role assignment** means one user has **multiple independently assigned roles**. Each role is a separate row/link (for example, a `UserRoleAssignment(userId, roleId)` join table with one row for `SUPERADMIN` and one for `TEACHER`). The user's effective permissions are the union of the assigned roles. Revoking one role leaves the other. The account is literally both a `SUPERADMIN` and a `TEACHER`.
- **Composite role** means one user has **one role whose permission set combines capabilities from multiple roles**. There is one role row (for example, `SUPERADMIN_TEACHER`) and one `User.roleId`; the role's `RolePermission` rows contain the union of the platform and academic permissions. The account is a single `SUPERADMIN_TEACHER`, not literally two roles. Revoking the composite role removes both capability sets at once.

The distinction is **multiplicity of assignments** (multi-role) versus **multiplicity of capabilities inside one role** (composite). They are not interchangeable, even though both can satisfy the one-account requirement.

**Options for a future decision (none selected or authorised).**

| Option | Mechanism | Advantages | Disadvantages | Authorisation needed |
| --- | --- | --- | --- | --- |
| **A. Multi-role assignment** | Add a `UserRoleAssignment(userId, roleId)` join table; `authenticate` loads all roles; `authorize` checks any; permissions are the union. | Literally satisfies "both roles"; clean separation; revoking one role does not remove the other; future-proof. | Schema + migration + auth middleware/DTO changes; touches auth code the roadmap forbids; role-resolution and test churn; session/token invalidation semantics must be defined. | Owner + architecture approval; not authorised. |
| **B. Composite role** | Seed a `SUPERADMIN_TEACHER` role with the union of platform and academic permissions; `authorize` accepts it on both route families. | No schema change; seed-only; one account; one role assignment. | Role-name proliferation; every combination needs a new role; `authorize('TEACHER')` and platform gates must include it; audit/role semantics blur; revoking teaching capability means changing the whole role. | Owner + A-1 approval; not authorised. |
| **C. `SUPERADMIN` academic access** | Change academic routers to `authorize('TEACHER','SUPERADMIN')` (or add a permission bypass). | Small code change; one account works. | Gives **every** `SUPERADMIN` academic access; weakens D-2′/A-1-a; least-privilege regression. | Owner decision on A-1-a; not authorised. |
| **D. Two accounts** | One `SUPERADMIN`, one `TEACHER`. | No schema/code change. | **Non-compliant:** the owner explicitly requires one account; two identities/sessions defeat the requirement. Listed only for completeness. | **Rejected; not an acceptable solution.** |
| **E. Permission-only academic access** | Academic routes use `requirePermission` with a new academic permission. | Reuses the existing permission table. | `requirePermission` bypasses `SUPERADMIN`, so it still admits them; removing the bypass is an auth change; not a clean fix. | Not recommended; not authorised. |

Options A and B are the only shapes that preserve one account and avoid granting academic access to every `SUPERADMIN`; that is an analytical statement, not a selection. Options C and E weaken least privilege. Option D is non-compliant and must not be proposed as a solution.

**Practical consequences of the two shapes.**

| Area | Multi-role assignment (A) | Composite role (B) |
| --- | --- | --- |
| **Prisma schema and migrations** | New join table (e.g. `UserRoleAssignment`), relations, indexes and a backfill from `User.roleId`; `User.roleId` is kept for compatibility or deprecated in a later migration. Migration and rollback are non-trivial. | No schema change: the existing `UserRole`, `Permission` and `RolePermission` tables already support a role with an arbitrary permission set. The change is a data/seed migration (new role + permission rows); `User.roleId` stays single-valued. |
| **Authentication and authorization middleware** | `authenticate` must load all assignments and expose `req.user.roles` (array) plus the union of permissions; `authorize` must accept if **any** assigned role matches; token/session invalidation must account for multiple roles. | `authenticate` is unchanged (one role); `authorize` must include the composite role name on both route families, or the route guards must be rewritten to check permissions; `req.user.role` stays a single string. |
| **Permission resolution** | Union of the permissions of all assigned roles, deduplicated; revoking one role immediately narrows the union; `requirePermission`'s `ADMIN`/`SUPERADMIN` bypass must be reviewed against the union. | Union is baked into the composite role's `RolePermission` rows; resolution is unchanged; changing the role's permission set affects every holder; `requirePermission`'s bypass is still keyed on role name, so the composite role needs explicit treatment. |
| **Frontend role checks and routing** | `user.role` may become `roles[]`; every `requireRole`, `ROLES` map, `getPostLoginUrl`, `getRoleSecurityUrl`, layout guard and proxy branch must handle multiple roles; a precedence rule (which landing page?) must be defined. | `user.role` stays a string; add the composite role to `ROLES`, `getPostLoginUrl`, `getRoleSecurityUrl`, the proxy and layout guards; precedence is explicit in the role name; less frontend churn but a new role name everywhere. |
| **Audit events and role changes** | Each grant/revoke is a separate assignment event; it is clear which capability was added or removed; more rows/events; the join table must be audited and orphaned assignments prevented. | One role-change event; a change to the role's permission bundle may be invisible unless the role definition is versioned/audited; changing the bundle affects all holders; separation of duties is coarser. |
| **Production bootstrap** | Create the user plus two assignment rows (or one per role); idempotent upsert; handle the "last `SUPERADMIN`" problem; more complex seed/runbook. | Create the user plus one composite role with the full union of permissions; idempotent seed; simpler assignment, but the role seed must be complete and correct; the "last `SUPERADMIN`" problem still exists if the composite role is the only platform role. |
| **Regression tests and separation of duties** | Tests for union semantics, revoking one role, stale sessions after revocation, `authorize` any-role behavior, `requirePermission` behavior, and a `TEACHER`-only account still lacking platform permissions. | Tests for the composite role on both route families, pure `TEACHER`/`SUPERADMIN` still restricted, permission-set completeness, no accidental bypass, and role-change audit; separation of duties is harder to express because the composite role is all-or-nothing. |

Both shapes require a decision on whether the combination is available to any other account. The owner's requirement is for the brother's one account; the mechanism may be general, but it must not be used to introduce additional operators or teachers.

**What the decision must specify.**

1. The representation: multi-role assignment (A), composite role (B), or another option from the table (C/E), with the rejected two-account option (D) excluded.
2. The `authorize`/`requirePermission` semantics for the combined account, including whether the `SUPERADMIN` bypass still applies.
3. Whether any other account could receive the combination (separation of duties).
4. The bootstrap path (how the first account gets the combination).
5. The audit trail for role changes and permission-bundle changes.
6. The frontend routing/landing-page precedence for the combined account.
7. The regression tests that prove a `TEACHER`-only account cannot reach platform routes and a `SUPERADMIN`-only account cannot reach academic routes — unless the chosen design intentionally changes that.

**This report does not choose an option.** The choice is a product/architecture decision with security consequences; it must be explicit. No option is approved or authorised by this report.

### 7.2 Session persistence across browser restarts

**Current behaviour.**

- The backend sets the refresh cookie with a 2 h or 30 d `maxAge` depending on `rememberMe`; the access cookie receives the refresh lifetime (B-5).
- `frontend/lib/session.js` uses 2 h / 15 min literals; `proxy.js` writes the cookie too.
- `verifySession` route handlers do not persist a refreshed access token, so a route-handler refresh is discarded and the next request refreshes again.
- There is no single source of truth for the lifetimes; the pack counts nine sites (six DB expiry sites, three cookie setters, plus PASETO).

**Approved requirement.** Stay logged in across browser close.

**Approved values (2026-11-02).** `T2` = **12 hours**, **absolute and non-sliding**, and Remember Me = **30 days**, also **absolute and non-sliding** (`O-2`/`O-3`, § 11). Rotation inherits the original absolute deadline; it never recomputes `now + 12 hours` or `now + 30 days`. Remember Me is not an indefinite session.

**Open design questions.**

- ~~Does "stay logged in" mean the refresh cookie must be persistent (Max-Age) **by default**?~~ **Answered 2026-11-02 (`O-4`, § 13): persistent by default; Remember Me only raises the ceiling.**
- How is the absolute deadline stored and enforced so rotation inherits it, rather than deriving a new one from `now`? (Design, blocked by `O-11`.)
- How does the CSRF binding survive a restart and a refresh? The CSRF token is bound to `sha256(refreshToken)`; a rotating refresh would invalidate it, so the exam path must stay `access_only`.
- What happens on a shared device? A persistent cookie is a security trade-off; the owner should accept it explicitly.
- Does the access token persistence (`DEC-9`) change the browser-close behaviour? It affects refresh volume, not the refresh cookie's lifetime.

**Status.** Requirement, the `T2`/Remember Me **values** and the `O-4`/`O-5`/`O-6` **designs** are approved (§ 13); implementation is **not authorised** (`O-11`). `T1` is approved as a value only (§ 12) and `T3`–`T5` remain unapproved.

**Relationship to `DEC-9`.** `DEC-9` is **access-token persistence only**: it writes the refreshed access-token cookie from the `verifySession` handlers. It does not change the refresh cookie's `Max-Age` and does not make the refresh cookie survive a browser restart. `DEC-9` may proceed, but it does **not** satisfy the approved persistent-login requirement; that remains blocked on the refresh-cookie persistence decision. The approved `T2`/Remember Me values do not change this.

### 7.3 Exact T1–T5

| Value | Pack's proposal | Owner status | Consequence of leaving it open |
| --- | --- | --- | --- |
| T1 access token | 10 min | **APPROVED 2026-11-02 (`O-1`, § 12)** — 600 s, value only; the runtime value remains 60 s and the value is not applied | Replay window decided; refresh volume stays at the 60 s level until `O-11`. |
| T2 session (absolute) | 12 h | **APPROVED 2026-11-02 (`O-2`)** — absolute, non-sliding, inherited by rotation | Approved as a value; not implemented and not configurable yet (`O-11`). |
| Remember Me session (absolute) | 30 d | **APPROVED 2026-11-02 (`O-3`)** — absolute, non-sliding, inherited by rotation; only when explicitly selected | Approved as a value; the persistence mechanism is decided (`O-4`, § 13); implementation (`O-11`) remains open. |
| T3 exam cap | 180 min | **DEFERRED 2026-11-02 (academic domain, § 14.3)** — proposal only, not applied | Decided with the academic domain. |
| T4 login lead | 60 min | **DEFERRED 2026-11-02 (academic domain, § 14.3)** — proposal only, not applied | Decided with the academic domain. |
| T5 submit grace | 30 s | **DEFERRED 2026-11-02 (academic domain, § 14.3)** — proposal only, not applied | Decided with the academic domain. |

**Do not** apply the `T1` = 600 s value, the proposed `T3`–`T5` values, or correct NFR-23 to 12 h. The approved `T2` = 12 h and Remember Me = 30 d are **values and shape only**: no code, cookie, schema or configuration change may adopt them until `O-11` is authorised, and the current effective 2 h / 30 d behaviour must be preserved until then.

**Exact T1–T5 are still not fully approved.** `T1`, `T2` and the Remember Me ceiling are approved as values; `T3`, `T4` and `T5` are **deferred to the academic domain** and are not `DEC-6` parameters. The product requirement to stay logged in across browser restarts is approved, and its mechanism is decided (`O-4`/`O-5`/`O-6`, § 13) — but `DEC-9` still does not implement it; it persists the access token and leaves the refresh-cookie lifetime unchanged.

**Decision pack (2026-11-02).** `dec_6_persistent_login_owner_decision_pack.md` records the verified values, the six issuance sites, the two refresh modes, the two cookie writers and the `T2` shape problem, and separates the twelve owner statements (`O-1`–`O-12`). `O-1`–`O-3` are approved as values, `O-4`–`O-6`, `O-10` and `O-12` as designs (§§ 13–14), `O-7`–`O-9` are deferred to the academic domain, and `O-11` remains pending.

### 7.4 A-1 engineering details

| Item | Open detail | Recommendation | Owner needed? |
| --- | --- | --- | --- |
| `A-1-c` | Add `enrollments:read`/`enrollments:write` to the seed and the architecture permission list. | Add them; 15 academic + 2 account. | Authorise the seed. |
| `A-1-d` | `publish-results` uses `assessments:write`, not `grading:write`. | `assessments:write`. | Confirm. |
| `A-1-e` | No teacher-scoped audit endpoint is required; `audit-logs:read` stays platform-only; NFR-21 forbids teacher-accessible audit reads. | Keep as-is; no endpoint and no engineering work. | **No** — settled by NFR-21 / existing design. |
| `A-1-f` | Accept the webhook residual and amend AC-31, or add a role gate. | Accept + amend AC-31 for MVP; document the residual. | Choose. |
| `A-1-h` | Production-safe role seed + one-time account bootstrap. | Separate idempotent seed + runbook; no demo users. | Authorise; depends on A-1-g. |
| `A-1-i` | `/teacher/security` must exist before the redirect points at it. | Ship the page in the Phase 1 shell; add a redirect-loop test. | Authorise. |

`A-1-b` is not in this table: it is deferred and not applicable (no role-grant/onboarding workflow). B-2 is a separate code defect (§ 7.8), not an A-1 engineering detail.

### 7.5 `DEC-4` identifier

> **CLOSED 2026-11-02.** Answered as an automatically generated internal number (`STU-XXXXXXXX`), globally unique, no government identifier and no dedicated national-identifier column. Final record: § 10. The 0.2.3.1 open-question text is preserved below.

**Open question (as of 2026-11-01).** Which identifier does the brother actually use: CIN, Code Massar, an internal number, or none? Does it need a dedicated column, or can it live in `studentNumber`?

**Why it mattered.**

- Migration 1's column set.
- Import matching (Phase 2): email first, then identifier; a dedicated national identifier adds a second unique namespace.
- Privacy/retention: a national identifier is personal data tied to a state registry; the documents have no retention/erasure policy for it.

**Current safe position (2026-11-01, superseded).** No national-identifier column. `studentNumber` optional and identifier-agnostic. Do not infer CIN or Code Massar from the OFPPT context.

**How it was closed (2026-11-02).** The owner approved an **automatically generated internal number** (`STU-` + 8 base32 characters), globally unique through `studentNumberNormalized`, with no dedicated national-identifier column and no import- or client-supplied value. Full record: § 10. A future national identifier would be a new owner decision and an additive nullable column with its own review.

### 7.6 Production bootstrap of the one account

**Problem.** `seed.js` refuses production (`seed.js:346-351`). `PATCH /api/admin/users/:id/role` requires an existing admin. With one account, there is no promoter.

**What is needed.**

- A production-safe, idempotent role seed (no demo users, no `ALLOW_DEMO_SEED` dependency).
- A one-time account bootstrap: create the operator account and assign the required role(s), or promote an existing account through a CLI/runbook.
- An audit trail for the bootstrap.
- A documented recovery path if the account is locked out.

**Dependency.** The role(s) to assign depend on `A-1-g`. The bootstrap must create **one account** holding both capability sets, using whichever representation is chosen (multi-role assignment or composite role). Two accounts are not an acceptable bootstrap outcome under the owner's requirement.

### 7.7 `requirePermission` and the two-layer authorization model

**Current state.** `authorize(...)` is the route gate; `requirePermission(...)` is a second gate that bypasses `ADMIN`/`SUPERADMIN`. No production route calls `requirePermission`; the only call sites are tests.

**Why it matters.**

- A router protected only by `requirePermission('grading:write')` would admit any `ADMIN`/`SUPERADMIN` because of the bypass. The docs' invariant is: academic routers must use `authorize('TEACHER')` first, then `requirePermission` for high-risk actions.
- If the one-account representation uses a composite role, `requirePermission`'s bypass semantics must be reviewed; the composite role must not accidentally bypass a permission it does not hold.
- With one teacher, the permission layer is mostly redundant, but it is the second gate for future roles and for the `grading:write`/`appeals:write` separation.

**Open question.** Does the MVP use `requirePermission` on the high-risk academic routes, or is `authorize('TEACHER')` + ownership sufficient for a one-teacher app? The docs say both layers; the implementation has not exercised the second. This should be settled before the first academic route.

### 7.8 B-2 role-assignment control flow

**Defect (verified).** `AdminService.updateUserRole` (`admin.service.js:148-207`) has exactly two role guards:

1. A non-`SUPERADMIN` actor cannot assign the `SUPERADMIN` role (`:158-162`).
2. A non-`SUPERADMIN` actor cannot modify a target whose current role is `SUPERADMIN` (`:173-178`).

There is **no self-assignment guard** and **no last-`SUPERADMIN` guard**. Because `User.roleId` is single-valued, every role change is a **capability swap**, not a stack.

| Actor | Action | Allowed today? | Consequence |
| --- | --- | --- | --- |
| `ADMIN` | Assign `TEACHER` to itself | **Yes** | Loses `ADMIN`; gains `TEACHER` only. |
| `ADMIN` | Assign `TEACHER` to another non-`SUPERADMIN` | **Yes** | Target's previous role is replaced. |
| `ADMIN` | Assign `ADMIN` to another user | **Yes** | A second platform admin can be created without `SUPERADMIN` involvement. |
| `ADMIN` | Assign `SUPERADMIN` | **No** (`:158-162`) | Blocked. |
| `ADMIN` | Modify a `SUPERADMIN` target | **No** (`:173-178`) | Blocked. |
| `SUPERADMIN` | Assign `TEACHER` to itself | **Yes** | Self-demotion; loses platform access on the next request. |
| `SUPERADMIN` | Assign `TEACHER` to another `SUPERADMIN` | **Yes** | Demotes another platform admin. |
| `SUPERADMIN` | Assign `SUPERADMIN` to any user | **Yes** | Additional superadmins can be created. |
| `SUPERADMIN` | Demote itself or the last remaining `SUPERADMIN` | **Yes** | No last-superadmin guard; the platform can be left without a superadmin. |

`authenticate` reloads the role from the database on every request (`auth.middleware.js:45-115`), so a self-demotion takes effect on the **next** request; the request that performs the change keeps the old `req.user.role`.

**Routes.** `PATCH /api/admin/users/:id/role` is gated `authorize('ADMIN','SUPERADMIN')` (`admin.routes.js:21-22`); `PATCH /api/superadmin/users/:id/role` is gated `authorize('SUPERADMIN')` (`superadmin.routes.js:31`). Both call the same service, so the same matrix applies.

**Practical risk in this product.** Low today: there is one operator and no separate `ADMIN` account in the MVP. But the code path remains, and the owner's one-account requirement makes role changes more sensitive, not less.

**Status.** Documented, **not authorised to fix**. B-2 is a separate code defect, not an A-1 approval and not part of `A-1-b`. Do not bundle a fix into `DEC-7`/`DEC-8`/`DEC-9`. If the owner wants it fixed, it needs its own authorisation and tests (the pack specifies eight tests).

### 7.9 Documentation drift to reconcile later

The seven architecture documents are **not** edited in this phase. The following statements were stale or contradictory at revision 0.2.3.1 and were to be reconciled in a future documentation pass:

| Document | Drift | Correct position |
| --- | --- | --- |
| `database_schema.md` § 2.3 | Shows only `studentNumber` and `@@unique([studentNumber])`; no `studentNumberNormalized`. | `DEC-2` requires the normalized column and unique index. |
| `system_architecture.md` line 246 | `TEACHER` permission list omits `enrollments:*`. | Corrected set is 15 academic + 2 account; add `enrollments:read/write`. |
| `api_contracts.md` § 1.1 | `/api/results*` publish is grouped under `grading:write`. | `A-1-d` recommends `assessments:write`. |
| `software_requirements.md` AC-31 | Says `TEACHER` gets 403 from `/api/webhooks`. | The endpoint has no role gate; either accept the residual and amend AC-31, or add a gate (`A-1-f`). |
| `implementation_roadmap.md` § 0.1 / item 1.9 | Says "no code change" for auth/session. | `DEC-7` authorises bounded changes E-1/E-2/E-3/E-5; rewrite the constraint. |
| `software_requirements.md` NFR-23 | Says 8 h. | `T2` is approved at 12 h but `O-10` is pending; do not change NFR-23 until `O-10`. |
| `software_requirements.md` § 10; `database_relationships.md` § 3.10 | Future multi-teacher/multi-institution via `Organization`. | `DEC-3` narrows the MVP to one teacher, no institution; remove from MVP scope. |
| `phase_0_2_decision_closure.md` line 620 | "eight sub-decisions". | Nine (`A-1-a`…`A-1-i`); Addendum A already corrects it. |
| `phase_0_1_review.md` § 3.3 | Permission list omits `enrollments:*`. | Historical record; correction lives in the Phase 0.2 matrix. |

> **Reconciliation status (2026-11-02).** The `DEC-4` rows were reconciled in revision 0.2.3.2. Revision 0.2.3.3 reconciled only the statements directly affected by the `O-2`/`O-3` approval: the `DEC-6`/`T2`/Remember Me wording in `system_architecture.md`, `software_requirements.md` and `implementation_roadmap.md`, plus the reconciliation banners in all seven documents. `NFR-23` was **not** changed because `O-10` is pending. Rows unrelated to `DEC-4`/`DEC-6` remain as recorded for a later pass.

---

## 8. Updated Phase 1 readiness

> **Implementation-status addendum (2026-11-04) — the verdicts below are unchanged.**
>
> Added under this document's own rule at § 8.6 ("the report records [stale statements] rather than silently rewriting them"). This addendum records only which § 8 claims are now superseded **in implementation terms**, and is **not** an authorisation of anything: it does not change § 8.1 or § 8.7, and it does not close any § 8.4 condition.
>
> **§ 8.2 rows whose *implementation* claim is now false (authorisation remains a separate, open question):**
> - **1.1 / migration 1** — the models exist (`AcademicYear`, `ClassGroup`, `StudentProfile`, `Enrollment`, `ImportBatch` in `backend/prisma/schema.prisma`) and one initial migration, `20261104130342_academic_baseline`, was generated and applied with `prisma migrate deploy` (`task.md`). § 8.2's "Migration 1 not authorised" **stands**.
> - **1.2** — `backend/src/modules/academics/{routes,controllers,services}` exist and `/api/classes` is mounted (Phase 1.2; 38 DB-free tests).
> - **1.4** — `backend/src/core/utils/serialize.js` exports `toDecimalString`, `roundHalfUp2`, `toServerTimeIso` (44 tests).
> - **1.5** — `ownership.middleware.js` exports `requireTeacherOwnsClass`, `loadOwnedClass` (32 tests).
> - **1.6 / `A-1-i`** — `frontend/app/teacher/layout.jsx` and `/teacher/security` exist, so "`A-1-i` page absent" is false.
> - **1.7** — `implementation_roadmap.md` records "IMPLEMENTED 2026-11-02".
>
> **Still open, exactly as § 8 states:** item **1.3** (`IMPORT_*`, `ATTEMPT_SUBMIT_GRACE_SECONDS`, `APPEAL_WINDOW_DAYS` are absent from `backend/src/core/config/index.js`); item **1.9**; the **`O-11`** / `DEC-6` remainder; **`C-10`**; the production bootstrap confirmation (§ 8.4 condition 7). *(This is the accurate 2026-11-04 position. **Item 1.3 is superseded in status as of 2026-11-05** — see the closure addendum immediately below. Item 1.9 and all remaining items are unchanged.)*
>
> **Decisive and unchanged:** § 8.4 conditions 1, 5 and 6 are **authorisation** conditions, not delivery conditions. Items 1.4–1.8, `A-1-i` and migration 1 are **implemented but not authorised** — see `:705` ("the owner did not authorise it"), `:936` ("Not authorised") and `:1167`. Absence of a recorded authorisation in this repository is not proof that none was given verbally, but nothing here reverses § 8. **A Phase 1 GO requires an explicit owner decision.**
>
> *(Dated clarification — 2026-11-05. The paragraph above is an accurate record of the **2026-11-04** position and is **preserved verbatim**. Its combined "implemented but not authorised" status no longer applies uniformly to every item it names, and must not be read as one status per item. On **2026-11-05** the owner **authorised** the **existing** `TEACHER` routing branches (item **1.8**), the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. The per-item authorisation position is now:*
>
> - *Item **1.8** routing branches — **AUTHORIZED — 2026-11-05** (not accepted; `PARTIALLY VERIFIED — NOT ACCEPTED`).*
> - *`A-1-i` `/teacher` shell and its live verification — **AUTHORIZED — 2026-11-05**.*
> - *Item **1.7** `TEACHER` role seed — **NOT AUTHORISED**. Authorising routing does **not** authorise the seed, and § 8.4 condition 5 is therefore satisfied **only in part**.*
> - *Item **1.4**, item **1.5** — unchanged; no authorisation recorded.*
> - *Migration 1 — **NOT AUTHORISED**. No authorisation is inferred from the routing decision.*
> - *§ 8.4 condition 5 ("authorise the A-1 role seed and routing branches") — **partially** satisfied (routing yes, role seed no). Condition 6 ("authorise migration 1") — **still open**. § 8.1 and the rest of § 8.4 are unchanged.)*

> **Phase 1.3 closure addendum (2026-11-05) — status change only; § 8.1 and § 8.4 are unchanged.**
>
> The owner has **administratively closed roadmap item 1.3** as **`CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`**. This records a **status change to one roadmap item**, under the same rule as the addendum above. It is **not** an authorisation, it does **not** close any § 8.4 condition, and it does **not** change § 8.1.
>
> - **No implementation was performed.** Item 1.3 was never started.
> - **No configuration keys were added.** `backend/src/core/config/index.js` still contains none of `IMPORT_*`, `ATTEMPT_SUBMIT_GRACE_SECONDS`, `APPEAL_WINDOW_DAYS`.
> - **No runtime behavior changed.** No code, fixture, `.env` or configuration was touched.
> - **No values were approved.** All six `system_architecture.md` § 9 values remain **proposed defaults**; none is an owner decision. `ATTEMPT_SUBMIT_GRACE_SECONDS = 30` and `APPEAL_WINDOW_DAYS = 7` remain **unapproved**.
> - **No technical acceptance criteria were passed.** Item 1.3 defines none.
> - **The owner chose to close the item without implementation**, rather than pursue a Phase 1 GO or approve the six values.
> - **This closure does not authorise any future implementation.** Any future implementation of the keys requires a fresh, explicit owner decision.
>
> **Consequences for the tables below.** The § 8.2 row for item 1.3 is annotated in place: its `BLOCKED` value is **superseded in status only** as of 2026-11-05 by `CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`. The row's blocker reason and the requirement it names were accurate when recorded and are **not rewritten**. The 2026-11-04 addendum's line listing item 1.3 under "**Still open**" is likewise **superseded in status only**; it remains an accurate record of the position on 2026-11-04. **Item 1.3 is no longer awaiting implementation or acceptance.** Item **1.9** and every other § 8.2 row are unchanged.
>
> **`C-5` reference (disambiguation).** The contradiction resolved on 2026-11-05 is `C-5` in `dec_6_persistent_login_owner_decision_pack.md` § 11.1 (the `system_architecture.md` § 9 config-default mismatch). Contradiction IDs in this repository are **per-document and local**: this is **not** this document's own `C-5` entry (which concerns multi-role assignment vs composite role), nor the `C-5` entries in `phase_0_1_review.md` or `academic_permission_policy_mvp_proposal.md`. It was resolved by **explicit status wording** in `system_architecture.md` § 9; no value was approved in the process.

### 8.1 Verdict

**Phase 1 remains NO-GO (blocked).** The owner's approvals settle important decisions and authorise three remediation streams, but they do not satisfy the one-account `SUPERADMIN`+`TEACHER` requirement, do not close the `DEC-6` remainder, and do not close the A-1 engineering items. `DEC-4` is now closed (§ 10), which settles migration 1's identifier columns but does not authorise migration 1. Phase 1 as defined in `implementation_roadmap.md` § 2 cannot start.

**GO (limited):** the three remediation streams in § 6 — F-4 (`DEC-8`), A-2 configuration (`DEC-7`), token persistence (`DEC-9`) — may proceed as isolated pre-Phase-1 work.

**NO-GO:** migration 1, the `TEACHER` role seed, the `/teacher` routing shell, the academic modules/routes/UI, and the import feature.

### 8.2 Phase 1 item readiness

| Roadmap item | Readiness | Blocker | What is needed |
| --- | --- | --- | --- |
| 1.1 Schema + migration 1 | **BLOCKED** | Migration 1 not authorised. `DEC-4` is closed (2026-11-02) and the identifier columns are settled: generated `studentNumber` + unique `studentNumberNormalized`. | Authorise migration 1. |
| 1.2 Academic module scaffolding | **BLOCKED** | `A-1-g`; no authorisation. | One-account representation + authorisation. |
| 1.3 Config keys (`IMPORT_*`, `ATTEMPT_SUBMIT_GRACE_SECONDS`, `APPEAL_WINDOW_DAYS`) | **BLOCKED** → **CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED** *(2026-11-05 closure addendum, § 8)* | Phase 1 is not authorised; these keys are outside `DEC-7`'s A-2 scope. *(Historical — accurate when recorded.)* | Phase 1 GO; define the values/defaults as part of the Phase 1 work. *(Not performed: the owner closed the item administratively on 2026-11-05. No key was added and no value was approved.)* |
| 1.4 Decimal helpers | **TECHNICALLY READY** | No blocker, but Phase 1 is not authorised to start. | Phase 1 GO. |
| 1.5 Ownership middleware | **BLOCKED** | `A-1-g`; role model. | One-account representation + authorisation. |
| 1.6 Frontend shells (`/teacher`, `/student`) | **BLOCKED** | `A-1-i` page absent; role model. | Authorise the shell; create `/teacher/security`. |
| 1.7 `TEACHER` role seed | **BLOCKED** | `A-1-c`/`A-1-d`/`A-1-g`/`A-1-h`. | Corrected permission set + bootstrap + role design. |
| 1.8 Routing edits (`roles.js`, `proxy.js`) | **BLOCKED** → **AUTHORIZED — 2026-11-05** *(authorisation change; verification status is separate — see the Phase 1.8 verification addendum)* | `A-1-i`; role model. *(Historical — accurate when recorded.)* | Create the page; authorise the branches. *(Both performed: `A-1-i` was created, and on **2026-11-05** the owner **authorised** the **existing** `TEACHER` routing branches in `frontend/lib/roles.js` and `frontend/proxy.js`, the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. **Authorisation is not acceptance:** the 2026-11-05 Phase 1.8 controlled live run verified the teacher-area behaviour **partially** — **`PARTIALLY VERIFIED — NOT ACCEPTED`**. This row's authorisation does **not** extend to item 1.7's role seed or to migration 1.)* |
| 1.9 `TOKEN_REFRESH_TTL` documentation | **BLOCKED** | `T1`/`T2`/Remember Me approved as values; `O-11` (implementation) outstanding; `T3`–`T5` deferred to the academic domain. | Approve the remaining values (or "keep defaults") and authorise the bounded implementation. |

> **Phase 1.8 verification addendum (2026-11-05) — verification status only; § 8.1 and § 8.4 are unchanged.**
>
> The owner has reviewed a **controlled live E2E verification** of roadmap item 1.8 run against the existing local development database `ofppt-issam`, and has adopted the official status **`PHASE 1.8 — PARTIALLY VERIFIED — NOT ACCEPTED`**. This records a **verification status change to one roadmap item**, under the same rule as the addenda above. It is **not** an authorisation, it does **not** close any § 8.4 condition (condition 5, "authorise the A-1 role seed and routing branches", remains open), and it does **not** change § 8.1.
>
> - **The evidence is owner-supplied and was not independently reproduced.** Browser, database, API and cleanup observations below are recorded **as reported**. No test, migration, Prisma command, seed, database query or application service was run to produce this addendum.
> - **What was verified live (as reported).** Unauthenticated `/teacher` and `/teacher/security` redirect to `/auth/login`; a `TEACHER` login reaches `/teacher`; the teacher security page renders real backend security data; `USER` is denied teacher pages and settles at `/account/security` **without a redirect loop**; `SUPERADMIN` alone reaches `/superadmin` and cannot enter `/teacher`; `SUPERADMIN` + `TEACHER` retains `/superadmin` as default landing and can switch to `/teacher`; `/account` remains the account surface; `/student` returns **404**, and no `/student` route or invented `STUDENT` role exists.
> - **`ADMIN` scenario — `BLOCKED — OWNER-APPROVED EXCLUSION`.** No authorised `ADMIN` fixture was created; the existing cleanup allowlist does not support an additional arbitrary `ADMIN` fixture; the owner explicitly chose to **skip the scenario rather than expand fixture/cleanup scope**. **This is an exclusion, not a pass.**
> - **Unknown/empty-role scenario — `NOT VERIFIED — TOKEN FORGING NOT AUTHORIZED`.** `USER` and `SUPERADMIN` redirect paths were observed to settle, but this **does not prove** behaviour for malformed, unknown or empty roles.
> - **`S-1` remains `LOW — UNRESOLVED / NOT VERIFIED`; `S-2` remains `SECURITY FINDING — UNRESOLVED`.** For `S-2`, the observed boundaries are: bare `SUPERADMIN` is rejected by the `TEACHER` role gate on `/api/classes`; `SUPERADMIN` + `TEACHER` received `200` where its `TEACHER` role already had `classes:read`; the test **did not prove** behaviour when the combined account lacks the required academic permission; and current route placement/grants make the bypass **inert for the observed mounted routes** only. **This does not satisfy the owner's `A-1-g` requirement that combined `SUPERADMIN` + `TEACHER` accounts remain subject to academic permission checks.** Neither finding is downgraded, closed, fixed or waived.
> - **Official Playwright journey (as reported): 3 passed / 3 failed / 1 did not run.** The failures were **test/UI locator mismatches** (a direct `Teacher Area` link vs. a `menuitem` inside the workspace switcher; `My Security` vs. the current label `Security`) and are **not** passing assertions. The `USER`-blocking and unauthenticated scenarios were not executed because of the backend login rate limiter; the degraded-state test was **intentionally excluded**: `NOT VERIFIED — INTENTIONALLY EXCLUDED FROM PHASE 1.8 SCOPE`. **The Playwright tests were not edited or repaired.**
> - **Cleanup is complete but the database baseline is not perfectly restored.** Fixtures were removed and user/assignment counts returned to zero; the RBAC baseline remained **4 roles / 31 permissions / 58 grants**; `backend/.env` was restored **byte-identically** to its original SHA256; **no migration or schema change occurred**. However `audit_logs` rose from **24 to 66** because of **42 append-only test-generated records**, which were **intentionally retained** — no deletion or tampering was attempted. Fixture cleanup is a **distinct** matter from the audit residue.
> - **What this addendum does NOT do.** It does not accept Phase 1.8, does not convert the owner-approved exclusion or the intentionally excluded test into passes, does not resolve `S-1`/`S-2`, does not grant Phase 1 GO, and does not authorise Phase 1.9 or Phase 2. **Live verification is not authorisation.** *(Updated 2026-11-05: this addendum is a **verification** record and never granted authorisation. The item 1.8 routing branches are **no longer** recorded as "NOT AUTHORISED" — the owner recorded a **separate authorisation decision**, reproduced in full in the **Phase 1.8 authorisation addendum** immediately below. That decision does **not** authorise item 1.7 (the `TEACHER` role seed) or migration 1, and it does **not** accept item 1.8.)*
>
> Full record: `task.md` (current phase).

> **Phase 1.8 authorisation addendum (2026-11-05) — authorisation status only; § 8.1 and § 8.4 are otherwise unchanged.**
>
> The owner recorded an **authorisation decision** adopting the **existing** item 1.8 implementation. This is a **separate** decision from the Phase 1.8 **verification** addendum above: verification records what was observed, authorisation records what is permitted. It is **not** technical acceptance, it does **not** close any § 8.4 condition in full, and it does **not** change § 8.1.
>
> **Authorised — 2026-11-05:**
>
> - The **existing** `TEACHER` routing branches in `frontend/lib/roles.js`.
> - The **existing** `TEACHER` routing branch in `frontend/proxy.js`.
> - The **existing** `/teacher` shell.
> - The **live browser verification** of prerequisite `A-1-i`.
>
> **Explicitly NOT authorised by this decision** — no permission may be inferred from it:
>
> - Item **1.7**, the `TEACHER` role seed. **Role seed authorisation is separate from routing authorisation** (`:935` stands).
> - **Migration 1.** No authorisation is inferred from the routing decision (`:934` stands).
> - Any source-code implementation, including the backend `S-2` redesign/fix and the generic `requirePermission` bypass behaviour.
> - RBAC policy, role, permission or role-assignment changes.
> - Token-forging work to verify `S-1`; any `ADMIN` fixture or cleanup-scope expansion.
> - Phase 1 GO, Phase 1.9 or Phase 2.
>
> **Authorisation is not implementation, not verification, and not acceptance.** Item 1.8 remains **`PARTIALLY VERIFIED — NOT ACCEPTED`**; `S-1` remains `LOW — UNRESOLVED / NOT VERIFIED`; `S-2` remains `SECURITY FINDING — UNRESOLVED`; the `ADMIN` scenario remains `BLOCKED — OWNER-APPROVED EXCLUSION`; the unknown/empty-role scenario remains `NOT VERIFIED — TOKEN FORGING NOT AUTHORIZED`. **No part of `A-1-g` policy is reinterpreted:** a combined `SUPERADMIN` + `TEACHER` account must remain subject to academic permission checks — an architecture/policy direction, **not** authorisation to modify the backend.
>
> **Effect on § 8.4 condition 5 ("authorise the A-1 role seed and routing branches"):** **partially** satisfied — routing branches authorised, role seed **not**. Condition 6 ("authorise migration 1") remains **open**. **Phase 1 remains `NO-GO`.**
>
> Full record: `task.md` (current phase).

> **Phase 1 items 1.7 / migration 1 authorisation addendum (2026-11-05) — authorisation status only. This is the authoritative record for those two items and supersedes every earlier "not authorised" statement about them in this document.**
>
> The owner recorded a further **authorisation decision**, presented as an explicit list of the outstanding Phase 1 authorisation items and answered by selecting exactly three of them. This closes the two authorisation conditions that the Phase 1.8 addendum immediately above left open, and it authorises one build operation.
>
> **Authorised — 2026-11-05:**
>
> - **Item 1.7** — the `TEACHER` role seed, together with its boot-time assertion.
> - **Migration 1** — the academic baseline, `20261104130342_academic_baseline`.
> - **`prisma generate`** — Prisma Client regeneration.
>
> **Explicitly NOT authorised by this decision** — each was offered in the same list and was not selected:
>
> - **`O-11`**, the persistent-login implementation. It remains the only outstanding `DEC-6` item, so § 8.4 condition 3 stays open.
> - The **`A-1-h` production bootstrap path**. § 8.4 condition 7 stays open.
> - **Ratification of `A-1-g`** as the multi-role representation. The shipped code is already multi-role; the *choice* remains unratified and § 8.7's design verdict therefore stays `UNDECIDED`.
> - The **live academic-router E2E** covering criterion 5's academic half.
> - **`AC-32`** acceptance, and any `ADMIN`-fixture or token-forging work.
>
> **Verification is not authorisation, and authorisation is not application.** All three authorised items were exercised against the **disposable** database `topos_phase1_acceptance` only: migration 1 applied cleanly and re-ran idempotently (`_prisma_migrations` → `finished=true`, `rolled_back_at=null`, `applied_steps_count=1`; 41 tables; `class_groups` with its 11 columns and 5 indexes); the role seed created 4 roles / 31 permissions / 58 grants and reported "Nothing to do" on re-run, creating no account; `prisma generate` emitted Prisma Client v7.10.0. **Neither `ofppt-issam` nor production was touched**, and the disposable database was left in place rather than dropped.
>
> **Effect on § 8.4:** conditions 5 and 6 are now **satisfied**. **Phase 1 nevertheless remains `NO-GO`**, on a narrower basis: `O-11` (condition 3) and the `A-1-h` production bootstrap (condition 7), with `A-1-g` unratified and `AC-32` unaccepted.
>
> **Historical statements.** Earlier sentences in this document stating that item 1.7 or migration 1 "is not authorised" — in § 1, § 5, § 7.2, § 8.1–8.2, § 11 and the revision logs — were **accurate when written** and are **preserved verbatim as history**. From 2026-11-05 they are **superseded** by this addendum, which is the authoritative record for those two items. Do not read them as the current status. *(The live, current-state rows — § 8.3, § 8.4, § 8.5 and § 8.7 — were updated directly.)*
>
> Full record: `task.md` (current phase).

> **Phase 1 scope-closure addendum (2026-11-05) — owner decision. This is the authoritative record for the Phase 1 scope boundary.**
>
> The owner decided the Phase 1 scope boundary as follows. This is a **scope** decision, not a delivery claim: it changes what Phase 1 must contain, and it does **not** assert that any deferred work was done.
>
> **Decided — 2026-11-05:**
>
> 1. **`O-11` is outside Phase 1.** The persistent-login implementation is recorded as an **independent Phase 1.x** work item with its own scope, design and tests. It is **not delivered**, and `DEC-9` alone still does not deliver persistent login. § 8.4 condition 3 therefore ceases to be a **Phase 1** GO condition; `O-11` must still be authorised before Phase 1.x is implemented.
> 2. **`A-1-h` is a pre-deploy / go-live item, not a Phase 1 exit criterion.** Its artefacts already exist and are verified — `prisma/role-catalogue.js`, `prisma/seed-roles.js` (`--dry-run`, creates no users), the hardened `scripts/assign-role.js`, and the `a1h_role_seed_bootstrap.md` runbook. Only **production execution** remains, which is an owner action at deployment and cannot be evidenced from this repository. § 8.4 condition 7 therefore ceases to be a Phase 1 GO condition.
> 3. **Criterion 5 is accepted as `PARTIAL — OWNER-ACCEPTED`.** Every unverified test and every existing exclusion is **retained unchanged**: the `ADMIN` scenario stays an owner-approved exclusion, the unknown/empty-role scenario stays `NOT VERIFIED — TOKEN FORGING NOT AUTHORIZED`, and the academic-router half stays asserted only at router level with mocked authentication. **No E2E run and no database operation was performed to close it**, and none is claimed.
>
> **Explicitly unchanged by this decision:**
>
> - **`A-1-g` is not ratified.** The shipped implementation is multi-role and verified, but the owner did not address this item here, so § 8.7's design verdict stays `UNDECIDED`. It is now the **only** residual § 8.4 condition.
> - `S-1` remains `LOW — UNRESOLVED / NOT VERIFIED`; `S-2` remains `SECURITY FINDING — UNRESOLVED`.
> - Item 1.3 remains `CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`; item 1.8 remains `PARTIALLY VERIFIED — NOT ACCEPTED`.
> - Nothing is applied to `ofppt-issam` or to production.
>
> **Effect on § 8.7:** every Phase 1 GO condition is now satisfied except condition 1 (`A-1-g`). The Phase 1 verdict row was narrowed accordingly and **deliberately not flipped to GO**, because doing so would assert an `A-1-g` decision the owner has not made.
>
> Full record: `task.md` (current phase).

> **`A-1-g` owner-ratification addendum (2026-11-05) — owner decision. This is the authoritative record for `A-1-g`, and it flips the Phase 1 verdict.**
>
> The owner ratified `A-1-g`, selecting **Option 1**. Recorded as **approved on 2026-11-05**:
>
> > The owner ratifies A-1-g. The `user_role_assignments` model is the approved representation for multi-role assignment. Option A is the accepted authorization model:
> >
> > - A user may hold multiple role assignments.
> > - A combined `SUPERADMIN+TEACHER` account must undergo academic permission checks for academic permissions; SUPERADMIN bypass must not apply to those permissions.
> > - Ordinary ADMIN and ordinary SUPERADMIN accounts retain their existing bypass behavior outside this combined-account academic-permission case.
> > - The existing implementation and reported 13/13 focused tests are accepted as evidence for this decision.
> > - Existing verification limitations and residual risks must remain explicitly documented. This ratification must not be represented as proof that unexecuted scenarios passed.
>
> **What this ratification does, and what it does not do.**
>
> - It **is** the owner's authorisation of the representation. § 8.4 condition 1 is therefore **MET — OWNER RATIFIED (2026-11-05)**, and it was the last open Phase 1 GO condition.
> - It **accepts the existing implementation and its 13/13 focused tests as evidence.** It does **not** assert that any unexecuted scenario passed. In particular `S-1` remains `LOW — UNRESOLVED / NOT VERIFIED`, `S-2` remains `SECURITY FINDING — UNRESOLVED`, and the unknown/empty-role scenario remains `NOT VERIFIED — TOKEN FORGING NOT AUTHORIZED`, because that scenario was never executed.
> - It changes **no** code, no schema, no policy configuration and no database state. It is a governance record only.
> - It does **not** authorise an `ADMIN` fixture, any token forging, or any E2E run.
>
> **Effect: Phase 1 is `GO` — closed for delivery (2026-11-05).** Every § 8.4 condition is now satisfied or resolved by an explicit owner decision, and the verdict in § 8.7 was updated accordingly. Every residual limitation and exclusion remains recorded exactly as it was: criterion 5 stays `PARTIAL — OWNER-ACCEPTED`; item 1.3 stays `CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`; item 1.8 stays `PARTIALLY VERIFIED — NOT ACCEPTED`; `O-11` stays outside Phase 1 scope as a **not delivered** Phase 1.x item; and `A-1-h` stays a pre-deploy / go-live item whose **production execution has not been performed**.
>
> Full record: `task.md` (current phase).

### 8.3 What is ready now

| Area | Ready? | Evidence |
| --- | --- | --- |
| Student identity core | **Yes** | `DEC-1`/`DEC-2`/`DEC-3`/`DEC-4` approved; no `ownerTeacherId`; no `classId`; generated, globally unique normalized number; one teacher/no institution. |
| Session remediation | **Yes** | `DEC-7`/`DEC-8`/`DEC-9` approved within § 6. |
| Import conflict policy | **Yes (Phase 2)** | `DEC-10` approved; no import code now. |
| F-4 fix | **Yes (authorised)** | `DEC-8`; standalone commit; seven tests. |
| A-2 config/persistence | **Yes (authorised)** | `DEC-7`/`DEC-9`; existing defaults only. |
| Academic domain | **Yes — Phase 1 GO (2026-11-05)** | Authorised: `A-1-g` **owner-ratified**, role seed and migration 1 authorised and verified on a disposable PostgreSQL, `C-10` verified in code. Phase 1 is **`GO` — closed for delivery**. All residual limitations are unchanged: criterion 5 remains `PARTIAL — OWNER-ACCEPTED`, item 1.3 remains owner-deferred, item 1.8 remains `PARTIALLY VERIFIED — NOT ACCEPTED`, and nothing has been applied to `ofppt-issam` or production. |
| Role seed (item 1.7) | **Yes — authorised 2026-11-05** | The owner explicitly authorised item 1.7 on 2026-11-05, together with migration 1 and `prisma generate`. Functionally verified on a disposable PostgreSQL: 4 roles / 31 permissions / 58 grants, idempotent on re-run, no account created or modified. **Authorised and verified is not accepted:** the seed has not been applied to `ofppt-issam` or to production. |
| Teacher routing / `/teacher` shell (item 1.8) | **Yes — authorised 2026-11-05** | The owner authorised the **existing** `TEACHER` branches, the **existing** `/teacher` shell and the live `A-1-i` verification. **Authorised is not accepted:** item 1.8 remains `PARTIALLY VERIFIED — NOT ACCEPTED`. |
| Migration 1 | **Yes — authorised 2026-11-05** | The owner explicitly authorised migration 1 on 2026-11-05. `DEC-4` is closed and the column set is settled. Verified on a disposable PostgreSQL: applied (`finished=true`, `rolled_back_at=null`, `applied_steps_count=1`), 41 tables created, idempotent on re-run. **Not** applied to `ofppt-issam` or to production. |

### 8.4 Conditions to flip Phase 1 to GO

> **Status 2026-11-05: all seven conditions below are satisfied or resolved by an explicit owner decision. Phase 1 is `GO` — closed for delivery.** Each entry keeps its own dated history.

1. **Resolve `A-1-g`.** Choose and authorise a representation for the one account's `SUPERADMIN`+`TEACHER` capabilities (multi-role assignment, composite role, or a deliberate exception). Two accounts are excluded by the owner's requirement. Specify `authorize`/`requirePermission` semantics and the regression tests. **Status 2026-11-05:** already implemented as **multi-role** through `user_role_assignments` and verified (13/13); what remains is the owner's *ratification* of that choice, not the implementation (see § 8.7). **MET — OWNER RATIFIED (2026-11-05):** the owner ratified the `user_role_assignments` multi-role representation as **Option A** and accepted the existing implementation plus its 13/13 focused tests as evidence — without asserting that any unexecuted scenario passed. See the `A-1-g` owner-ratification addendum in § 8. This condition no longer blocks Phase 1.
2. ~~**Answer `DEC-4`.**~~ **Done 2026-11-02 (§ 10):** generated internal `STU-XXXXXXXX` number, `studentNumber` + unique `studentNumberNormalized`, no national identifier. Nothing further is required from the owner on this item.
3. **Authorise the implementation change set.** `T1`/`T2`/Remember Me are approved as values; the persistence/cookie/CSRF designs (`O-4`/`O-5`/`O-6`), the NFR-23 correction (`O-10`) and the token-purpose fix design (`O-12`) are approved. Still outstanding: **`O-11` only**. `T3`–`T5` are deferred to the academic domain and no longer block `DEC-6`. Do not leave the 2 h exam failure unaddressed; do not invent values. **Ceased to be a Phase 1 GO condition — 2026-11-05:** the owner placed `O-11` outside Phase 1 as an independent **Phase 1.x** item (scope-closure addendum, § 8). It remains **unimplemented** and must still be authorised before Phase 1.x is built.
4. **Close A-1-c/d/f/h/i.** Add `enrollments:*`; choose `assessments:write`; resolve the webhook/AC-31 contradiction; authorise the production bootstrap; authorise `/teacher/security`. `A-1-b` requires no action, and `A-1-e` is already settled by NFR-21 and the existing design.
5. ~~**Authorise the A-1 role seed and routing branches.**~~ **Satisfied.** Routing (item 1.8) was authorised 2026-11-05 and the role seed (item 1.7) was authorised the same day; both are verified against a disposable PostgreSQL. Neither is applied to `ofppt-issam` or production.
6. ~~**Authorise migration 1.**~~ **Satisfied 2026-11-05:** explicitly authorised, and verified on a disposable PostgreSQL (clean apply, then an idempotent re-run). The `DEC-4` identifier decision and the `studentNumberNormalized` amendment were already complete.
7. **Confirm the production bootstrap path.** A production-safe seed and a one-time account bootstrap for the single combined-capability account, with an audit trail and a lockout recovery path. **Reclassified — 2026-11-05:** the owner classified `A-1-h` as a **pre-deploy / go-live** item rather than a Phase 1 exit criterion, so this is no longer a Phase 1 GO condition. The production-safe seed, its `--dry-run` path, the hardened `assign-role.js` and the runbook already exist and are verified; only the production execution remains, as an owner action.

### 8.5 Recommended sequence

1. **F-4 fix** (`DEC-8`) — standalone; prove test 1 fails before/passes after.
2. **A-2 config + token persistence** (`DEC-7`/`DEC-9`) — existing defaults; cookie/CSRF/rotation tests.
3. ~~**Owner/architect decides `A-1-g`**~~ **Done 2026-11-05** — the owner ratified the `user_role_assignments` multi-role representation (Option A); see the `A-1-g` owner-ratification addendum in § 8.
4. **Owner authorises implementation (`O-11`).** `T1`/`T2`/Remember Me are values; `O-4`/`O-5`/`O-6`/`O-10`/`O-12` are designs (§§ 13–14); `T3`–`T5` are deferred to the academic domain. (`DEC-4` is closed.)
5. **Engineering closes A-1-c/d/h/i; owner decides A-1-f.** `A-1-b` needs no action; `A-1-e` is already settled by NFR-21 and the existing design.
6. ~~**Authorise migration 1 and the A-1 role seed/routing.**~~ **Done 2026-11-05** — all three authorised and verified on a disposable database.
7. **Phase 1 GO — reached 2026-11-05** (`A-1-g` ratified; conditions 2–6 satisfied or resolved by owner decision).
8. **Academic phases 2–8** — only after Phase 1 is green.

### 8.6 Honest limitations

- This report records the owner's answers as summarised in the Phase 0.2.3 brief. It is not a signed transcript. If any wording differs from the owner's intent, the owner's correction prevails.
- No code was run, no tests were executed, and no database was contacted. The code facts are from static inspection of the cited lines.
- The seven architecture documents were not amended. Several statements are now stale (§ 7.9); the report records them rather than silently rewriting them.
- The single-role issue is a design problem, not a bug with a one-line fix. This report deliberately does not choose a solution.
- The Phase 1 verdict is based on the current documents and code. A narrower Phase 1 (for example, only the decimal helpers) could be authorised separately, but that is not what `implementation_roadmap.md` § 2 defines, and it would still not deliver the academic domain.
- The owner's `DEC-3` scope reduction means some of the architecture documents' institution/multi-teacher content is no longer applicable. Do not implement it by inertia.

### 8.7 Final verdict table

| Area | Verdict | Reason |
| --- | --- | --- |
| Phase 1 (as defined) | **GO — CLOSED FOR DELIVERY (2026-11-05)** | *(Historical reason as originally recorded; the dated notes at the end of this cell supersede it — read those for the current status.)* `A-1-g`, the `DEC-6` remainder (`O-11`), `C-10`, and no **role-seed** or **migration 1** authorisation. *(Updated 2026-11-05: teacher **routing** was authorised — see the Phase 1.8 authorisation addendum in § 8 — but routing authorisation does **not** authorise the role seed or migration 1, and it does **not** flip this verdict.)* `DEC-4` is closed; `T1`/`T2`/Remember Me are values only and `O-4`–`O-6`/`O-10`/`O-12` are designs (§§ 13–14). `T3`–`T5` are outside `DEC-6`. *(2026-11-05 authorisation addendum: the role seed, migration 1 and `prisma generate` were explicitly authorised by the owner and are verified; `A-1-g` and `C-10` are verified in code; `DEC-4` is closed. The verdict therefore stays **NO-GO** on a narrower basis: **`O-11`** and the **`A-1-h` production bootstrap** were not authorised, `A-1-g` is not formally ratified, and `AC-32` is not accepted.)* *(2026-11-05 scope-closure: `O-11` is moved out of Phase 1 to an independent **Phase 1.x**, and `A-1-h` is reclassified as a **pre-deploy / go-live** item, so § 8.4 conditions 3 and 7 are no longer Phase 1 GO conditions; criterion 5 is accepted as `PARTIAL — OWNER-ACCEPTED` with every exclusion retained unchanged. The **only** residual condition is § 8.4 condition 1 — formal `A-1-g` ratification — which this decision did not address. The verdict is therefore **not** flipped to GO: that would assert an owner decision about `A-1-g` that has not been made.)* *(2026-11-05 `A-1-g` ratification: the owner ratified the `user_role_assignments` multi-role representation as **Option A**, satisfying § 8.4 condition 1 — the last open condition. **Phase 1 is therefore `GO` — closed for delivery.** This verdict upgrades nothing else: criterion 5 stays `PARTIAL — OWNER-ACCEPTED`; item 1.3 stays `CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`; item 1.8 stays `PARTIALLY VERIFIED — NOT ACCEPTED`; `O-11` stays out of Phase 1 scope and **not delivered**; `A-1-h` stays a pre-deploy / go-live item with **production execution not performed**; `S-1`/`S-2` remain unresolved; and nothing has been applied to `ofppt-issam` or production.)* |
| F-4 fix | **GO (authorised)** | `DEC-8`; standalone; seven tests. |
| A-2 config | **GO (authorised)** | `DEC-7`; bounded; existing defaults only. |
| Token persistence | **GO (authorised)** | `DEC-9`; security constraints; access-token only. |
| Persistent login across browser restarts | **OUT OF PHASE 1 SCOPE — tracked as Phase 1.x (owner decision, 2026-11-05)** | Requirement, values and the `O-4`/`O-5`/`O-6` design are approved; implementation (`O-11`) is not, so `DEC-9` alone still does not deliver it. **Not delivered and not deferred as done** — an independent Phase 1.x item with its own scope, design and tests. |
| Migration 1 | **AUTHORIZED (2026-11-05) — verified** | Explicitly authorised by the owner on 2026-11-05, together with the role seed and `prisma generate`. `DEC-4` closed, column set settled. Functionally verified on a disposable PostgreSQL: clean apply, then an idempotent re-run answering "No pending migrations to apply". Applied to the disposable acceptance database only — **not** to `ofppt-issam`, **not** to production. |
| Role seed (item 1.7) | **AUTHORIZED (2026-11-05) — verified** | Explicitly authorised by the owner on 2026-11-05, together with migration 1 and `prisma generate`. *(2026-11-05: functionally **verified** on a disposable PostgreSQL — run 1 created 4 roles / 31 permissions / 58 grants, run 2 reported "0 to create … Nothing to do", and no account was created or modified, on a disposable database only — **not** `ofppt-issam`, **not** production.)* |
| Teacher routing / `/teacher` shell (item 1.8) | **AUTHORIZED (2026-11-05) — not accepted** | Owner authorised the existing branches, the existing shell and live `A-1-i` verification; item 1.8 remains `PARTIALLY VERIFIED — NOT ACCEPTED`. |
| Academic domain | **GO — PHASE 1 CLOSED FOR DELIVERY (2026-11-05)** | Phase 1 is `GO`; the academic domain is authorised. Delivery history and every residual limitation are recorded in the Phase 1 row above. |
| Import | **DEFERRED** | Phase 2; `DEC-10` policy only. |
| Multi-role/composite role | **OWNER-RATIFIED — Option A (2026-11-05)** | The owner ratified `user_role_assignments` as the approved multi-role representation: a user may hold multiple role assignments; a combined `SUPERADMIN+TEACHER` account remains subject to academic permission checks, with no SUPERADMIN bypass for those permissions; ordinary `ADMIN` and ordinary `SUPERADMIN` accounts keep their existing bypass behaviour outside that combined-account case. The existing implementation and its 13/13 focused tests are accepted as evidence — **not** as proof that unexecuted scenarios passed. *(Recorded history: this row previously read `UNDECIDED (design) — IMPLEMENTED (code)`; the shipped code already used the multi-role model — `user_role_assignments`, `core/security/roles.js:4`, `authenticate` loading every assignment on each request — with `multi-role-db.test.js` green 13/13. What was missing was the owner's ratification, which is what this decision supplies.)* |

---

## 9. Revision 0.2.3.1 — correction log

This revision is a **documentation-only consistency pass**. It did not reopen, reinterpret or reverse any owner decision recorded in Phase 0.2.3. The following corrections were applied.

| ID | Correction | Sections affected |
| --- | --- | --- |
| **C-1** | `A-1-b` is reclassified as **deferred and not applicable to the MVP**: there is no second approver and no role-grant/onboarding workflow. B-2 remains a separate engineering defect, not an A-1 decision or approval. | § 1 item 4, § 3.7, § 4.2, § 4.4, § 5.2, § 5.3, § 5.5, § 7.4, § 7.8, § 8.4, B.2, B.3 |
| **C-2** | `A-1-e` is settled from its original definition, NFR-21 and the existing design: **no teacher-scoped audit endpoint is required**, the current design already denies it, and **no engineering work is needed**. It is removed from the pending owner decisions. | § 1 item 4, § 4.2, § 4.7, § 5.2, § 5.3, § 5.6, § 5.7, § 7.4, § 8.4, § 8.5, B.2, B.3 |
| **C-3** | The session decisions are separated into four concerns: (a) persistent login across browser restarts — approved requirement (`DEC-6` partial); (b) exact T1–T5 — **not approved**; (c) bounded `DEC-7` configuration changes — approved, **existing defaults only**; (d) `DEC-9` access-token persistence — approved within its security constraints, but **does not by itself implement persistent login**. | § 1 item 3, § 3.8, § 3.9, § 3.11, § 4.12, § 5.1, § 5.2, § 5.4, § 5.6, § 5.7, § 6.1, § 6.3, § 6.5, § 7.2, § 7.3, § 8.4, § 8.7, B.1, B.3 |
| **C-4** | B-2 is corrected to the **actual `admin.service.js` control flow**: exactly two role guards (assign `SUPERADMIN`, modify a `SUPERADMIN` target), no self guard, no last-`SUPERADMIN` guard, and a single-valued role that makes every change a capability swap. No code was fixed. | § 3.7, § 7.8, A.2 |
| **C-5** | § 7.1 now distinguishes **multi-role assignment** from **composite role**, preserves options A–E, explains the consequences for schema/migrations, middleware, permissions, frontend routing, audit, bootstrap and tests/separation of duties, and **selects no option**. Two accounts (option D) are marked non-compliant. | § 7.1, § 7.6, § 8.4 |

**Preserved verbatim.** The owner requirement remains: **The brother must use one account with both `SUPERADMIN` and `TEACHER` capabilities, without requiring approval from another person for his own teaching work.**

**What did not change.** `DEC-1` A, `DEC-2` A, `DEC-3` A, `DEC-7`, `DEC-8`, `DEC-9`, `DEC-10` remain approved; `DEC-6` remains partial (persistent-login requirement only); `DEC-5` remains a clarification. No multi-role or composite-role option is approved. Phase 1 remains **NO-GO**.

**Revision 0.2.3.2 (2026-11-02).** `DEC-4` was closed by owner decision (§ 10). Nothing else in this section changed; `DEC-6` is still partial and Phase 1 is still NO-GO.

**Revision 0.2.3.3 (2026-11-02).** `DEC-6` `O-2` (`T2` = 12 h absolute) and `O-3` (Remember Me = 30 d absolute) were approved as values (§ 11). `T1`, `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain open. Nothing else in this section changed; `DEC-6` is still partial and Phase 1 is still NO-GO.

**Revision 0.2.3.4 (2026-11-02).** `DEC-6` `O-1` (`T1` = 600 s) was approved as a value only (§ 12); the runtime value remains 60 s and `C-10` remains unfixed. `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain open. Nothing else in this section changed; `DEC-6` is still partial and Phase 1 is still NO-GO.

**Revision 0.2.3.5 (2026-11-02).** `DEC-6` `O-4`, `O-5` and `O-6` were approved as design decisions (§ 13). `T3`–`T5`, `O-10`, `O-11` and `O-12` remain open and no implementation is authorised. Nothing else in this section changed; `DEC-6` is still partial and Phase 1 is still NO-GO.

**Revision 0.2.3.6 (2026-11-02).** `O-10` (NFR-23 = 12 h) and `O-12` (`S-1` token-purpose separation) were approved as design decisions, and `T3`–`T5` were deferred to the academic domain (§ 14). `O-11` and `C-10` remain open; no implementation is authorised. `DEC-6` is still partial and Phase 1 is still NO-GO.

---

## 10. Revision 0.2.3.2 — `DEC-4` closure (2026-11-02)

**Status: APPROVED / CLOSED.** Recorded from the owner's instruction of 2026-11-02. This section is the canonical `DEC-4` record; it does not reopen `DEC-1`, `DEC-2`, `DEC-3`, `DEC-5`, `DEC-6`, `DEC-7`…`DEC-10` or any A-1 item.

### 10.1 The decision

1. Every student receives an **automatically generated internal student number** when the student profile is created.
2. This number is the application's **primary human-facing student identifier**.
3. It is **globally unique** across the application — not merely unique within a class.
4. It is **not** `CIN`, Code Massar, `CNE`, a national identifier, or any other government-issued identifier. No such column is introduced, and the teacher is never asked to supply one.
5. Class membership is represented **exclusively** through `Enrollment`.
6. `StudentProfile` carries **no** `classId` field, and no `ownerTeacherId` (`DEC-1`).

`DEC-4` is therefore answered as the pack's "internal number, no dedicated national-identifier column" variant. `DEC-2`'s approved `studentNumberNormalized` uniqueness decision is unchanged and is the constraint that enforces this decision.

### 10.2 Student-number format

**Format:** `STU-` + an 8-character body drawn from the Crockford-style base32 alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`.

```
STU-7K4M2QC9     ← 12 characters total, 40 bits of entropy
```

**Why this format.** No prior document defined an identifier format (`software_requirements.md` O-3 left it open), so the smallest safe opaque format consistent with existing conventions is chosen:

| Property | How the format satisfies it |
| --- | --- |
| No personal information | Opaque random body; no name, birth date, class, code, email or national identifier is encoded or derived. |
| No class dependence | Generated from randomness only; moving, withdrawing or re-enrolling a student never changes the number. |
| Not a government identifier | A clearly application-internal `STU-` prefix and a random body cannot be confused with `CIN`, Code Massar or `CNE`. |
| Human-facing | Short enough to read aloud and write on paper; the alphabet omits `I`, `L`, `O` and `U`, so `1/I/L` and `0/O`-style misreads do not occur. |
| Already normalised | The value is uppercase ASCII with a hyphen; `DEC-2`'s trim/collapse/uppercase normalization is idempotent on it. |
| Searchable | Fixed width and a fixed prefix make equality/prefix search and export straightforward. |
| Collision-safe at this scale | 32⁸ ≈ 1.1 × 10¹² values; birthday collision probability is ≈ 4.5 × 10⁻⁷ at 1 000 students and ≈ 4.5 × 10⁻³ at 100 000. Residual collisions are handled by the retry in § 10.4 — never tolerated silently. |

A monotonic sequence was rejected: it leaks enrolment order and count, invites guessing/enumeration, and (with a database sequence) can be reissued after deletion. A UUID was rejected as the *human-facing* value: 36 characters are unusable on paper and in classroom speech. The `uuid` primary keys remain internal.

### 10.3 Generation, ownership and storage

- **Generated by the backend only.** The value is produced inside the student-creation service, never by the client, and never by a database default that an insert could supply.
- **Randomness:** eight unbiased draws from `crypto.randomInt(0, 32)` (Node 20 `crypto`, already used by the project). No `Math.random`, no timestamp, no counter.
- **Stored in both `DEC-2` columns:** `studentNumber` holds the display form (`STU-7K4M2QC9`); `studentNumberNormalized` holds `studentNumber.trim().toUpperCase()` with internal whitespace collapsed — the shared `DEC-2` normalization function, applied to a value that is already normal, so it is a pure verification step rather than a transformation.
- **Both columns are `NOT NULL`** for a student profile: every student has a number from creation. (`DEC-2`'s "unique when present" wording is retained for the constraint; in this decision the value is always present.)
- **Written once.** No endpoint, import path or service accepts, sets or changes it. `POST /api/students` and `PATCH /api/students/:studentProfileId` do not take `studentNumber`; a supplied value is rejected rather than silently ignored. Imported files cannot set it either (§ 10.6).
- **Stable for the profile's lifetime.** It is never recomputed, never derived from a class, and never altered by enrollment, withdrawal, completion, class change, class archive or academic-year change.
- **Never reused.** `StudentProfile` rows are never hard-deleted (`database_schema.md` § 2.3): `User.deletedAt` soft-deletes the account and `Restrict` foreign keys keep academic history. The row — and therefore its unique index entry — persists, so a deactivated or archived student keeps the number reserved permanently. Nothing in the system re-issues an existing value.

### 10.4 Uniqueness, concurrency and collision handling

1. `student_profiles.studentNumberNormalized` carries a **deployment-wide `UNIQUE` index** (`@@unique([studentNumberNormalized])`, `DEC-2`). This is the authority; application checks are advisory only.
2. Creation is a single insert inside the transaction that also creates the `User`, `StudentProfile` and `Enrollment`. No read-then-write pre-check is used to decide uniqueness.
3. **Concurrent creation** with the same candidate: exactly one insert commits; every other transaction receives PostgreSQL `23505`/Prisma `P2002` on that index. No lock is held across the random draw, so there is no serialization bottleneck and no deadlock path.
4. **Collision handling:** the service catches `P2002` **scoped to the `studentNumberNormalized` index**, discards the candidate, draws a fresh one and retries, bounded to **5 attempts**. A `P2002` from another unique constraint (`User.email`, `(studentProfileId, classGroupId)`) is **not** retried and propagates as its own conflict — a duplicate email is never masked as an identifier collision.
5. If all 5 attempts collide, the whole transaction rolls back and the request fails with a distinct allocation error. No profile is created, no number is consumed, and the service never falls back to a null/blank number, a client-supplied value or a weaker identifier.
6. Retries occur inside the same request transaction, so a failed creation leaves **no** orphan `User`, `StudentProfile` or `Enrollment` row.

### 10.5 Class membership — the invariant this decision depends on

The decision restates and does not weaken the approved model:

```
StudentProfile → Enrollment → ClassGroup
```

- `StudentProfile.userId` remains `@unique` (1:1 with `User`).
- `StudentProfile` has **no** `classId` and no class-membership relation.
- `Enrollment` is the **sole** source of truth for student/class membership (`BR-2.1`, `database_relationships.md` § 3.4).
- A student's enrollment history spans classes: one `Enrollment` row per `(studentProfileId, classGroupId)` with `ACTIVE`/`WITHDRAWN`/`COMPLETED` and `endedAt` per the existing rules (`BR-2.2`…`BR-2.7`). No new status or transition is introduced.
- Changing class **adds or updates an enrollment**; it never overwrites historical enrollment rows and never touches the student number. "Belongs to class X" means an `ACTIVE` enrollment at check time (`BR-2.6`), except attempt-time checks, which use the `enrollmentId` recorded on the attempt. An old `WITHDRAWN`/`COMPLETED` row never grants membership.
- Academic ownership stays `ClassGroup.teacherId` (and `Assessment.teacherId`). `StudentProfile` gains **no** `ownerTeacherId` (`DEC-1`) and **no** `classId`.
- **Create-inside-a-class is atomic.** The teacher's "create student in this class" operation creates `User` + `StudentProfile` (with its generated number) + `Enrollment` in **one transaction**. If the enrollment cannot be created (archived class, ownership failure, duplicate enrollment), the whole operation rolls back with that error — a profile is never left behind by a silently failed enrollment. See `business_rules.md` BR-2.10.

### 10.6 Consequences for import, search and reporting

- **Import (Phase 2)** never sets a number. `CREATE` rows create the profile and the number is generated exactly as in the manual path (`BR-3.22`). An imported `studentNumber` value, if a file carries one, is at most a **lookup key for matching an existing profile**; it can never assign or overwrite an identifier, and a value that matches no committed number is reported as an unmatched/conflict state, not adopted as the new number. This keeps `DEC-10`'s no-silent-merge rule intact.
- **Search and reports** use the normalized column for equality/prefix search and display the raw value (`FR-B-07`, roster and student-detail responses).
- **Exports** include the display value; because it is opaque, an export leaks no national identity data.
- **Privacy:** no national identifier is stored, so the retention/erasure question that `DEC-4` left open for a state-registry identifier does not arise for this column.

### 10.7 What this decision does not authorise

- No Prisma migration, no academic model, no route, service, guard or UI was created by this revision.
- No `massarCode`, `cne`, `cin`, `nationalId` or equivalent column.
- No `StudentProfile.classId` and no `StudentProfile.ownerTeacherId`.
- No change to `DEC-6`, `NFR-23`, `A-3`, `B-2`, the role grants, the session policy or the permission middleware.
- Migration 1 remains **unauthorised**; Phase 1 remains **NO-GO** (the `DEC-6` remainder and the A-1 items are still open).

### 10.8 Documents reconciled by this revision

The seven architecture documents and `task.md` were updated so that they agree on the six `DEC-4` points (generated number, global uniqueness via `DEC-2`, no government identifier, `StudentProfile.userId @unique`, no `classId`, `Enrollment` as sole membership, `ClassGroup.teacherId` as ownership). The status-bearing statements changed here are `§ 1`, `§ 2.2`, `§ 3.2`, `§ 3.6`, `§ 5.1`…`§ 5.7`, `§ 6.6`, `§ 7.5`, `§ 8.1`…`§ 8.7`, `Appendix B.1`, `Appendix B.3` and `Appendix C`. The per-file change log is in `task.md`.

---

## 11. Revision 0.2.3.3 — `DEC-6` `O-2`/`O-3` approval (2026-11-02)

**Status: `O-2` and `O-3` APPROVED as values. `DEC-6` remains PARTIAL / OPEN. Phase 1 remains NO-GO.** Recorded from the owner's instruction of 2026-11-02. This section records two value decisions; it does not close `DEC-6`, does not authorise implementation and does not reopen `DEC-1`–`DEC-5`, `DEC-7`–`DEC-10`, `DEC-4` (§ 10) or any A-1 item.

> **Revision 0.2.3.4 note (2026-11-02).** This section records the status at revision 0.2.3.3. It is superseded **only as to `T1`** by § 12: `O-1` (`T1` = 600 s) was approved as a value only on 2026-11-02, the runtime value remains 60 s, and `C-10` remains an unresolved implementation requirement. Every other statement in this section stands, and § 12 does not authorise implementation.

### 11.1 The two approved decisions

**`O-2` — `T2` refresh-session lifetime.**

1. The normal login session lifetime is **12 hours**.
2. The lifetime is **absolute and non-sliding**, measured from authentication.
3. Refresh-token rotation **inherits the original session's absolute expiration deadline**.
4. Rotation **never** computes a new expiration as `now + 12 hours`.
5. Refreshing or otherwise using the session **does not extend** its absolute lifetime.

**`O-3` — Remember Me.**

1. When the user **explicitly selects** Remember Me, the session lifetime is **30 days**.
2. The 30-day lifetime is also **absolute and non-sliding**.
3. Refresh-token rotation **inherits the original 30-day deadline**.
4. Remember Me **does not** create an indefinitely valid session.

Both decisions describe the **shape as well as the number**: an absolute deadline fixed at authentication and carried across rotation. A sliding/idle-timeout interpretation would contradict the approval.

### 11.2 What is approved, and what is not

**Approved (values only).**

| Item | Approved content |
| --- | --- |
| `T2` | 12 h absolute, non-sliding; rotation inherits the original deadline; use does not extend it. |
| Remember Me | 30 d absolute, non-sliding; rotation inherits the original 30-day deadline; only when explicitly selected; never indefinite. |

**Not approved by this instruction.**

| Item | Status | Note |
| --- | --- | --- |
| `T1` = 10 min | **Pending** | No value may be applied. |
| `T3` = 180 min | **Pending** | No value may be applied. |
| `T4` = 60 min | **Pending** | No value may be applied. |
| `T5` = 30 s | **Pending** | No value may be applied. |
| `DEC-6-R` / `O-4` — refresh-cookie persistence default | **Pending** | Whether the refresh cookie is persistent by default and no longer depends on Remember Me is **not** approved. The `O-3` approval covers the 30-day ceiling only. |
| `O-5` — one cookie writer / `SameSite` policy | **Pending** | — |
| `O-6` — CSRF lifecycle | **Pending** | — |
| `O-10` — NFR-23 correction to 12 h | **Pending** | `software_requirements.md` NFR-23 keeps its "8 h" text. |
| `O-11` — implementation authorisation | **Pending** | No code, cookie, token-lifetime, rotation, schema or migration change is authorised. |
| `O-12` — `S-1` token-type fix | **Pending** | Separate defect; not authorised. |

### 11.3 Consequences recorded

| Area | Consequence of the approval |
| --- | --- |
| Requirement text | `T2` is now a decided value (12 h); the exam-duration arithmetic can be planned against it. Remember Me has a decided ceiling (30 d). |
| Implementation | None. The approved values are **not enforced**; current effective behaviour (2 h default / 30 d `rememberMe`) remains until `O-11`. |
| Rotation design | Any future implementation must carry the original `expiresAt` through rotation. Deriving `now + 12 h` or `now + 30 d` would violate the approval. |
| NFR-23 | Unchanged at "8 h" because `O-10` is pending. This is a known, recorded contradiction, not an oversight. |
| Refresh-cookie persistence | Still undecided (`DEC-6-R`/`O-4`). Approving the 30-day Remember Me ceiling does **not** approve making persistence independent of Remember Me. |
| Phase 1 | Still **NO-GO**. `T2`/Remember Me do not clear `A-1-g`, the remaining `DEC-6` items or the role/migration authorisations. |

### 11.4 What this approval does not authorise

- No application code, authentication code, cookie configuration, token lifetime, session-expiration or rotation change.
- No Prisma schema change, no migration, no database write.
- No `S-1` fix, no `DEC-6` closure and no Phase 1 GO/NO-GO change.
- No change to `T1`, `T3`, `T4`, `T5`, NFR-23, `DEC-6-R`, `O-5`, `O-6` or `O-12`.
- No reinterpretation of "absolute and non-sliding" as an idle timeout or a sliding window.

### 11.5 Documents reconciled by this revision

Only the statements directly affected by `O-2`/`O-3` were reconciled:

| Document | Change |
| --- | --- |
| `phase_0_2_3_owner_decisions.md` (this file) | Header/revision block, § 1 item 3, § 3.2, § 3.8, § 3.13, § 5.1/§ 5.2/§ 5.6/§ 5.7/§ 5.8, § 6.1/§ 6.3/§ 6.5, § 7.2/§ 7.3/§ 7.9, § 8.2/§ 8.4/§ 8.5/§ 8.7, § 9, Appendix B.1/B.3, Appendix C and this § 11. |
| `dec_6_persistent_login_owner_decision_pack.md` | § 0 approval record added; status, executive summary, minimum decisive set, § 3/§ 4/§ 5/§ 7/§ 8/§ 9/§ 10/§ 11 and Appendix B reconciled. `O-2` marked approved; `O-3` approved for the 30-day ceiling only, with the persistence clause left under `O-4`. |
| `system_architecture.md` | Reconciliation banner, § 5.3 facet wording and the risk table's session row. |
| `software_requirements.md` | Reconciliation banner and the persistent-login note. NFR-23 deliberately left at "8 h" pending `O-10`. |
| `implementation_roadmap.md` | Reconciliation banner, § 0.1 constraint 1, item 1.9 and the Phase 1 blocker row. |
| `api_contracts.md`, `business_rules.md`, `database_relationships.md`, `database_schema.md` | Reconciliation banner only. |
| `task.md` | New current-phase entry; prior history preserved. |

**Preserved unchanged.** `phase_0_2_decision_closure.md`, `phase_0_2_2_owner_decision_pack.md`, `phase_0_1_review.md` and `phase_0_2_4_2_final_documentation_corrections.md` are historical records and were not rewritten.

### 11.6 Verification

- `T2` is recorded as **12 hours, absolute/non-sliding**, with rotation inheriting the original deadline — § 11.1, § 3.8, § 7.2, § 7.3, pack § 0.
- Remember Me is recorded as **30 days, absolute/non-sliding**, with rotation inheriting the original deadline — same locations.
- No other `DEC-6` item is marked approved: `T1`, `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain pending in § 5.2 and Appendix B.
- `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO** (§ 8.1, § 8.7, Appendix B.1).
- No runtime or database change was made; only Markdown documentation files changed.

---

## 12. Revision 0.2.3.4 — `DEC-6` `O-1` (`T1`) approval (2026-11-02)

**Status: `O-1` APPROVED as a value only. `DEC-6` remains PARTIAL / OPEN. Phase 1 remains NO-GO.** Recorded from the owner's instruction of 2026-11-02. This section records one value decision; it does not close `DEC-6`, does not authorise implementation and does not reopen `DEC-1`–`DEC-5`, `DEC-7`–`DEC-10`, `DEC-4` (§ 10), `O-2`/`O-3` (§ 11) or any A-1 item.

> **Revision 0.2.3.5 note (2026-11-02).** `O-4`, `O-5` and `O-6` were approved after this section was written (§ 13). Every statement in § 12 that lists them as pending is superseded **only as to those three**; nothing else here changes.
>
> **Revision 0.2.3.6 note (2026-11-02).** `O-10` and `O-12` were approved afterwards (§ 14) and `T3`–`T5` were deferred to the academic domain; any statement here that lists those items as pending `DEC-6` decisions is superseded **only as to them**.

### 12.1 The approved decision

1. **`T1` — access-token lifetime: 600 seconds (10 minutes).**
2. Configuration value: `TOKEN_ACCESS_TTL=10m` (equivalently `600s`). `parseExpiration` accepts only `<positive integer><s|m|h|d>`, so a bare `"600"` would throw and must not be used.
3. The approved value **takes effect only after a separately authorised implementation under `O-11`**.
4. Until that implementation is authorised and completed, the **effective runtime value remains 60 seconds** (`TOKEN_ACCESS_TTL` default `1m`, `backend/src/core/config/index.js:17`; `backend/.env.example:11`; `backend/.env` sets no override).
5. This approval applies to **`T1` only**.

**Scope: value and decision level only.** Nothing in this approval changes the token lifetime, configuration, environment, cookie, middleware, frontend, schema, migration or database.

### 12.2 `C-10` — implementation requirement recorded, not fixed

The `T1` verification identified **`C-10`**: `authenticate` checks that the session row **exists** but does not check that `refresh_tokens.expiresAt` is still in the future (`backend/src/core/middlewares/auth.middleware.js:51-59`). The following is recorded as an implementation requirement for the eventual, separately authorised session-lifecycle work:

1. An authenticated request must **not** be accepted merely because its access token is still cryptographically valid.
2. The associated session must also be **valid and unexpired**.
3. An **expired or revoked session must be rejected even if the access token has not yet reached its own `exp`**.
4. This behaviour must be **tested at the session-expiration boundary**.

**`C-10` is NOT fixed and is NOT closed by this approval.** It remains an open defect and an unresolved implementation requirement; the command to implement it has not been given.

### 12.3 What is approved, and what is not

**Approved (value only).**

| Item | Approved content |
| --- | --- |
| `T1` | 600 s (10 min); `TOKEN_ACCESS_TTL=10m` or `600s`; effective only after `O-11`; the runtime value remains 60 s until then. |

**Not approved by this instruction.**

| Item | Status | Note |
| --- | --- | --- |
| `T3` = 180 min (`O-7`) | **Pending** | No value may be applied. |
| `T4` = 60 min (`O-8`) | **Pending** | No value may be applied. |
| `T5` = 30 s (`O-9`) | **Pending** | No value may be applied. |
| `DEC-6-R` / `O-4` — refresh-cookie persistence default | **Pending** | Unchanged by `O-1`. |
| `O-5` — one cookie writer / `SameSite` policy | **Pending** | — |
| `O-6` — CSRF lifecycle | **Pending** | — |
| `O-10` — NFR-23 correction to 12 h | **Pending** | `software_requirements.md` NFR-23 keeps its "8 h" text. |
| `O-11` — implementation authorisation | **Pending** | The `T1` value is not implemented. |
| `O-12` — `S-1` token-type fix | **Pending** | Separate defect; unaffected by `O-1`. |
| `C-10` — session-expiry check | **Unresolved implementation requirement** | § 12.2; not fixed. |

`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding remain approved **as values only** (§ 11) and unimplemented. `DEC-9` access-token persistence remains a separate, approved-but-unimplemented stream and is not part of this approval.

### 12.4 Consequences recorded

| Area | Consequence of the approval |
| --- | --- |
| Decision | `T1` is a decided value: 600 s. The replay window for a stolen access token and the refresh volume are decided for the eventual implementation. |
| Runtime | **Unchanged at 60 s.** No token lifetime, environment value or configuration change was made. |
| Implementation | None. Once `O-11` is authorised: one configuration value per environment, plus its tests; no schema, migration or dependency change. |
| Revocation/authorization | Unchanged: roles, permissions, `isActive`, `deletedAt` and revocation are re-read per request, so `T1` is a replay-window parameter only. |
| `C-10` | Still open: a still-valid access token can outlive its session by up to `T1` until the session check is implemented and tested. |
| `S-1` | Untouched; `O-12` remains pending. A refresh token can still be presented as an access token. |
| NFR-23 | Unchanged at "8 h" because `O-10` is pending. |
| Phase 1 | Still **NO-GO**. |

### 12.5 What this approval does not authorise

- No application code, authentication code, token-lifetime, configuration, `.env`/`.env.example` or runtime change.
- No middleware, cookie, CSRF or frontend change.
- No Prisma schema change, no migration, no database write or seed.
- No `S-1` fix (`O-12`), no `DEC-9` implementation and no `C-10` fix.
- No `DEC-6` closure and no Phase 1 GO/NO-GO change.
- No change to `T2`, Remember Me, `T3`–`T5`, `DEC-6-R`, `O-5`, `O-6`, `O-10`, `O-11` or `O-12`.

### 12.6 Documents reconciled by this revision

| Document | Change |
| --- | --- |
| `phase_0_2_3_owner_decisions.md` (this file) | Header/revision block and 0.2.3.4 amendment; § 1 item 3, § 3.2, § 3.8, § 3.13, § 5.1/§ 5.2/§ 5.6/§ 5.7/§ 5.8, § 6.1, § 7.2/§ 7.3, § 8.2/§ 8.4/§ 8.5/§ 8.7, § 9, § 11 (pointer note), Appendix B.1/B.3, Appendix C and this § 12. |
| `dec_6_persistent_login_owner_decision_pack.md` | § 0 approval record, evidence legend, § 1, minimum decisive set, § 3 table and § 3.1.1 (including new § 3.1.1.10 for `C-10`), § 7, § 8, § 9, § 10, § 11.1/§ 11.3 and Appendix B. `O-1`/`T1` marked `[APPROVED — VALUE ONLY]`; the verified 60 s runtime value and the exact 600 s recommendation are preserved. |
| `task.md` | New current-phase entry; prior entries and timestamps preserved. |
| `system_architecture.md`, `software_requirements.md`, `implementation_roadmap.md`, `api_contracts.md`, `business_rules.md`, `database_relationships.md`, `database_schema.md` | One revision 0.2.3.4 note above the existing reconciliation banner in each document, recording that `T1` is approved as a value only (runtime still 60 s) and is superseded only as to `T1`; the three documents that state the `T1` status in body text had that sentence corrected. No other content changed. |

**Preserved unchanged.** `phase_0_2_decision_closure.md`, `phase_0_2_2_owner_decision_pack.md`, `phase_0_1_review.md` and `phase_0_2_4_2_final_documentation_corrections.md` are historical records and were not rewritten. `NFR-23` was not edited (`O-10` pending).

### 12.7 Verification

- `O-1` is recorded as **600 seconds only** — § 12.1, § 3.2, § 3.8, pack § 0.
- `TOKEN_ACCESS_TTL` remains effectively **60 seconds**: `config/index.js:17` default `1m`; `backend/.env` sets no override; `backend/.env.example:11` is `"1m"`.
- `C-10` is recorded as an **unresolved implementation requirement**, not fixed — § 12.2, pack § 3.1.1.10, pack § 11.1.
- `T2` and Remember Me remain **approved as values and unimplemented** — § 11, § 3.8.
- `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain **pending** — § 5.2, Appendix B.1/B.3.
- `O-11` remains pending; `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO** (§ 8.1, § 8.7, Appendix B.1).
- No runtime or database change was made; only Markdown documentation files changed.

---

## 13. Revision 0.2.3.5 — `DEC-6` `O-4`/`O-5`/`O-6` approval (2026-11-02)

**Status: `O-4`, `O-5` and `O-6` APPROVED as design decisions. `DEC-6` remains PARTIAL / OPEN. Phase 1 remains NO-GO.** Recorded from the owner's instruction of 2026-11-02, which approved the three decisions "exactly within the scope and wording proposed in § 12 of `dec_6_persistent_login_owner_decision_pack.md`". This section records three design decisions; it does not authorise implementation, does not close `DEC-6`, and does not reopen `DEC-1`–`DEC-5`, `DEC-7`–`DEC-10`, `DEC-4` (§ 10), `O-1`–`O-3` (§§ 11–12) or any A-1 item.

### 13.1 The three approved decisions

**`O-4` — `DEC-6-R` refresh-cookie persistence.**

1. The refresh cookie is **persistent by default**, with `Max-Age` equal to the **remaining absolute** session lifetime.
2. **Remember Me is not required for persistence.** It raises the absolute ceiling to 30 days.
3. **Cookie rewrites and rotations inherit the original deadline and must never extend it.**
4. `T2` = 12 h absolute and Remember Me = 30 d absolute remain approved **as values only** (`O-2`/`O-3`); `O-4` does not implement them.

**`O-5` — browser-cookie ownership.**

1. **Next.js is the sole writer of browser cookies**, through one shared helper.
2. **The backend remains the token issuer** and must not emit or relay browser-cookie attributes for the web application.
3. The approved cookie attributes and lifetimes are those recorded in § 13.3.

**`O-6` — CSRF lifecycle.**

1. **Session-scoped CSRF** bound to `sha256(refreshToken)`, with the documented `ps-anon-id` anonymous fallback.
2. **Mutating requests obtain a fresh token through the internal handshake** (`getCsrfConfig` → `/api/auth/csrf` → backend `/auth/csrf`).
3. On **`403 EBADCSRFTOKEN`**: **exactly one handshake and one retry.** The first CSRF failure is **not** a logout, and no unbounded retry loop may be created.

### 13.2 The session-deadline invariant (`INV-S1`) — approved as part of `O-4`

> **`INV-S1`.** The browser cookie `Max-Age`, the `refresh_tokens.expiresAt` row value and the PASETO refresh-token `exp` all represent **the same absolute deadline**. That deadline is computed once at authentication and inherited unchanged by every rotation. **Every rewrite uses the remaining lifetime (`deadline − now`), never a newly calculated full TTL.** A cookie, row or token that outlives the shared deadline is a defect, not a configuration choice.

This invariant is what makes "persistent by default" bounded: persistence is a cookie property, never a session extension.

### 13.3 Approved cookie attributes and lifetimes (`O-5`)

| Cookie | Writer | `SameSite` | `Secure` | `HttpOnly` | `Path` | `Domain` | Lifetime |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `accessToken` | Next (shared helper) | `Lax` | production | yes | `/` | none | `T1` (600 s once implemented) |
| `refreshToken` | Next (shared helper) | `Lax` | production | yes | `/` | none | remaining time to the shared deadline (`INV-S1`) |
| `ps-csrf-token` | Next (shared helper) | `Lax` | production | yes | `/` | none | session-scoped (no `Max-Age`) |
| `ps-anon-id` | Next (shared helper) | `Lax` | production | yes | `/` | none | 24 h |
| `webauthn_challenge`, `webauthn_email` | Next (shared helper) | `Lax` | production | yes | `/` | none | 300 s, enforced |

`SameSite=None` and `SameSite=Strict` are **not** approved for any authentication cookie. Clearing must use the same name, path and domain as creation, through the same helper.

### 13.4 What is approved, and what is not

**Approved (design only).**

| Item | Approved content |
| --- | --- |
| `O-4` | Persistent refresh cookie by default; `Max-Age` = remaining absolute lifetime; Remember Me raises the ceiling only; no extension on rewrite or rotation; `INV-S1`. |
| `O-5` | Next owns browser-cookie writing through one helper; backend is token issuer only; the attributes and lifetimes in § 13.3. |
| `O-6` | Session-scoped CSRF bound to `sha256(refreshToken)` / `ps-anon-id`; fresh token per mutating request; one handshake and one retry on `403 EBADCSRFTOKEN`; no CSRF-based logout. |

**Not approved by this instruction.**

| Item | Status | Note |
| --- | --- | --- |
| `T3` = 180 min (`O-7`) | **Pending** | No value may be applied. |
| `T4` = 60 min (`O-8`) | **Pending** | No value may be applied. |
| `T5` = 30 s (`O-9`) | **Pending** | No value may be applied. |
| `O-10` — NFR-23 correction to 12 h | **Pending** | `software_requirements.md` NFR-23 keeps its "8 h" text. |
| `O-11` — implementation authorisation | **Pending** | None of `O-1`–`O-6` is implemented; the runtime behaviour is unchanged. |
| `O-12` — `S-1` token-type fix | **Pending** | Separate defect; not part of `DEC-6`. |
| `C-10` — session-expiry check | **Unresolved implementation requirement** | § 12.2; not fixed. |

`T1` = 600 s, `T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding remain approved **as values only** and unimplemented. `DEC-9` access-token persistence remains a separate approved-but-unimplemented stream.

### 13.5 Consequences recorded

| Area | Consequence |
| --- | --- |
| Runtime | **Unchanged.** Cookies remain 2 h / 30 d / 15 min with `lax`; `T1` remains 60 s; the CSRF cookie remains session-scoped. |
| Design | The persistence question, the writer-ownership question and the CSRF-lifecycle question are now decided; only implementation (`O-11`) and the remaining values (`T3`–`T5`, NFR-23) are open. |
| Security | One writer removes the `none`/`lax` divergence and the raw `Set-Cookie` relay; `INV-S1` removes the cookie-outlives-row window; CSRF strength is unchanged and the retry is bounded to one. |
| UX | After a restart inside the ceiling the user stays logged in; the first mutation re-handshakes transparently; no CSRF failure is treated as a logout. |
| Phase 1 | Still **NO-GO** — `O-7`–`O-11`, `A-1-g`, the A-1 engineering items and migration 1 remain blockers. |

### 13.6 What this approval does not authorise

- No application code, cookie, `SameSite`, CSRF, token-lifetime, configuration, environment, middleware, frontend, Prisma schema, migration or database change.
- No implementation of `O-1`–`O-6` (`O-11` pending), no `DEC-9` implementation, no `S-1` fix (`O-12`) and no `C-10` fix.
- No `T3`/`T4`/`T5` value, no NFR-23 edit (`O-10`), no `T1`/`T2`/Remember Me application.
- No `DEC-6` closure and no Phase 1 GO/NO-GO change.

### 13.7 Documents reconciled by this revision

| Document | Change |
| --- | --- |
| `phase_0_2_3_owner_decisions.md` (this file) | Header/revision block and 0.2.3.5 amendment; § 1 item 3, § 3.2, § 3.8, § 3.13, § 5.1/§ 5.2/§ 5.6/§ 5.7/§ 5.8, § 6.1, § 7.2/§ 7.3, § 8.2/§ 8.4/§ 8.5/§ 8.7, § 9, § 12 (pointer), Appendix B.1/B.3, Appendix C and this § 13. |
| `dec_6_persistent_login_owner_decision_pack.md` | § 0 approval record (three decisions plus `INV-S1`), status, executive summary, minimum decisive set, § 4 (`DEC-6-R`), § 7, § 8, § 9, § 10, § 11.2/§ 11.3, § 12 status lines, Appendix B. |
| `task.md` | New current-phase entry; prior entries preserved. |
| `system_architecture.md`, `software_requirements.md`, `implementation_roadmap.md`, `api_contracts.md`, `business_rules.md`, `database_relationships.md`, `database_schema.md` | A revision 0.2.3.5 note above the existing reconciliation banner, recording that `O-4`/`O-5`/`O-6` are approved as design decisions and superseded **only as to those three**; the three documents that state the pending status in body text were corrected. |

**Preserved unchanged.** `phase_0_2_decision_closure.md`, `phase_0_2_2_owner_decision_pack.md`, `phase_0_1_review.md` and `phase_0_2_4_2_final_documentation_corrections.md` are historical records and were not rewritten. NFR-23 was not edited (`O-10` pending).

### 13.8 Verification

- `O-4`, `O-5` and `O-6` are recorded as **approved design decisions**, with implementation explicitly unauthorised — § 13.1, § 13.4.
- `INV-S1` is recorded as an approved invariant and stated identically in the pack § 0 — § 13.2.
- `T1`, `T2` and Remember Me remain **value-only** and unimplemented — § 13.4; the values were not restated or changed.
- `T3`–`T5`, `O-10`, `O-11`, `O-12` and `C-10` remain pending/unresolved — § 13.4.
- Runtime unchanged: no code, cookie, `SameSite`, CSRF, configuration, schema, migration or database write.
- `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO**.

---

## 14. Revision 0.2.3.6 — `DEC-6` `O-10`/`O-12` approval and `T3`–`T5` deferral (2026-11-02)

**Status: `O-10` and `O-12` APPROVED as design decisions; `T3`/`T4`/`T5` (`O-7`–`O-9`) DEFERRED to the academic domain; `O-11` remains PENDING; `C-10` remains UNRESOLVED. `DEC-6` remains PARTIAL / OPEN. Phase 1 remains NO-GO.** Recorded from the owner's instruction of 2026-11-02. This section records two design decisions and one scope separation; it does not authorise implementation, does not close `DEC-6`, and does not reopen `DEC-1`–`DEC-5`, `DEC-7`–`DEC-10`, `DEC-4` (§ 10), `O-1`–`O-6` (§§ 11–13) or any A-1 item.

### 14.1 The two approved decisions

**`O-10` — NFR-23.**

1. NFR-23 is corrected from **8 hours to 12 hours**.
2. NFR-23 is explicitly defined as the **normal absolute session lifetime** (`T2`) — the bound that must exceed the longest exam plus the login lead.
3. **Remember Me remains a separate 30-day absolute ceiling** and is not a "maximum session lifetime" for NFR-23's purposes.
4. The correction **does not change `T2`** (12 h absolute, non-sliding, approved as a value only) and does **not authorise runtime implementation**. NFR-23's text itself is not edited by this record; the approved wording is the destination for a documentation-only edit.

**`O-12` — `S-1` token-purpose separation.** The owner approved a standalone security correction with these requirements:

1. Access tokens and refresh tokens must be **cryptographically distinguishable** through a `purpose` claim.
2. **Both** token verification functions must enforce the expected purpose.
3. Refresh tokens must **carry their associated `sessionId`**.
4. The **ordinary authentication middleware must reject any token that is not an access token**.
5. **Existing legitimate refresh flows must continue to work.**
6. The implementation must include **regression tests** for token-purpose separation and legitimate authentication/refresh behaviour.

This is an **implementation design decision only**. It does **not** authorise implementation: `O-11` remains pending, and no code was written.

### 14.2 `O-12` vs `C-10` — the boundary, recorded explicitly

The owner's instruction separates the two issues. This record adopts that separation literally:

**`O-12` does NOT cover, and its implementation must NOT include:**

- rejecting an otherwise valid access token because its associated **session has expired**;
- enforcing `refresh_tokens.expiresAt` on every authenticated request.

Those two behaviours are **`C-10` requirements** and need their own explicit owner approval. `C-10` remains an **unresolved implementation requirement** (§ 12.2) and is not closed, approved or scheduled by this revision.

**Mandatory test-scope split** (this replaces the single mixed table in the pack § 13.7, which conflated the two):

| Suite | # | Test | Owner statement |
| --- | --- | --- | --- |
| **`O-12`** | 1 | A **refresh token** sent as `Authorization: Bearer` to a protected route is rejected | `O-12` req. 1, 2, 4 |
| **`O-12`** | 2 | An **access token** posted to `/auth/refresh` is rejected | `O-12` req. 1, 2 |
| **`O-12`** | 3 | A token with **no `purpose` claim** (pre-deployment token) is rejected — fail closed | `O-12` req. 1, 2 |
| **`O-12`** | 4 | A legitimate login produces a working access token **and** a refresh token that is rejected as a bearer | `O-12` req. 3, 5 |
| **`O-12`** | 5 | Legitimate `refresh` (rotate) and `access_only` still work, and the rotated access token authenticates | `O-12` req. 3, 5 |
| **`O-12`** | 6 | Google, Apple, MFA-completion and passkey logins each produce a working access token and a non-bearer refresh token | `O-12` req. 5 |
| **`C-10`** | 1 | A valid, unexpired access token whose session row **exists but is past `expiresAt`** is rejected | `C-10` — **not approved** |
| **`C-10`** | 2 | A valid access token whose session row was **deleted (revoked)** is rejected | `C-10` (already true today; regression only) |
| **`C-10`** | 3 | Boundary: accepted one second before `expiresAt`, rejected at/after it | `C-10` — **not approved** |

`C-10` tests 2 and 3 are recorded for completeness; test 2 passes today because `authenticate` checks row presence (`auth.middleware.js:51-59`). Test 1 is the actual gap and **must not** be smuggled into the `O-12` change set.

### 14.3 `T3`, `T4`, `T5` deferred to the academic domain

The owner confirmed the authoritative definitions and removed these parameters from `DEC-6`:

| Parameter | Authoritative meaning | Status after this revision |
| --- | --- | --- |
| `T3` | **Maximum exam duration**, nominal 90 min, proposed 180 min | **DEFERRED — academic-domain decision** |
| `T4` | **Pre-exam login lead**, proposed 60 min | **DEFERRED — academic-domain decision** |
| `T5` | **Submission grace after `attempt.expiresAt`**, proposed 30 s | **DEFERRED — academic-domain decision** |

They are **academic product parameters, not authentication session parameters**. `O-7`, `O-8` and `O-9` are therefore **not approved, not rejected, and no longer `DEC-6` closure criteria**. The previously proposed values (180 min / 60 min / 30 s) remain **proposals only** and are not applied anywhere.

**The idle-timeout, concurrent-session-cap and refresh-rotation-grace concepts remain separate concepts and must not be assigned the `T3`/`T4`/`T5` labels or folded into them** (they are analysed in pack §§ 13.3.1, 13.4.1, 13.5.1 as candidate `O-13`-class questions).

**Proposed destination documentation — recorded here, not yet applied.** Canonical requirement documents are **not** moved or rewritten in this revision. The proposed homes are:

| Parameter | Proposed destination document | Proposed location |
| --- | --- | --- |
| `T3` exam duration cap | `software_requirements.md` (functional requirements for assessments) and `business_rules.md` (assessment lifecycle rules) | a new assessment-duration requirement near the existing exam rules; a `BR-` rule next to the exam/attempt rules |
| `T4` pre-exam login lead | `business_rules.md` (exam-day operational rules) and a note in `implementation_roadmap.md` | an operational rule beside the attempt/exam rules; a deployment/exam-day note |
| `T5` submission grace | `business_rules.md` (attempt submission rule) and the `ATTEMPT_SUBMIT_GRACE_SECONDS` config key when Phase 1 exists | a `BR-` rule for the submission boundary; `system_architecture.md` config table entry |

Moving them is a **separate documentation change** requiring its own approval; until then they exist only as deferred proposals in this record and in the pack.

### 14.4 `DEC-6` closure criteria after this revision

`DEC-6` closes when `O-1`–`O-11` are answered. After this revision:

| Statement | State | Counts toward closure? |
| --- | --- | --- |
| `O-1`, `O-2`, `O-3` | Approved as **values only** | Yes — answered |
| `O-4`, `O-5`, `O-6` | Approved as **designs only** | Yes — answered |
| `O-7`, `O-8`, `O-9` (`T3`–`T5`) | **Deferred to the academic domain** | **No** — removed from the criteria by the owner |
| `O-10` | **Approved as a design** (documentation correction) | Yes — answered |
| `O-11` | **PENDING** — implementation authorisation | **Yes — the only open item** |
| `O-12` (`S-1`) | Approved as a **design**; separate defect | No — never a `DEC-6` closure item |

So **`DEC-6` now depends on `O-11` alone** for closure. Until `O-11` is answered, `DEC-6` remains **PARTIAL / OPEN** and nothing approved is implemented.

### 14.5 What is not approved

| Item | Status |
| --- | --- |
| `O-11` — implementation authorisation | **PENDING** |
| `C-10` — session-expiry enforcement in `authenticate` | **UNRESOLVED — needs its own approval** |
| `O-7`/`O-8`/`O-9` (`T3`–`T5`) | **DEFERRED** — academic domain, not `DEC-6` |
| Idle timeout / concurrent-session cap / rotation grace | **Not decided** — separate concepts, would need `O-13`-class decisions |
| Implementation of `O-12` | **Not authorised** — design decision only |
| Any change to `T1`, `T2`, Remember Me, `O-4`, `O-5`, `O-6` | **Not made, not reopened** |

### 14.6 Consequences recorded

| Area | Consequence |
| --- | --- |
| `DEC-6` scope | Narrows to a single open statement (`O-11`); the three academic parameters no longer hold it open. |
| `DEC-6` status | **Still PARTIAL / OPEN** — narrowing the criteria is not closing the decision. |
| Phase 1 | **Still NO-GO** — `A-1-g`, the A-1 engineering items and migration 1 remain blockers; `O-7`–`O-9` were never Phase 1 authorisations. |
| Security | `S-1` now has an approved fix design (not implemented); its deployment will invalidate existing tokens once. `C-10` remains an open defect: a still-valid access token can outlive an expired session. |
| Documentation | NFR-23's correction is approved as wording; the file is **not** edited by this record. `T3`–`T5` have proposed destinations but were not moved. |
| Runtime | **Unchanged.** `TOKEN_ACCESS_TTL` still `1m`; cookies still 2 h / 30 d; no `purpose` claim exists yet; no session-expiry check. |

### 14.7 What this approval does not authorise

- No application code, test, fixture, configuration, environment, schema, migration or database change.
- No implementation of `O-12` (design only), no `C-10` fix, no `DEC-9` implementation.
- No `O-11` authorisation, no Phase 1 GO, no `DEC-6` closure.
- No edit to `software_requirements.md`, `business_rules.md`, `implementation_roadmap.md` or `system_architecture.md` — the `T3`–`T5` destinations are **proposed**, not applied.
- No change to `T1`, `T2`, Remember Me, `O-4`, `O-5`, `O-6` or `INV-S1`.

### 14.8 Documents reconciled by this revision

| Document | Change |
| --- | --- |
| `phase_0_2_3_owner_decisions.md` (this file) | Header/revision block and 0.2.3.6 amendment; § 3.2, § 3.8, § 3.13, § 5.1/§ 5.2/§ 5.5/§ 5.6/§ 5.7/§ 5.8, § 6.1, § 7.3, § 8.2/§ 8.4/§ 8.5/§ 8.7, § 9, § 13 (pointer), Appendix B.1/B.3, Appendix C and this § 14. |
| `dec_6_persistent_login_owner_decision_pack.md` | § 0 approval record, status, § 1, minimum decisive set, § 7, § 8, § 9, § 10, § 11.3, the § 13 status banners and § 13.9 table, plus a new § 13.12 recording the approvals, the `O-12`/`C-10` test split and the `T3`–`T5` deferral. |
| `task.md` | New current-phase entry; prior entries preserved. |

**Preserved unchanged.** `software_requirements.md`, `system_architecture.md`, `implementation_roadmap.md`, `api_contracts.md`, `business_rules.md`, `database_relationships.md`, `database_schema.md`, and the historical reports (`phase_0_2_decision_closure.md`, `phase_0_2_2_owner_decision_pack.md`, `phase_0_1_review.md`, `phase_0_2_4_2_final_documentation_corrections.md`) were not edited. NFR-23's text is still "8 h" until a separate documentation change applies `O-10`.

### 14.9 Verification

- `O-10` and `O-12` are recorded as **design decisions**, explicitly not implemented — § 14.1.
- `O-12`'s six requirements are recorded verbatim in substance, and the `C-10` exclusions are stated as prohibitions — § 14.2.
- The `O-12`/`C-10` test suites are separated, with `C-10` tests marked **not approved** — § 14.2.
- `T3`/`T4`/`T5` are **deferred outside `DEC-6`**, with proposed destinations recorded and no canonical requirement moved — § 14.3.
- The idle-timeout / concurrency / rotation-grace concepts are explicitly kept off the `T3`–`T5` labels — § 14.3.
- `O-11` remains **PENDING**; `C-10` remains **unresolved**; `DEC-6` remains **PARTIAL / OPEN**; Phase 1 remains **NO-GO** — §§ 14.4–14.6.
- No runtime or database change: only Markdown documentation files changed.

---

## 15. Revision 0.2.3.7 — `C-10` approved and implemented (2026-11-02)

**Status: `C-10` OWNER APPROVED AND IMPLEMENTED. `DEC-6` remains PARTIAL / OPEN (`O-11` pending). Phase 1 remains NO-GO.** Recorded from the owner's instruction of 2026-11-02, which approved `C-10` exactly as proposed in pack § 14.2 and authorised its implementation as a narrow change set. This section records one decision and its implementation; it does not close `DEC-6`, does not authorise `O-11` or `O-12`, and does not reopen any earlier decision.

### 15.1 The exact approved decision (verbatim)

> I approve enforcing, in the ordinary authentication middleware, that an authenticated request is accepted only when the presented token is a valid access token and its associated session exists, is not revoked, and has not expired. A token that carries no `sessionId` on the session-bound path is rejected. Access-token validity must never extend the lifetime of its session, and correctness must not depend on the periodic cleanup job. Missing, invalid, session-less, revoked and expired cases return `401` with distinct error codes; `403` remains reserved for authorization failures. API-key authentication is unchanged. This is a separate decision from `O-12`; it does not add token typing, and implementing it does not implement `O-12`.

**Approval date:** **2026-11-02**, taken from the environment's local date at the time of recording. No other date is asserted.

### 15.2 Implementation (before → after)

| Aspect | Before | After |
| --- | --- | --- |
| Missing credentials | `401`, message only | `401 AUTH_MISSING` |
| Invalid / malformed / expired access token | `401`, message only (PASETO + manual `exp`) | `401 AUTH_INVALID` — every verification failure collapses to this code |
| Token without `sessionId` | **accepted** (session lookup skipped) | `401 AUTH_NO_SESSION`, rejected before any user lookup |
| Session row missing | `401 'Session has been revoked'` | `401 SESSION_REVOKED` |
| Session row present, `expiresAt <= now` | **accepted** — the `C-10` gap | `401 SESSION_EXPIRED` |
| Valid token + live session | proceeds | proceeds, unchanged |
| Authorization failure (role/permission) | `403` | `403` — unchanged, and still `403` after successful authentication |
| API-key request | separate path | separate path, unchanged |

**Files changed.**

| File | Change |
| --- | --- |
| `backend/src/core/middlewares/auth.middleware.js` | `authenticate`: `AUTH_MISSING`; verification wrapped so all token failures are `AUTH_INVALID`; mandatory `sessionId` (`AUTH_NO_SESSION`); session row fetched by primary key with `select: { id, expiresAt }`; missing row → `SESSION_REVOKED`; non-finite or past `expiresAt` → `SESSION_EXPIRED`. The user/role load, MFA-recovery gate, `authorize` and `requirePermission` are untouched. |
| `backend/src/core/errors/errors.js` | `AppError` gained an optional `code`; `UnauthorizedError(message, code)` and `ForbiddenError(message, code)` forward it. Defaults are `null`, so existing call sites are unchanged. |
| `backend/src/core/middlewares/error.middleware.js` | Emits `code` **only when set**; every pre-existing error body keeps its exact previous shape. |
| `backend/src/__tests__/c10-session-bound-auth.test.js` | **New** — 12 integration tests against real PostgreSQL. |
| `backend/src/__tests__/{middleware,integration,passkey-integration,upload-security,a1f-webhook-ac31,multi-role-db}.test.js` | **Fixtures only** — mocked/created sessions now carry a live `expiresAt`, and tokens minted for authenticated-route tests are session-bound. No assertion was weakened, deleted or skipped. |

**No cache, no Redis, no grace period, no asynchronous enforcement.** The check is a primary-key lookup on every session-bound request — the same lookup the middleware already performed — plus one timestamp comparison. `token-cleanup.js` remains housekeeping and is not part of correctness.

### 15.3 How revoked and expired sessions are distinguished — and the documented limitation

- **Expired, row still present:** deterministic. `expiresAt` is compared to `Date.now()` at request time; `<= now` → `SESSION_EXPIRED`. This is the `C-10` gap that previously accepted the request.
- **Revoked:** logout, logout-all, device revocation and password/MFA reset **delete** the session row; the row's absence is `SESSION_REVOKED`.
- **Limitation (stated, not papered over):** the periodic cleanup also deletes rows — but only rows that are **already expired**. The schema keeps no tombstone and `blacklisted_tokens` is keyed by refresh-token hash, which the access token does not carry, so once a row is gone the cause is unrecoverable. A cleanup-deleted expired row is therefore reported as `SESSION_REVOKED` rather than `SESSION_EXPIRED`.

**Why this is acceptable and not a security weakening.** Both cases are rejected with `401`; no expired or revoked session can be accepted. The practical window is also negligible: with `T1` = 60 s, a *valid* access token exists for at most one minute after issuance, and the cleanup job runs every 6 h, so an expired row is nearly always still present when a stale token is presented.

**Smallest additional decision required to remove the limitation** (not authorised, no schema change made): either a non-destructive revocation marker (soft delete / `revokedAt`, so expiry and revocation stay observable) or a tombstone keyed by `sessionId`. Either is a Prisma schema + migration change and needs its own owner approval.

### 15.4 API-key authentication

Unchanged. `authenticate` still returns into `authenticateApiKey` before any token or session work when `x-api-key` is present; no `sessionId` is required, and no new code is attached to its `401` (`Invalid or expired API key`). A regression test asserts that the session-bound codes do not leak into that path.

### 15.5 Tests and results

**New suite — `c10-session-bound-auth.test.js`, 12/12 passing (real PostgreSQL):**

| # | Test | Result |
| --- | --- | --- |
| 1 | No credentials | `401 AUTH_MISSING` |
| 2 | Malformed token | `401 AUTH_INVALID` |
| 3 | Expired access token (valid session) | `401 AUTH_INVALID` |
| 4 | Valid token without `sessionId` | `401 AUTH_NO_SESSION` |
| 5 | Valid token + active session | `200` |
| 6 | Revoked session (row deleted) | `401 SESSION_REVOKED` |
| 7 | Revoked session with a still-valid access token | `401 SESSION_REVOKED` |
| 8 | Expired but still-present row | `401 SESSION_EXPIRED` |
| 9 | Boundary: `expiresAt === now` | `401 SESSION_EXPIRED` |
| 10 | Expired session after cleanup deleted its row | `401 SESSION_REVOKED` (never accepted) |
| 11 | API-key path | unchanged `401`, no session code |
| 12 | Authorization failure after authentication | `403`, no auth code |

**Affected regression suites: 115/115 passing** (`middleware` 19, `integration`, `passkey-integration`, `upload-security`, `a1f-webhook-ac31` 8, `multi-role-db` 13). **Full backend suite: 31 files passed, 2 skipped (Redis-dependent, no Redis at `127.0.0.1:6399`), 394 tests passed, 13 skipped, 0 failed.** Biome: `Checked 110 files … no fixes applied`, exit 0. Backend build is a documented no-op.

### 15.6 What this change does not authorise

- No `O-11` implementation (TTLs, cookie persistence/ownership, CSRF retry) — still pending.
- No `O-12` work: no `purpose` claim, no refresh-token `sessionId`, no token typing. `C-10` does not resolve `O-12`.
- No `DEC-9`, no `S-1` closure, no idle timeout, no session limits, no rotation grace, no academic parameters.
- No schema, migration, environment, role, seed or deployment change. No production migration. No owner role assignment.
- `DEC-6` stays **PARTIAL / OPEN** (`O-11`); Phase 1 stays **NO-GO**.

### 15.7 Documents reconciled by this revision

| Document | Change |
| --- | --- |
| `phase_0_2_3_owner_decisions.md` (this file) | Header revision line and this § 15. |
| `dec_6_persistent_login_owner_decision_pack.md` | § 14 status lines mark `C-10` approved/implemented and point here; § 0 notes `C-10` is no longer pending. |
| `task.md` | New current-phase entry; prior entries preserved. |

No other architecture document was edited; `api_contracts.md` would normally document the new `401` codes, and that addition is **proposed, not applied**, to keep this change set narrow.

### 15.8 Verification

- The five approved codes are emitted exactly as specified, only on `401`; `403` is unchanged and carries no code.
- The session check runs on every session-bound request, from the database, with no cache.
- The API-key path is untouched and tested.
- The limitation in § 15.3 is recorded, not hidden; no misclassification is silent and no requirement was weakened.
- Only the files listed in § 15.2 changed; no schema, migration, database data, role, seed or deployment change was made.

---

## 16. Revision 0.2.3.8 — placeholder email and temporary-credential handoff ratified (2026-11-05)

This revision records an **owner-ratified decision for the academic domain**, taken during Roadmap
Phase 2 ("Classes and enrollment"). It closes the last open question raised by the student-creation
implementation and resolves the documentation conflict around credential delivery. No Phase 1 status
is altered, and no previously recorded verdict is revised.

### 16.1 The decision (owner-ratified, 2026-11-05)

**Keep `users.email` as `NOT NULL UNIQUE`.** A student created without a real email address receives an
independently generated, unique placeholder address under the reserved `.invalid` domain
(`<random>@student.invalid`), stored in `users.email` solely to satisfy the existing constraint.

The owner's conditions, recorded verbatim in substance:

1. The placeholder is generated at random and is unique; it is never derived from the student number.
2. Credentials are **never** sent to it.
3. The student is marked as still requiring a real address (`requiresEmailAtSetup`).
4. Mandatory first-login setup requires a **valid real email and a new permanent password** before the
   student can access the application.
5. On successful setup the placeholder is **replaced** by the real address.
6. Uniqueness validation for real addresses is preserved.
7. The placeholder is **never presented as the student's real contact address** in teacher-facing or
   future student-facing UI; `requiresEmailAtSetup` is the explicit state that distinguishes it.

**Owner's own words for the choice:** "The owner has explicitly selected **Option 1**."

### 16.2 Why the placeholder exists at all

`users.email` is `String @unique` and **not nullable**, so "create a student without an email" and
"store no email" cannot both hold without either making the column nullable (rejected by
§ 16.6) or storing something. The placeholder is the smallest resolution that satisfies both.

The alternative considered and **not** taken — deriving the placeholder from the generated
`studentNumber` — was rejected because it would make a `studentNumberNormalized` collision also collide
`users.email`, and BR-2.11 `[C]` forbids retrying an email conflict as a number collision. The
placeholder is therefore drawn from its **own** independent random value.

### 16.3 Where the decision is implemented

| Requirement | Implementation |
| --- | --- |
| Random unique placeholder | `StudentService.buildPlaceholderEmail()` — 16 base32 draws, `PLACEHOLDER_EMAIL_DOMAIN = 'student.invalid'` |
| Never a delivery destination | `StudentService.deliverCredentialsByEmail()` returns `false` for a placeholder; the creation response then carries the credential for manual handover |
| Never a client-supplied address | `createStudent` rejects a `student.invalid` body value with `400`; `completeSetup` rejects it identically |
| Marked as still requiring an address | `credentials.requiresEmailAtSetup` in the `201` response |
| Real email + new password required | `StudentCredentialService.completeSetup` throws `400` when the account holds a placeholder and no address is supplied, and applies the existing exported `passwordSchema` |
| Placeholder replaced on success | `prisma.user.update({ data: { email: suppliedEmail, temporaryPasswordHash: null, … } })` |
| Real-address uniqueness preserved | Pre-check at creation and at setup, plus `P2002` translation at both call sites |
| Never presented as contact information | `toStudentSummaryDTO` reports `null` for a placeholder (§ 16.4) |

The temporary credential itself is stored **only** as an Argon2id hash in the new nullable
`users.temporaryPasswordHash` column, using the project's existing `hashPassword` — no second hashing
implementation was introduced. A non-null value *is* the "setup pending" marker, which is how BR-3.22's
prohibition on a `mustSetPassword` column is respected. Setup clears it, permanently invalidating the
temporary credential.

### 16.4 Mismatches found during acceptance, and the corrections applied

Acceptance was not a formality: two real defects were found and corrected.

**Mismatch 1 — the placeholder was exposed as the student's email.** `toStudentSummaryDTO` returned
`profile.user?.email` unchanged, so the creation response published
`"email": "…@student.invalid"` for a student with no address. That directly contradicted ratified
condition 7. *Correction:* the serializer now reports `null` whenever the stored address is a
placeholder, and always reports the field (never `undefined`), so the API shape is stable. The rule is
enforced in the **serializer**, not at the call site, so any future read endpoint inherits it.

**Mismatch 2 — a setup-time uniqueness race returned `500`.** `completeSetup` checked for an existing
holder of the submitted address and then wrote it; the two steps are not atomic, so a concurrent
account winning the race produced an unhandled `P2002` and a `500`. *Correction:* the write is wrapped,
and a `P2002` is translated to `409 STUDENT_EMAIL_TAKEN`. The translation is narrow: the only unique
column that statement can violate is `email` (the `id` is unchanged), and a non-`P2002` failure is
re-thrown untouched so a genuine outage is never disguised as a conflict.

### 16.5 Verification

- Backend suite **excluding** the four `DATABASE_URL`-backed suites: **625 passed | 13 skipped (638)**
  across **31 passed | 2 skipped (33 files)**, exit 0, re-run after these corrections. That is
  `639 − 57` (the excluded DB suites) `+ 43` (the suite below), so no pre-existing test regressed.
- `backend/src/__tests__/academic-student-routes.test.js`: **43/43 passed**, including assertions that
  (a) a placeholder is reported as `null` by the serializer and never appears anywhere in the creation
  response, (b) a real address is still reported unchanged, (c) a concurrent `P2002` becomes
  `409` rather than `500`, and (d) an unrelated write failure is **not** converted into a conflict.
- `npx biome check src prisma`: **118 files, 0 errors**.
- **Not** performed, and not claimed: any database connection, migration application, seed or reset;
  the four DB-backed suites; any real email send; the frontend build (no frontend file changed).

### 16.6 What this decision does not authorise

- **`users.email` is not made nullable.** The owner explicitly declined that route.
- **No unrelated schema field was added and no authentication refactor was performed.** The single new
  column (`temporaryPasswordHash`) is the one required by the credential contract, and the only edits
  to pre-existing auth code are two constants and one policy schema exported so the student flow reuses
  them instead of duplicating the lockout policy and password rules.
- **No Phase 2 deliverable beyond student creation.** `POST /api/classes/:classId/enrollments`,
  `PATCH /api/enrollments/:enrollmentId`, `GET`/`PATCH /api/students/:studentProfileId` and the roster
  UI remain unimplemented; those paths answer `404` rather than existing as stubs.

### 16.7 Relationship to `O-7`, `X-13` and BR-3.22 / BR-3.25

- **`X-13` is superseded for this path.** `phase_0_2_decision_closure.md` § 6 proposed rewriting
  `POST /api/students` to return the student only, with credentials handed over exclusively through an
  on-demand reset link. The owner has now explicitly refused that substitute: *"Do not invent a
  reset-link workflow as a substitute for this owner-approved temporary-credential workflow."* `X-13`
  was a **proposal**, never applied, and must not be cited as authority for removing the temporary
  credential.
- **`BR-3.22` and `BR-3.25` remain `[P]`.** The owner's decision now *directs* the `isActive: true` +
  role `USER` shape of BR-3.22 for the MVP, and does **not** adopt BR-3.25's reset-link handover. They
  are not upgraded to `[C]` by this revision.
- **The `O-7` identifier collision is unresolved and unrelated.** `software_requirements.md` § `O-7`
  is the credential-delivery question; `dec_6_persistent_login_owner_decision_pack.md` uses `O-7` for
  the `T3` exam-duration cap. This revision addresses the former only, and the collision remains a
  documentation defect.
- **`A-5`** (reset-link handout vs one-time password display) is answered for the MVP **in favour of the
  one-time temporary password**, consistent with the default recorded in `software_requirements.md`
  § `O-7`.

### 16.8 Documents reconciled by this revision

| Document | Status |
| --- | --- |
| `implementation_roadmap.md` | **Not edited.** Phase 2 status is unchanged by this record. |
| `phase_0_2_decision_closure.md` | **Not edited.** `X-13` is a proposal; § 16.7 records its supersession here rather than rewriting that document's proposal section. |
| `api_contracts.md` | **Not edited.** The `409` email-taken code used by the implementation (`STUDENT_EMAIL_TAKEN`) is not in the published error-code table, which lists no code for that case. The addition is **proposed, not applied**, to keep this change set narrow — the same treatment § 15.7 gave the `401` codes. |
| `business_rules.md`, `database_schema.md` | **Not edited.** The nullable `temporaryPasswordHash` column is documented in the migration and the code; a schema-document entry is **proposed, not applied**. |
| `task.md` | Updated with the Phase 2 slice and its verification. |

One further deviation is recorded rather than hidden: `api_contracts.md` states `403` for a class the
acting teacher does not own, while the implemented and now-tested academic policy answers **`404`** so
that a foreign class cannot be probed for existence. The implementation follows the shipped code path
(`ownership.middleware.js`) for consistency with Feature 1.

---

## 17. Revision 0.2.3.9 — Phase 3 entry-gate owner ratifications (2026-11-06)

This revision records **seven owner-ratified decisions for Roadmap Phase 3 ("Student import")**, taken on
2026-11-06 after the Phase 3 Entry Gate Review. It closes the two Phase 3 open questions (`O-4`, `O-5`),
extends the credential decision recorded in § 16.7 to the import path (`O-7`), approves the two import
dependencies, authorises an isolated CSV-first implementation slice, and defers database-backed
verification. No Phase 1 or Phase 2 status is altered, no § 16 condition is relaxed, and no previously
recorded verdict is revised.

### 17.1 The seven decisions (owner-ratified, 2026-11-06)

| # | Question | Owner choice | Binding decision |
| --- | --- | --- | --- |
| 1 | `O-4` — are scanned/image-only PDF class lists needed in year 1? | Option 1 | **OCR is out of MVP.** Scanned/image-only PDFs must be **explicitly rejected**; no OCR pipeline is planned. |
| 2 | `O-5` — imported row whose email already belongs to an existing `User` with a non-privileged role | Option 1 | **Refuse the row.** If the email is already owned by **any** existing `User` — **including inactive accounts** — the row is invalid; the existing account is never updated, reused or merged. This complements `BR-3.18` (`[C]`), which already refuses privileged accounts. *(Extended 2026-11-06 by § 20.2: the refusal is uniform for every owner and carries one generic code — `PRIVILEGED_EMAIL_CONFLICT` is withdrawn.)* *(Extended again 2026-11-06 by § 21: the refused row's only legal resolution is `SKIP`, uniformly for every role and status, including an owner that holds a legitimate `StudentProfile` — an email match never resolves to `ENROLL_EXISTING`/`UPDATE_EXISTING`/`CREATE`.)* |
| 3 | `O-7` — credential delivery for imported students | Option 1 | **One-time temporary passwords.** After import confirmation the teacher receives a **one-time, non-cacheable credential view/download**. **No bulk credential email.** |
| 4 | CSV parser dependency | Option 1 | **`csv-parse` is approved.** |
| 5 | PDF parser dependency | Option 1 | **`pdfjs-dist@5.4.296` is approved, with `isEvalSupported: false`** — for the later PDF extraction slice only. |
| 6 | Phase 3 sequencing | Option 2 | The **isolated CSV-first parser slice** is authorised while the rest of the import workflow remains gated. |
| 7 | Database access / database-backed verification | Option 2 | **Deferred** until all product features are complete. |

### 17.2 Relationships to earlier records, stated explicitly

- **`O-7` extends, and does not contradict, § 16.7.** § 16.7 recorded the owner's refusal of the reset-link
  substitute for the manually created-student path and answered `A-5` "in favour of the one-time temporary
  password". This revision applies the same answer to the **import** path, so it **supersedes the roadmap's
  "on-demand credentialed reset links (BR-3.25)" requirement for import** and the
  `POST /api/imports/:batchId/students/:studentProfileId/reset-link` contract that was built on it.
  `X-13` remains a proposal and is still not authority for anything.
- **`BR-3.22` and `BR-3.25`/`BR-3.25a` are amended** by this revision: the "never revealed / accessed only
  through a reset link" clause and the reset-link handover are replaced by the one-time temporary-password
  handoff. `BR-3.25`'s prohibition on bulk credential email is preserved.
- **The Phase 3 `O-4`/`O-5` are unrelated to the identically labelled `DEC-6` statements.** `DEC-6`'s `O-4`
  (refresh-cookie persistence) and `O-5` (browser-cookie ownership) were approved on 2026-11-02 in § 13 and
  are **not** reopened, amended or reinterpreted here. `O-7` likewise collides with `DEC-6`'s `O-7` (`T3`
  exam-duration cap); that collision remains a documentation defect and nothing in § 14 is changed.
- **The database deferral (decision 7) applies to Phase 3 verification only.** It does not lift any Phase 1
  or Phase 2 verification obligation and it does not authorise a migration, a schema change or a database
  connection.

### 17.3 What this revision does not authorise

- No PDF parsing, no OCR, and no PDF dependency installation — the `pdfjs-dist` approval is for a later slice.
- No import staging/database operation, route, controller, service, HTTP endpoint or frontend UI beyond the
  approved CSV parser slice.
- No student account creation, enrollment change, credential-retrieval endpoint or email sending.
- No Prisma schema change, migration creation or application, and no database connection.

### 17.4 Verification

Documentation-only revision. Verified statically by reading the documents listed in the header of this
report; **no test was run and no database was contacted for this revision.** The documents reconciled by it
are `implementation_roadmap.md` (Phase 3 items and § 11/§ 13/§ 14), `api_contracts.md` § 4,
`business_rules.md` § 3, `software_requirements.md` § 9 and the `phase_0_1_review.md` § 10 register rows
`A-5`/`A-10`, each edited only where it contradicted one of the seven decisions above.

---

## 18. Revision 0.2.3.10 — PDF extraction hardening decisions (2026-11-06)

This revision records **four binding owner decisions taken on 2026-11-06 after the item 3.3
(PDF text extraction) delivery report**, and the narrowly scoped work they authorised. It does not
reopen § 17, does not alter any Phase 1 or Phase 2 verdict, and does not authorise the Import API,
upload handling, database access or migrations.

### 18.1 The four decisions

| # | Question | Owner choice | Binding decision |
| --- | --- | --- | --- |
| 1 | Per-row `extractionConfidence` (R-12 signal count) | Option 2 | **Removed.** The 0–3 signal-count score is withdrawn from the extractor's output and implementation. No replacement score, no numeric threshold and no `NEEDS_REVIEW` classification is authorised. The row-candidate predicate and the fail-loud rejection behaviour stay in force. |
| 2 | Arabic and French PDF support | Option 1 | **Required now**, including the CID-font/CMap cases. The extractor must configure PDF.js CMaps and standard font data through the installed `pdfjs-dist@5.4.296` Node mechanism. |
| 3 | PDF resource limits | Option 1 | **Page-count and extraction-time limits must be defined before PDF upload is implemented.** The reviewer delivers a proposal; the owner approves the values. No limit is ratified by this revision. |
| 4 | PDF.js optional `@napi-rs/canvas` dependency | Option 2 | **Kept installed.** The optional packages stay; no canvas rendering is added to the extractor. |

### 18.2 What was implemented under this revision

- `backend/src/modules/academics/services/pdf-extractor.js`: the `extractionConfidence` field and its
  computation were deleted (rows now expose only the measurements the `BR-3.11` predicate uses);
  `PDF_RESOURCE_PATHS` resolves the packaged `cmaps/` and `standard_fonts/` directories from the
  module's own location and hands them to PDF.js as `cMapUrl`/`cMapPacked`/`standardFontDataUrl`.
  `isEvalSupported: false` is unchanged and still enforced on every load.
- Fixtures `arabic.pdf`, `french.pdf`, `cid-gb.pdf` added next to the six existing PDF fixtures, with
  assertions on the exact extracted code points (Arabic logical order, French `é`/`è`/`É`, CJK CID
  text). The CSV parser, its tests and its fixtures are untouched.
- **Measured justification for the CMap configuration:** with the packaged CMaps wired in, a Type0
  fixture on a predefined CMap (`UniGB-UCS2-H`) extracts `学生名单` exactly; with the same fixture and
  no `cMapUrl`, PDF.js yields **zero text items** and the extractor fails closed. The configuration is
  therefore load-bearing, not cosmetic.

### 18.3 What this revision does not authorise

- No page-count or extraction-time limit implementation (proposal pending owner approval, decision 3).
- No PDF upload endpoint, middleware, Import API, service, controller, route, schema or frontend UI.
- No import staging, student creation, credential handoff or email.
- No OCR, no canvas rendering, no PDF-supplied JavaScript.
- No Prisma schema change, no migration, no database connection and no database-backed test.

### 18.4 Verification

Applied implementation slice, verified with focused DB-free tests: 36 PDF-extractor tests passing
(29 extraction + 7 lifecycle), the 35 accepted CSV parser tests still passing, `biome check` clean on
139 backend files, and `npm ls --all` reporting no invalid, missing or extraneous packages. No database
was contacted, no migration was authored or applied, and nothing was committed.

### 18.5 Outstanding for owner approval

The concrete page-count and extraction-time values, and the failure category for exceeding them, were
delivered **as a recommendation only**. They are deliberately not recorded as ratified values here; the
section will be updated when the owner approves them.

---

## 19. Revision 0.2.3.11 — Phase 3.4 existing-email conflict (2026-11-06)

### 19.1 The binding instruction

> An imported student's email that is already owned by **any** existing `User` is rejected at row level,
> regardless of that account's status (inactive included). The existing `User` must not be updated,
> reused, merged or modified in any way, and the conflict must not be silently ignored.

This is `BR-3.18a` **[C]** (owner-ratified 2026-11-06 as `O-5`, option 1) restated for the import path, and
it subsumes the privileged case of `BR-3.18` for the purpose of *whether* a row is refused.

### 19.2 What was implemented

`backend/src/modules/academics/services/import-validator.js` — the promised validator module of item 3.4
(`csv-parser.js:26` already deferred these rules to this filename), implementing **only** the conflict rule:

- `normalizeImportEmail` — `trim` + `toLowerCase`, empty/whitespace/missing → `null`. This is the project's
  existing normalisation (`student.schemas.js:84-85`, `student-credential.service.js:194`), not a new policy.
- `checkExistingUserEmailConflict(rawEmail, { findUserByEmail })` — returns `{ email, validationError }`;
  the lookup port receives exactly `{ email }`, the complete predicate of the single-column unique index
  `users.email`. No `isActive`, role, `deletedAt` or `profile` filter exists to add, so inactive and
  soft-deleted owners are included by construction and no role reaches the result.
- `emailConflictValidationError()` — `{ field: 'email', code: 'STUDENT_EMAIL_TAKEN', message: 'A user with
  this email already exists' }`, the documented `validationErrors` element shape (`database_schema.md:182`).
- `isEmailConflictViolation(error)` — `P2002` whose `meta.target` names `email`, mirroring
  `student.service.js:152-174`; the persistence path therefore produces the **same** payload as the
  pre-check, without leaking Prisma internals. The `users.email` unique index is unchanged.

The module is pure: no import of Prisma, no I/O, no HTTP mapping, and no write port of any kind, so a
rejected row cannot create or modify a user, profile or enrolment.

### 19.3 Verification

- 20 focused DB-free tests, all passing: active / inactive / foreign-role / privileged owners rejected
  identically; the where clause asserted to be exactly `{ email }`; normalisation; unowned email passes;
  no identity, role or status in the result; `P2002`-on-email translated to the identical payload while
  other violations are not relabelled; no-email rows untouched; missing port throws and a failing lookup
  propagates.
- Regression: student routes 43, CSV 35, PDF 36 — all passing. Biome 141 files, 0 errors. `npm ls --all`
  unchanged, no dependency added.
- **Not verified:** real PostgreSQL concurrency. The race path is covered by translating a synthetic
  `P2002`, which exercises the mapping, not the database's behaviour. Database-backed verification stays
  deferred under § 17 decision 7, and the `users.email` unique index remains the actual guarantee.

### 19.4 Outstanding — owner decision required *(resolved 2026-11-06 by § 20; the text below is preserved as the record of what was open)*

1. **No import-row error code is published.** `api_contracts.md` § 1.2 lists `STUDENT_EMAIL_TAKEN` for the
   students surface and only *documents* `PRIVILEGED_EMAIL_CONFLICT` / `DUPLICATE_IN_FILE` as unimplemented;
   § 4 fixes the row shape but publishes no code list for `validationErrors` entries. The implementation
   reuses the published `STUDENT_EMAIL_TAKEN` string and exports it as one constant; whether the import row
   should instead carry its own code (and which) is unresolved and deliberately **not** added to
   `api_contracts.md`.
2. **`BR-3.18`'s `PRIVILEGED_EMAIL_CONFLICT` is not emitted.** That rule requires the marker to be
   "reported verbatim" and § 4 adds `privilegedConflicts: [{ rowId, email }]` — both disclose that the
   owner is staff, which contradicts the 2026-11-06 instruction that the error must not reveal the
   conflicting account's role or status. The uniform conflict is what was authorised; the privileged
   marker and its disclosure array need an explicit decision.

---

## 20. Revision 0.2.3.12 — Phase 3.4 owner decisions on the import email conflict (2026-11-06)

Both questions left open in § 19.4 are now decided by the owner. This section is the record; § 19.4 keeps
its original text as the history of what was open, and nothing above is silently rewritten.

### 20.1 The two decisions

| # | Subject | Decision | Effect on prior text |
| --- | --- | --- | --- |
| 1 | Which public code identifies the import email conflict | **Reuse `STUDENT_EMAIL_TAKEN`.** No `IMPORT_EMAIL_CONFLICT` is introduced. The **same** code is used for a pre-check conflict and for an email-uniqueness race conflict, so the two paths are indistinguishable to the caller. | Resolves § 19.4 item 1; the provisional names `EMAIL_CONFLICT` / `IMPORT_EMAIL_CONFLICT` that appeared elsewhere are **not** used. |
| 2 | How much the conflict may reveal about the existing account | **None.** Any existing `User` owning the email ⇒ the row is rejected; the account is never updated, reused, merged or otherwise modified; the response carries the **same generic code and message for every owner**, regardless of role or status, and never discloses privilege, role, activation or deletion state. | Resolves § 19.4 item 2 and **supersedes** `BR-3.18`'s requirement to mark and report `PRIVILEGED_EMAIL_CONFLICT` verbatim. |

Decision 2 is the owner's deliberate trade: the older `BR-3.18` disclosure existed so a teacher would know
*why* a row could not be imported. Naming the reason tells an unauthenticated-to-that-fact caller that an
address belongs to an administrator, so the owner chose a uniform refusal. The **protection** `BR-3.18`
existed for — no privilege escalation, no account takeover, no silent demotion of staff into students, no
password reset on that address — is unchanged, because the universal refusal subsumes the privileged case.

### 20.2 Normative behaviour (supersedes the older wording)

1. Look the normalised email up against `users` with no role, status or `deletedAt` filter.
2. If **any** row matches, the import row is invalid. Nothing is created for it — no `User`,
   `StudentProfile` or `Enrollment`; the existing account is untouched.
3. The row carries exactly one error: `{ "field": "email", "code": "STUDENT_EMAIL_TAKEN",
   "message": "A user with this email already exists" }` — for active, inactive, soft-deleted, student,
   teacher, admin and superadmin owners alike.
4. No response field, header or count distinguishes those cases. `PRIVILEGED_EMAIL_CONFLICT` is **not**
   emitted and the confirmation response has **no** `privilegedConflicts` array.
5. A `P2002` unique violation on `users.email` raised while persisting is translated to the identical
   payload, so a concurrent account creation cannot produce a different outcome or a `500`.

Precedence, explicitly: for the *import* path, this section governs wherever `BR-3.18` says the row "is
marked `PRIVILEGED_EMAIL_CONFLICT`" or that "the conflict is reported verbatim", and wherever
`api_contracts.md` § 1.2 or § 4 refers to that marker or to `privilegedConflicts`. `BR-3.18`'s remaining
prohibitions (no convert-to-student, no role change, no password reset, no teacher override) still stand.

### 20.3 What this revision changes, file by file

| File | Change | Nature |
| --- | --- | --- |
| `business_rules.md` `BR-3.18` | Marker, role lookup and verbatim reporting withdrawn; hard stop preserved and now enforced by `BR-3.18a`. | Amendment note appended to the rule. |
| `business_rules.md` `BR-3.18a` | Conflict is uniform for every owner; one generic code and message; no role/status disclosure; subsumes the privileged case. | Amendment note appended to the rule. |
| `api_contracts.md` § 1.2 | `PRIVILEGED_EMAIL_CONFLICT` marked **superseded — never emitted**; `STUDENT_EMAIL_TAKEN` documented as the only import row-level code. | Two rows amended. |
| `api_contracts.md` § 1.2 (unimplemented list) | `PRIVILEGED_EMAIL_CONFLICT` recorded as *withdrawn*, not merely unimplemented. | One row amended. |
| `api_contracts.md` § 4.1 (new) | Normative row-error contract: exact JSON element, uniform message, no disclosure, single code for both paths, no `privilegedConflicts`. | New subsection. |
| `api_contracts.md` § 4 (confirm) | `privilegedConflicts` array withdrawn; privileged rows appear as ordinary skipped rows. | Inline supersession note. |
| `phase_0_1_review.md` `R-7` | Marker and role lookup withdrawn; refusal and its purpose unchanged. | Amendment note appended. |
| `phase_0_2_decision_closure.md` (two step tables) | `PRIVILEGED_EMAIL_CONFLICT` → `STUDENT_EMAIL_TAKEN`; provisional `EMAIL_CONFLICT` name retired. | Two rows amended. |
| `implementation_roadmap.md` items 3.4/3.7 and the acceptance bullet | Marker note; acceptance also requires that no response reveals privilege or activation state. | Three notes appended. |
| `task.md` | Phase 3.4 status: open points resolved; documentation alignment recorded. | Status block updated. |

### 20.4 What this revision does **not** change

No application code, test, Prisma schema, migration, route, controller, service, adapter or UI file was
modified; no database was contacted; no migration, seed or `prisma generate` was run; no email was sent;
Phase 3.5 was not started; nothing was committed. The `users.email` unique index is untouched.

### 20.5 Residual inconsistency recorded, not fixed

`backend/src/modules/academics/services/import-validator.js` still carries a header paragraph saying the
privileged marker "awaits a decision", and `docs/architecture/phase_0_2_3_owner_decisions.md` § 19.1–19.3
still describe that gap as open. Both are now historically inaccurate in one respect only: the decision
exists (§ 20). The code's **behaviour** already matches the decision — it emits only
`STUDENT_EMAIL_TAKEN` and reads no role — so this is a comment/doc-string staleness, not a behavioural gap.
It is left untouched because this revision is documentation-only and editing a `.js` file would breach the
task's stated scope; a one-line doc-string update is proposed for the next code-authorised change.

---

## 21. Revision 0.2.3.13 — Email conflict is `SKIP`-only and never an existing-student match (2026-11-06)

### 21.1 The three owner decisions, as ratified

| # | Decision | Effect |
| --- | --- | --- |
| 1 | If an imported row's email belongs to any existing `User`, the row is **rejected**, and its **only legal resolution is `SKIP`**. | Closes the remaining gap in § 20: the conflict is not merely reported, it is unactionable. `CREATE`, `ENROLL_EXISTING` and `UPDATE_EXISTING` are all refused for the row. |
| 2 | This holds **even when the existing `User` owns a legitimate `StudentProfile`**. Email matching must not enable `ENROLL_EXISTING`, account reuse, linking, updating or merging. | Supersedes the email-based `EXISTING_STUDENT → ENROLL_EXISTING` path and withdraws `R-7`'s `ENROLL_EXISTING` exception. A valid profile does not make an email match safe: the same address may be shared, stale, or reassigned, and the account itself is never touched. |
| 3 | The resolution set for an email conflict is **uniform across all roles and statuses** — `SKIP` only. No available action may reveal whether the account is privileged, a student, active, inactive or deleted. | Makes decision 3 of § 20.2 true at the level of *actions*, not only of the code and message. A differing action set would disclose the same fact the withdrawn marker did. |

**Precedence.** Wherever an earlier document routes an email match to `EXISTING_STUDENT` or defaults it to
`ENROLL_EXISTING` — `business_rules.md` `BR-3.16`/`BR-3.17`, `phase_0_1_review.md` `R-7`/`R-8b`,
`phase_0_2_decision_closure.md` § A6.3 step 5 and the A6 matching table, `phase_0_2_2_owner_decision_pack.md`
DEC-10's constraint rows — § 21.2 governs.

### 21.2 Email conflict ≠ existing-student match

The distinction is now explicit everywhere it matters, and the two are **not interchangeable**:

| | **Email conflict** | **Existing-student match** |
| --- | --- | --- |
| Key | the row's normalized email equals an existing `User.email` (any role, any status, `deletedAt` included) | a number-like column in the file matches a committed `StudentProfile.studentNumberNormalized` — `BR-3.14` |
| Classification | not `EXISTING_STUDENT`; the row carries the row error of `api_contracts.md` § 4.1 | `EXISTING_STUDENT` (`BR-3.16`) |
| Legal resolutions | **`SKIP` only** | `ENROLL_EXISTING` by default when name/number agree (`BR-3.17`); the disagreements of `DEC-10` remain manual |
| What happens to the account | nothing — never updated, reused, linked or merged | the existing profile is enrolled in the class; profile fields may be updated by `UPDATE_EXISTING`, never the number |
| Discloses the owner's role/status? | no — uniform code, message and action set | not applicable; the match is by identifier, not by address |

Consequences that follow mechanically and are recorded rather than re-decided:

- `EXISTING_STUDENT` and `ENROLL_EXISTING` are **unreachable from an email match**. They survive only through
  the non-email number lookup that `BR-3.14` already documents; no new matching mechanism is introduced, and
  no `massarCode`/`cne`/`cin` column is assumed (`DEC-4`, closed 2026-11-02).
- A row carrying **both** an owned email and a matching student number is still an email conflict: the email
  check precedes the identifier comparison and fixes the resolution at `SKIP`. The identifier path can
  therefore only be reached by a row whose email is owned by no existing `User` at all.
- `ENROLL_EXISTING`/`UPDATE_EXISTING` remain legal in general (`BR-3.22`, `BR-3.26`) — they are excluded only
  for email-conflict rows.
- The invariant the older text was protecting — no silent merge, no sibling collapsed into another person's
  profile, no import-driven account takeover, no privilege escalation — is **strengthened**, not weakened.

### 21.3 What this revision changes, file by file

| File | Section | Change |
| --- | --- | --- |
| `business_rules.md` | `BR-3.16`, `BR-3.17`, `BR-3.18a`, `BR-3.22`; revision banner | Email removed as an `EXISTING_STUDENT` trigger; `ENROLL_EXISTING`/`UPDATE_EXISTING` excluded for email conflicts; `SKIP`-only made uniform |
| `api_contracts.md` | § 4.1; § 4 `PATCH` re-validation | `SKIP` as the only accepted resolution, uniform action set, explicit "email conflict ≠ existing-student match", and the unpublished items named as open |
| `phase_0_1_review.md` | `R-7`, `R-8b` | `ENROLL_EXISTING` exception withdrawn; `R-8b` restricted to the non-email path |
| `phase_0_2_decision_closure.md` | § A6.3 step table (rows 1, 3, 5, 6 + note); § 5.4 matching table (rows 2, 3, 5 + note); § A3.2 table; § A6 decision summary (`DEC-10`); § 5.4 normalisation rationale | Email rows superseded to a blocking `SKIP`-only conflict; `massarCode` rows marked not live (`BR-3.14`/`DEC-4`) |
| `phase_0_2_2_owner_decision_pack.md` | DEC-10 constraints table; approval statement; final summary list | Section-level supersession note; the later amendments recorded as separate decisions |
| `implementation_roadmap.md` | items 3.4 and 3.7; exit criteria bullets | Email as a refusal key; `SKIP`-only, including for profile-owning accounts; re-upload wording corrected |
| `task.md` | current phase block | Alignment recorded |

### 21.4 Open items — recorded, not decided

These are genuine gaps this revision does **not** fill, because inventing an answer would decide a contract
question the owner has not ruled on:

> **Update 2026-11-06 (§ 22, revision 0.2.3.14).** All three items below have since been decided by the
> owner. The original wording is preserved as the record of what was open; each item carries its
> resolution inline, and § 22.4 restates the status. Two details remain unspecified and are named there:
> the exact field-message string for the refusal, and whether a refused conflict row also carries a
> secondary `duplicateKind` value.

1. **No published error code for an illegal resolution.** If a client sends `ENROLL_EXISTING`,
   `UPDATE_EXISTING` or `CREATE` for an email-conflict row, the contract now says the request must be
   refused, but no HTTP code or error code is published for that refusal (`api_contracts.md` § 1.2 has no
   entry for it). Phase 3.5/3.7 must not invent one silently. *(**Resolved 2026-11-06 — Decision A,
   § 22.1:** the refusal uses the platform's existing `400 VALIDATION_FAILED` envelope with a `resolution`
   field entry. No new public code is created, and `STUDENT_EMAIL_TAKEN` is not repurposed for it.)*
2. **`duplicateKind` labelling when an email conflict and `ALREADY_ENROLLED` coincide.** Re-uploading a CSV
   produces rows that are simultaneously an email conflict and already enrolled in the class. Whether such a
   row carries `duplicateKind: ALREADY_ENROLLED` plus the email error, or no duplicate kind at all, is not
   decided. The legal resolution is `SKIP` either way, so the ambiguity affects reporting and counters
   (`invalidRows` vs `skippedCount`), not what may be executed. *(**Resolved 2026-11-06 — Decision B,
   § 22.2**, as to classification, legality and counter effect: the email conflict is decisive, `SKIP`
   remains the only legal resolution, and `ALREADY_ENROLLED` cannot bypass it. The `duplicateKind` **value**
   on such a row stays undecided and is deliberately left unspecified — see § 22.2.)*
3. **Precedence field.** No document states whether the email conflict is evaluated before or after
   in-file duplicate detection (`IN_FILE`). Both orderings produce `SKIP` for the affected row; only the
   reported reason differs. *(**Resolved 2026-11-06 — Decision C, § 22.3:** email-ownership validation takes
   precedence for the row's externally visible primary error and legal resolution; `IN_FILE` must not
   override, hide or weaken the refusal. Secondary in-file information is left unspecified, as the contract
   defines `DUPLICATE_IN_FILE` only as a preview flag.)*

### 21.5 What this revision does not change

No application code, test, Prisma schema, migration, route, controller, service, adapter or UI was touched;
no database connection was opened, no DB-backed test was run, no email was sent and nothing was committed.
`PRIVILEGED_EMAIL_CONFLICT` stays **withdrawn** and `STUDENT_EMAIL_TAKEN` stays the **sole** public code
(§ 20.1–20.2). `O-5`, `O-11`, Phase 1 status and every failed or deferred gate are unchanged. The stale
doc-string in `import-validator.js` (§ 20.5) remains the one known code-side inaccuracy.

---

## 22. Revision 0.2.3.14 — Illegal resolutions, coincident duplicates, and email/`IN_FILE` precedence (2026-11-06)

This section closes the three open items of § 21.4. It adds no new public error code, no enum value and no
counter definition; every mechanism it names already exists in the current documents.

### 22.1 Decision A — a resolution other than `SKIP` on an email-conflict row is rejected

**Owner decision, 2026-11-06.** If a client submits a resolution other than `SKIP` for a row classified as an
existing-email conflict, the request **must be rejected**, and nothing is mutated.

**Mechanism — the existing one, not a new code.** `api_contracts.md` § 1.2/§ 1.4.1 already publishes
`400 VALIDATION_FAILED` as the platform's invalid-request mechanism, carrying `errors: [{ field, message }]`,
and it is already used for validation that is not Zod — the roster query re-parse builds its error through
the same factory. An illegal resolution is therefore refused as **`400 VALIDATION_FAILED`** with a
`resolution` field entry. `STUDENT_EMAIL_TAKEN` is **not** reused for this refusal: that code describes the
row conflict, not the client's bad request, and reusing it would both blur the two and invite clients to
read the response as fresh information about the owner.

Binding constraints:

- the refusal must not name — in code, message, field list or any other part of the body — the owner's role,
  status, id, email, activation or deletion state;
- no `User`, `StudentProfile`, `Enrollment` or `ImportRow.resolution` write occurs;
- `SKIP` is the only accepted value. `PENDING` is refused as well, since accepting it would leave the row
  without the resolution this rule requires; if clearing a resolution ever becomes a real client need, it
  needs its own decision;
- the rule applies identically to `PATCH /:batchId/rows/:rowId` and to
  `POST /:batchId/rows/bulk-resolution`.

**Left unspecified (not invented):** the exact `message` string for the `resolution` field entry, and whether
the check is implemented in the Zod layer or as a service-level validation that raises through the same
factory. Both are implementation details the contract does not fix.

### 22.2 Decision B — an email conflict that coincides with `ALREADY_ENROLLED`

**Owner decision, 2026-11-06.** The email conflict is the **decisive** classification. `SKIP` remains the
only legal resolution; `ENROLL_EXISTING`, `UPDATE_EXISTING` and `CREATE` remain illegal; the already-enrolled
condition **cannot** bypass the refusal.

What the existing contract supports, and which this decision therefore uses as-is:

| Fact | Source |
| --- | --- |
| The conflict is carried in `validationErrors` (`[{field, code, message}]`), independently of any duplicate condition | `database_schema.md` § 2.6; `api_contracts.md` § 4.1 |
| Such a row is **invalid**, and invalid rows are never persisted as students | `BR-3.19`, `BR-3.20`, `FR-D-11` |
| Invalid rows do not block confirming the rest, and confirmation requires `acknowledgeSkipped` when `invalidRows > 0` | `BR-3.20`; `api_contracts.md` § 4 confirm |
| At confirmation the row's outcome is `SKIPPED`, and the stored counts derive from row outcomes | `BR-3.24`; `ImportRowOutcome` |
| `invalidRows` is a batch field reported from parse time; `createdCount`/`enrolledCount`/`skippedCount` are set at confirmation | `database_schema.md` § 2.5; `api_contracts.md` § 4 |

Consequently the row contributes to **`invalidRows`** and, at confirmation, to **`skippedCount`** — two
different measures taken at different times, so this is **not** double counting — and it never contributes to
`createdCount` or `enrolledCount`. The preview/confirm examples in `api_contracts.md` already show this shape
(`invalidRows: 3` at parse, `skippedCount: 3` at confirm).

Recorded honestly: `database_schema.md` declares `invalidRows` without a written derivation rule. The
statement above is the natural reading of `BR-3.19`/`BR-3.20` plus that example; it introduces no new counter
semantics and changes no counter definition. If Phase 3.5 needs a stricter definition, it needs a decision.

**Deliberately left ambiguous.** `duplicateKind` is a **single** enum field
(`NONE` | `IN_FILE` | `EXISTING_STUDENT` | `ALREADY_ENROLLED`) and no value denotes an email conflict.
Nothing in the current contract says whether a refused conflict row also carries `ALREADY_ENROLLED` there.
That detail stays **undecided** — no enum value was added and no representation was invented — subject to
these constraints: whatever value such a row carries is secondary, must not determine the row's validity or
resolution, must never be read as an enrollment entitlement, and must not change any counter.

### 22.3 Decision C — email ownership takes precedence over `IN_FILE`

**Owner decision, 2026-11-06.** Existing-email ownership validation takes precedence over `IN_FILE`
duplicate classification for the row's **externally visible primary error and legal resolution**. An
email-conflict row always remains invalid with `STUDENT_EMAIL_TAKEN`, and `SKIP` remains its only legal
resolution. In-file duplicate information must not override, hide or weaken the refusal, and no additional
account information may be exposed.

This settles the ordering question that `BR-3.16` left open: its listed detection order began with
`IN_FILE`, which would have let a duplicate-in-file row report that reason and mask the ownership refusal.
The precedence is now explicit in `BR-3.16`.

**Secondary in-file information.** `DUPLICATE_IN_FILE` is published in `api_contracts.md` § 1.2 only as a
**preview flag**, not as a second `validationErrors` entry on a refused row, and the contract does not define
one for this surface. Whether such a secondary flag or `duplicateKind` value is emitted alongside the
conflict is therefore left **unspecified** rather than invented; it is non-public beyond what § 4.1 already
permits, and it can never make the row actionable.

### 22.4 Status of the § 21.4 items after these decisions

| § 21.4 item | Status |
| --- | --- |
| 1 — error code for an illegal resolution | **Resolved (§ 22.1)**: existing `400 VALIDATION_FAILED`; no new code. Exact message string and the layer that raises it remain unspecified. |
| 2 — `duplicateKind` when a conflict coincides with `ALREADY_ENROLLED` | **Resolved in part (§ 22.2)**: decisive classification, `SKIP`-only legality and counter effect are settled. The `duplicateKind` **value** on such a row remains undecided and unspecified. |
| 3 — precedence between email ownership and `IN_FILE` | **Resolved (§ 22.3)** for the primary error and legal resolution. Whether secondary in-file information is emitted remains unspecified. |

> **Amendment 2026-11-07 (§ 24, revision 0.2.3.16).** The two remaining "unspecified" cells above are now
> decided: an email-conflict row carries **no** duplicate classification at all — `duplicateKind: null`,
> no student-profile lookup and no in-file classification — so neither a coincident `ALREADY_ENROLLED`
> label nor a secondary in-file label is emitted. Only item 1's **message string** and the layer that
> raises it remain unspecified. The table above is preserved as the record of what was open.

### 22.5 Previously ratified rules, re-affirmed unchanged

1. Any existing `User` owning the imported email causes the row's rejection, regardless of role or status.
2. `STUDENT_EMAIL_TAKEN` is the **sole** public code for this email conflict.
3. `PRIVILEGED_EMAIL_CONFLICT` remains **withdrawn**.
4. The email-conflict resolution set is uniformly **`SKIP` only**.
5. Email matching is a **refusal key**, never an enrollment or account-reuse key.
6. `ENROLL_EXISTING` remains available only through the separately documented non-email student-number
   matching path (`BR-3.14` / `BR-3.16`).
7. No role, status or identity disclosure in any response.

### 22.6 What this revision does not change

No application code, test, Prisma schema, migration, enum, route, controller, service, adapter or UI was
touched; no database connection was opened, no DB-backed test was run, no email was sent and nothing was
committed. No error code, enum value or counter was added or altered. `database_schema.md` received only a
documentation annotation on an existing field. The stale doc-string in `import-validator.js` (§ 20.5)
remains the one known code-side inaccuracy.

---

## 23. Revision 0.2.3.15 — Phase 3.4 preflight decisions: `ALREADY_ENROLLED` precedence and the DEC-10 name comparison (2026-11-07)

### 23.1 Why these two decisions were needed

Roadmap item 3.4 requires "duplicate detection (in-file / existing student / already enrolled)" and
"resolution defaults" (`implementation_roadmap.md` line 134). Inspecting the authoritative text before
implementing showed that two rules it depends on were never stated, so item 3.4 could not be completed
correctly without deciding them. They were reported as blocking questions rather than filled with a
convenient reading, and the owner decided both on **2026-11-07**. Nothing else about item 3.4 was
ambiguous, and no earlier decision is reopened by this revision.

### 23.2 Decision D — `ALREADY_ENROLLED` takes priority over `EXISTING_STUDENT`

**The gap.** `BR-3.16` orders duplicate detection as `IN_FILE` → `EXISTING_STUDENT` → `ALREADY_ENROLLED`,
while also stating that the surviving `EXISTING_STUDENT` trigger is the non-email lookup of a committed
`studentNumberNormalized` (`BR-3.14`). Under a literal sequential reading, any number match sets
`EXISTING_STUDENT` first, so `ALREADY_ENROLLED` ("matching profile already `ACTIVE` in the target class")
can never be reached, `BR-3.17`'s `ALREADY_ENROLLED → SKIP` default is dead, and the exit criterion
"re-uploading the same CSV produces `EXISTING_STUDENT`/`ALREADY_ENROLLED` classifications"
(`implementation_roadmap.md` line 146) is unsatisfiable.

**Decision.** For a row whose email is owned by no existing `User` and whose number-like column matches an
existing committed `studentNumberNormalized`:

| Condition | `duplicateKind` | Default `resolution` |
| --- | --- | --- |
| The matched profile is already `ACTIVE` in the batch's target class | `ALREADY_ENROLLED` | `SKIP` (`BR-3.17`) |
| The matched profile is not already `ACTIVE` in the target class | `EXISTING_STUDENT` | `ENROLL_EXISTING` only when the name agrees (`DEC-10`, Decision E); otherwise no default (`PENDING`) |

Both classifications are therefore live, and both of `BR-3.17`'s defaults apply. The listed detection order
in `BR-3.16` continues to describe the order of *checks* (`IN_FILE` before the profile lookup); the
`ALREADY_ENROLLED` / `EXISTING_STUDENT` choice is a refinement of the single profile match the row already
produced, not a second match. `IN_FILE` keeps priority over both, `BR-3.17`'s `IN_FILE → SKIP` default is
unchanged, and `BR-3.18a`'s email conflict keeps priority over all of them (§ 22.3).

**What this does not decide.** The `duplicateKind` value of a row that is *both* an email conflict and
already enrolled remains undecided and unspecified (§ 22.2/§ 22.4 item 2): a conflict row is refused and
`SKIP`-only regardless of how it would otherwise be classified, so this decision neither labels nor
unlabels it.

### 23.3 Decision E — the `DEC-10` name comparison

**The gap.** `BR-3.16`/`BR-3.17` gate the `EXISTING_STUDENT → ENROLL_EXISTING` default on "the name **and**
any recorded student number agree", but no comparison rule for a `StudentProfile` name existed anywhere: the
model has no normalized-name column, no helper normalizes names, and the only precedent in the codebase is
the inline `nameNormalized = name.toLowerCase()` used for `ClassGroup` names (`class.service.js`).

**Decision.** The row's `firstName` and `lastName` are compared with the matched profile's after
**trim + internal-whitespace collapse + lowercase** — the same shape of normalization the project already
applies to a comparison key (`DEC-2` for student numbers, `nameNormalized` for class names). **Both** names
must agree for the `ENROLL_EXISTING` default to apply; a disagreement in either leaves the row with **no
default resolution** — a `DEC-10` manual conflict, exactly as `BR-3.16` requires. Accents, punctuation and
token order are not normalized: a difference in any of them counts as a disagreement.

**The number clause.** On the surviving path the number comparison is satisfied by construction: the row
matched *because* its `DEC-2`-normalized number equals the profile's committed `studentNumberNormalized`.
Decision E therefore governs the only comparison that can still differ, and adds no second number check.

### 23.4 What this revision changes, file by file

| File | Change |
| --- | --- |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | This section; revision banner; Appendix C change-log rows. § 21.4 and § 22.4 keep their wording as the record of what was open. |
| `docs/architecture/business_rules.md` | `BR-3.16` and `BR-3.17` carry a dated amendment naming both decisions; revision banner. |
| `docs/architecture/api_contracts.md` | § 4.1's classification bullet records that `ALREADY_ENROLLED` takes priority for a matched, already-active profile; revision banner. No response shape, code or counter changes. |
| `docs/architecture/implementation_roadmap.md` | Item 3.4 carries a dated note that the two semantics are now decided; no scope change. |
| `backend/src/modules/academics/services/import-validator.js` | The item 3.4 remainder implemented under these decisions (field validation, email format/length, `studentNumber` normalization and non-email lookup, duplicate classification, resolution defaults). Pure, no Prisma import, no I/O of its own. |
| `backend/src/__tests__/import-validator.test.js` | Focused DB-free tests for the new behaviour; the 20 accepted tests are preserved unchanged. |

### 23.5 What this revision does not change

No Prisma schema, migration, enum value, batch counter definition, route, controller, service, serializer or
frontend file was touched; no database connection was opened, no DB-backed test was run, no email was sent
and nothing was committed. `BR-3.14` (`studentNumber` is never an import field, no `massarCode`/`cne`/`cin`),
`BR-3.15`, `BR-3.18`/`BR-3.18a` and every § 20–§ 22 decision stand unchanged, and item 3.5 remains
unimplemented.

---

## 24. Revision 0.2.3.16 — Email-conflict rows carry no duplicate classification (2026-11-07)

### 24.1 The decision, as ratified

**Owner decision, 2026-11-07 — "email-conflict duplicate classification, Option 1".**

1. An email-conflict row has **`duplicateKind: null`**.
2. **No student-profile lookup and no in-file duplicate classification** are performed for that row.
3. Email ownership remains the **decisive** conflict and the row's **only legal resolution remains `SKIP`**.
4. No response discloses whether the existing account is **privileged, its role, or its status**.
5. This **does not change** the existing non-email student-number classification rules.

This is the value that § 22.2 and § 22.4 left **undecided** ("the `duplicateKind` **value** on such a row
remains undecided and is deliberately left unspecified") and that § 22.3 left unspecified for secondary
in-file reporting. The decision picks `null` — the row is not classified at all — and refuses the
alternative reading in which such a row is labelled `ALREADY_ENROLLED` with the email error attached.

### 24.2 What this settles, and what it does not

| Item | Status after this revision |
| --- | --- |
| § 22.4 item 2 — `duplicateKind` value when a conflict coincides with `ALREADY_ENROLLED` | **Resolved.** The value is `null`; no profile lookup is made, so the coincidence is never even evaluated. |
| § 22.3 — whether secondary in-file information is emitted alongside the conflict | **Resolved for classification.** A conflict row receives no in-file classification either, so no secondary `duplicateKind` is emitted. The row's only error stays `STUDENT_EMAIL_TAKEN`. |
| § 22.4 item 1 — exact `resolution` field-message string and the layer that raises it | **Still unspecified**, and unchanged by this decision. |
| § 22.2, § 22.3 primary error and legality; § 21; § 20; `BR-3.18a` | **Unchanged.** `SKIP` is still the only legal resolution and the conflict is still decisive. |
| Non-email student-number classification (`IN_FILE`, `EXISTING_STUDENT`, `ALREADY_ENROLLED`, `BR-3.17` defaults, Decisions D/E of § 23) | **Unchanged.** The decision is scoped to rows refused for email ownership. |

No counter definition changes. A conflict row is still counted in `invalidRows` as a row carrying
`validationErrors` (`BR-3.24`'s annotation) and still resolves to `SKIPPED` at confirmation, contributing
to `skippedCount` only (`BR-3.24`, § 22.2).

### 24.3 Code state — already conformant, verified rather than changed

The item 3.4 module already implements this decision, because § 22.2/§ 22.4 were read conservatively
during that slice: `validateImportRow` returns early on a non-empty `validationErrors` — which the email
conflict makes non-empty — **before** `isEarlierDuplicate` and **before** `findProfileByStudentNumber`, so
the row leaves with `duplicateKind: null`, `existingStudentProfileId: null` and `resolution: 'PENDING'`,
and no profile lookup occurs.

This revision therefore changes **no application code**. The behaviour is asserted by two focused DB-free
tests that already pass:
`import-validator — email conflict is uniform and SKIP-only (§ 20.2, § 21, § 22) › refuses a row whose email is owned, leaving it unclassified and unresolved`
and `… › keeps the conflict primary when the same row is also an in-file duplicate`. Both were re-run
green on 2026-11-07 (78 passed in `import-validator.test.js`).

### 24.4 What this revision changes, file by file

| File | Change |
| --- | --- |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | This section; revision banner; an amendment note under the § 22.4 table; Appendix C change-log rows. § 22's own wording is preserved as the record of what was open. |
| `docs/architecture/business_rules.md` | `BR-3.16` carries a dated amendment recording that an email-conflict row receives no duplicate classification; revision banner. |
| `docs/architecture/api_contracts.md` | § 4.1's closing "still not published" bullet now records the decided value and leaves only the `resolution` message string open; revision banner. No response shape, code or counter changes. |
| `docs/architecture/implementation_roadmap.md` | Item 3.4 records the decision; item 3.5 carries the Phase 3.5 preflight blocker list (§ 24.6). No scope change. |
| `task.md` | Phase 3.5 entry records the preflight outcome and the four open items. |

### 24.5 What this revision does not change

No Prisma schema, migration, enum value, batch counter definition, route, controller, service, serializer
or frontend file was touched; no database connection was opened, no DB-backed test was run, no email was
sent and nothing was committed. No new public error code, enum value or schema field was created for this
decision. `BR-3.14`/`BR-3.15`, `BR-3.17`'s defaults, § 20–§ 23 and the withdrawal of
`PRIVILEGED_EMAIL_CONFLICT` all stand unchanged. Roadmap item 3.5 remains unimplemented.

### 24.6 Open items found by the Phase 3.5 preflight (recorded, not decided here)

Roadmap item 3.5 (`import.service.js`) was preflighted against the current specifications on 2026-11-07.
Four requirements it names are **not defined** by the accepted documents, so implementing them would mean
inventing contract behaviour. They are recorded here; the smallest decision each needs is stated.

1. **The exact `resolution` field-message string** for the refusal of an illegal resolution on an
   email-conflict row (§ 22.4 item 1, `api_contracts.md` § 4.1/§ 22.1). The mechanism is fully specified —
   `createValidationError([{ path: ['resolution'], message }])` from
   `core/middlewares/validate.middleware.js` produces the published `400 VALIDATION_FAILED` envelope — but
   the `message` text is not published anywhere. Needed by `PATCH /:batchId/rows/:rowId` and
   `POST /:batchId/rows/bulk-resolution`.
2. **A transaction-safe way to reuse student provisioning.** `provisionStudent()` in
   `student.service.js` (line 198) is module-private (no `export`) and opens its own transaction
   (`prisma.$transaction`, line 209), so it can neither be imported by the import service nor join an outer
   chunk transaction. `BR-3.23` requires chunked transactions of ≤ 100 rows for confirmation. The smallest
   change is to export the helper and let it accept an optional transaction client — the pattern
   `AuditService.log(details, tx)` already uses — or to expose a `provisionStudentWithin(tx, args)` variant
   that the existing private function calls with its own transaction. That is an architectural change to
   accepted Phase 3 code, so it is reported rather than made.
3. **The `invalidRows` derivation.** `BR-3.24`'s annotation and `api_contracts.md` § 4.1/§ 4 describe it as
   "a separate parse-time measure of rows carrying `validationErrors`", while `PATCH` promises "recomputed
   batch counters". Whether a row whose only error is the email conflict — detected during validation, not
   parsing — is counted in `invalidRows`, and whether the count is recomputed after a correction, is not
   settled.
4. **PDF row-to-field mapping.** `pdf-extractor.js` stages `{ pageNumber, lineNumber, cells, raw, … }`
   (line 307) and maps no cell to `firstName`/`lastName`/`email`. `BR-3.12` says "the teacher must confirm
   each page's mapping", but no mapping contract (order, header detection, or staged-null rows) exists, and
   `POST /api/imports` must persist row values and counters at creation. Batch creation for PDFs cannot be
   completed without this.

A fifth point is not an invention risk but a sequencing one, recorded for completeness: the one-time
credential handoff is assigned to item 3.7 (`api_contracts.md` § 4: "they must be settled when roadmap
item 3.7 is implemented"), while `BR-3.25` requires the plaintext to be revealed exactly once after
confirmation and never stored. Whatever 3.5 generates must therefore be returned in-process, never
persisted or logged, and 3.7 decides the read that surfaces it.

---

## 25. Revision 0.2.3.17 — Phase 3.5 preflight decisions: refusal message, provisioning reuse, `invalidRows`, PDF staging (2026-11-07)

### 25.1 Why these four decisions were needed

Roadmap item 3.5 requires `import.service.js` (batch creation, temp files with TTL and a cleanup job, row
corrections, bulk resolution, chunked confirmation with CAS, cancel/expire). Preflighting it against the
accepted documents showed that four behaviours it must implement were **undefined**, and the slice's own
stop conditions forbid inventing them. They were reported as § 24.6 rather than filled with a convenient
reading, and the owner decided all four on **2026-11-07**.

### 25.2 Decision F — the refusal message for an illegal resolution

The message is **`This resolution is not allowed for this row.`** It is raised by the service through the
existing factory: `createValidationError([{ path: ['resolution'], message: … }])` from
`backend/src/core/middlewares/validate.middleware.js`, producing the published `400 VALIDATION_FAILED`
envelope with a `resolution` field entry. No new code, and `STUDENT_EMAIL_TAKEN` is not reused (§ 22.1).
The message names no role, status, id, email or activation state. It is used for the `PATCH` and
`bulk-resolution` refusals (§ 4.1) and also when a request submits `PENDING` for any row, which would
leave the row without the resolution confirmation requires (`BR-3.20`).

### 25.3 Decision G — transaction-safe reuse of student provisioning

`provisionStudent()` is **exported** and accepts an **optional transaction client** (`tx`). When the caller
supplies one, the write body runs inside the caller's transaction, which is what `BR-3.23`'s chunked
confirmation needs; when it is omitted — including the existing `StudentService.createStudent` call site —
the helper opens its own `prisma.$transaction` exactly as before. This is the minimal change: no behaviour,
ordering, audit or atomicity inside the helper is altered, and no second implementation of account
creation, number generation, password hashing, placeholder email or enrollment is introduced.

The one-time credential handoff stays with item 3.7 (`api_contracts.md` § 4). Because the plaintext can
neither be stored nor recovered from the stored hash, confirmation must generate it in-process and return
it to its caller in the confirmation result; 3.7 decides which response surfaces it. It is never persisted,
never logged and never part of a batch or row read.

### 25.4 Decision H — the `invalidRows` derivation

`invalidRows` counts **rows whose `validationErrors` is non-empty after validation**, and is **recomputed**
whenever a row correction changes a row's errors. An email-conflict row carries the conflict error, so it is
counted, exactly as `BR-3.24` states; "parse-time" in the existing wording distinguishes this measure from
the confirmation-time outcome counters (`createdCount`/`enrolledCount`/`skippedCount`), not from
validation. `validRows` is `totalRows − invalidRows`, and a row counted in both `invalidRows` and
`skippedCount` is not double counted.

### 25.5 Decision I — PDF rows are staged unmapped

For a PDF import, `ImportRow` stores the extractor's `cells` in `raw` and leaves `firstName`, `lastName`,
`email` and `studentNumber` **`null`**. No positional or header-based mapping is inferred: `BR-3.11`
defines only what counts as a candidate line, and `BR-3.12` assigns the page mapping to the teacher. Such a
row is invalid (it is missing the required fields of `BR-3.14`) until the teacher supplies the values
through the correction path, so a freshly created PDF batch has `validRows: 0` and `invalidRows: totalRows`.
CSV rows keep the accepted parser's header mapping unchanged.

### 25.6 What this revision changes, file by file

| File | Change |
| --- | --- |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | This section; revision banner; Appendix C change-log rows. § 24.6 is preserved as the record of what was open. |
| `docs/architecture/business_rules.md` | `BR-3.19`/`BR-3.24` carry a dated note on the decided `invalidRows` derivation; `BR-3.12`/`BR-3.14` a dated note that PDF rows are staged unmapped. Revision banner. Implemented as new dated rows: `BR-3.12a` (PDF staging), `BR-3.13a` (row numbering), `BR-3.17a` (submitted vs pre-filled resolutions, the fixed refusal message, correction semantics), `BR-3.19a` (`invalidRows`), `BR-3.23a` (chunk-safe reuse of `provisionStudent`), `BR-3.24a` (outcome → counter mapping and the derived `failedCount`) and `BR-3.24b` (audit-action gap, `FAILED` terminal). |
| `docs/architecture/api_contracts.md` | § 4.1 records the decided `resolution` message; § 4 `PATCH`/`bulk-resolution` the same. Revision banner. No response shape, code or counter changes. Also recorded there: the `PENDING` default of a conflict row, row numbering by file line, the PDF staging shape, the confirmation guard messages, the outcome/counter mapping and the derived `failedCount`. |
| `docs/architecture/implementation_roadmap.md` | Item 3.5 marked implemented, with the verification numbers; the 2026-11-07 preflight text kept as the record. |
| `task.md` | Current-phase block replaced by the 3.5 completion record; the blocked block retained and marked resolved. |
| `backend/src/modules/academics/services/student.service.js` | `provisionStudent` exported with an optional `tx` (Decision G). No behaviour change for the existing caller. Three additive exports beyond Decision G (`STUDENT_ROLE_NAME`, `MAX_STUDENT_NUMBER_ATTEMPTS`, `isStudentNumberCollision`), so the import service reuses the role name, the retry budget and the unique-index knowledge instead of copying them. |
| `backend/src/modules/academics/services/import.service.js` | New — the six item 3.5 deliverables. |
| `backend/src/core/config/index.js` | The four documented `IMPORT_*` values (`system_architecture.md`). |
| `backend/src/index.js` | Starts the import staging cleanup task, mirroring `startTokenCleanupTask`. |
| `backend/src/__tests__/import.service.test.js` | Focused DB-free tests. |

### 25.7 What this revision does not change

No Prisma schema, migration, enum value, new public error code or counter field was added. The seven
ratified email-conflict rules, Decisions A–E and § 24 stand unchanged. No route, controller, Multer
configuration, frontend file or credential-handoff contract is created — those remain items 3.6/3.7.

### 25.8 Verification of the implementation (2026-11-07)

Every check below ran locally, with no database: no `prisma migrate`, no seed, no Prisma Client connection,
no DB-backed test.

| Check | Command | Result |
| --- | --- | --- |
| Focused suite | `npx vitest run src/__tests__/import.service.test.js` | **55 passed**, 0 failed. `prisma`, `config`, `logger`, `auth`, the audit service and `student.service` are mocked; persistence is an in-memory fake with real `$transaction` rollback; the CSV path additionally runs once against the **real** accepted parser. |
| Regression scope | The focused suite plus 17 adjacent DB-free suites: `import-validator`, `csv-parser`, `pdf-extractor`, `pdf-extractor.cleanup`, `academic-student-routes`, `academic-student-detail-routes`, `academic-enrollment-routes`, `academic-enrollment-status-routes`, `academic-class-routes`, `academic-roster-routes`, `academics-class`, `a1c-academic-permissions`, `rbac-boot-assertion`, `bootstrap-cli-helpers`, `upload-security`, `health`, `integration` | **18 files, 753 passed** (the 55 focused tests included), 0 failed, 0 skipped. |
| Lint/format gate | `npx biome check --max-diagnostics 100 src prisma` | **143 files, 0 errors, 0 warnings.** |

Disclosed incidental finding: the first regression run also included `a1h-role-seed.test.js`, which is the
project's **real-PostgreSQL** bootstrap suite. It ran, failed 13 tests because no database is reachable, and
was then excluded and not re-run. No database was started, none was connected to, and no migration, seed,
schema or data operation was performed; the file is listed here so the gap in that suite is not mistaken for
a pass.

### 25.9 Implementation-minted values and reported observations

These were **not** owner decisions. They had to be fixed one way or another for the item to be implemented,
they were chosen to avoid inventing contract surface, and they are recorded here so the owner can ratify or
change them in one pass.

| Item | Value chosen | Why |
| --- | --- | --- |
| Unresolved-row guard message | `Every valid row must have a resolution before confirming.` | `BR-3.20` requires the guard; no message was published. Raised as a `resolution` field entry so no new code is invented. |
| Acknowledgement guard message | `Confirming a batch with skipped rows must be acknowledged.` | `acknowledgeSkipped` is published; its field-level message was not. Raised as an `acknowledgeSkipped` entry. |
| Row-failure message | `This row could not be imported.` | `BR-3.23` requires a per-row error report; the text was unspecified and must not leak the underlying database error. |
| `IMPORT_PREVIEW_ROWS` | `50` | `preview` + `previewTruncated` are published, their length was not. Kept small enough for a creation response. |
| `IMPORT_CLEANUP_INTERVAL_MS` | 30 minutes | `startImportCleanupTask` follows `token-cleanup.js`, whose default interval is not mandated for this job. The TTL itself stays `IMPORT_REVIEW_TTL_MINUTES`. |
| Bulk-cap and empty-id refusals | `400 VALIDATION_FAILED` with the published `rowIds` field | `api_contracts.md` publishes "max 500 ids" and no code; the cap and emptiness are contract violations, so the existing envelope is used. |
| Row mutation on a `CANCELLED`/`FAILED` batch | the published `IMPORT_BATCH_EXPIRED` (`409`) | No published code covers "the batch is no longer editable". Reusing the published one adds no code; a dedicated code would be a new public code, which this slice may not add. **This is the one value worth an explicit owner ruling.** |

Reported observations (behaviour that follows from the accepted documents, recorded so it is not a surprise):

1. **Row numbers are file lines.** The accepted parser reports the header as row 1, so a CSV's first data row is `rowNumber: 2`. `ImportRow.rowNumber` keeps that value verbatim (`BR-3.13a`).
2. **A conflict row keeps `PENDING`.** `SKIP`-only is read as "only legal", not "pre-filled", which also matches the item 3.4 validator's documented behaviour ("leaving it unclassified and unresolved"). The teacher resolves it explicitly; confirmation counts it `SKIPPED` either way.
3. **A correction does not silently resolve a row.** The stored resolution survives a correction unless the correction moved the classification, in which case the recomputed default is adopted (a row that became a conflict resets to `PENDING`).
4. **Counters are split across two moments.** `invalidRows`/`validRows` are write-time measures of stored `validationErrors` (Decision H); `createdCount`/`enrolledCount`/`skippedCount` and the derived `failedCount` are confirmation-time outcome measures.
5. **`failedCount` has no column.** It is derived from rows whose `outcome` is `FAILED`; the schema was not changed.
6. **Extra state lives in `summary`.** `detectedColumns`, `previewTruncated`, the generated staging file name and the PDF page/ambiguity counts are stored in `ImportBatch.summary` (a `Json?` column), because adding columns is out of scope.
7. **No batch-level audit entry exists.** There is no import-specific `AuditAction` and adding one is a schema change, so batch creation/correction/confirmation/cancellation/expiry are not audited; the student-level entries still come from `provisionStudent`, and `UPDATE_EXISTING` writes `STUDENT_UPDATED` (`BR-3.24b`).
8. **`FAILED` is terminal.** No transition out of `FAILED` is defined, so `BR-3.23`'s "retry the rest" can only mean a new import of the remaining rows.
9. **File-size enforcement stays with Multer.** `IMPORT_MAX_FILE_BYTES` is documented for the upload path (item 3.6/3.7); the service reads `maxRows` and does not invent a `413` for a buffer it receives directly.
10. **Parser/structural errors are not duplicated.** A correction re-validates and re-attaches the row's structural (parse-time) errors by subtracting the errors the validator reproduces for the previous values, rather than storing a second copy of them.

---

## Appendix A — Sources and verification

### A.1 Documents read

| File | Approx. lines | Use |
| --- | --- | --- |
| `task.md` | 145 | Prior phase status and history. |
| `docs/architecture/phase_0_2_2_owner_decision_pack.md` | 901 | DEC-1…DEC-10, F-4, A-1/A-2/A-4 summaries. |
| `docs/architecture/phase_0_2_decision_closure.md` | 1,090 (incl. Addendum A) | A-1-a…A-1-i definitions, A-2/T1–T5, A-4, corrections. |
| `docs/architecture/phase_0_1_review.md` | 356 | Permission list, session findings, A-1…A-14 register. |
| `docs/architecture/software_requirements.md` | 399 | Actors, NFR-21/22/23, AC-31…AC-38, O-3. |
| `docs/architecture/system_architecture.md` | 558 | D-2′, D-4, session facets, role/permission lists. |
| `docs/architecture/database_schema.md` | 678 | `StudentProfile` § 2.3, `Enrollment` § 2.4, migration plan § 9. |
| `docs/architecture/database_relationships.md` | 300 | § 3.4, § 3.10, § 5 constraints. |
| `docs/architecture/business_rules.md` | 530 | BR-3.14/3.16/3.17/3.18/3.22, import rules. |
| `docs/architecture/api_contracts.md` | 602 | § 1.1 role matrix, § 3 students, § 6/§ 7 endpoints. |
| `docs/architecture/implementation_roadmap.md` | 358 | § 0.1 constraint 1, item 1.9, Phase 1/2 scope. |

### A.2 Code inspected (static)

| File | Lines checked | Fact |
| --- | --- | --- |
| `backend/prisma/schema.prisma` | 9-47, 216-253 | `User.roleId` is single-valued; `UserRole`/`RolePermission` exist; no academic models. |
| `backend/src/core/middlewares/auth.middleware.js` | 45-150 | `authenticate` reloads the role and permissions per request (45-115); `requirePermission` bypasses `ADMIN`/`SUPERADMIN` (123-135); `authorize` is a strict allowlist (137-150). |
| `backend/src/modules/auth/services/admin.service.js` | 148-207 | Exactly two role guards: non-`SUPERADMIN` cannot assign `SUPERADMIN` (`:158-162`) and cannot modify a `SUPERADMIN` target (`:173-178`); no self guard, no last-`SUPERADMIN` guard. |
| `backend/src/modules/auth/routes/admin.routes.js` | 21-22 | `PATCH /api/admin/users/:id/role` is gated `authorize('ADMIN','SUPERADMIN')`. |
| `backend/src/modules/auth/routes/superadmin.routes.js` | 31 | `PATCH /api/superadmin/users/:id/role` is gated `authorize('SUPERADMIN')`. |
| `backend/prisma/seed.js` | 346-351 | Demo seed refuses production and requires `ALLOW_DEMO_SEED=true`. |
| `frontend/lib/roles.js` | 1-32 | `ROLES` has no `TEACHER`; fallback is `/account`. |
| `frontend/lib/session.js` | 85-115 | `refreshAccessOnly` maps `userId: decoded.id`. |
| `frontend/data-access/auth/dal.js` | 15, 30-34, 90 | Module-scoped `inFlightRefresh`; key is `accessDecoded.id`. |
| `frontend/app/teacher/**` | glob | No teacher route group exists. |
| `frontend/app/account/**` | glob | `/account/security` exists; `/teacher/security` does not. |

### A.3 What was not done

> **Revision 0.2.3.3 note (2026-11-02).** This subsection records the 0.2.3.1/0.2.3.2 pass. Revision 0.2.3.3 is also documentation-only: it changed Markdown files only (this record, the `DEC-6` pack, the seven architecture documents and `task.md`) and made no runtime or database change.

- No test suite was run; no database was started; no migration was applied.
- No application code, schema, migration, test or dependency was changed.
- At revision 0.2.3.1, no file other than this report and `task.md` was modified.
- No external service or network call was made.

---

## Appendix B — Status at a glance

### B.1 DEC statuses

| ID | Status |
| --- | --- |
| `DEC-1` | **APPROVED** — reject `ownerTeacherId`. |
| `DEC-2` | **APPROVED** — global `studentNumberNormalized`. |
| `DEC-3` | **APPROVED** — personal app; one teacher; no institution. |
| `DEC-4` | **APPROVED (2026-11-02)** — automatically generated internal student number, globally unique; no government identifier; `Enrollment` is the only membership (§ 10). |
| `DEC-5` | **CLARIFICATION** — one account, both roles; no other approver. |
| `DEC-6` | **PARTIAL** — persistent-login requirement approved; `T1`/`T2`/Remember Me as values and `O-4`/`O-5`/`O-6`/`O-10`/`O-12` as designs, all unimplemented (2026-11-02); `T3`–`T5` **deferred to the academic domain**; `O-11` pending; `C-10` unresolved. |
| `DEC-7` | **APPROVED** — bounded A-2 changes. |
| `DEC-8` | **APPROVED** — isolated F-4 fix. |
| `DEC-9` | **APPROVED** — secure token persistence. |
| `DEC-10` | **APPROVED** — no silent email merge. |

### B.2 A-1 statuses

| ID | Status |
| --- | --- |
| `A-1-a` | **UNDECIDED / NEEDS DESIGN** |
| `A-1-b` | **DEFERRED / NOT APPLICABLE FOR MVP (NO OWNER ACTION)** |
| `A-1-c` | **NEEDS WORK (ENGINEERING)** |
| `A-1-d` | **NEEDS WORK (CONSISTENCY)** |
| `A-1-e` | **SATISFIED — NO ACTION (NFR-21 / EXISTING DESIGN)** |
| `A-1-f` | **UNDECIDED (DOC/TEST CONTRADICTION)** |
| `A-1-g` | **UNDECIDED / BLOCKING** |
| `A-1-h` | **NEEDS WORK (OPS/ENGINEERING)** |
| `A-1-i` | **NEEDS WORK (PREREQUISITE)** |

### B.3 The six separated lists

| List | Items |
| --- | --- |
| **1. Approved owner decisions** | `DEC-1`, `DEC-2`, `DEC-3`, `DEC-7`, `DEC-8`, `DEC-9`, `DEC-10`; `DEC-6` for the persistent-login **requirement**, for `T1`/`T2`/Remember Me as **values only**, and for `O-4`/`O-5`/`O-6` as **design decisions** (persistent refresh cookie with one deadline, Next-owned cookie writing, session-scoped CSRF), 2026-11-02. `DEC-9` is access-token persistence only and does not implement persistent login; no approved value or design is implemented (`O-11`). |
| **2. Pending owner decisions** | `O-11` (implementation — the only `DEC-6` closure item); `C-10` (session-expiry enforcement, own approval); `A-1-a`/`A-1-g` one-account representation; `A-1-f` webhook policy. **Not pending:** `DEC-4` (closed 2026-11-02, § 10); `O-1`–`O-3` (values, §§ 11–12); `O-4`–`O-6` (designs, § 13); `O-10`/`O-12` (designs, § 14); `T3`–`T5` (**deferred to the academic domain**, § 14.3); `A-1-b` (deferred/not applicable) and `A-1-e` (settled by NFR-21/existing design). |
| **3. Authorised engineering** | A-2 bounded changes E-1/E-2/E-3/E-5 (`DEC-7`, existing effective defaults only); F-4 fix (`DEC-8`); access-token persistence (`DEC-9`). |
| **4. Deferred features** | Additional teachers/co-teaching; role-grant/onboarding workflow (`A-1-b`); student import (Phase 2, `DEC-10` policy only); multi-institution/`Organization`; national identifier column (rejected by `DEC-4`); academic domain Phases 2–8; A-3 limiter changes; multi-role/composite-role implementation (until `A-1-g`). |
| **5. Technical design questions** | `authorize`/`requirePermission` semantics for the combined account; frontend landing-page/routing precedence; bootstrap mechanics for the one account; audit trail for role and permission-bundle changes; whether `requirePermission` is used on high-risk academic routes; the B-2 fix design if authorised. |
| **6. Evidence gaps** | `T1`/`T2`/Remember Me values and the `O-4`–`O-6`, `O-10`, `O-12` designs approved but unimplemented (`O-11`); NFR-23 text still says 8 h although the correction is approved (`O-10`); `T3`–`T5` deferred to the academic domain; `A-1-g` has no design decision; `A-1-f` doc/code contradiction (AC-31); A-3 has no measured 30-client run; no production-safe bootstrap runbook; remaining seven-document drift (§ 7.9). |

---

## Appendix C — Change log

| File | Change |
| --- | --- |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Created** — this report (Phase 0.2.3). |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.1** — corrections C-1…C-5 and § 9; no owner decision reopened. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.2 (2026-11-02)** — `DEC-4` closed; § 10 records the decision, format, uniqueness/normalization, concurrency and consequences; § 1/§ 2.2/§ 3.2/§ 3.6/§ 5/§ 6.6/§ 7.5/§ 8 and Appendix B status lines updated. No other decision reopened or backdated. |
| `docs/architecture/dec_6_persistent_login_owner_decision_pack.md` | **Updated 2026-11-02 (revision 0.2.3.3)** — § 0 approval record added; `O-2` marked approved; `O-3` approved for the 30-day absolute ceiling only; status, executive summary, decisive set, § 3/§ 4/§ 5/§ 7/§ 8/§ 9/§ 10/§ 11 and Appendix B reconciled. No implementation authorised. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.3 (2026-11-02)** — `DEC-6` `O-2`/`O-3` approved as values; § 11 records the exact scope; affected § 1/§ 3/§ 5/§ 6/§ 7/§ 8/§ 9 and Appendix B status lines reconciled. `DEC-6` remains PARTIAL/OPEN; Phase 1 remains NO-GO. |
| `docs/architecture/system_architecture.md`, `software_requirements.md`, `implementation_roadmap.md` | **Reconciled 2026-11-02** — `DEC-6`/`T2`/Remember Me wording only; NFR-23 left at 8 h pending `O-10`. |
| `docs/architecture/api_contracts.md`, `business_rules.md`, `database_relationships.md`, `database_schema.md` | **Reconciled 2026-11-02** — reconciliation banner only. |
| `task.md` | **Updated** — Phase 0.2.3 entry, then the Phase 0.2.3.1 correction entry prepended above it; prior history preserved. Phase 0.2.3.3–0.2.3.6 entries were added on 2026-11-02. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.6 (2026-11-02)** — `O-10`/`O-12` approved as design decisions; `T3`–`T5` deferred to the academic domain; § 14 records the scope, the `O-12`/`C-10` split and the proposed destinations. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.5 (2026-11-02)** — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions; § 13 records the exact scope, `INV-S1`, the approved cookie attributes and the continuing non-authorisation of implementation. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.4 (2026-11-02)** — `DEC-6` `O-1` (`T1` = 600 s) approved as a value only; § 12 records the exact scope, `C-10` as an unresolved implementation requirement, and the non-authorisations. Affected § 1/§ 3/§ 5/§ 6/§ 7/§ 8/§ 9 and Appendix B status lines reconciled. |
| `docs/architecture/dec_6_persistent_login_owner_decision_pack.md` | **Updated 2026-11-02 (revision 0.2.3.4)** — § 0 approval record, § 1, the minimum decisive set, § 3/§ 3.1.1 (including new § 3.1.1.10 for `C-10`), § 7/§ 8/§ 9/§ 10/§ 11 and Appendix B reconciled to record `O-1` as approved at the value level only. No implementation authorised. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.10 (2026-11-06)** — § 18 records the four PDF-extraction hardening decisions (confidence score withdrawn, Arabic/French required, limits to be approved before upload, optional canvas kept), what was implemented under them, and the limits still awaiting approval. Also annotated `phase_0_1_review.md` `R-12` as partially superseded and updated `task.md`. |
| `backend/src/modules/academics/services/import-validator.js` | **Revised 0.2.3.11 (2026-11-06)** — new pure module implementing the `BR-3.18a` existing-user email conflict for import rows (`O-5`, option 1), with an injected lookup port and the `P2002`-on-email translation. |
| `backend/src/__tests__/import-validator.test.js` | **Revised 0.2.3.11 (2026-11-06)** — 20 DB-free tests covering active/inactive/foreign-role/privileged owners, the unfiltered `{ email }` predicate, normalisation, inertness of the rejected row, no identity leakage, and the concurrent-violation translation. |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | **Revised 0.2.3.11 (2026-11-06)** — § 19 records the binding rule, what was implemented, the verification performed, and the two unresolved contract points (import-row error code, `PRIVILEGED_EMAIL_CONFLICT` disclosure). Also updated `task.md`. |
| `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/phase_0_1_review.md`, `docs/architecture/phase_0_2_decision_closure.md`, `docs/architecture/implementation_roadmap.md` | **Revised 0.2.3.12 (2026-11-06)** — `STUDENT_EMAIL_TAKEN` fixed as the sole conflict code; the uniform privacy-preserving behaviour recorded; every `PRIVILEGED_EMAIL_CONFLICT` / `privilegedConflicts` reference annotated as superseded (never silently rewritten). |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `task.md` | **Revised 0.2.3.12 (2026-11-06)** — § 20 records both decisions, their precedence over `BR-3.18`, the file-by-file effect and the one residual doc-string staleness left for a code-authorised change. |
| `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/phase_0_1_review.md`, `docs/architecture/phase_0_2_decision_closure.md`, `docs/architecture/phase_0_2_2_owner_decision_pack.md`, `docs/architecture/implementation_roadmap.md` | **Revised 0.2.3.13 (2026-11-06)** — email conflict is `SKIP`-only and is never an existing-student match: `BR-3.16`/`BR-3.17`/`BR-3.18a`/`BR-3.22`, `api_contracts.md` § 4.1 and the `PATCH` note, `R-7`/`R-8b`, both decision-closure tables and their notes, the DEC-10 rows and the roadmap items 3.4/3.7 and exit criteria updated. Historical wording preserved with dated amendments; `massarCode` rows marked not live (`BR-3.14`/`DEC-4`). |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `task.md` | **Revised 0.2.3.13 (2026-11-06)** — § 21 records the three decisions, the email-conflict vs existing-student distinction, the file-by-file effect, and three open items left undecided rather than invented (illegal-resolution error code, `duplicateKind` labelling, `IN_FILE` precedence). |
| `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/phase_0_2_decision_closure.md`, `docs/architecture/implementation_roadmap.md`, `docs/architecture/database_schema.md` | **Revised 0.2.3.14 (2026-11-06)** — the three § 21.4 items resolved as Decisions A/B/C: illegal resolutions refused through the existing `400 VALIDATION_FAILED` (no new code), the email conflict decisive over a coincident `ALREADY_ENROLLED`, and email ownership taking precedence over `IN_FILE`. `database_schema.md` received documentation annotations on two existing fields only — no enum value, field, counter definition or migration changed. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `task.md` | **Revised 0.2.3.14 (2026-11-06)** — § 22 records the three decisions, the mechanism taken from the existing contract, the counter effect, and the details deliberately left unspecified (message string, `duplicateKind` value, secondary in-file reporting). § 21.4 keeps its original wording with dated resolution annotations. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/implementation_roadmap.md` | **Revised 0.2.3.15 (2026-11-07)** — Decisions D/E recorded: `ALREADY_ENROLLED` takes priority over `EXISTING_STUDENT` for a matched profile already `ACTIVE` in the target class, and the `DEC-10` name comparison is trim + internal-whitespace collapse + lowercase. `BR-3.16`/`BR-3.17` and `api_contracts.md` § 4.1 carry the dated amendment; no code, schema, migration, enum or counter semantics changed. |
| `backend/src/modules/academics/services/import-validator.js`, `backend/src/__tests__/import-validator.test.js` | **Revised 0.2.3.15 (2026-11-07)** — item 3.4 completed on the same decisions: field validation (`BR-3.14`/`BR-3.15`), email normalization and format/length, `DEC-2` student-number normalization with an injected non-email lookup port, duplicate classification and default resolutions (`BR-3.16`/`BR-3.17`, Decisions D/E), with focused DB-free tests. The 20 accepted email-conflict tests are unchanged. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `task.md` | **Revised 0.2.3.15 (2026-11-07)** — § 23 records the two decisions, the gaps they close, the file-by-file effect and the point this revision does not decide (the `duplicateKind` value of an email-conflict row, § 22.2). |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/implementation_roadmap.md` | **Revised 0.2.3.16 (2026-11-07)** — email-conflict duplicate classification decided (Option 1): `duplicateKind: null`, no profile lookup, no in-file classification, `SKIP`-only, no role/status disclosure, non-email rules unchanged. `BR-3.16` and `api_contracts.md` § 4.1 carry the dated amendment; no code, schema, migration, enum or counter semantics changed. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `task.md` | **Revised 0.2.3.16 (2026-11-07)** — § 24 records the decision, the § 22.4 items it resolves, the verified (unchanged) code state, and the four Phase 3.5 preflight items that remain undefined: the `resolution` message string, transaction-safe reuse of `provisionStudent()`, the `invalidRows` derivation, and PDF row-to-field mapping. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md` | **Revised 0.2.3.17 (2026-11-07)** — § 25 records Decisions F–I (refusal message, provisioning reuse, `invalidRows` derivation, PDF staging) with dated amendments on `BR-3.12`/`BR-3.14`/`BR-3.19`/`BR-3.24` and `api_contracts.md` § 4/§ 4.1. No schema, migration, enum or counter change. |
| `backend/src/modules/academics/services/student.service.js`, `backend/src/modules/academics/services/import.service.js`, `backend/src/core/config/index.js`, `backend/src/index.js`, `backend/src/__tests__/import.service.test.js` | **Added 0.2.3.17 (2026-11-07)** — item 3.5 implemented: `provisionStudent` exported with an optional transaction client and used unchanged by `createStudent`; the import staging service (creation, temp files with TTL and a cleanup job, corrections, bulk resolution, chunked CAS confirmation, cancel/expire); the four documented `IMPORT_*` configuration values; the cleanup task start; focused DB-free tests. |
| `docs/architecture/phase_0_2_3_owner_decisions.md`, `docs/architecture/business_rules.md`, `docs/architecture/api_contracts.md`, `docs/architecture/implementation_roadmap.md`, `task.md` | **Verified 0.2.3.17 (2026-11-07)** — § 25.8 records the verification actually performed (55 focused tests, 18 DB-free regression files / 753 passed, Biome 143 files / 0 errors / 0 warnings, no database touched) and the disclosed incidental run of the real-PostgreSQL suite; § 25.9 records the seven implementation-minted values awaiting ratification and ten reported observations. `business_rules.md` gains dated rows `BR-3.12a`, `BR-3.13a`, `BR-3.17a`, `BR-3.19a`, `BR-3.23a`, `BR-3.24a`, `BR-3.24b`; `api_contracts.md` § 4/§ 4.1 gain the fixed refusal message, the `PENDING` default, row numbering, PDF staging, the confirmation guard messages and the outcome/counter mapping; roadmap item 3.5 is marked implemented; `task.md` records the completed phase. No schema, migration, enum, counter definition or public error code was added. |
| All other files | **Unchanged** — no code, schema, migration, test, dependency or prior report was modified. |
