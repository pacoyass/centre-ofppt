# Academic Permission Policy — MVP Proposal (A-1-c / A-1-d / B-3)

**Document status:** `APPROVED` by the owner on 2026-11-02 and **APPLIED** in `backend/prisma/role-catalogue.js` + `npm run seed:roles`. § 12 records the implementation. The proposal text below is preserved as the approved record; it is not rewritten.
**Date:** 2026-11-02
**Scope:** the academic permission model for the `TEACHER` capability of a single-teacher personal application.
**Not in scope:** academic models, routes, migrations, Phase 1 implementation, role-management safeguards (B-2), student identifier policy (`DEC-4` — **closed 2026-11-02** in `phase_0_2_3_owner_decisions.md` § 10; it defines no permission), session policy (DEC-6), NFR-23, A-3.

> This document **proposes**. It does not approve anything, and it does not change the
> database, the seed, the middleware, the role assignments or any route. Section 10 lists
> the exact decisions the owner must make; § 11 confirms what was *not* touched.

---

## 1. Sources read

| Source | Used for |
| --- | --- |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | A-1 status table (§ 4.5, § 4.6), approved decisions DEC-1…DEC-10, one-account requirement |
| `docs/architecture/phase_0_2_2_owner_decision_pack.md` | B-3 definition, B-2/B-4 context, A-1 sub-question list |
| `docs/architecture/phase_0_2_decision_closure.md` | original per-permission descriptions (§ 3.3) and endpoint→permission table (§ 3.4/§ 3.8) |
| `docs/architecture/system_architecture.md` | proposed `TEACHER` set (§ 5.1, line 250), `requirePermission` row (line 228) |
| `docs/architecture/api_contracts.md` | § 1.1 authorization matrix, endpoint contracts (§ 2–§ 9) |
| `docs/architecture/database_schema.md` | permission/catalogue model, line 666 set |
| `docs/architecture/database_relationships.md` | no academic FK into identity tables; `User ↔ UserRole` many-to-many |
| `docs/architecture/business_rules.md` | § 6.8 manuals/appeal adjustments (BR-6.10, BR-6.12), § 8 appeals (BR-8.1…BR-8.17) |
| `docs/architecture/implementation_roadmap.md` | item 1.7 (role seeding), Phase 1 blocker row |
| `docs/architecture/phase_0_2_4_2_final_documentation_corrections.md` | F-3/F-5: no mapping is approved; the 17-permission set is not approved |
| `task.md` | phase history, one-account requirement, A-1-g/A-1-h/A-1-i as implemented |
| `backend/prisma/role-catalogue.js` | **the live catalogue** (single source of truth for the seed) |
| `backend/prisma/seed-roles.js`, `backend/scripts/assign-role.js` | production-safe seed / role assignment (A-1-h) |
| `backend/src/core/security/roles.js`, `backend/src/core/middlewares/auth.middleware.js` | role context, `authorize`, `requirePermission` |
| `backend/prisma/schema.prisma` | 24 models, **no** academic model |
| `backend/src/__tests__/middleware.test.js`, `multi-role-db.test.js` | the only `requirePermission` call sites |
| Owner dev database (read-only) | `TEACHER=0` grants, `SUPERADMIN=22`, `ADMIN=13`, `USER=6`, 22 permissions |

**Status vocabulary used below**

| Label | Meaning |
| --- | --- |
| `PROPOSED` | My recommendation. Not approved, not implemented. |
| `OWNER APPROVAL REQUIRED` | Must be signed by the owner before it can be implemented. |
| `ALREADY APPROVED` | Recorded as approved in `phase_0_2_3_owner_decisions.md` / `task.md`. Constraint on the design, never a permission grant. |
| `DEFERRED` | Deliberately excluded from the MVP; revisit at the named phase. |

---

## 2. Verified current state (not assumptions)

