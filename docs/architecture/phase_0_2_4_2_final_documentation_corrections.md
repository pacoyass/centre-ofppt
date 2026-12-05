# Phase 0.2.4.2 — Final Documentation Corrections

**Date:** 2026-11-02
**Status:** Documentation-only correction pass — complete.
**Baseline:** `docs/architecture/phase_0_2_3_owner_decisions.md` revision 0.2.3.1.
**Phase 1:** remains **NO-GO**.

---

## 1. Objective, scope, and constraints

Phase 0.2.4.2 corrects factual inconsistencies that remained after Phase 0.2.4 in the seven architecture documents, without reopening any owner decision, resolving any pending decision, or starting implementation.

**In scope (documentation only):**

- (A) Correct `system_architecture.md` claims that the `TEACHER` role and academic permissions are seeded or already enforced.
- (B) Mark the `publish-results` permission mapping as unresolved, preserve `A-1-d`, and correct the owner-report citation that attributed the `assessments:write` recommendation to `phase_0_1_review.md`.
- (C) Document the B-3 appeals divergence (`grading:write` in `api_contracts.md` versus `appeals:write` in the 17-permission proposal) without selecting a mapping.
- (D) Add `A-1-c` and `A-1-d` to all seven reconciliation banners.
- (E) Make the minimal correction to `phase_0_2_3_owner_decisions.md` line 480 (attribution only).
- (F) Update `task.md` last.

**Explicitly out of scope, and not performed:**

- No application code, authentication or session logic, Prisma schema, migration, database operation, test, dependency, seed, or Phase 1 work.
- No approval of the 17-permission set; no claim that permissions are seeded; no closure of `A-1-c` or `A-1-d`; no selection of an `A-1-g` representation.
- No change to `DEC-1`…`DEC-10`, the A-1 statuses, `A-1-b`, `A-1-f`, `A-1-h`, `A-1-i`, NFR-23, A-3, B-2, or the Phase 1 **NO-GO** verdict.

**Preserved verbatim:**

> **The brother must use one account with both `SUPERADMIN` and `TEACHER` capabilities, without requiring approval from another person for his own teaching work.**

The sentence remains intact at `phase_0_2_3_owner_decisions.md` lines 875 and 1157.

---

## 2. Pre-edit inspection and baseline

The following were read before any edit:

- All seven architecture documents: `software_requirements.md`, `system_architecture.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`.
- `phase_0_2_3_owner_decisions.md` (including § 4.1, § 4.5, § 4.6, § 7.4, § 8, B.2 and B.3).
- `phase_0_2_decision_closure.md` § 3.3, § 3.4 and § 3.8 (source of the `assessments:write` recommendation).
- `phase_0_1_review.md` § 3.3 line 114 (which groups `publish-results` with the `grading:write` score-changing endpoints).
- `task.md`.

Read-only code verification:

| Check | Result |
| --- | --- |
| `backend/prisma/seed.js` roles | Seeds only `SUPERADMIN`, `ADMIN`, `USER`. No `TEACHER` role and no academic permission. |
| `backend/src` modules | Only the existing `auth` module; no academic module. |
| `requirePermission(...)` production call sites | None. The middleware exists but is not wired to any route. |

Baseline captured before editing (SHA-256, size, mtime) for the seven documents, `phase_0_2_3_owner_decisions.md` and `task.md`. Git baseline was unavailable; see § 9.

---

## 3. Findings corrected

