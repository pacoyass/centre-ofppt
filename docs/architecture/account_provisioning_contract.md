# Account provisioning — contract and implementation plan

**Status: PROPOSED — awaiting owner approval. No code has been written.**
**Origin:** the invitation defect (an invited account had no `Profile`) and the audit that followed it.
**Date:** 2026-11-27.
**Scope:** every path that creates a `User`, in `backend/`.

---

## 1. The problem this fixes

An account created by accepting an invitation could sign in and then reach nothing. Every guarded
layout calls `fetchUser()` → `GET /api/users/profile` → `UserService.getProfile`, which required a
`Profile` row; without one it answered `400`, `getUser()` returned `null`, `requireRole` redirected to
`/auth/login`, and the login page saw a valid session and sent the account straight back. A closed loop.

The immediate cause was one missing row. The systemic cause is worse: **there are four paths that
create a user, and each one decides for itself which related rows to write.** Two of them were complete
(seed, test routes), one was repaired in isolation (invitation), and one is still incomplete (student
provisioning, which the import path also uses).

A per-path fix would leave the same trap open for the fifth path. This document defines the contract
once and migrates every path onto one primitive.

---

## 2. What "complete account" means

The rule is not "every table with a `userId` column". It is: **the rows without which authentication,
authorization, or the first role page fail.**

### 2.1 Required for every role

| Table | Why it is required | Evidence |
| --- | --- | --- |
| `User` | the account itself | `schema.prisma:9` |
| `Profile` | `GET /users/profile` is what every layout reads; the read fails without it | `user.service.js:80`; layouts at `app/account/layout.jsx:42`, `app/teacher/layout.jsx:39`, `app/admin/layout.jsx:48`, `app/superadmin/layout.jsx:127` |
| `UserRoleAssignment` | routing (`getPostLoginUrl`) and every `requirePermission` | `lib/auth/roles.js:93-105`; `role-assignment-loader.js:123` |

### 2.2 Role-specific extras

| Role | Extra rows | Notes |
| --- | --- | --- |
| `USER` (student) | `StudentProfile`, plus `temporaryPasswordHash` on `User` | `Enrollment` belongs to the caller, not to identity |
| `TEACHER` | none | `taughtClasses: []` is a valid state |
| `ADMIN` / `SUPERADMIN` | none | same base |
| any role via OAuth | `Account` — on **explicit linking**, never at creation | `auth.service.js:490-495` |

### 2.3 Deliberately **not** created at registration

| Table | Why not |
| --- | --- |
| `RefreshToken` | a session minted at registration is a security defect. Sessions come from `login`. |
| `UserDevice` | needs a device fingerprint; created by `trackDevice` at sign-in (`auth.service.js:382`) |
| `Authenticator`, `PushSubscription`, `MfaRecoveryCode` | user actions, not account creation |
| `VerificationToken`, `BlacklistedToken` | events |
| `Notification`, `ActivityLog` | events |
| `AuditLog` | each flow already writes its own audit entry (`STUDENT_CREATED`, `INVITE_ACCEPTED`); no extra row is owed at creation |
| `Account` | OAuth linking only — see the rule below |

**Verified:** no table is produced by a database trigger or a Prisma default. Prisma does not create
relations implicitly, so every child row above is explicit application code.

#### 2.3.1 `Account` is not part of identity creation — explicit rule

> **`Account` is not part of creating an identity.** It is created only when an OAuth provider is
> **explicitly linked** to an existing account, and it must **never** be created automatically alongside
> a local (password) account.

The reasoning, so the rule is not re-litigated:

- **It is a provider link, not a per-user row.** The columns are `provider` and `providerAccountId`;
  the composite key is what identifies an external identity.
- **`loginWithOAuth` matches on exactly that key** and nothing else
  (`auth.service.js:496-506`, `where: { provider_providerAccountId: { provider, providerAccountId } }`).
  A row fabricated at registration would be a sign-in vector for an integration that was never
  authorised.
- **A password account does not need one.** `auth.service.js:490-495` states it directly: *"A first-time
  identity must never provision a user, profile or account row."*