| Fact | Evidence |
| --- | --- |
| The permission catalogue contains **22 platform/account permissions** and **no academic permission** | `prisma/role-catalogue.js` `PERMISSIONS`; dev DB `permissions = 22` |
| The `TEACHER` role **exists** (`isSystem: true`) and holds **zero** permissions | `ROLE_PERMISSIONS.TEACHER = []`; dev DB `TEACHER = 0` grants |
| `ADMIN` holds 13, `USER` 6, `SUPERADMIN` 22 grants | dev DB (read-only query) |
| The production-safe seed is create-only and additive | `prisma/role-catalogue.js` `seedRoleCatalogue`; `prisma/seed-roles.js` |
| `requirePermission` exists but has **no production call site** — only its definition and tests | `grep` over `backend/src`: `middleware.test.js`, `multi-role-db.test.js` |
| `requirePermission` **bypasses** the check for `ADMIN` and `SUPERADMIN` | `auth.middleware.js:144-158` |
| `authorize(...)` is a strict role allowlist over the full assigned role set (A-1-g) | `auth.middleware.js:160-176`, `security/roles.js` |
| No academic model, route, service or UI exists | `schema.prisma` has 24 models, none academic; `api_contracts.md` endpoints are contracts only |
| The 17-permission `TEACHER` set is a **proposal**, not approved policy and not seeded | `phase_0_2_4_2` F-3/F-5; `implementation_roadmap.md` item 1.7 |
| Publishing changes **visibility**, not a score | `api_contracts.md` line 46; `business_rules.md` § 4.2 (publish validation), BR-8.16 |

`ALREADY APPROVED` constraints that shape this proposal (no permission is approved by them):

- **DEC-3** — one teacher, personal application, no institution, no tenant, no second teacher. `ALREADY APPROVED`
- **DEC-5** — no second approver; no role-grant/onboarding workflow; A-1-b deferred/not applicable. `ALREADY APPROVED`
- **DEC-1** — no `ownerTeacherId`; ownership flows through `ClassGroup.teacherId` / `Assessment.teacherId`. `ALREADY APPROVED`
- **A-1-g** — one account may hold `SUPERADMIN` **and** `TEACHER`; permissions are the union of assignments. `ALREADY APPROVED` (implementation recorded in `task.md`)
- **A-1-h** — `npm run seed:roles` is the only mechanism that may add catalogue rows. `ALREADY APPROVED` (implementation)
- **A-1-i** — `/teacher` and `/teacher/security` exist; academic routes still do not. `ALREADY APPROVED` (implementation)

---

## 3. Why the 17-permission set is not adopted unchanged

The Phase 0.2 proposal (`15 academic + 2 account`) is a reasonable base, but three of its
rows grant no authority that any endpoint needs, and one row is a Phase 3 feature:

| Row in the 17-set | Problem |
| --- | --- |
| `dashboard:read` | `/api/dashboard/teacher` returns only aggregates of data the teacher may already read (own classes, own assessments, own pending appeals). A dedicated key adds no authority and no isolation; `authorize('TEACHER')` + ownership already gate it. |
| `profile:read`, `profile:write` | The keys already exist and are held by `ADMIN`/`USER`. `/api/users/profile` is `authenticate`-only — **no route enforces `profile:*` at all**. Granting them to `TEACHER` changes no behaviour and blurs the academic/platform split. |
| `imports:read`, `imports:write` | Student import is a **Phase 3** feature (`implementation_roadmap.md`); no MVP operation needs it. Seeding keys for an unbuilt feature is exactly the "hypothetical permission" the brief forbids. |

Result: **12 academic permissions** for the MVP, with the three exclusions handled
explicitly in § 8 instead of being silently dropped.

---

## 4. Proposed minimal permission catalogue — `PROPOSED` / `OWNER APPROVAL REQUIRED`

Naming follows the existing catalogue convention `resource:action`
(`backend/prisma/role-catalogue.js`). Every academic route is additionally gated by
`authorize('TEACHER')` plus an ownership guard; a permission never replaces ownership.

### 4.1 Classes

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `classes:read` | List and open **own** classes, including archived ones; read class code/name/status and roster count | Read another teacher's class; read platform users, roles, invitations, audit logs, settings | `GET /api/classes`, `GET /api/classes/:classId` | **Required** |
| `classes:write` | Create/rename/update own class; archive and restore own class | `DELETE` a class (not offered, BR-1.8); modify another teacher's class; write to a class while `ARCHIVED` beyond what BR-1.6 allows | `POST /api/classes`, `PATCH /api/classes/:classId`, `POST /api/classes/:classId/archive`, `POST /api/classes/:classId/restore` | **Required** |