| ID | Finding | Evidence |
| --- | --- | --- |
| F-1 | `system_architecture.md` described `authorize('TEACHER')` as a “new role, seeded” and `requirePermission('grading:write')` as “added on the three score-changing endpoints”. Both statements were false: no `TEACHER` role is seeded, no academic route exists, and `requirePermission` has no production call sites. | `backend/prisma/seed.js`; `backend/src`; prior text at `system_architecture.md` lines 226–228. |
| F-2 | The 17-permission set was presented as a “corrected target” rather than a proposal. It is traceable to `phase_0_2_decision_closure.md` § 3.3/§ 3.4/§ 3.8 and `phase_0_2_3_owner_decisions.md` § 4.1, but it is **not owner-approved policy** and **is not seeded**. | `phase_0_2_decision_closure.md` lines 159, 198, 278; `phase_0_2_3_owner_decisions.md` § 4.1; seed inspection. |
| F-3 | `publish-results` → `assessments:write` was written as settled. It is an `A-1-d` recommendation only; the competing `grading:write` mapping is also unapproved. | `phase_0_2_3_owner_decisions.md` § 4.6; `api_contracts.md` matrix. |
| F-4 | Owner report line 480 attributed the `assessments:write` recommendation to `phase_0_1_review.md`. That document instead groups `publish-results` with the `grading:write` endpoints at line 114. The actual source of the recommendation is `phase_0_2_decision_closure.md` § 3.3/§ 3.4/§ 3.8 and the Phase 0.2 pack. | `phase_0_1_review.md` line 114; `phase_0_2_decision_closure.md` § 3.3/§ 3.4/§ 3.8. |
| F-5 | B-3 divergence was not documented in the reconciled documents: `api_contracts.md` gates `appeals/decide` on `grading:write`, while the 17-permission proposal includes `appeals:write`. | `phase_0_2_2_owner_decision_pack.md` B-3; `api_contracts.md` matrix. |
| F-6 | The seven reconciliation banners did not list `A-1-c` or `A-1-d`, so the two open engineering/consistency items were invisible at the top of each document. | All seven banners. |
| F-7 | `implementation_roadmap.md` item 1.7 described the 17-permission seed without stating that the set is a proposal, and the Phase 1 blocker list omitted `A-1-c` and `A-1-d`. | `implementation_roadmap.md` item 1.7 and Phase 1 readiness table. |

No finding changed an owner decision, and no finding was resolved by assumption.

---

## 4. Corrections applied, with file and line references

Line numbers are post-edit and refer to the current files.

### 4.1 `docs/architecture/system_architecture.md`

| Line | Correction |
| --- | --- |
| 6 | Banner now lists `A-1-c` (proposal, not owner-approved, not seeded) and `A-1-d` (mapping unresolved), in addition to `A-1-a`, `A-1-f` and `A-1-g`. |
| 226 | `authorize('TEACHER')` row now says “proposed new `TEACHER` role; **not seeded**”. |
| 228 | `requirePermission(...)` row now says “**Proposed, not implemented**”, notes that `publish-results` is mapped to `assessments:write` in `api_contracts.md` and that the mapping remains unresolved (`A-1-d`), and states that no academic route exists. |
| 239 | D-2′ now reads “proposed `TEACHER` role (domain permissions only; not seeded)”. |
| 250 | Permission set is explicitly a “corrected **proposal**”, not owner-approved policy, with no academic permission or `TEACHER` role seeded; gated by `A-1-c`/`A-1-h`/`A-1-i` and `A-1-d`. |
| 536 | Decision-register D-2′ row now says “proposed `TEACHER` role … not seeded”. |

### 4.2 `docs/architecture/software_requirements.md`

| Line | Correction |
| --- | --- |
| 8 | Banner adds `A-1-c` and `A-1-d` with their statuses. |
| 25 | Teacher actor row now describes the `TEACHER` role as **proposed** seed data, **not seeded**, referencing `A-1-c`/`A-1-h`. |
| 368 | O-1 default now says “Proposed `TEACHER` role (not seeded)”; the implementation remains unauthorised and blocked by `A-1-g`/`A-1-i`. |

> **Dated annotation — 2026-11-05.** *(Added after the fact; the § 4.2 row above is preserved verbatim and is **not** rewritten.)*
>
> The row above is an accurate record of the **2026-11-02** position. It is now **superseded in part only**:
>
> - **What changed:** on **2026-11-05** the owner **authorised** the **existing** `TEACHER` routing branches (`frontend/lib/roles.js`, `frontend/proxy.js`), the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. The **`A-1-i`** half of "blocked by `A-1-g`/`A-1-i`" is therefore **no longer an open blocker**.
> - **What did NOT change — the half that still stands:** **`A-1-g`**. The combined `SUPERADMIN` + `TEACHER` account must remain subject to academic permission checks, and that requirement is **not** satisfied (`S-2` remains `SECURITY FINDING — UNRESOLVED`). `A-1-g` is **not** reinterpreted here and authorises no backend change.
> - **What remains unauthorised:** the `TEACHER` role seed (item 1.7), the academic routes, and migration 1. **Authorising routing does not authorise any of them.**
> - **Acceptance and gates unchanged:** Phase 1.8 remains **`PARTIALLY VERIFIED — NOT ACCEPTED`**; Phase 1 remains **NO-GO**.
>
> This annotation is documentation only. It records an authorisation; it settles no decision, removes no blocker other than `A-1-i`, and changes no gate or status.

### 4.3 `docs/architecture/database_schema.md`