- **Measured:** the database holds **0 `Account` rows** and **0 of 9 users** have one, while all nine
  accounts sign in and work. Absence is the normal state, not a gap.

Linking is `POST /api/users/accounts`, an authenticated action on an existing session. That is the only
supported writer.

---

## 3. The four creation paths, as they stand

| Path | File | Rows written |
| --- | --- | --- |
| Invitation acceptance | `invitation.service.js:616-641` | `User` + `Profile` (added 2026-11-27) + `UserRoleAssignment` |
| Student provisioning (also imports) | `student.service.js:218-303` | `User` + `UserRoleAssignment` + `StudentProfile` + `Enrollment` + `AuditLog` — **no `Profile`** |
| Seed (demo accounts) | `seed.js:95-127` | `User` + `Profile` + `UserRoleAssignment` |
| Seed (dev teacher) | `seed.js:285-306` | `User` + `Profile` + `UserRoleAssignment` |
| Test routes (dev only) | `test.routes.js:67-121` | `User` + `Profile` (via `ensureProfile`) + assignment |
| OAuth | `auth.service.js:476-522` | **creates nothing** — a first-time identity is refused |

The `ensureProfile` helper in `test.routes.js:67-71` is the strongest evidence that the requirement was
always known: whoever wrote the test routes knew an account needs a profile, and the student path was
never brought in line.

---

## 4. The primitive

### 4.1 New file: `backend/src/core/identity/create-account.js`

```js
/**
 * Creates a complete account inside the caller's transaction.
 *
 * Contract: User + Profile + UserRoleAssignment, always, atomically. Extras
 * (StudentProfile, Enrollment) belong to the caller — this function owns identity,
 * not the academic domain.
 *
 * `tx` is required on purpose: no self-transaction. That keeps `provisionStudent`
 * the single write path for an imported student (BR-3.23a) while letting it reuse
 * this one.
 */
export async function createAccount({
  tx,
  email,
  name = null,
  passwordHash = null,
  temporaryPasswordHash = null,
  roleId,
  assignedById = null,
  emailVerified = new Date(),
  isActive = true,
}) { /* ... */ }
```

### 4.2 Design decisions, and why