### 4.2 Students

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `students:read` | Read students of **own** classes: name, e-mail, student number, enrollment status, per-student attempt/average summary | Read students outside own classes; read platform user records (`users:read`); read credentials, passkeys, MFA or sessions of a student | `GET /api/classes/:classId/students`, student detail inside own class | **Required** |
| `students:write` | Create a single student account for own class (which also creates the profile and its generated student number, atomically); correct name/e-mail/notes of own student | Change a role or role assignment (`roles:*`); deactivate/delete a user account (`users:delete`); read a temporary password after creation; create `ADMIN`/`SUPERADMIN`/`TEACHER` accounts (BR-3.18 keeps privileged e-mails out of import and creation); **set or change `studentNumber`** (`DEC-4`: backend-generated, stable, never client-supplied) | `POST /api/students`, student academic-profile update inside own class | **Required** |

### 4.3 Classes and enrollments

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `enrollments:read` | Read enrollment history/status (`ACTIVE`, `WITHDRAWN`, `COMPLETED`) of own classes; read `enrolledAt`/`endedAt` | Read enrollment of another teacher's class | `GET /api/classes/:classId/students` (enrollment fields), enrollment history of own class | **Required** |
| `enrollments:write` | Enroll a student profile into own class; withdraw, complete or reinstate an enrollment; record a reason | Enroll into a foreign class; delete an enrollment row (BR-2.4 preserves records); write on an archived class (BR-1.6) | `POST /api/classes/:classId/enrollments`, `PATCH /api/enrollments/:enrollmentId` | **Required** |

### 4.4 Assessments and exams

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `assessments:read` | Read own assessments, draft and published versions, questions, grading configs, assigned classes, submission lists | Read another teacher's assessment or an unpublished version's contents | `GET /api/assessments*`, `GET /api/assessments/:assessmentId/submissions` | **Required** |
| `assessments:write` | Create/update/delete **draft** questions, reorder them, assign/remove classes, publish a version, close, archive, and **publish results** (see § 6) | Edit a published version (`409 ASSESSMENT_NOT_EDITABLE`); publish an invalid version (`400 PUBLISH_VALIDATION_FAILED`); publish another teacher's assessment; publish results of a version whose visibility is not `MANUAL` | `POST/PATCH/DELETE /api/assessments/:assessmentId/draft/**`, `POST …/publish`, `POST …/close`, `POST …/archive`, `POST …/versions/:versionId/publish-results` | **Required** |

### 4.5 Grading and marks

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `grading:read` | Read per-answer grades, breakdown, attempt status, result revisions and `GradeHistory` of **own** assessments; read a teacher-side result view | Read grades of another teacher's assessment; read a student's unpublished score from the student surface | `GET /api/assessments/:assessmentId/submissions`, `GET /api/assessments/:assessmentId/attempts/:attemptId`, `GET /api/attempts/:attemptId/result` | **Required** |
| `grading:write` | Override one answer's awarded points with a reason; void an attempt; finalize an overdue attempt | Write a score without a `GradeHistory` row (BR-6.12); exceed the answer's max points; total-override an attempt directly (BR-6.10); change anything outside the row lock transaction | `PATCH /api/attempts/:attemptId/answers/:answerId/grade`, `POST /api/attempts/:attemptId/void`, `POST /api/attempts/:attemptId/finalize` | **Required** |

### 4.6 Results and publication

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| *(no separate key)* | Publish results of an owned, graded version → covered by `assessments:write` (§ 6) | Publish without grading every attempt (`PUBLISH_VALIDATION_FAILED`); un-publish a published result (not offered) | `POST /api/assessments/:assessmentId/versions/:versionId/publish-results` | **Required** (mapping decision A-1-d) |

### 4.7 Appeals and decisions

| Key | Teacher can | Teacher cannot | Routes | MVP |
| --- | --- | --- | --- | --- |
| `appeals:read` | List appeals for own assessments; read an appeal, its disputed answer, grade breakdown, message thread (including `INTERNAL`) and allowed actions | Read appeals of another teacher's assessment; see a student's `INTERNAL` thread from the student surface | `GET /api/appeals`, `GET /api/appeals/:appealId` | **Required** |
| `appeals:write` | Move `SUBMITTED → UNDER_REVIEW → ACCEPTED/REJECTED` (or reject directly), write a `decisionMessage`, post `STUDENT_VISIBLE`/`INTERNAL` messages, accept with `adjustments` (see § 7) | Decide an appeal outside the state machine (`409 APPEAL_NOT_DECIDABLE`); edit a decision message after submission (BR-8.16); delete an appeal; decide an appeal of a foreign assessment | `PATCH /api/appeals/:appealId`, `POST /api/appeals/:appealId/messages` | **Required** |