| Line | Correction |
| --- | --- |
| 5 | Banner adds `A-1-c` and `A-1-d`. |
| 664 | Seeding section now states that the `TEACHER` role and its permission set are proposals, not owner-approved policy, and that **nothing below is seeded**. |
| 666 | 17-permission list now states that it is traceable to the Phase 0.2 § 3.3 proposal and owner report § 4.1, but is **not owner-approved policy** and **no academic permission is seeded**. |

### 4.4 `docs/architecture/database_relationships.md`

| Line | Correction |
| --- | --- |
| 5 | Banner adds `A-1-c` and `A-1-d`. |
| 266 | Heading changed from “Four system roles, one new relationship set” to “Three seeded roles and one proposed role, no new identity relationships”. |
| 268 | Body now says the identity tables could carry a fourth role, alongside the **seeded** `SUPERADMIN`/`ADMIN`/`USER`; the `TEACHER` role and permissions are **proposed, not seeded** (`A-1-c`). |

### 4.5 `docs/architecture/business_rules.md`

| Line | Correction |
| --- | --- |
| 6 | Banner adds `A-1-c` and `A-1-d`. No rule text was changed. |

### 4.6 `docs/architecture/api_contracts.md`

| Line | Correction |
| --- | --- |
| 5 | Banner adds `A-1-c` and `A-1-d`. |
| 19 | Roles row now says score-changing permissions are **proposed**, that the `publish-results` and appeal-decision mappings remain unresolved (`A-1-d`, B-3), and that the `TEACHER` role and permissions are **not seeded**. |
| 38 | `/api/results*` row marks `assessments:write` as a **recommendation only, unresolved `A-1-d`**, and states the competing `grading:write` mapping is not approved either. |
| 39 | `/api/appeals*` row records the B-3 divergence: this matrix uses `grading:write`, while the 17-permission proposal uses `appeals:write`; marked unresolved. |
| 46 | `publish-results` paragraph now says the mapping is **unresolved**, identifies `assessments:write` as this document's recommendation, notes that `system_architecture.md` previously grouped it with `grading:write`, and states neither mapping is owner-approved or implemented. |
| 48 | New paragraph documents the `appeals/decide` divergence (`grading:write` vs `appeals:write`, B-3) without choosing a mapping. |
| 356 | `publish-results` endpoint authorization is marked **unresolved `A-1-d`, not implemented**; `assessments:write` is the recommendation and `grading:write` the competing mapping; neither is approved. |

### 4.7 `docs/architecture/implementation_roadmap.md`

| Line | Correction |
| --- | --- |
| 5 | Banner adds `A-1-c` and `A-1-d`. |
| 62 | Item 1.7 now states the 17-permission set is a proposal, not owner-approved policy, and no part of it is seeded; blockers include `A-1-c`/`A-1-d`/`A-1-g`/`A-1-h`. |
| 341 | Phase 1 blocker row now includes `A-1-c`/`A-1-h` (permission policy, production-safe seed/bootstrap) and `A-1-d` (`publish-results` mapping consistency). |

### 4.8 `docs/architecture/phase_0_2_3_owner_decisions.md`

| Line | Correction |
| --- | --- |
| 480 | Attribution corrected only: the `assessments:write` recommendation is now attributed to `phase_0_2_decision_closure.md` § 3.3/§ 3.4/§ 3.8 and the Phase 0.2 pack; the sentence now records that `phase_0_1_review.md` § 3.3 groups `publish-results` with the `grading:write` endpoints and therefore does not support the recommendation. No decision, status, matrix, or verdict text was changed. |

---

## 5. Files modified and files verified unchanged

### 5.1 Modified