| Decision | Reasoning |
| --- | --- |
| **`tx` is mandatory** | A primitive that opens its own transaction cannot be composed. `provisionStudent` takes the caller's `tx` today for exactly this reason (BR-3.23a), and the import path provisions a whole chunk in one. |
| **`Profile` lives inside** | It is the row whose absence caused this document. Anything that can be forgotten independently will be. |
| **`StudentProfile` and `Enrollment` stay outside** | They are academic facts with a teacher, a class and a student number; the account primitive must not know about them. |
| **Assignment uses `upsert`** | The invitation path re-grants idempotently today (`invitation.service.js:628` with an empty `update`), and a replay must not rewrite the original assigner. `upsert` keeps that property for every caller. |
| **`emailVerified` is a parameter** | Invitation and seed set it (possession of the mailbox was proven); a future flow might not. A default of `new Date()` matches every current caller. |
| **No `role` name string** | Callers already resolve `roleId` (`resolveStudentRoleId`, the invitation's `roleId`); passing a name would add a second lookup and a second way to fail. |

---

## 5. Implementation plan

Each phase is independently shippable and green on its own.

### Phase 0 — Contract test (no behaviour change)

**New:** `backend/src/__tests__/account-provisioning-contract.test.js`

Asserts that every path creates the base set. Written first, so it **fails on the student path today**
— that failure is the proof the gap is real, not a claim.

### Phase 1 — The primitive (no behaviour change)

**New:** `core/identity/create-account.js`.
No caller yet. Gate: the full suite stays green and the database behaviour is unchanged.

### Phase 2 — Migrate student provisioning (the actual fix)

**Edit:** `student.service.js:218-250` — replace the inline `user.create` + `userRoleAssignment.create`
with `createAccount({ tx, ... })`. `studentProfile.create` and `enrollment.create` stay where they are.

This fixes student provisioning **and** the import path, which calls the same function.

Gate: `import.service.test.js` (60), `import-upload`, `academic-student*`.

### Phase 3 — Migrate invitation

**Edit:** `invitation.service.js:616-641` — replace the three writes with `createAccount({ tx, ... })`.
Behaviour must not change: the same three rows, the same idempotent assignment.

Gate: `invitation-authorization.test.js` (69).

### Phase 4 — `updateProfile` must not fail on a missing row

**Edit:** `user.service.js:108` — `profile.update` → `profile.upsert`.

`uploadAvatar` already upserts (`user.service.js:165`), so this only removes an inconsistency. It is what
lets an account created before this contract save its bio, location and website.

Gate: new test — `updateProfile` on an account with no profile creates it.

### Phase 5 — Backfill (requires explicit owner approval — a database write)

Accounts created before this contract still have no `Profile` row. Phase 4 makes them usable; a
backfill makes them correct.

**A partial backfill is a supported state, not a broken one.** On 2026-11-27 one account
(`pacoyasix@gmail.com`) was backfilled by hand in pgAdmin; four others were left alone. The split was
verified against the live database: the backfilled account and the seeded one return a real profile row,
the other four return the fallback (`profile.id: null` with a matching `user.id`), and an unknown id
still answers `404`. That is the intended behaviour — which is why Phase 4 is not optional and why the
fallback is not scaffolding to be removed once the rows exist.

It is a separate, idempotent statement:

```sql
INSERT INTO profiles (id, "userId")
SELECT gen_random_uuid(), u.id FROM users u
LEFT JOIN profiles p ON p."userId" = u.id
WHERE p.id IS NULL;
```

**This is a destructive-capable operation on live data. It is not part of the code phases and will only
run with explicit approval.**

### Phase 6 — Live verification

Sign in on an account with no profile; open `/teacher`, `/account`, `/teacher/classes`; save a profile
field. The loop is gone when the page renders instead of redirecting.

---

## 6. File inventory

| # | File | Type |
| --- | --- | --- |
| 1 | `backend/src/core/identity/create-account.js` | new |
| 2 | `backend/src/modules/academics/services/student.service.js` | edit |
| 3 | `backend/src/modules/auth/services/invitation.service.js` | edit |
| 4 | `backend/src/modules/auth/services/user.service.js` | edit |
| 5 | `backend/src/__tests__/account-provisioning-contract.test.js` | new |
| 6 | `backend/prisma/seed.js` | optional, for uniformity |

Frontend, Prisma schema, migrations and environment files: **untouched**.

---

## 7. Risks

| Risk | Severity | Mitigation |
| --- | --- | --- |
| `BR-3.23a` makes `provisionStudent` the only write path for an imported student | medium | the primitive is called **inside** `provisionStudent`; the rule holds |
| Assignment semantics change from `create` (student) to `upsert` | low | `upsert` is idempotent; the student path assigns once, so the result is identical |
| Tests assert the exact set of written models | low | three suites assert it; each is updated in the phase that changes it |
| The backfill writes to live data | **high** | separate phase, explicit approval, idempotent statement |
| A fifth creation path appears later | medium | Phase 0's parity test is what stops it |

---

## 8. What this does **not** do

- It does not reopen public registration. Signup is closed by decision; the channels remain invitation,
  student provisioning and seed.
- It does not change what authenticates a request. `authenticate` still needs a `RefreshToken`, a `User`
  and role assignments; none of that moves.
- It does not create a session, a device row or any MFA material at registration.
- It does not touch the frontend. The redirect loop closes because `/users/profile` stops answering `400`.

---

## 9. Order of execution

```
0  contract test        (proves the gap)
1  primitive            (adds the seam)
2  student provisioning (fixes the real defect)
3  invitation           (removes the duplicated logic)
4  updateProfile upsert (makes old accounts usable)
6  live verification
5  backfill             (only with explicit approval)
```

Phase 2 comes before Phase 3 because the student path is the one that is still broken; the invitation
path was repaired on 2026-11-27 and only needs its logic consolidated.