### 4.8 Account surface (no academic permission)

| Surface | Gate | Rationale |
| --- | --- | --- |
| `GET/PATCH /api/users/profile`, passkeys, sessions, MFA, `/api/auth/*` | `authenticate` only (existing) | These are account-self-service endpoints; they are not academic operations and no route enforces `profile:*`. The teacher capability must not be a prerequisite for managing one's own credentials. |

---

## 5. Permission-to-operation matrix

| Operation | Permission | `authorize` | Ownership |
| --- | --- | --- | --- |
| List/open own classes | `classes:read` | `TEACHER` | `ClassGroup.teacherId = req.user.userId` |
| Create/update/archive/restore own class | `classes:write` | `TEACHER` | same |
| Read own roster | `students:read` | `TEACHER` | class ownership |
| Create student / update own student's academic data | `students:write` | `TEACHER` | class ownership |
| Read enrollment history | `enrollments:read` | `TEACHER` | class ownership |
| Enroll / withdraw / complete / reinstate | `enrollments:write` | `TEACHER` | class ownership |
| Author/edit/publish assessment version, close, archive | `assessments:write` | `TEACHER` | `Assessment.teacherId` |
| Read assessment, versions, submission list | `assessments:read` | `TEACHER` | `Assessment.teacherId` |
| Read marks / breakdown / ledger | `grading:read` | `TEACHER` | `Assessment.teacherId` |
| Override answer grade, void, finalize attempt | `grading:write` | `TEACHER` | `Assessment.teacherId` |
| **Publish results** | **`assessments:write`** (A-1-d) | `TEACHER` | `Assessment.teacherId` |
| Read appeals and threads | `appeals:read` | `TEACHER` | `Assessment.teacherId` |
| **Decide / message an appeal** | **`appeals:write`** (B-3) | `TEACHER` | `Assessment.teacherId` |
| Read teacher dashboard aggregates | *(no permission)* | `TEACHER` | query scoped to own rows |
| Students: own attempts/results/appeals | — (student surface) | `USER` | attempt/result ownership |
| Platform admin surfaces | — | `ADMIN`/`SUPERADMIN` | unchanged |

Explicitly **not** granted to `TEACHER` (NFR-21): `users:*`, `roles:*`, `permissions:*`,
`audit-logs:read`, `invitations:*`, `security:*`, `webhooks:*`, `settings:*`.

---

## 6. A-1-d — `publish-results` mapping

**Recommendation: `assessments:write`. `PROPOSED` → `OWNER APPROVAL REQUIRED`.**

Reasons:

1. **It is a lifecycle action on the assessment version, not a marks action.** The
   endpoint lives under `/api/assessments/:assessmentId/versions/:versionId/…`, flips
   `resultsVisibility`/`publishedAt`, and runs publish preconditions
   (`PUBLISH_VALIDATION_FAILED`). It never writes `AnswerGrade` or a score.
2. **The business rules already separate the two concepts.** BR-8.16 distinguishes the
   score (kept in `GradeHistory`) from its visibility; `api_contracts.md` line 46 states
   publication "changes visibility, not score". A permission that authorises score entry
   should not be the gate for making a score visible.
3. **It keeps a future read-only/assistant-teacher role expressible.** A role allowed to
   structure and publish assessments but not to alter marks is coherent; with
   `grading:write` that role would be impossible.
4. **It matches the earlier documented recommendation** (`phase_0_2_decision_closure.md`
   § 3.3/§ 3.4/§ 3.8, `api_contracts.md` line 46). This is a recommendation being
   re-affirmed, **not** a historical approval being inherited: `phase_0_2_4_2` F-3 records
   that no publish mapping is approved.

**Why `grading:write` is less appropriate:** it would make "reveal the results" a
score-changing privilege, force every publisher to hold write access to marks, and
re-introduce the very conflation A-1-d exists to remove. `phase_0_1_review.md` line 114
groups `publish-results` with the grade-mutating endpoints; that grouping is the origin of
the competing mapping and is the reason the item stayed open.

**Residual risk accepted:** a teacher with `assessments:write` but not `grading:write`
could publish a version they may not grade. In the MVP the single account holds both, and
the endpoint still validates that grading is complete, so no partial score is exposed.