| File | Pre-edit SHA-256 | Post-edit SHA-256 | Size change |
| --- | --- | --- | --- |
| `system_architecture.md` | `6AA54F14C027994A4D9145F4EC5906522B7107C9EB05D91C6201DE28CE19DEE1` | `8880C8206EBAAA3EED934BBF910397E625996487797618F0F80B75E7912239A8` | 40 169 → 41 162 bytes |
| `software_requirements.md` | `3CA0225932A7969B0546ACC0871B7FA5CD05CDB19084471466685DF7D49DD532` | `1E2763A8648D4A1F08220387F781C7D082586D5ABEEFCBF89677351BF433AA77` | 33 167 → 33 584 bytes |
| `database_schema.md` | `2247391D8D75461A89AB441710E025A98C6CD38D9956C0B2CC8DC09E1DDBFDBE` | `3186DA89C2006FF6F49E88D817EA0B2B0D03D43E0961CE3D155E73B1C8AC34A9` | 41 559 → 42 295 bytes |
| `database_relationships.md` | `D20D16CCC21EAADE2E71892C78C0AE84B79BDB17D5B510AC23A97E1D425909BD` | `88F782EA8E4175220C5EC922FA3467C1BD44BCD83A9804E86A722052C90EA846` | 15 389 → 15 914 bytes |
| `business_rules.md` | `D45CD0A26B6D2F80F07DDC9FFCC8D724BC0A4FB6B5203EA01E533684A0F68750` | `664DA4034A3C9F24B3F7C04508360947962CAD545C65AD48AFCF6DE044893CAC` | 41 169 → 41 576 bytes |
| `api_contracts.md` | `EF321DA7A59FEC6A2E3523D7512EEBBE81675F65C346892B4EC9D8FC27EE4B8F` | `D423F0BFA1FE0793BA413DA68815ED1B2E64E319803C2A9807BD544B5E5881E9` | 30 963 → 32 187 bytes |
| `implementation_roadmap.md` | `1C805ED3D77BD91646A3B73616C3EC7D4827D072730D5002CB4CEE4C90081493` | `8A49738A26E4EAED9C4AFBDB6819F0AB4756A288D9121539889B80D296F10771` | 26 651 → 27 195 bytes |
| `phase_0_2_3_owner_decisions.md` | `FB6E769720B3564D32B284E6F26E6B3AD77DC3C8D48564BF20351376D897FC90` | `78FD53A8812E45577DF2F65B14A829DFB57E46CE16D0D83CCB1684F5AF63A51C` | 111 866 → 112 054 bytes |
| `task.md` | `65CD61282E8D4A385000907C9830F29F400848978053824FD908DDBE83F12A8B` | Updated **last**; see the completion report. | — |
| `phase_0_2_4_2_final_documentation_corrections.md` | — | New file (this report). | — |

### 5.2 Verified unchanged

- `docs/architecture/phase_0_1_review.md`
- `docs/architecture/phase_0_2_decision_closure.md`
- `docs/architecture/phase_0_2_2_owner_decision_pack.md`
- All application source, `backend/prisma/schema.prisma`, all migrations, tests, dependencies, seeds and database state.

A recursive scan of non-Markdown files modified in the preceding three hours (excluding `node_modules`, `.next` and `.git`) returned no entries.

---

## 6. DEC-1…DEC-10 preservation checklist

| Decision | Status preserved | What the documents still say |
| --- | --- | --- |
| `DEC-1` | Approved | No `ownerTeacherId`, no `StudentProfile.classId`; `Enrollment` is the membership relation. |
| `DEC-2` | Approved | `studentNumberNormalized` is unique deployment-wide when present; raw `studentNumber` is for display. |
| `DEC-3` | Approved | One teacher, personal deployment; no institution, `Organization`, tenant, second teacher or membership table. |
| `DEC-4` | **Pending** | No CIN / Code Massar / CNE assumption; no national-identifier column until answered. |
| `DEC-5` | Clarification | There is no second approver; `B-2` remains a separate engineering defect, not an A-1 approval. |
| `DEC-6` | **Partial** | Persistent login across browser restarts is required; `T1`–`T5`, refresh-cookie persistence and `T2` are **not approved**. |
| `DEC-7` | Approved | Bounded A-2 configuration changes using existing effective defaults only. |
| `DEC-8` | Approved | F-4 fix is an isolated remediation stream; approval is not execution. |
| `DEC-9` | Approved | Access-token persistence within its security constraints; it does **not** by itself implement persistent login. |
| `DEC-10` | Approved | No silent email merge; a disagreeing email match is a manual conflict; import remains Phase 2. |

No decision status was changed by this pass.

---

## 7. A-1 status table

| ID | Status | Owner action needed? | Change in 0.2.4.2 |
| --- | --- | --- | --- |
| `A-1-a` | UNDECIDED / NEEDS DESIGN | Yes | None — remains open. |
| `A-1-b` | DEFERRED / NOT APPLICABLE | No | None — remains deferred. |
| `A-1-c` | **NEEDS WORK (ENGINEERING)** | Yes (authorise seed/policy) | Now explicit in every banner and in the roadmap; 17-permission set marked proposal-only, not seeded. |
| `A-1-d` | **NEEDS WORK (CONSISTENCY)** | Yes (confirm mapping) | Now explicit in every banner; `publish-results` mapping marked unresolved, not decided. |
| `A-1-e` | SATISFIED | No | None — no teacher-scoped audit endpoint is required. |
| `A-1-f` | UNDECIDED (DOC/TEST CONTRADICTION) | Yes | None — webhook residual/AC-31 remains open. |
| `A-1-g` | **UNDECIDED / BLOCKING** | Yes | None — no technical representation selected; one-account requirement preserved. |
| `A-1-h` | NEEDS WORK (OPS/ENGINEERING) | Yes | None — production-safe seed/bootstrap remains open. |
| `A-1-i` | NEEDS WORK (PREREQUISITE) | Yes | None — `/teacher/security` remains required. |