---

## 7. B-3 — `appeals/decide` mapping

**Recommendation: `appeals:write` for `PATCH /api/appeals/:appealId`.
`PROPOSED` → `OWNER APPROVAL REQUIRED`.**

Reasons:

1. **Deciding an appeal is a workflow decision, not a grade entry.** The operation sets
   `status`, requires a `decisionMessage` (BR-8.10), enforces the state machine
   (BR-8.9) and is audited as a decision. Those semantics belong to `appeals:*`.
2. **The score change is a mandatory consequence of the decision, not a separate act.**
   BR-8.12 requires exactly one `GradeHistory` row per adjustment with
   `source = APPEAL_ACCEPTED`, recomputed inside the attempt-row lock. Routing the
   decision through `grading:write` would authorise the *cause* by the *effect*: a user
   could not decide an appeal without holding mark-editing rights, and mark-editing rights
   would silently confer appeal authority.
3. **The distinction stays real, not cosmetic.** Entering/changing a mark
   (`grading:write`) requires an explicit `reason` and writes a `MANUAL_OVERRIDE` ledger
   row on a **non-appealed** answer; deciding an appeal requires a `decisionMessage`, a
   legal transition, and writes an `APPEAL_ACCEPTED` row linked to the appeal. The two
   permissions gate different endpoints, different validation and different ledger
   sources.
4. **The competing mapping is a matrix typo, not a policy.** `api_contracts.md` § 1.1
   line 39 gates `/api/appeals*` teacher "decide" on `grading:write` while its own § 8
   endpoint (`PATCH /api/appeals/:appealId`) documents appeal semantics and the
   17-permission proposal names `appeals:write`. `phase_0_2_4_2` F-5 records the
   divergence without choosing; this document chooses and states why.

**Rejected variant — conditional double gate.** Requiring `appeals:write` **and**
`grading:write` when `adjustments` is non-empty was considered and rejected for the MVP:
it would make an appeal decision impossible for a role that may decide but not grade,
which contradicts BR-8.11 (accept-without-adjustment is a normal outcome) and adds a
second failure mode for a single-teacher application. If a read-only appeal moderator
role is ever introduced, revisit this with the conditional gate; that is `DEFERRED`.

**Relationship to A-1-d (explicitly separated).** A-1-d concerns **result publication**
(`publish-results` → `assessments:write`). B-3 concerns **appeal decisions**
(`appeals/decide` → `appeals:write`). An accepted appeal changes a score on an
**already published** result and does not re-publish it; a publication decision never
decides an appeal. Neither decision subsumes the other, and this document does not
attribute appeal handling to A-1-d.

---

## 8. Deferred permissions and features — `DEFERRED`

| Item | Why deferred | Revisit at |
| --- | --- | --- |
| `imports:read`, `imports:write` | Student import (PDF/staging batch) is Phase 3; no MVP operation needs it. Add both keys in the same create-only seed run that ships import. | Phase 3 (import) |
| `dashboard:read` | The dashboard endpoint returns aggregates of data the teacher may already read; `authorize('TEACHER')` + ownership is sufficient. Creating the key would seed a permission no route enforces — the current `requirePermission`-with-no-call-site defect in a new form. | Revisit only if a role must see classes but not the dashboard |
| `profile:read`, `profile:write` on `TEACHER` | Keys already exist (`ADMIN`/`USER`); `/api/users/profile` is `authenticate`-only and enforces neither. Granting them to `TEACHER` is a no-op that blurs the platform/academic split. `DECISION D-4` in § 10 asks the owner to confirm this exclusion. | If profile routes ever gain `requirePermission` |
| `results:read` (teacher) | Teacher result views are covered by `grading:read`; students use `USER` + ownership. | — |
| `students:delete`, class deletion | Not offered by the contract (BR-1.8; withdrawal preserves records, BR-2.4). | Not planned |
| Appeal-moderation role with a conditional `grading:write` gate | Requires more than one academic actor; DEC-3 forbids additional teachers. | Post-MVP |
| Notifications, exports, analytics permissions | No corresponding MVP route. | Phase 5+ |
| Boot-time assertion that `TEACHER` exists with its grants | Roadmap item 1.7 mentions it; it is a separate engineering item (A-1-h follow-up), not a permission decision. | Phase 1 hardening |

---

## 9. Documentation ↔ implementation conflicts found

| ID | Conflict | Where | Effect |
| --- | --- | --- | --- |
| C-1 | `A-1-c`'s evidence says `system_architecture.md` "still lists the `TEACHER` permissions without `enrollments:*`" | `phase_0_2_3_owner_decisions.md` § 4.5 vs `system_architecture.md` line 250 (which now **does** include `enrollments:read/write`) | The A-1-c evidence text is stale after the 0.2.4.2 corrections. The underlying consistency issue is real and is resolved by this proposal, not by the old note. |
| C-2 | `/api/appeals*` teacher decide gated on `grading:write` in the matrix, `appeals:write` in the proposed set | `api_contracts.md` § 1.1 line 39, § 1.2 line 48 | B-3; § 7 selects `appeals:write` and requires a documentation correction when approved. |
| C-3 | `/api/results*` publish gated on `assessments:write` (matrix) vs `grading:write` (Phase 0.1 grouping) | `api_contracts.md` line 38, `phase_0_1_review.md` line 114 | A-1-d; § 6 selects `assessments:write`. |
| C-4 | **Permission enforcement does not exist today.** `requirePermission` has zero production call sites, and it bypasses `ADMIN`/`SUPERADMIN` | `auth.middleware.js:144-158`; grep across `backend/src` | Important for the owner's account: it holds `SUPERADMIN`, so **any** `requirePermission` on an academic route would be bypassed for it. The effective gate for the owner is `authorize('TEACHER')` + ownership. This proposal defines the policy properly anyway (as required), but the owner should know the permission layer will not be what constrains his own account. Narrowing the bypass is an **auth-policy change and is not proposed here**. |
| C-5 | The `TEACHER` catalogue description says academic permissions are "pending (A-1-c/A-1-d)" | `prisma/role-catalogue.js` `ROLES` | Must be updated in the same seed change that adopts this policy (create-only seed never updates an existing description, so this is a code edit, not a data migration). |
| C-6 | Counts are stated both as "17 permissions" and "15 academic + 2 account" | `database_schema.md` line 666, `system_architecture.md` line 250 | Consistent arithmetic, inconsistent labelling. This proposal replaces both with an explicit 12-row table. |
| C-7 | No academic model or route exists, so today `TEACHER` holds a role with no enforced authority beyond `/teacher` pages | `schema.prisma` (24 models, none academic); `api_contracts.md` contracts only | Confirms the permission set is forward-looking; seeding it changes **no** runtime behaviour until Phase 1 routes exist. |

---

## 10. Decisions the owner must approve

**All nine decisions below were approved by the owner on 2026-11-02 and applied** (see § 12). The table is preserved as the approved record; the `OWNER APPROVAL REQUIRED` label marks what needed approval at the time.

| ID | Decision | Recommendation |
| --- | --- | --- |
| **D-1** | Approve the 12 academic permissions in § 4 as the complete MVP `TEACHER` set (`classes:*`, `students:*`, `enrollments:*`, `assessments:*`, `grading:*`, `appeals:*`). This resolves `A-1-c`. | Approve. |
| **D-2** | Approve `publish-results` → `assessments:write` (§ 6). This resolves `A-1-d`. | Approve. |
| **D-3** | Approve appeal decision → `appeals:write` (§ 7), with no conditional `grading:write` gate in the MVP. This resolves B-3. | Approve. |
| **D-4** | Confirm `TEACHER` receives **no** `profile:*` grant (account self-service stays `authenticate`-only). | Exclude. |
| **D-5** | Confirm **no** `dashboard:read` permission; `/api/dashboard/teacher` is gated by `authorize('TEACHER')` + ownership. | Exclude. |
| **D-6** | Confirm `imports:read`/`imports:write` are **deferred to Phase 3** and added only with the import feature. | Defer. |
| **D-7** | Authorise the seed change (`prisma/role-catalogue.js` + one `npm run seed:roles` run) as the first Phase 1 step, after D-1…D-3. | Authorise when Phase 1 is a GO. |
| **D-8** | Confirm `TEACHER` never receives `users:*`, `roles:*`, `permissions:*`, `audit-logs:read`, `invitations:*`, `security:*`, `webhooks:*`, `settings:*` (NFR-21), and that `ADMIN` gains no academic permission. | Confirm. |
| **D-9** (optional) | Acknowledge that, because the owner's account holds `SUPERADMIN`, `requirePermission` will be bypassed for it (C-4). No change to the bypass is proposed. | Acknowledge. |