---

## 8. Remaining open issues

These are preserved deliberately; none was resolved or silently decided by this pass.

1. **`A-1-d` — `publish-results` mapping.** `assessments:write` is the recommendation in `api_contracts.md` and `phase_0_2_decision_closure.md`; `grading:write` is the competing mapping used by the Phase 0.1 design. Neither is owner-approved and no route exists.
2. **B-3 — appeals divergence.** `api_contracts.md` gates `appeals/decide` on `grading:write`; the 17-permission proposal includes `appeals:write`. The divergence is now documented in `api_contracts.md` lines 39 and 48, but no mapping is selected.
3. **`A-1-c` — permission policy and seed.** The 17-permission set (15 academic + 2 account) is a proposal traceable to Phase 0.2 § 3.3 and owner report § 4.1. It is **not owner-approved policy** and **not seeded**.
4. **`A-1-g` / one-account representation.** The requirement that the brother use one account with both `SUPERADMIN` and `TEACHER` capabilities is unchanged and unsatisfied by the single-valued `User.roleId`. No multi-role or composite-role option is approved.
5. **`A-1-a`, `A-1-f`, `A-1-h`, `A-1-i`.** Remain undecided or need engineering work as listed in § 7.
6. **`DEC-4`.** Pending; no national identifier is assumed.
7. **`DEC-6` remainder.** `T1`–`T5`, refresh-cookie persistence and `T2` remain unapproved; NFR-23 remains unverified at 12 h.
8. **B-2.** The `ADMIN` self-assignment path remains unfixed; it is a code defect, not an A-1 decision.
9. **A-3.** The classroom-NAT limiter risk remains unmeasured; no limiter change is authorised.
10. **Owner report line 479 (historical statement).** It still describes the pre-0.2.4 `api_contracts.md` matrix as grouping `/api/results*` with `grading:write`. It was intentionally not rewritten because task (E) authorised only the line 480 attribution correction. The current `api_contracts.md` matrix uses the `assessments:write` recommendation with the mapping marked unresolved.
11. **Git/byte-level provenance.** Unavailable in this workspace; see § 9.

---

## 9. Scope verification and Git limitation

### 9.1 Scope verification

| Check | Result |
| --- | --- |
| Only documentation changed | Yes — seven architecture documents, `phase_0_2_3_owner_decisions.md` (line 480 only), this report, and `task.md`. |
| Application code / auth / session logic changed | No. |
| Prisma schema / migrations / database changed | No. |
| Tests / dependencies / seeds changed | No. |
| Phase 1 work started | No. |
| 17-permission set approved or claimed seeded | No — explicitly marked proposal-only and not seeded. |
| `A-1-c` / `A-1-d` closed | No — both remain open and are now listed in every banner. |
| `A-1-g` representation selected | No. |
| One-account requirement preserved verbatim | Yes — owner report lines 875 and 1157. |
| `DEC-1`…`DEC-10` preserved | Yes — see § 6. |
| Phase 1 **NO-GO** preserved | Yes — recorded in every document and in `task.md`. |

### 9.2 Git limitation

`git rev-parse --is-inside-work-tree` fails with `fatal: not a git repository` (exit 128). There is no root `.git` directory. A `frontend/.git` directory exists, but it tracks only the frontend subtree and cannot provide a diff or baseline for the root `docs/architecture/` files or `task.md`.

Verification is therefore filesystem-level: SHA-256 hashes, byte sizes and modification times captured before and after the edits (§ 5), plus read-only re-reads of every corrected section. No commit, diff, or clean-working-tree proof can be produced from this workspace.

---

## 10. Verdict

**PASS WITH OPEN ITEMS**

The documentation corrections requested in Phase 0.2.4.2 were applied completely and are internally consistent. The open items in § 8 are preserved owner decisions, pending decisions, engineering prerequisites and one historical owner-report statement — not failures of this correction pass. Phase 1 remains **NO-GO**.