If D-1…D-8 are approved, the seed delta is exactly:

- `permissions`: **+12** new rows (22 → 34), all `resource:action`, academic resources only.
- `role_permissions`: **+12** rows for `TEACHER` (0 → 12).
- `SUPERADMIN`: receives the same 12 through its existing `ALL` rule on the next seed run (22 → 34) — expected platform behaviour, not an academic grant to `ADMIN`.
- `ADMIN` (13), `USER` (6), every `user_role_assignments` row, every account, credential and session: **unchanged**.
- No migration, no schema change: `Permission` and `RolePermission` already exist.

---

## 11. Implementation boundary — what this task did not do

Confirmed for this task:

- No application code changed (backend, frontend, middleware, guards).
- No permission grant created, changed or removed; `TEACHER` still holds **0** permissions.
- No seed executed; no migration created or run; schema unchanged (24 models, no academic model).
- No role assignment created or changed; no account granted `TEACHER`.
- B-2, DEC-4, DEC-6, NFR-23 and A-3 untouched.
- A-1-g, A-1-h and A-1-i implementation untouched.
- Phase 1 academic-domain work not started.

At the proposal stage only this document was created, plus the phase entry in `task.md`. The subsequent approval and implementation are recorded in § 12.

---

## 12. Implementation record (2026-11-02, after owner approval)

**Approval.** The owner approved decisions D-1…D-9. This section records what was applied; it does not retroactively approve anything earlier.

### 12.1 Applied permission catalogue

The single catalogue (`backend/prisma/role-catalogue.js`) now defines **34 permissions**: the 22 pre-existing platform/account permissions plus exactly the 12 approved academic keys — `classes:read`, `classes:write`, `students:read`, `students:write`, `enrollments:read`, `enrollments:write`, `assessments:read`, `assessments:write`, `grading:read`, `grading:write`, `appeals:read`, `appeals:write`. `dashboard:read`, `imports:read/write`, `results:read` and `profile:*` on `TEACHER` remain excluded or deferred exactly as proposed.

### 12.2 Applied grants

| Role | Grants | Note |
| --- | --- | --- |
| `TEACHER` | **12** | the academic set only; zero platform permissions |
| `SUPERADMIN` | **34** | its existing `ALL` rule picks up the 12 new keys |
| `ADMIN` | **13** | unchanged; no academic permission |
| `USER` | **6** | unchanged |

No user-role assignment, account, credential or session was created or modified. The seed remains create-only, idempotent and production-safe; the only update it performs is the whitelisted `TEACHER` description refresh. No migration or schema change was needed (`Permission` and `RolePermission` already existed).

### 12.3 Applied mappings

`ACADEMIC_OPERATION_PERMISSIONS` in the catalogue records the approved route→permission policy so future academic routes cannot drift from it:

| Operation | Permission | Decision |
| --- | --- | --- |
| `publishResults` | `assessments:write` | A-1-d — lifecycle/visibility, not a mark edit |
| `decideAppeal` | `appeals:write` | B-3 — appeal workflow; **no** conditional `grading:write` gate |
| `overrideGrade` | `grading:write` | mark entry stays separate |

### 12.4 Verification

`backend/src/__tests__/a1c-academic-permissions.test.js` (13 tests) proves the 12 keys exist once, no extra academic key was introduced, `TEACHER` holds the 12 and no platform key, `ADMIN`/`USER` grants are unchanged, `SUPERADMIN` keeps `ALL`, re-running the seed is idempotent, users and assignments are untouched, the `TEACHER` description refresh is narrow (a non-whitelisted role keeps its description), and both mappings hold without a grading gate. The suite runs against an isolated PostgreSQL database (`app_starter_a1c`), never the owner's development data.

### 12.5 Not done, by design

No academic model, migration, route, service, guard or frontend page was created; Phase 1 remains unauthorised. The owner's development database was **not** seeded by this task: the applied catalogue takes effect there when `npm run seed:roles` is run. `requirePermission` still bypasses `ADMIN`/`SUPERADMIN`, so the owner's `SUPERADMIN` + `TEACHER` account is not constrained by these keys — ownership enforcement belongs to the academic routes when they are implemented.
