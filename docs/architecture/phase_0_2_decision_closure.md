# Phase 0.2 — Blocking Decision Closure (A-1, A-2, A-4)

**Document status:** Decision-closure analysis. Documentation only — no application code, authentication code, Prisma schema, migration, dependency or database was read from, written to, or modified by this phase.
**Date:** 2026-11-01
**Scope:** the three decisions that block Phase 1 — **A-1** (TEACHER role and authorization), **A-2** (authentication and session lifecycle during examinations), **A-4** (authoritative student identifier).
**Companions:** `phase_0_1_review.md`, `software_requirements.md`, `system_architecture.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`.

**Labels used on every conclusion:**

| Label | Meaning |
| --- | --- |
| `[VERIFIED]` | Directly confirmed by reading the cited code or document. |
| `[PROPOSED]` | A technical recommendation of this phase. **Not approved.** |
| `[OWNER DECISION]` | Requires explicit owner approval. This document never grants it. |
| `[UNVERIFIED]` | Cannot be established from the available evidence. |

Nothing in this document is approved. Phase 1 remains blocked (see § 8).

---

## 1. Executive summary

### 1.1 Verdict

All three decisions remain open. The analysis is now complete enough that each can be closed by an explicit owner signature against a concrete matrix, rather than by another design round — **with one exception**: A-2 as previously framed cannot be closed at all, because its proposed remedy does not work.

That is the single most important finding of this phase.

`phase_0_1_review.md` § 5.2 (R-3) and § 10 (A-2) recommend setting `TOKEN_REFRESH_TTL=8h` as a **configuration-only** fix for the 90-minute-exam session problem. `[VERIFIED]` That recommendation is incorrect. `TOKEN_REFRESH_TTL` governs only the PASETO `exp` claim of the refresh token. The effective session lifetime is the **minimum of three independent clocks**, and two of them are hard-coded to 2 hours:

| Clock | Where | Value today |
| --- | --- | --- |
| PASETO refresh `exp` | `backend/src/core/config/index.js:18` → `core/utils/auth.js:73` | `TOKEN_REFRESH_TTL` (default `7d`) |
| `refresh_tokens.expiresAt` (DB) | `modules/auth/services/auth.service.js:446` and five sibling sites | **2 h** (30 d if `rememberMe`) |
| Browser `refreshToken` cookie | `modules/auth/controllers/auth.controller.js:28`; `frontend/lib/session.js:38-41`; `frontend/proxy.js:174-180` | **2 h** (30 d if `rememberMe`) |

`refreshAccessOnly` rejects on the DB clock (`auth.service.js:985`). Raising `TOKEN_REFRESH_TTL` to `8h` therefore changes nothing: the session still dies at 2 hours. A-2 must be re-scoped from "config only" to "config plus four additive code edits" (§ 4.6), which the roadmap currently forbids (§ 0.1 constraint 1) and which therefore needs explicit owner authorization.

### 1.2 What changed between Phase 0.1 and this phase

Phase 0.1 reviewed the architecture documents plus the authentication modules. This phase re-read every mandatory document end to end **and** the authorization, session, rate-limit, seed and frontend-routing implementation. Five findings are new and change conclusions:

1. **`requirePermission` is not used by any route.** `[VERIFIED]` Outside `backend/src/__tests__/middleware.test.js`, there is no call site. Every authorization decision in production today is a router-level `authorize(...)`. The seeded permission list for `TEACHER` is therefore **inert until the new domain routers call `requirePermission`**, and the permission matrix in `phase_0_1_review.md` § 3.3 overstates what "seeded permissions are genuinely enforced" means.
2. **AC-31 is factually wrong.** `[VERIFIED]` `/api/users/*` and `/api/webhooks/*` carry **no role gate** — `user.routes.js` and `webhook.routes.js` use `authenticate` only. A `TEACHER` token receives `200` (self-scoped) from them, not `403`. The `403` claim holds only for `/api/admin/*` (`admin.routes.js:22`) and `/api/superadmin/*` (`superadmin.routes.js:31`).
3. **`ADMIN` can grant itself `TEACHER`.** `[VERIFIED]` `PATCH /api/admin/users/:id/role` is gated `authorize('ADMIN','SUPERADMIN')`, and `AdminService.updateUserRole` (`modules/auth/services/admin.service.js:148-190`) protects only the `SUPERADMIN` role (line 158). Nothing prevents an `ADMIN` from assigning `TEACHER` to their own account, or revoking it from someone else. Because `User.roleId` is **single-valued**, this is not privilege *stacking* — it silently **drops** the `ADMIN` capability while gaining academic access. Either outcome may be acceptable, but it is a separation-of-duties decision, not an implementation detail (§ 3.8, A-1-b).
4. **`verifySession()` has a cross-request refresh-dedupe defect.** `[VERIFIED]` `frontend/data-access/auth/dal.js:90` keys the module-scoped in-flight map (`dal.js:15`) on `accessDecoded.id`, but `decrypt()` returns the `session-status` payload, whose user object exposes `userId` — **not** `id` (`frontend/lib/session.js:20-23`; `modules/auth/controllers/auth.controller.js:317-322`). The key is therefore the literal string `"undefined"` for every user, collapsing concurrent refreshes from different students into one shared promise inside one Next.js process. That is a token-disclosure path, and an exam is precisely the workload that synchronises expiry across a class. Reported here, **not fixed** (auth code is out of bounds in Phase 0.2). See § 4.7, finding `F-4`.
5. **The proposed per-route autosave limiter is IP-keyed.** `[VERIFIED]` `createRateLimiter` (`core/middlewares/distributed-limiter.middleware.js:11-41`) hashes the client IP (line 23). `api_contracts.md` § 6 proposes `createRateLimiter(60*1000, 120)` for autosave. Thirty students behind one classroom NAT at a 30 s cadence already produce ~60 requests/min against a 120/min **shared** bucket; a 10 s cadence produces ~180/min and returns `429` to the entire class. The limiter must be session-keyed or omitted (§ 4.8, A-3-adjacent but decided in Phase 1 because the limiter is created then).

### 1.3 Confirmed baseline facts this phase relies on

- `[VERIFIED]` The academic domain does not exist in code: zero occurrences of `TEACHER` in `backend/src`, `backend/prisma` or `frontend`, and no `StudentProfile` model in `backend/prisma/schema.prisma`.
- `[VERIFIED]` `authenticate` re-reads the user, role **and permission list** from the database on every request (`core/middlewares/auth.middleware.js:44-110`), and rejects a revoked session by looking up `RefreshToken.id` from the token's `sessionId` (lines ~34-42).
- `[VERIFIED]` Because of that, the access-token TTL is **not** the revocation window and **not** the privilege-change window; both are enforced per request. This is what makes a longer access TTL defensible in § 4.6.
- `[VERIFIED]` The CSRF session identifier is `sha256(refreshToken)` (`core/middlewares/csrf.middleware.js:41-44`), so a rotating refresh invalidates outstanding CSRF tokens; the non-rotating `access_only` mode does not.
- `[VERIFIED]` No frontend code path performs a rotating refresh. The only two `/auth/refresh` call sites pass `mode: "access_only"` (`frontend/proxy.js:117`, `frontend/lib/session.js:91`). The CSRF-rotation hazard is therefore **latent**, not active — but it is one line away from becoming active.
- `[VERIFIED]` The global `/api` limiter is 2 000 requests / 15 min keyed by hashed client IP (`distributed-limiter.middleware.js:47-78`, `max: 2000` line 49, IP key line 58), mounted at `backend/src/index.js:129` with a skip list for `/auth/session-status` and `/auth/test/`. Phase 0.1's R-5 figure is correct. A second, **unused** implementation (`apiLimiter`, 5 000/15 min, session-keyed) exists in `core/middlewares/rate-limit.middleware.js:298-300` and is not mounted — a duplicate that will mislead future tuning.
- `[VERIFIED]` `prisma/seed.js` seeds exactly three roles (lines 19-38) and aborts in production (`NODE_ENV=production` throws; `ALLOW_DEMO_SEED !== 'true'` throws). It cannot be used as-is to seed `TEACHER` in a deployed environment.

---

## 2. Actual implementation findings

Every row was established by reading the cited file. No test, server, database or migration was run in this phase.

### 2.1 Authorization and roles

| # | Finding | Evidence |
| --- | --- | --- |
| F-5 | Role is resolved from the DB per request; the token's `role` claim is display-only. A new `user_roles` row is usable immediately and a role change takes effect on the **next request**, not after a TTL. | `core/middlewares/auth.middleware.js:44-110`; `req.user` built at 100-110; fallback `'USER'` at 109 |
| F-6 | `authenticate` enforces session revocation on every request by `RefreshToken.id = token.sessionId`. A revoked session is refused regardless of remaining token TTL. | `core/middlewares/auth.middleware.js` (~34-42) |
| F-7 | `authorize(...roles)` is a strict allowlist comparison. `authorize('TEACHER')` admits only `TEACHER` — it does **not** admit `SUPERADMIN`. | `auth.middleware.js:143` |
| F-8 | `requirePermission(name)` bypasses the check entirely for `ADMIN` and `SUPERADMIN`, then checks `req.user.permissions`. A `TEACHER` is subject to it. | `auth.middleware.js:126`, `:130` |
| F-9 | **No production route calls `requirePermission`.** It appears only in `core/middlewares/auth.middleware.js` and `__tests__/middleware.test.js`. The seed's permission table currently has no enforcement surface. | repository-wide search |
| F-10 | Platform administration is separated by **router-level gates**, not by permissions: `/api/admin` = `authorize('ADMIN','SUPERADMIN')`; `/api/superadmin` = `authorize('SUPERADMIN')`. | `modules/auth/routes/admin.routes.js:22`; `superadmin.routes.js:31` |
| F-11 | `/api/users/*` and `/api/webhooks/*` have **no role gate and no permission check**; they are `authenticate`-only and self-scoped by `req.user.userId`. Every authenticated role reaches them. | `routes/user.routes.js:16-88`; `routes/webhook.routes.js:14-45` |
| F-12 | `/api/notifications/*` is likewise `authenticate`-only and self-scoped. | `routes/notification.routes.js` |
| F-13 | `PATCH /api/admin/users/:id/role` permits any `ADMIN` to assign any non-`SUPERADMIN` role, including to themselves. | `modules/auth/controllers/admin.controller.js:36-71`; `services/admin.service.js:148-190` (guard only at 158) |
| F-14 | `User.roleId` is nullable and single-valued. A user holds exactly one role; there is no multi-role membership. A null role silently becomes `USER`. | `prisma/schema.prisma:16`; `auth.middleware.js:109` |
| F-15 | `seed.js` defines only `SUPERADMIN`/`ADMIN`/`USER` and their grants; it refuses to run in production and requires `ALLOW_DEMO_SEED=true`. | `prisma/seed.js:19-38`, `162-190`, `338-347` |
| F-16 | API-key authentication sets `role` and `permissions` from the key, and carries **no `sessionId`** — so the revocation check in F-6 is skipped for API-key callers. | `core/middlewares/api-key.middleware.js:18-26`; `auth.middleware.js:33-42` |

### 2.2 Session, token and CSRF behaviour

| # | Finding | Evidence |
| --- | --- | --- |
| F-1 | Three independent expiry clocks exist for a refresh session; the DB clock (2 h) dominates and is **hard-coded**, not config-derived. | `auth.service.js:446`, `659`, `897-909`, `1237-1238`, `1521-1522`, `1731-1732`; `auth.controller.js:28` |
| F-17 | `refreshAccessOnly` verifies the PASETO, then loads the row **by `tokenHash`**, checks the blacklist, checks `expiresAt`, checks the fingerprint policy, and issues a new access token with the **same** `sessionId`; it updates `lastUsedAt` only — never `expiresAt`. | `auth.service.js:937-1030` (§ check at 985, session id at 1018) |
| F-18 | The rotating `refresh` path consumes the row by compare-and-set (`updateMany` on `id + tokenHash`, replacing the hash with `consumed:` prefixed), then inserts a **new** `RefreshToken` row with a new `id` (= new session id) and a 2 h DB expiry. A race loser gets a clean `401`. | `auth.service.js:865-925`; CAS at ~880-895 |
| F-19 | The `/auth/refresh` controller sets **both** cookies on both modes, and `getCookieOptions` hard-codes `maxAge` 2 h / 30 d. In `access_only` mode this re-sets the *same* refresh value with a fresh 2 h browser lifetime while the DB deadline stays put — a browser-vs-database divergence, not an extension. | `auth.controller.js:195-241`, `21-31` |
| F-20 | `/auth/refresh` and `/auth/logout` are exempt from CSRF token checking but are Origin/Referer-validated against `config.appUrl` + `config.corsOrigins`. | `backend/src/index.js:131-152` |
| F-21 | CSRF tokens are minted on **every** response (`setCsrfCookie` is global) and bound to `sha256(refreshToken)` when a refresh cookie exists, else to `ps-anon-id`. | `index.js:133-134`; `csrf.middleware.js:41-47` |
| F-22 | The access-token cookie lifetime and the token lifetime disagree across layers: Next sets 15 min (`lib/session.js:41`, `proxy.js:169`), Express sets 2 h (`auth.controller.js:28`), the token itself lives `TOKEN_ACCESS_TTL` = 1 min. Harmless (an expired cookie is still present and rejected), but it is three sources of truth for one concept. | as cited |
| F-23 | `proxy.js` matcher excludes `/api`, so Next route handlers receive **no** middleware refresh; they must call `verifySession()` themselves. | `frontend/proxy.js:236-240` |
| F-24 | `verifySession()` is `cache()`d per request and uses this order: upstream `Authorization` header → `accessToken` cookie → emergency `access_only` refresh. A server-side refresh cannot write cookies, so the browser keeps its expired access cookie and every subsequent request re-refreshes. | `frontend/data-access/auth/dal.js:42-115` |
| F-25 | **Dedupe key defect:** `dedupeRefresh(accessDecoded.id, …)` uses `id`, which the `session-status` payload does not contain, so the key is `"undefined"` for all users in a process. | `dal.js:90`; `dal.js:22`; `auth.controller.js:317-322` |
| F-26 | `refreshAccessOnly()` in `lib/session.js` returns `userId: decoded.id` — the same missing field, so `userId` is `undefined` on every refreshed branch of `verifySession()`. Callers survive because they use `accessToken` and `role`. | `frontend/lib/session.js:107`; `dal.js:57-70`, `77-86`, `93-108` |
| F-27 | The refresh-token cookie is a **persistent** cookie (explicit `expires`/`maxAge` in all three setters), not a session cookie. Closing the browser does not end the server session. | `lib/session.js:44-49`; `auth.controller.js:28`; `proxy.js:178-184` |
| F-28 | `refreshLimiter` is 100 requests/min keyed by `sha256(refreshToken)`; the global limiter is 2 000/15 min keyed by IP and skips `/auth/session-status`. | `core/middlewares/rate-limit.middleware.js` (refreshLimiter); `distributed-limiter.middleware.js:47-78` |
| F-29 | `TOKEN_REFRESH_TTL` default is `7d`, not 2 h — the docs and the code disagree about which clock is authoritative. | `core/config/index.js:18`; `core/utils/auth.js:73` |

### 2.3 Frontend routing

| # | Finding | Evidence |
| --- | --- | --- |
| F-30 | `ROLES` contains only `SUPERADMIN`, `ADMIN`, `USER`; `getPostLoginUrl` returns `/account` for every other role and `getRoleSecurityUrl` returns `/account/security`. | `frontend/lib/roles.js:1-32` |
| F-31 | `proxy.js` redirects an authenticated user away from the auth pages by explicit role branches, with a fallback to `/` for any unknown role. A `TEACHER` therefore lands on the public landing page after login. | `frontend/proxy.js:63-85` |
| F-32 | `/account` gates on `[ROLES.USER]` only. An unknown role is redirected by `getRoleSecurityUrl` to `/account/security`, which the same layout immediately re-gates → **self-redirect loop**, not a graceful denial. | `frontend/app/account/layout.jsx`; `lib/roles.js:24` |
| F-33 | `/admin` gates on `["ADMIN"]`; `/superadmin` on its own layout. No `/teacher` or `/student` group exists. | `frontend/app/admin/layout.jsx`, `frontend/app` tree |
| F-34 | No frontend test covers `ROLES`, `requireRole`, `getPostLoginUrl` or `proxy.js`, so AC-32 has zero existing coverage. | `frontend/__tests__` search |

### 2.4 Identifier and import baseline

| # | Finding | Evidence |
| --- | --- | --- |
| F-35 | No `StudentProfile`, `Enrollment`, `ClassGroup` or import model exists. The identifier discussion is entirely greenfield. | `prisma/schema.prisma` |
| F-36 | `User.email` is `@unique` and is the de-facto identity key for registration, login and (planned) import matching. | `schema.prisma:12` |
| F-37 | Email is **mutable** by an administrator through the user-update endpoint. It is therefore not a stable identifier. | `modules/auth/schemas/admin.schemas.js:25` |
| F-38 | The student self-service profile schema does **not** accept `email`, so a student cannot change it; only an admin can. | `modules/auth/schemas/user.schemas.js:17-38` |


---

## 3. A-1 — TEACHER role and authorization

### 3.1 What is already established

`[VERIFIED]` D-2′ (teacher = new seeded `TEACHER` role) requires **no authentication-logic change**. `authenticate` resolves the role and permissions from the database on every request (F-5), `authorize` is a variadic allowlist (F-7), and registration/import always assign `USER`. The only existing files that must change are the seed (data), one backend mounting list, and two frontend routing helpers.

`[VERIFIED]` The replacement of D-2 by D-2′ cannot be implemented as "permissions only": the domain routers must use `authorize('TEACHER')` **first**, because `requirePermission` bypasses `ADMIN`/`SUPERADMIN` (F-8). A router protected only by `requirePermission('grading:write')` would admit any `ADMIN`. This is the single most important implementation rule for A-1 and it is stated as invariant **I-7** in `phase_0_1_review.md` § 4.2 — it is correct and must be kept verbatim.

### 3.2 Target model

| Actor | Role | Academic permission? | Platform permission? |
| --- | --- | --- | --- |
| Platform operator | `SUPERADMIN` | **No** (unless A-1-a is decided otherwise) | Full |
| Institution administrator | `ADMIN` | **No** | users, invitations, audit logs, roles (read), webhooks |
| Teacher | `TEACHER` (new) | Own classes/students/imports/assessments/grading/appeals/dashboard | **None** |
| Student | `USER` | Own attempts/results/appeals only, via `StudentProfile` ownership | Self-profile, self-webhooks, self-settings (existing residual) |

`[PROPOSED]` "Academic" and "platform" permissions are separated by **resource namespace**, and the separation is enforced twice: (a) `authorize('TEACHER')` on every academic router excludes `ADMIN`/`SUPERADMIN`; (b) `authorize('ADMIN','SUPERADMIN')` on platform routers excludes `TEACHER`. The permission table is a second, narrower gate used for high-risk academic actions and for future read-only academic roles. Neither layer is sufficient alone.

### 3.3 Proposed TEACHER permission matrix

`[PROPOSED]` Every permission below is a `permissions` row (`resource:action`), matching the existing naming convention (`prisma/seed.js:41-160`).

**Academic permissions — granted to `TEACHER`**

| Permission | Grants | Scope enforced by | Enforced today? |
| --- | --- | --- | --- |
| `classes:read` | List/read own classes | `authorize('TEACHER')` + `teacherId` ownership | No (no route) |
| `classes:write` | Create/edit/archive/restore own classes | same | No |
| `students:read` | Read own students and rosters | same | No |
| `students:write` | Create, edit, deactivate own students (no hard delete) | same | No |
| `enrollments:read` | Read enrollments of own classes | same | No |
| `enrollments:write` | Enroll/withdraw within own classes | same | No |
| `imports:read` | Read own import batches/rows | same | No |
| `imports:write` | Upload/correct/confirm/cancel own imports; issue reset links | same + `requirePermission` | No |
| `assessments:read` | Read own assessments, versions, submissions | same | No |
| `assessments:write` | Author, publish, close, archive own assessments; publish results | same | No |
| `grading:read` | Read grades/breakdowns of own assessments | same | No |
| `grading:write` | Grade override, appeal decision (score-changing) | same + `requirePermission` | No |
| `appeals:read` | Read appeals of own assessments | same | No |
| `appeals:write` | Decide/message appeals of own assessments | same + `requirePermission` | No |
| `dashboard:read` | Read own dashboard aggregates | same | No |
| `profile:read` | Read own account profile | route is self-scoped | **Yes** (`/api/users/profile`) |
| `profile:write` | Update own account profile | route is self-scoped | **Yes** |

**Platform permissions — explicitly NOT granted to `TEACHER`**

| Permission | Why excluded | Actual enforcement today |
| --- | --- | --- |
| `users:read/write/delete` | Teacher manages students, not platform accounts | none needed — no such route exists under `/api/users`; `/api/admin` is 403 |
| `roles:read/write/delete` | Role administration is platform ops | `/api/admin`, `/api/superadmin` 403 |
| `permissions:read/write/delete/assign` | Same | `/api/superadmin` 403 |
| `invitations:read/write` | Not a teacher function | `/api/admin` 403 |
| `audit-logs:read` | Platform security log | `/api/admin` 403 |
| `security:read/write` | Blacklist administration | `/api/admin`/`/api/superadmin` 403 |
| `settings:read/write` | Platform configuration | **no route enforces it** |
| `webhooks:read/write/delete` | Outbound integration, not academic | **no role gate** — a `TEACHER` reaches `/api/webhooks` today (F-11) |

Two consequences must be stated plainly, because Phase 0.1 implied otherwise:

- `[VERIFIED]` Excluding `webhooks:*` and `settings:*` from the `TEACHER` seed **does not deny those endpoints**, because the endpoints never check permissions. Denial requires a route change (or accepting the same residual already accepted for students, A-12).
- `[VERIFIED]` The *platform-administration* separation is real and needs no new code: `/api/admin/*` and `/api/superadmin/*` already refuse a `TEACHER`.

### 3.4 Backend routes that require TEACHER access

`[PROPOSED]` Mount points follow `system_architecture.md` § 7. The **gate column is mandatory**; the permission column is the second layer.

| Router | Mount | Gate | Additional permission |
| --- | --- | --- | --- |
| Classes | `/api/classes` | `authenticate`, `authorize('TEACHER')` | `classes:read` / `classes:write` |
| Students | `/api/students` | `authenticate`, `authorize('TEACHER')` | `students:read` / `students:write` |
| Enrollments | `/api/enrollments` | `authenticate`, `authorize('TEACHER')` | `enrollments:read` / `enrollments:write` |
| Imports | `/api/imports` | `authenticate`, `authorize('TEACHER')` | `imports:read` / `imports:write` |
| Dashboard | `/api/dashboard` | `authenticate`, `authorize('TEACHER')` | `dashboard:read` |
| Assessments (teacher side) | `/api/assessments` | `authenticate`, `authorize('TEACHER')` | `assessments:read` / `assessments:write` |
| Results publishing | `/api/assessments/:id/versions/:versionId/publish-results` | `authenticate`, `authorize('TEACHER')` | `assessments:write` (see A-1-d) |
| Grade override | `PATCH /api/attempts/:attemptId/answers/:answerId/grade` | `authenticate`, `authorize('TEACHER')` | `grading:write` |
| Appeals (teacher side) | `/api/appeals` (decide/messages) | `authenticate`, `authorize('TEACHER')` | `appeals:write` |
| Student discovery | `/api/student/*` | `authenticate`, `authorize('USER')` | ownership only |
| Attempts (student side) | `/api/attempts` | `authenticate`, `authorize('USER')` + `loadOwnAttempt` | ownership only |

**Dual-role routers are the trap.** `api_contracts.md` § 6-8 place student endpoints and teacher endpoints under the same resource prefixes (`/api/attempts`, `/api/results`, `/api/appeals`). A blanket `router.use(authorize('TEACHER'))` on those prefixes would lock students out; a blanket `authorize('USER')` would lock teachers out. `[PROPOSED]` Resolve it structurally rather than with per-handler role checks:

- `/api/attempts/*` = **student-only** (`authorize('USER')` + ownership). Writing answers and submitting.
- Teacher review of an attempt = `/api/assessments/:assessmentId/attempts/:attemptId` (already the shape in `api_contracts.md` § 5), which lives under the teacher-gated `/api/assessments` router.
- Teacher override = `/api/assessments/:assessmentId/attempts/:attemptId/answers/:answerId/grade`, not under `/api/attempts`. `[PROPOSED]` This changes the endpoint path in `api_contracts.md` § 7 (see § 6, inconsistency X-12).
- `/api/appeals` cannot be single-gated. `[PROPOSED]` Split mounts: `/api/appeals` (student, `authorize('USER')`, own appeals only) and `/api/assessments/:assessmentId/appeals` (teacher decision queue). Alternatively keep one router and apply `authorize` per route — permitted, but then the matrix must be reviewed route by route, which is the failure mode this recommendation avoids.

### 3.5 Frontend route groups

`[PROPOSED]` Only the layout gate and the two routing helpers are in scope; layout gates remain UX, not security.

| Path | Gate | Notes |
| --- | --- | --- |
| `frontend/app/teacher/**` | `requireRole(user, ['TEACHER'])` in `app/teacher/layout.jsx` | New shell. Requires `/teacher/security` to exist (§ 3.9). |
| `frontend/app/student/**` | authenticated `USER` **and** resolvable `StudentProfile`, else `notFound()` | New shell. A `TEACHER` visiting it must be redirected, not looped. |
| `frontend/app/admin/**` | unchanged `requireRole(user, ['ADMIN'])` | Must not gain `TEACHER`. |
| `frontend/app/superadmin/**` | unchanged | Must not gain `TEACHER`. |
| `frontend/app/account/**` | unchanged `requireRole(user, [ROLES.USER])` | Must learn about `TEACHER` via `getRoleSecurityUrl` to avoid the loop in F-32. |

### 3.6 Exact code changes required for A-1

`[PROPOSED]` Six edits, in dependency order. None touches authentication logic.

| # | File | Change | Risk |
| --- | --- | --- | --- |
| 1 | `backend/prisma/seed.js` or new `backend/prisma/seed-roles.js` | Add `TEACHER` to `ROLES` (`isSystem: true`); add the 17 permission rows of § 3.3; add `ROLE_PERMISSIONS.TEACHER`; keep `upsert` idempotency; do not touch existing grants. | Low — data only. **But** `seed.js` throws in production and without `ALLOW_DEMO_SEED` (F-15), so a separate non-demo role seed path is required. |
| 2 | `backend/prisma/schema.prisma` | **No change.** `UserRole`, `Permission`, `RolePermission` already exist. | None. |
| 3 | new `backend/src/modules/academics/**`, `assessments/**` routers | `router.use(authenticate, authorize('TEACHER'))` plus `requirePermission(...)` per § 3.4. | Medium — a wrong `authorize` list becomes a BOLA defect. |
| 4 | `backend/src/index.js` | Additive mounts after the existing ones (`index.js:164-171`). No middleware-order change. | Low. |
| 5 | `frontend/lib/roles.js` | Add `TEACHER` to `ROLES`; `getPostLoginUrl` → `/teacher`; `getRoleSecurityUrl` → `/teacher/security`. Existing branches untouched. | Low, with the F-32 trap. |
| 6 | `frontend/proxy.js` | One branch inside the existing `if (isAuthRoute && accessSession)` block: `TEACHER → /teacher`, **before** the `/` fallback (`proxy.js:63-85`). No CSP, cookie, session, refresh or CSRF change. | Low. |

`[PROPOSED]` Explicitly **not** changed: `auth.middleware.js`, `csrf.middleware.js`, `core/utils/auth.js`, `token.service.js`, `auth.service.js`, `admin.service.js`, `frontend/lib/session.js`, `frontend/data-access/auth/dal.js`. The only auth-adjacent change is data (a role row and its grants).

`[OWNER DECISION]` If `/api/webhooks` and `/api/settings` must be *denied* rather than merely un-granted, that adds a further change: `requirePermission` on `webhook.routes.js` and wherever settings are exposed. That touches existing modules and is **not** part of the minimal A-1 design.

### 3.7 Regression-test matrix (proof of separation)

`[PROPOSED]` Every cell is an automated HTTP test asserting status **and** absence of foreign data in the payload (`implementation_roadmap.md` § 10.4 rule 1). "Today" reflects § 2.

| # | Actor → target | Expected after A-1 | Today |
| --- | --- | --- | --- |
| R-1 | `TEACHER` → `GET /api/admin/users` | `403` | `403` [VERIFIED] |
| R-2 | `TEACHER` → `PATCH /api/admin/users/:id/role` | `403` | `403` [VERIFIED] |
| R-3 | `TEACHER` → `GET /api/superadmin/roles` | `403` | `403` [VERIFIED] |
| R-4 | `TEACHER` → `GET /api/classes` | `200`, own rows only | route absent |
| R-5 | `TEACHER` → `GET /api/classes/:id` (another teacher) | `404` | route absent |
| R-6 | `TEACHER` → `POST /api/assessments/:id/publish` (another teacher) | `404` | route absent |
| R-7 | `TEACHER` without `grading:write` → grade override | `403` | route absent |
| R-8 | `ADMIN` → `GET /api/classes` | `403` | route absent |
| R-9 | `ADMIN` → `POST /api/imports` | `403` | route absent |
| R-10 | `ADMIN` → teacher override endpoint | `403` | route absent |
| R-11 | `SUPERADMIN` → academic router | `403` (per D-2′; see A-1-a) | route absent |
| R-12 | `USER` → any academic teacher router | `403` | route absent |
| R-13 | `USER` → `/api/attempts` (own) | `200` | route absent |
| R-14 | `USER` → `/api/attempts` (another student's) | `404` | route absent |
| R-15 | `TEACHER` → `GET /api/users/profile` | `200` (own) — **not 403** | `200` [VERIFIED] |
| R-16 | `TEACHER` → `GET /api/webhooks` | `200` (own) unless A-1-f changes it | `200` [VERIFIED] |
| R-17 | `TEACHER` → `GET /api/notifications` | `200` (own) | `200` [VERIFIED] |
| R-18 | unauthenticated → any academic router | `401` | route absent |
| R-19 | revoked session → any academic router | `401` | mechanism [VERIFIED] |
| R-20 | `ADMIN` promotes self to `TEACHER`, then calls `/api/admin/users` | `403` (single-valued role) — must be a documented outcome | behaviour [VERIFIED] (F-13/F-14) |

R-15…R-17 exist so that nobody "fixes" AC-31 by gating self-scoped endpoints every role needs. `[PROPOSED]` AC-31 is rewritten (§ 6, X-3) instead.

### 3.8 Ambiguities in A-1 requiring an owner decision

`[OWNER DECISION]` None can be resolved from the documents; each changes code or the matrix.

| ID | Question | Why it cannot be assumed | Recommendation |
| --- | --- | --- | --- |
| **A-1-a** | May `SUPERADMIN` access academic data (support/break-glass), or is `authorize('TEACHER')` absolute? | `api_contracts.md` § 1.1 says 403 for `ADMIN`/`SUPERADMIN`, but no document states whether an operator may ever step in. | Keep strict exclusion for the MVP; support = temporary audited promotion to `TEACHER`. |
| **A-1-b** | Who may grant/revoke `TEACHER`: any `ADMIN`, or `SUPERADMIN` only? | Any `ADMIN` can today, including self-assignment (F-13); the role is single-valued, so this is a capability *swap*. | `SUPERADMIN` only, mirroring the existing `SUPERADMIN` rule; or `ADMIN` allowed but never on self. Either needs a change in `admin.service.js` (out of phase). |
| **A-1-c** | Do `enrollments:*` permissions exist, or do enrollment writes ride on `classes:write`/`students:write`? | `phase_0_1_review.md` § 3.3 gates `/api/enrollments` but its permission list omits `enrollments:*`; `requirePermission('enrollments:write')` would then always fail. | Add `enrollments:read`/`enrollments:write`. |
| **A-1-d** | Is `publish-results` `assessments:write` or `grading:write`? | Phase 0.1 groups it with "score-changing" endpoints, but it changes visibility, not score. | `assessments:write`. |
| **A-1-e** | May a teacher read audit logs scoped to own classes? | No scoped read endpoint exists; `audit-logs:read` is platform-wide. | No. |
| **A-1-f** | Is the `USER`/`TEACHER` residual on `/api/webhooks` acceptable? | Same residual already accepted for students (A-12). | Accept for MVP and document; revisit together with A-12. |
| **A-1-g** | May one person hold both `ADMIN` and `TEACHER`? | `User.roleId` is single-valued, so today: no. | Accept "no" for MVP; record the limitation. |
| **A-1-h** | How is the first teacher bootstrapped in production? | `seed.js` refuses production (F-15). | Separate idempotent role seed + documented promotion runbook. |

### 3.9 Compatibility implications for existing accounts

- `[VERIFIED]` `SUPERADMIN`, `ADMIN` and `USER` keep identical permission sets; the seed only adds a role and its grants.
- `[VERIFIED]` A role change applies on the **next request** (F-5); existing sessions survive because the `RefreshToken` row is untouched.
- `[PROPOSED]` After promotion to `TEACHER`, `/account` is no longer valid for that user. Without a `TEACHER` branch in `getRoleSecurityUrl`, the account layout redirects to `/account/security` and re-gates into a loop (F-32). The branch must point at a page that exists (`/teacher/security`); otherwise the user is trapped. This is an A-1 prerequisite, not polish.
- `[PROPOSED]` Demotion to `USER` leaves academic rows intact (`ClassGroup.teacherId` is `Restrict`), so classes become unreachable but not lost. The owner must define the offboarding order (reassign, then demote).
- `[VERIFIED]` API keys cannot carry `TEACHER` (key creation is admin/superadmin only), so F-16 does not widen the teacher surface.

---

## 4. A-2 — Authentication and session lifecycle during examinations

### 4.1 Verified authentication behaviour

Every row was read from the cited file. No server was started and no session was exercised.

| Facet | Verified behaviour | Evidence |
| --- | --- | --- |
| Access token | PASETO v4, payload `{ userId, roleId, role, sessionId, iss, aud, exp, iat, nonce }`, lifetime `TOKEN_ACCESS_TTL` (default **1m**) | `core/utils/auth.js:56-69`; `config/index.js:17` |
| Refresh token | PASETO v4 `{ userId, iss, aud, exp, iat, nonce }`, lifetime `TOKEN_REFRESH_TTL` (default **7d**) or literal `30d` when `rememberMe` | `auth.js:71-86`; `auth.service.js:385-388` |
| Refresh storage | Only `sha256(raw)` is stored; the row `id` **is** the session id; `expiresAt` **hard-coded** 2 h / 30 d; fingerprint + IP + UA recorded | `auth.service.js:445-462`; `schema.prisma:110-126` |
| Session revocation | `authenticate` looks up `RefreshToken` by `sessionId` on **every** request; missing row → `401` | `auth.middleware.js` (~34-42) |
| Role / permission freshness | Re-read from the DB on every request; token claims are display-only | `auth.middleware.js:44-110` |
| Rotating refresh | `POST /auth/refresh` default: verify → blacklist/fingerprint policy → CAS-consume row (`consumed:` + original hash) → insert **new** row with new `id` → new access + new refresh token | `auth.service.js:865-925` |
| `access_only` refresh | Same security policy; new access token with the **same** `sessionId`; **same** refresh token returned; only `lastUsedAt` updated; **`expiresAt` never extended** | `auth.service.js:937-1030` (`expiresAt` check 985, `sessionId` 1018) |
| Refresh cookies | Both `/auth/refresh` modes re-set **both** cookies through `getCookieOptions`, whose `maxAge` is hard-coded 2 h / 30 d | `auth.controller.js:195-241`, `21-31` |
| CSRF binding | Session identifier = `sha256(refreshToken)` when the cookie exists, else `ps-anon-id`; tokens are minted on every response | `csrf.middleware.js:41-47`; `index.js:133-134` |
| CSRF exemptions | `/auth/refresh`, `/auth/logout`, `/auth/test*` skip token validation but are Origin/Referer-checked | `index.js:131-152` |
| `verifySession()` | `cache()`d per request; `Authorization` header → cookie → emergency `access_only` refresh; proactive refresh when < 15 s remain; dedupes in-flight refreshes per process | `frontend/data-access/auth/dal.js:14-115` |
| Route-handler refresh | `proxy.js` matcher excludes `/api`; route handlers must refresh themselves | `frontend/proxy.js:236-240` |
| Browser close | The refresh cookie is **persistent** (explicit `expires`), so closing the tab or browser does not end the session — only the 2 h clock does | `lib/session.js:44-49`; `auth.controller.js:28` |
| Rotating refresh in the web client | **Not used.** Both frontend call sites pass `mode: "access_only"` | `proxy.js:117`; `lib/session.js:91` |

**F-39 `[VERIFIED]`** There is no attempts module, no autosave route handler and no sweeper in the repository. Every statement about "answers are preserved" is therefore a property of the *proposed* design, not of existing code.

### 4.2 The five durations must not be conflated

`[PROPOSED]` A-2 fails or succeeds on keeping these separate. Today four of the five are conflated into "2 hours".

| # | Duration | Current value | What it actually bounds |
| --- | --- | --- | --- |
| **T1** | Access-token lifetime | 1 min (`TOKEN_ACCESS_TTL`) | How long a stolen bearer token stays cryptographically valid. Revocation and role changes **do not** wait for it (F-5/F-6). |
| **T2** | Refresh-session lifetime | **2 h effective** (DB clock), 30 d `rememberMe` | How long a student can stay signed in without re-entering credentials. |
| **T3** | Maximum examination duration | 90 min nominal; validator allows 1–600 min | How long the attempt's `expiresAt` may run beyond `startedAt`. |
| **T4** | Allowed pre-exam login lead | undefined in every document | How long before the exam a student may authenticate and still finish. |
| **T5** | Submission grace after `expiresAt` | `ATTEMPT_SUBMIT_GRACE_SECONDS`, proposed 30 s, not implemented | Network latency at the deadline. **Separate from session recovery.** |

`[VERIFIED]` With T2 = 120 min and T3 = 90 min, the margin for T4 is exactly **30 minutes**: a student who logs in at 09:00 and starts at 09:35 loses the session at 11:00 while the attempt runs until 11:05. Phase 0.1 stated this correctly (R-3) but proposed a remedy that cannot work (§ 4.6).

### 4.3 Complete examination-session model

`[PROPOSED]` Scenario assumptions: login at `t = 0`; exam starts at `t = L`; duration 90 min; submit at `t = L + 90`; autosave on change with ≥ 3 s debounce and a 30 s heartbeat. "Today" = current code with T2 = 120 min. "Required" = the design that A-2 must approve.

| # | Event | Today (T2 = 2 h) | Required behaviour |
| --- | --- | --- | --- |
| 1 | **Login before the exam** | Both tokens issued; refresh cookie persistent 2 h; CSRF token bound to `sha256(refresh)` | Unchanged, but T2 must exceed T3 + T4 |
| 2 | **Waiting before the exam starts** | Idle time consumes T2; no refresh is attempted while no request is made | Session must survive a documented wait (T4) without requiring the student to keep a tab open |
| 3 | **90-minute examination** | Attempt runs on the server clock; access token expires ~90 times; every request refreshes via `access_only` | Same model; fewer refreshes if T1 is raised (§ 4.5) |
| 4 | **Refresh-token expiry during the attempt** | At `t = 120`, `refreshAccessOnly` finds `expiresAt < now`, deletes the row, returns `401`; `proxy.js` clears cookies and redirects to `/auth/login`. **The attempt is still `IN_PROGRESS` server-side.** | Must not happen for any permitted login lead. If it does (operator revocation, device change), the student re-logs in and resumes the **same** attempt; saved answers are intact |
| 5 | **Access-token expiry during the attempt** | Mirrors #3: one `access_only` refresh per expired request; CSRF binding untouched; no new `refresh_tokens` row | Same. Add the S-1…S-3 tests. Must never surface a `401` to the runner while T2 is valid |
| 6 | **CSRF invalidation after rotation** | Only reachable if someone calls `/auth/refresh` **without** `mode: access_only`; the session identifier changes and every outstanding token becomes `403` | Rotation is forbidden on exam paths (D-19/I-2). No web client path rotates today, so this is a latent, one-line-away hazard |
| 7 | **Network interruption** | Nothing exists to buffer or replay; the browser keeps its cookies; the access token may expire during the gap | Client buffers the pending answer, shows "reconnecting", retries once after a `verifySession()` refresh; upsert makes replay idempotent. Loss of connectivity must never be presented as loss of work |
| 8 | **Browser refresh or tab closure** | Full page reload: `proxy.js` verifies → `access_only` refresh → page renders. Tab close: cookies persist, so reopening within T2 resumes | Same, provided `start`/resume is idempotent and the server, not the URL, owns "where I was" |
| 9 | **Submission when the session is expired** | `authenticate` returns `401` before the handler runs. The attempt stays `IN_PROGRESS`; there is no session grace and no sweeper to finalise it | The attempt is finalised by the sweeper at `expiresAt` (+grace) with the **saved** answers, whether or not the student is signed in. A student who re-authenticates before `expiresAt + grace` may submit normally; after it, submission returns `409 ATTEMPT_FINALIZED` with the graded (or pending-publication) result |
| 10 | **Recovery without losing saved answers** | Guaranteed only for answers that were already autosaved. Nothing in the repo autosaves yet (F-39) | Answers are server-side; re-login resumes the same attempt with remaining time computed from `expiresAt`. This property holds **only** because autosave is the write path — a "submit only at the end" mode would break it and is rejected |
### 4.4 What the model proves

`[PROPOSED]` Consequences that follow arithmetically from the table:

- **T2 must be sized from T3 + T4 + slack, never from a security default.** `[VERIFIED]` today T2 is an unexplained constant in six places, so it cannot be sized at all without code changes.
- **T1 is a cryptographic budget, not a revocation budget** (F-5/F-6). Raising it does not delay deactivation, and lowering it does not improve revocation. Its only costs are (a) the replay window if a token leaks, and (b) refresh volume.
- **Autosave cadence, not T1, dominates request volume** for a class of 30. With T1 = 1 min, a class adds ~30 refresh requests/min; with T1 = 10 min, ~3/min.
- **The 30 s submission grace (T5) is orthogonal to session recovery.** Conflating them turns a grace period into an unbounded late-submission window. `[PROPOSED]` T5 stays a deadline concern; session recovery has **no** grace — it is bounded by T2 and by re-login.

### 4.5 Proposed values and the reasoning behind each

`[PROPOSED]` These values are recommendations for A-2. None is implemented.

| Duration | Proposed | Reasoning |
| --- | --- | --- |
| **T1** access token | **10 min** (from 1 min) | Revocation and role changes are enforced per request from the DB (F-5/F-6), so T1 does not widen the deactivation window. 10 min cuts exam-path refreshes from ~90 to ~10 per student, which removes ~2 700 refresh requests per class per exam. A leaked access token has a 10-minute replay window, against 1 minute today; that is the accepted trade and should be stated as such. |
| **T2** refresh session | **12 h absolute**, non-sliding | Covers a school day: worst realistic case is login 08:00, exam 14:00–15:30 → 7.5 h, plus a 1 h reserve. Non-sliding is deliberate: sliding expiry would require changing `refreshAccessOnly` and weakens reuse detection. `rememberMe` keeps its existing 30 d and is **not** recommended for shared classroom machines. |
| **T3** maximum exam | **180 min** (product cap), 90 min nominal | The publish validator currently allows 1–600 min, which no T2 can cover casually. 180 min gives a 2× margin over the nominal 90 and keeps T2/T3 ≥ 4. |
| **T4** pre-exam login lead | **60 min**, documented | T2 = 12 h gives `720 − 180 = 540 min` of slack, so 60 min is comfortably inside. Documenting T4 turns an implicit assumption into a testable acceptance criterion. |
| **T5** submission grace | **30 s** (`ATTEMPT_SUBMIT_GRACE_SECONDS`) | Absorbs network latency at the deadline. It is not a recovery window and must not be described as one. |
| Session recovery | **0 additional grace** | Recovery is "log in again and resume the same attempt". The attempt's own `expiresAt` is the only clock that protects fairness; a session grace would let a disconnected student write after the class's deadline. |

**Why 12 h and not 8 h** (Phase 0.1's figure): 8 h covers a 90-minute exam started up to 6.5 h after login, which is adequate; 12 h costs nothing extra because the session is absolute, revocable per request, and device-bound by fingerprint. `[OWNER DECISION]` The exact number is a policy choice; the **structural** requirement is that one configurable value governs T2 in all three places, and that its minimum is documented as `T3 + T4 + slack`.

### 4.6 The A-2 remedy is not configuration-only

`[VERIFIED]` `phase_0_1_review.md` § 5.2 (R-3) and `implementation_roadmap.md` § 2 item 1.9 state that setting `TOKEN_REFRESH_TTL=8h` fixes the long-exam session problem **with no code change**. That is false, for three independent reasons:

1. **The database clock decides.** `refreshAccessOnly` rejects when `refreshToken.expiresAt < now` (`auth.service.js:985`), and that column is written as `rememberMe ? 30d : 2h` at six call sites (F-1). Raising the PASETO `exp` cannot extend a row that expires at 2 h.
2. **The browser clock also decides.** The refresh cookie carries an explicit 2 h `maxAge`/`expires` in three separate setters (`auth.controller.js:28`, `frontend/lib/session.js:38-41`, `frontend/proxy.js:174-180`). Even a longer DB row would be unreachable once the cookie disappears.
3. **`access_only` deliberately never extends `expiresAt`.** That is correct behaviour (sliding expiry is rejected) and it means the only way to lengthen a session is to issue it with a longer `expiresAt` at login.

Therefore A-2 must be approved as **"config + four additive edits"**, not "config only". The edits:

| # | File | Edit | Why additive and not auth-logic |
| --- | --- | --- | --- |
| E-1 | `backend/src/modules/auth/controllers/auth.controller.js:21-31` | Derive `getCookieOptions().maxAge` from configuration instead of the literal 2 h / 30 d. | Same cookie, same flags, same modes; only the number's source changes. |
| E-2 | `backend/src/modules/auth/services/auth.service.js` (six `refreshExpiresAt` sites: 445, 658, 897, 1237, 1521, 1731) | Derive the row `expiresAt` from the same configured value, keeping the `rememberMe` branch. | Same row shape and lifetime policy; the constant becomes a parameter. |
| E-3 | `frontend/lib/session.js:32-60` and `frontend/proxy.js:168-186` | Set cookie lifetimes from the values the backend already returns, instead of local constants. | Requires one additive field in the login/refresh response payload (e.g. `sessionExpiresAt`) — **no** change to token issuance, verification or rotation. |
| E-4 | `backend/src/core/config/index.js` | Add an explicit `TOKEN_REFRESH_TTL` → session-lifetime mapping (or a dedicated `SESSION_TTL`), validated at boot and asserted `> ATTEMPT_MAX_MINUTES + 60`. | Configuration schema only; Zod-validated like every other key. |

`[OWNER DECISION]` E-1…E-4 modify authentication-adjacent files, which `implementation_roadmap.md` § 0.1 and `software_requirements.md` § 7 currently forbid ("authentication must not be modified"). A-2 therefore **cannot be closed by approving a number**; it must also authorize this narrow exception, or the project must accept the alternatives below.

**Alternatives if the owner refuses the code change:**

| Option | What it costs | Verdict |
| --- | --- | --- |
| O-A: keep T2 = 2 h; mandate login ≤ 30 min before the exam | Zero code; every exam becomes operationally fragile; a student who logs in early is ejected mid-attempt; contradict NFR-22 and AC-34 | `[PROPOSED]` Reject — it converts a code guarantee into a proctor instruction |
| O-B: instruct students to check "remember me" (30 d session) | Zero code, but 30-day sessions on shared classroom machines are a security regression and still do not bound anything | `[PROPOSED]` Reject |
| O-C: add an exam-specific session-extension endpoint | New auth surface, new CSRF/rate-limit considerations, new attack path | `[PROPOSED]` Reject — E-1…E-4 are smaller |
| O-D: accept E-1…E-4 | Four additive edits, each independently testable | `[PROPOSED]` **Recommend** |

### 4.7 Two verified defects that make the exam path unsafe regardless of TTL

**F-4 — cross-request refresh dedupe collision `[VERIFIED]`.** `frontend/data-access/auth/dal.js:15` declares a module-scoped `inFlightRefresh` map; `dal.js:90` keys it on `accessDecoded.id`; but `decrypt()` returns the `/auth/session-status` payload (`lib/session.js:20-23`), whose user object contains `userId` and **not** `id` (`auth.controller.js:317-322`). The key is therefore the string `"undefined"` for every user in a Next.js process. Two students whose access tokens enter the 15 s proactive-refresh window simultaneously can share one in-flight promise, and the loser receives a token minted for the other request's cookies.

An exam synchronises exactly this condition: 30 students, identical login time, identical 1-minute TTL, identical submission window. `[PROPOSED]` Fix: key the map on `accessDecoded.userId` (or on `sha256(cookieToken)`), and make `refreshAccessOnly()` return `userId: decoded.userId` instead of `decoded.id` (`lib/session.js:107`). This is a two-line frontend fix, but it is authentication-adjacent, so it needs explicit authorization (see A-2-e). `[VERIFIED]` No test covers it today.

**F-25/F-26 — `userId` is `undefined` after a refresh.** The same missing field means every `verifySession()` branch that returns after a refresh reports `userId: undefined`. Current callers read only `accessToken` and `role`, so nothing visible breaks today; any new domain code that trusts `session.userId` for scoping would be wrong. `[PROPOSED]` Domain code must scope by the identity Express resolves from the bearer token, never by a value taken from `verifySession()`.

### 4.8 Interaction with the rate limiters (A-3 input, decided in Phase 1)

`[VERIFIED]` Two limiters apply to an exam request path: the global 2 000/15 min **IP-keyed** limiter (`distributed-limiter.middleware.js:47-78`) and, for `/auth/refresh`, a 100/min limiter keyed by `sha256(refreshToken)` (`rate-limit.middleware.js`).

`[VERIFIED]` The proposed per-route autosave limiter (`api_contracts.md` § 6: `createRateLimiter(60_000, 120)`) is built from `createRateLimiter`, which hashes the **client IP** (`distributed-limiter.middleware.js:23`). Thirty students behind one NAT at the recommended 30 s heartbeat already reach ~60 req/min on a shared 120/min budget, and a 10 s cadence reaches ~180/min — `429` for the whole class. `[PROPOSED]` Either key the autosave limiter by session/user (`keyGenerator` on the resolved `req.user.userId`, which requires the limiter to run **after** `authenticate`), or drop the per-route limiter and rely on the global one plus the client cadence policy. This must be settled in Phase 1 because the limiter is constructed then; it does not need to block A-2.

### 4.9 What is NOT supported today — stated explicitly

- `[UNVERIFIED]` No 90-minute session has been exercised; no autosave route, sweeper or attempt model exists (F-39). Scenario rows 3, 7, 9 and 10 describe the **proposed** system, not observed behaviour.
- `[VERIFIED]` There is no session-level grace for submission: an expired session yields `401` from `authenticate` before any handler logic.
- `[VERIFIED]` There is no mechanism that extends `RefreshToken.expiresAt` on use, and none is proposed (sliding expiry rejected).
- `[VERIFIED]` A server-side refresh cannot persist cookies; every server-rendered request after the 1-minute TTL performs its own `access_only` refresh. With T1 = 10 min this cost falls by ~90 %.
- `[VERIFIED]` The 2 h figure also governs `rememberMe = false` **OAuth and passkey** logins, which use the same `getCookieOptions`/`rememberMe` branches. Any T2 change must cover all six issuance sites, not just password login.
---

## 5. A-4 — Authoritative student identifier

### 5.1 What exists today

| Fact | Evidence |
| --- | --- |
| No `StudentProfile`, `Enrollment` or `ClassGroup` model exists. The identifier design is entirely greenfield. | `prisma/schema.prisma` [VERIFIED] |
| `User.email` is `@unique` and is the de-facto identity key for login, registration and (planned) import matching. | `schema.prisma:12` [VERIFIED] |
| An administrator may change a user's email through the admin update endpoint. | `modules/auth/schemas/admin.schemas.js:25` [VERIFIED] |
| A student cannot change their own email (the self-service schema has no `email` field). | `modules/auth/schemas/user.schemas.js:17-38` [VERIFIED] |
| The documents propose one optional `StudentProfile.studentNumber`, **globally unique when present**, with no format assumption. | `database_schema.md` § 2.3; `software_requirements.md` O-3 |

`[VERIFIED]` Two consequences follow immediately:

1. **Email is mutable, therefore not an identity.** It is a login credential and a contact address. Import matching on email is unavoidable in the MVP (it is the only field the roster files reliably contain), but it must not define identity.
2. **Global uniqueness of an institution-defined number is wrong the moment a second institution exists.** `database_schema.md` § 2.2 explicitly keeps `organizationId` as a documented future extension, so a global `studentNumber` unique constraint bakes in a collision the schema already anticipates.

### 5.2 Option comparison

`[PROPOSED]` Assessment against the nine dimensions the phase requires. Format facts for Massar/CNE are marked `[UNVERIFIED]` because this phase did not read an authoritative OFPPT/ministry specification; the recommendation does not depend on the exact regex.

| Dimension | **1. Massar code** | **2. CNE** | **3. Institution internal number** | **4. Email** |
| --- | --- | --- | --- | --- |
| What it is | National student identifier issued by the ministry `[UNVERIFIED]` exact format/length | National student identifier used in higher education `[UNVERIFIED]` whether OFPPT uses it, and whether it equals Massar | Locally assigned registration/"code stagiaire" | Login credential and contact address |
| Uniqueness scope | National | National | Institution, possibly per year | Global (enforced today by `User.email @unique`) |
| Nullability | Optional — a student may be imported before the code is issued | Optional | Optional | **Required** for an account |
| Validation | Fixed format, checkable `[UNVERIFIED]` exact rule | Same caveat | Free-form; no safe format inference | RFC-pragmatic regex; already normalised by login |
| Privacy | **High** — national personal data, linkable across institutions | High | Low–medium | Medium — already personal data, widely shared in class lists |
| Duplicate detection | Strong (national scope) | Strong | **Weak** globally; adequate per class | Weak as identity (shared family inboxes, typos) and mutable |
| Import behaviour | Easy to match if the column exists; must not be invented from other columns | Same | Requires the institution's own export format | Usually present, but wrong matches are silent and dangerous |
| Student without one | Common at enrolment time → must be nullable | Same | Possible for transfer students | Never (account creation requires it) |
| Historical change | Stable across years and institutions; corrections are rare and official | Same | May change on re-enrolment; may be **reused** for a different student in a later year | Changed on request by an admin |
| Stability across years / institutions | **High** | High | Medium (year-bound) | **Low** |

`[VERIFIED]` Option 4 is additionally disqualified as a *key* by F-37: an administrator can rewrite it, and there is no history of the previous value.

### 5.3 Recommended identity strategy

`[PROPOSED]` Three layers, with a hard separation between internal identity and external identifiers.

| Layer | Field | Role | Rules |
| --- | --- | --- | --- |
| Auth identity | `User.id` (uuid) | The login subject; what `req.user.userId` carries | Unchanged; never exposed as an academic identifier |
| **Academic identity (canonical)** | `StudentProfile.id` (uuid) | **The only identifier used in FKs, URLs and API payloads** | Immutable, generated by the database; never derived from any real-world number |
| External identifier A | `StudentProfile.massarCode String?` | National identifier, when available | Normalised (trim, uppercase), validated against an owner-confirmed format, **unique globally when present** |
| External identifier B | `StudentProfile.studentNumber String?` | Institution-defined number | Normalised (`studentNumberNormalized`), **unique per owning teacher**, not globally |
| Login credential | `User.email` | Authentication and contact only | Unique globally (existing); **never** used as the academic key; changes are audited |

**Why not a real-world identifier as the primary key.** `[VERIFIED]` `database_schema.md` § 1 already standardises on `id String @id @default(uuid())` for every model and the whole document set assumes UUIDs in URLs (`api_contracts.md` § 1: "Ids: UUID strings"). Using Massar as a PK would (a) violate that convention, (b) leak a national identifier into every URL, log line and API payload, (c) make corrections a cascade of FK rewrites, and (d) break for the students who have no code yet. The architecture therefore does **not** require it, and it is rejected.

**Why two external fields rather than one.** One field forces a false choice: either the national code is unenforceable (no format, no scope) or the local number inherits national uniqueness. Two nullable columns let each carry its own scope and validation, and both may be absent.

**Why uniqueness is scoped per teacher for `studentNumber`.** `[PROPOSED]` Add `StudentProfile.ownerTeacherId String` (FK → `users.id`, `onDelete: Restrict`, not null) and `@@unique([ownerTeacherId, studentNumberNormalized])`. This is one column and one index, it matches the existing ownership model (`ClassGroup.teacherId`, `Assessment.teacherId`), and it makes multi-teacher/multi-institution safe without a redesign. The alternative — a global unique `studentNumber` — is acceptable only if the owner confirms a single-institution deployment forever; that confirmation should be explicit, because a later change is a migration on live data.

`[PROPOSED]` If the owner prefers zero new columns in migration 1, the fallback is: global `@@unique([studentNumber])` **plus** a documented limitation, and the `ownerTeacherId` column added in the same migration as `Enrollment` (Phase 2). This is a real trade-off and is listed as A-4-c.

### 5.4 Import behaviour and duplicate detection

`[PROPOSED]` Import matching becomes deterministic and identifier-first. This replaces the email-first order implied by BR-3.16.

| Step | Comparison | Outcome |
| --- | --- | --- |
| 1 | Same `massarCode` earlier in the file | `IN_FILE` → default `SKIP` *(not a live import path: BR-3.14 states no `massarCode` column exists or is assumed, `DEC-4` closed 2026-11-02 — retained as history)* |
| 2 | Same `studentNumber` earlier in the file **within the same target class scope** | `IN_FILE` → default `SKIP` |
| 3 | `massarCode` matches an existing `StudentProfile` | `EXISTING_STUDENT` → `ENROLL_EXISTING` *(not a live import path — BR-3.14: no `massarCode` column exists or is assumed; retained as history)* |
| 4 | `studentNumber` matches an existing profile **of the same teacher** | `EXISTING_STUDENT` → `ENROLL_EXISTING` *(2026-11-06: **this is the only surviving existing-student trigger**, and only for a row whose email is owned by no existing `User` — an owned email turns it into an email conflict, `SKIP` only. See § 21.2.)* |
| 5 | Email matches an existing `User` with a `StudentProfile`, and no identifier conflicts | `EXISTING_STUDENT` → `ENROLL_EXISTING` *(**Superseded 2026-11-06**: an email match never establishes an existing-student match and never resolves to `ENROLL_EXISTING`; the row is an **email conflict** — refused, `SKIP` only, generic code — even when a legitimate `StudentProfile` exists. See `phase_0_2_3_owner_decisions.md` § 21.1–21.2 and `business_rules.md` BR-3.18a.)* |
| 6 | Email matches an existing `User` **but** an identifier points to a different profile | `IDENTIFIER_CONFLICT` — no automatic resolution; the row requires explicit teacher action *(**Superseded 2026-11-06 as to the outcome**: the email collision alone now blocks the row and fixes its only legal resolution at `SKIP` with the uniform code `STUDENT_EMAIL_TAKEN`; the identifier comparison is no longer what decides the row. The no-silent-merge intent stands. See § 21.2.)* |
| 7 | Email belongs to `ADMIN`/`SUPERADMIN`/`TEACHER` | `PRIVILEGED_EMAIL_CONFLICT` — `SKIP` only (BR-3.18, unchanged) *(Superseded 2026-11-06 as to the marker: the row is refused exactly like any other existing-user conflict, carrying `STUDENT_EMAIL_TAKEN` and a generic message — see `phase_0_2_3_owner_decisions.md` § 20.2 and `api_contracts.md` § 4.1. `SKIP`-only still holds.)* |
| 8 | Profile already `ACTIVE` in the target class | `ALREADY_ENROLLED` → `SKIP` |

`[PROPOSED]` Step 6 is new and necessary: without it, two students sharing a family inbox can silently merge into one account — the worst failure mode of email-based matching. The row must be reported, never auto-resolved.

> **2026-11-06 — email conflict vs existing-student match.** Steps 3 and 4 are the only survivors of the identifier path; step 4 (a number-like column matching a committed `studentNumberNormalized`, BR-3.14) is the **only** documented non-email way to reach `EXISTING_STUDENT` and `ENROLL_EXISTING`. Steps 5 and 6 are superseded: an email owned by any existing `User` is a separate, blocking **email conflict** (`SKIP` only, `STUDENT_EMAIL_TAKEN`), no matter what the profile holds, and it never enrols, links, updates or merges. That conflict takes precedence over any identifier comparison, so a row carrying both an owned email and a matching number is still refused. See `phase_0_2_3_owner_decisions.md` § 21. *(Extended 2026-11-06, § 22: the same precedence applies against `IN_FILE` — in-file duplicate information must not override, hide or weaken the refusal — and a request for any resolution other than `SKIP` on such a row is refused with the standard `400 VALIDATION_FAILED` mechanism, not a new code. A conflict that coincides with an already-enrolled row stays decisive and cannot be bypassed.)*

`[PROPOSED]` Students without either identifier import normally (`NULL`), may be edited later, and are matched by email with the conflict check above. PostgreSQL treats `NULL`s as distinct, so a nullable unique constraint permits any number of unidentified students — which is the desired behaviour and must be stated in the schema comment so nobody "fixes" it.

### 5.5 Corrections, history and reuse

`[PROPOSED]` Rules to add to `business_rules.md` § 3:

1. An identifier may be corrected; the correction is written to `AuditLog` with `{ field, previousValue, newValue, actorUserId }`. `[PROPOSED]` The previous value is **not** stored in `student_profiles`; the audit entry is the history (a dedicated history table is deferred — see A-4-d).
2. An identifier may never be reassigned from student A to student B within its scope. The unique constraint enforces this for `studentNumber` per teacher and for `massarCode` globally; releasing a value requires an explicit audited action that first clears it from the old profile.
3. Import never overwrites a non-null identifier with a different non-null value. It may fill an empty one (`UPDATE_EXISTING`), which must be audited.
4. `studentNumber` is compared case-insensitively after normalisation; `massarCode` is compared uppercase; neither is ever compared with a fuzzy rule.

### 5.6 Schema and documentation impact

`[PROPOSED]` Net schema effect for migration 1:

```prisma
model StudentProfile {
  id                      String  @id @default(uuid())
  userId                  String  @unique
  ownerTeacherId          String                       // new vs Phase 0
  firstName               String
  lastName                String
  massarCode              String?  @unique             // new vs Phase 0
  studentNumber           String?
  studentNumberNormalized String?                      // new vs Phase 0 (index-only)
  notes                   String?
  // ...
  @@unique([ownerTeacherId, studentNumberNormalized])
  @@index([lastName, firstName])
}
```

`[PROPOSED]` Corresponding document amendments are listed in § 6 (X-6, X-7, X-14).

### 5.7 Ambiguities in A-4 requiring an owner decision

`[OWNER DECISION]`

| ID | Question | Why it matters | Recommendation |
| --- | --- | --- | --- |
| **A-4-a** | Is storing the Massar code (a national identifier) permitted and required in year 1? | Privacy/legal basis, retention, and whether it may appear in exports | Store it, nullable, never in URLs/logs; confirm the legal basis before enabling it in the import mapper |
| **A-4-b** | What is the authoritative national format, if any? | Validation regex and duplicate detection quality | Do not invent one; validate only "≤ 32 chars, `[A-Z0-9-]`" until the owner supplies the official rule |
| **A-4-c** | Uni-institution forever (global `studentNumber` unique) or multi-institution-ready (per-teacher scope)? | One column + one index now, versus a data migration later | Per-teacher scope now |
| **A-4-d** | Is an audit entry sufficient history for identifier corrections, or is a dedicated history table required? | Audit retention policy vs reconstructing "which number did this student have in 2025" | Audit entry for MVP; history table if grades must be attributable to a historical identifier |
---

## 6. Cross-document inconsistencies

`[VERIFIED]` Each row was checked against the document section named and, where implementation is involved, the code cited in § 2. **No document was edited in this phase**; amendments are proposed only.

| # | Document(s) and section | Inconsistency | Proposed amendment |
| --- | --- | --- | --- |
| **X-1** | `phase_0_1_review.md` § 5.2 (R-3) and § 10 (A-2); `implementation_roadmap.md` § 2 item 1.9; `software_requirements.md` NFR-23 | The long-exam fix is described as configuration-only (`TOKEN_REFRESH_TTL=8h`). The DB row and three cookie setters hard-code 2 h, so the setting has no effect (F-1, § 4.6). | Replace with "config **plus** E-1…E-4", and state that the effective session is `min(PASETO exp, DB expiresAt, cookie expiry)`. |
| **X-2** | `system_architecture.md` § 5.3 (refresh-token bullet) | Says the refresh lifetime is "2 h default", while `config/index.js:18` defaults to `7d` and nothing says which clock wins. | Document the three clocks explicitly and name the DB clock as authoritative. |
| **X-3** | `software_requirements.md` AC-31; `system_architecture.md` § 6 invariant 7; `api_contracts.md` § 1.1 matrix | Claims a `TEACHER` receives `403` from `/api/users` and `/api/webhooks`. Those routers have no role gate; they return `200` (self-scoped) (F-11). | Rewrite AC-31 to cover `/api/admin/*`, `/api/superadmin/*`, role assignment and all academic routers; add an explicit positive assertion that self-scoped `/api/users/profile`, `/api/webhooks`, `/api/notifications` remain available. Correction accepted by the regression matrix R-15…R-17. |
| **X-4** | `implementation_roadmap.md` § 0.1 (constraint 1) vs § 2 item 1.8 | Constraint 1 forbids touching `lib/roles.js` and `proxy.js`; item 1.8 requires exactly those edits. | Narrow the constraint: "no authentication/CSRF/session/refresh logic changes; the two A-1 routing branches are the only permitted edits to those files". |
| **X-5** | `system_architecture.md` § 5.2 (D-3 rationale) vs the same section's D-3b requirement | One paragraph says "`proxy.js` needs **no** change"; the next requires a `TEACHER → /teacher` branch. | Delete the "no change" sentence; keep D-3b. |
| **X-6** | `database_schema.md` § 2.3 vs § 2.2 and `software_requirements.md` § 10 | `studentNumber` is globally unique while `organizationId`/multi-teacher is a documented future extension; the two cannot both hold. | Scope uniqueness per owning teacher; add `massarCode` (global-unique-when-present) and `studentNumberNormalized` (§ 5.3). |
| **X-7** | `implementation_roadmap.md` § 13 vs § 2 item 1.1 | A-4/O-3 is listed as a Phase 2 blocker, but migration 1 in Phase 1 already creates `student_profiles` with the identifier column and its unique index. | Move A-4 to the **Phase 1** blocker list. |
| **X-8** | `database_schema.md` § 9 vs `implementation_roadmap.md` § 2.1, § 5.1, § 6.1 | Migration names and phases disagree: `add_academic_assessment_domain` at Phase 2 vs Phase 1; `add_assessments_and_attempts` vs `add_assessments_and_questions`; one migration vs two. | One authoritative table: name, phase, exact tables, in `database_schema.md` § 9, referenced by the roadmap. |
| **X-9** | `database_schema.md` § 9 item 5 vs § 8 and `business_rules.md` BR-4.10a | § 9 calls the hardening migration "optional raw SQL, Phase 5"; § 8 and BR-4.10a require adopting each constraint with its owning tables, and call the trigger mandatory. | Delete "optional"; split the hardening statements per § 8 (score CHECKs with Phase 5 tables, appeals index with Phase 7, immutability trigger with Phase 4). |
| **X-10** | `business_rules.md` BR-8.16 vs `database_schema.md` § 2.16 and § 2.17 | BR-8.16 says `AnswerGrade.previousPoints` and `AttemptResult.previousScore` "are kept on the row"; neither column exists in the schema. | Either add the columns (schema change, needs approval) or rewrite BR-8.16 to say the prior values live **only** in `GradeHistory` for that decision. |
| **X-11** | `business_rules.md` BR-8.17 vs `database_schema.md` § 8 | BR-8.17 requires "a unique index on the ledger's `(appealId)` for `APPEAL_ACCEPTED`"; § 8 defines no such index. | Add the partial unique index to § 8 raw SQL: `UNIQUE (appeal_id) WHERE source = 'APPEAL_ACCEPTED'`. |
| **X-12** | `api_contracts.md` § 7 vs `phase_0_1_review.md` § 3.3 and § 3.4 of this report | The teacher grade-override endpoint sits under `/api/attempts/*`, which is the student-owned prefix; a blanket gate on either side breaks the other role. | Move teacher-side attempt operations under `/api/assessments/:assessmentId/attempts/:attemptId/...`; keep `/api/attempts/*` student-only. |
| **X-13** | `api_contracts.md` § 3 (`POST /api/students` returns `temporaryPassword`) vs `business_rules.md` BR-3.22/BR-3.25 and `phase_0_1_review.md` D-20/A-5; `software_requirements.md` O-7 default | Manual student creation still promises a one-time password that the import path was explicitly changed to forbid. Two contradictory credential-handoff policies. | Rewrite `POST /api/students` to return the created student only, with credential handoff via the same on-demand reset-link action; align O-7's default. |
| **X-14** | `database_schema.md` § 7 vs § 2.18 | § 7 lists the ledger index as `(attemptId, createdAt)`; § 2.18 defines `@@index([attemptId, resultRevisionAfter])`. | Correct § 7 to `(attemptId, resultRevisionAfter)`. |
| **X-15** | `software_requirements.md` § 1 (`[C]` "The teacher is the only administrative user in the application domain") vs the same section's actor table and A-1 | The sentence predates D-2′ and contradicts the existence of `ADMIN`/`SUPERADMIN`. | Rewrite: "the teacher is the only actor with academic authority; platform administration remains separate". |
| **X-16** | `implementation_roadmap.md` § 2 item 1.2 vs § 2 exit criteria | Item 1.2 mounts `/api/classes` returning a `200` list before data exists; the exit criteria forbid placeholder endpoints. | Scaffold modules without mounting, or mount behind an explicit `501`; pick one and state it. |
| **X-17** | `phase_0_1_review.md` § 9 (decision register) | D-2′ and D-24 are marked "Adopted" while A-1 is still awaiting approval; D-20 is "Proposed" while A-5 is open. | Mark every decision that depends on an A-item as "**Proposed — pending A-n**"; only an owner approval changes it to "Adopted". |
| **X-18** | `api_contracts.md` § 6 and § 11 vs `phase_0_1_review.md` § 5.2 (R-5) | The proposed `autosaveLimiter` is built with `createRateLimiter`, which is IP-keyed, so it re-creates the very NAT problem R-5 describes — at 120/min instead of 2 000/15 min. | Key the limiter by authenticated user/session (after `authenticate`), or omit it and rely on the global limiter plus the client cadence policy. |
| **X-19** | `database_schema.md` § 9 (seeding) and `implementation_roadmap.md` § 2 item 1.7 vs `prisma/seed.js` | Both say "seed in Phase 1 / deploy pipeline", but `seed.js` throws in production and without `ALLOW_DEMO_SEED` (F-15). | Specify a separate idempotent role seed that runs in production and creates no demo users. |
| **X-20** | `implementation_roadmap.md` § 2 exit criteria; `phase_0_1_review.md` § 3.3 item 2 | The "348 tests" figure is a snapshot that will drift; and `publish-results` is grouped with "score-changing endpoints" although it changes visibility (A-1-d). | Replace the count with "the suite is green"; move `publish-results` under `assessments:write`. |
| **X-21** | `system_architecture.md` § 5.1 (`requirePermission` row) | Says the permission table "is genuinely enforced" for teachers. No route calls `requirePermission` today (F-9); the statement is aspirational. | Reword to "**will be** enforced once the domain routers add `requirePermission`; until then `authorize` is the only effective gate". |

---

## 7. Explicit owner approval checklist

`[OWNER DECISION]` Nothing in this list is approved. A tick means the owner has explicitly accepted the stated text; silence is not acceptance.

### 7.1 A-1 — TEACHER role and authorization

| ID | Decision | Default recommended | Blocks |
| --- | --- | --- | --- |
| **A-1** | Adopt the `TEACHER` role, its 17 academic permissions (§ 3.3) and the two additive frontend routing branches (§ 3.6 items 5-6) | Approve | Phase 1 |
| **A-1-a** | `SUPERADMIN` excluded from academic routers (support via audited temporary promotion) | Exclude | Phase 1 |
| **A-1-b** | Who may grant/revoke `TEACHER`: `SUPERADMIN` only, or `ADMIN` (never on self) | `SUPERADMIN` only | Phase 1 (seed + runbook) |
| **A-1-c** | Add `enrollments:read`/`enrollments:write` permissions | Add | Phase 1 seed |
| **A-1-d** | `publish-results` requires `assessments:write` (not `grading:write`) | `assessments:write` | Phase 4-5 |
| **A-1-e** | Teacher gets no `audit-logs:read`, even scoped | No | Phase 1 |
| **A-1-f** | Accept the `webhooks:*` residual for `TEACHER` (same as students) | Accept | Phase 1 |
| **A-1-g** | One person cannot hold both `ADMIN` and `TEACHER` (single-valued role) | Accept limitation | Phase 1 |
| **A-1-h** | Production-safe role seed path (no demo users) + promotion runbook | Approve | Phase 1 |
| **A-1-i** | `/teacher/security` must exist before `getRoleSecurityUrl` points at it (F-32 loop) | Approve page in Phase 1 shell | Phase 1 |

### 7.2 A-2 — session lifecycle

| ID | Decision | Default recommended | Blocks |
| --- | --- | --- | --- |
| **A-2** | Replace the "config-only" remedy with "config + E-1…E-4", and authorize those edits to authentication-adjacent files | Approve | Phase 1 (env) / Phase 5 |
| **A-2-a** | `TOKEN_ACCESS_TTL` = 10 min | Approve | Deployment |
| **A-2-b** | Session lifetime T2 = 12 h absolute, non-sliding; `rememberMe` stays 30 d | Approve | Deployment |
| **A-2-c** | Product cap on exam duration T3 = 180 min (validator 1-180, not 1-600) | Approve | Phase 4 |
| **A-2-d** | Documented login lead T4 = 60 min | Approve | Operations |
| **A-2-e** | Fix **F-4** (dedupe key + `userId` mapping) — a two-line frontend auth fix, not in Phase 0.2 scope | Approve as a Phase 1 defect fix | Phase 5 (security) |
| **A-2-f** | Submission grace T5 = 30 s, separate from any session grace (there is none) | Approve | Phase 5 |

### 7.3 A-4 — student identifier

| ID | Decision | Default recommended | Blocks |
| --- | --- | --- | --- |
| **A-4** | Canonical identity = `StudentProfile.id` (UUID); external identifiers are attributes, never keys | Approve | Phase 1 |
| **A-4-a** | Store optional `massarCode`; confirm its legal basis and retention | Approve, nullable | Phase 1 |
| **A-4-b** | No invented national format; validate only length/charset until the owner supplies the rule | Approve | Phase 1 |
| **A-4-c** | `studentNumber` unique per owning teacher (adds `ownerTeacherId`) rather than globally | Per-teacher scope | Phase 1 (migration) |
| **A-4-d** | Identifier corrections recorded in `AuditLog`; dedicated history table deferred | Audit only | Phase 3 |

---

## 8. Updated blocker status

| Decision | Status at end of Phase 0.2 | What changed | What closes it |
| --- | --- | --- | --- |
| **A-1** | **OPEN — ready to close** | Permission matrix, route map, code-edit list and regression matrix are now concrete; eight sub-decisions isolated (§ 3.8) | Owner signs A-1 and A-1-a…A-1-i |
| **A-2** | **OPEN — re-scoped** | The configuration-only remedy is disproved (F-1, § 4.6). A-2 now requires an exception to the "no auth changes" constraint, plus the F-4 fix | Owner signs A-2 and A-2-a…A-2-f |
| **A-4** | **OPEN — ready to close** | Options compared; canonical strategy recommended; uniqueness scope and import order defined | Owner signs A-4 and A-4-a…A-4-d |
| **A-3** (limiter) | OPEN — unchanged, but scope widened | The proposed **autosave** limiter is IP-keyed and must be session-keyed or dropped (X-18) | Phase 1 for the limiter design; Phase 8 for the measured 30-client run |
| **Phase 1** | **BLOCKED** | Blocked by A-1, A-2 and now A-4 (X-7) | The three approvals above |

`[VERIFIED]` No prior decision has been removed or rewritten. `phase_0_1_review.md` § 9 remains intact; X-17 proposes status corrections only, which are not applied.

---

## 9. Exact implementation prerequisites for Phase 1

`[PROPOSED]` Phase 1 may start only when P-1…P-3 are signed and P-4…P-14 are scheduled. P-4…P-8 are code/data changes; P-9…P-14 are verification.

| # | Prerequisite | Depends on | Verification |
| --- | --- | --- | --- |
| **P-1** | Owner approves A-1 (matrix, routes, routing branches, sub-decisions) | — | Signed checklist § 7.1 |
| **P-2** | Owner approves A-2 (E-1…E-4, TTL values, F-4 fix authorization) | — | Signed checklist § 7.2 |
| **P-3** | Owner approves A-4 (canonical identity, both external fields, per-teacher scope) | — | Signed checklist § 7.3 |
| **P-4** | Production-safe, idempotent role/permission seed (`TEACHER` + 17 grants), with no demo users and a boot assertion | P-1 | Run twice on a disposable DB; `ADMIN`/`USER` grants byte-identical before/after |
| **P-5** | Migration 1 as amended: `student_profiles` with `massarCode`, `studentNumberNormalized`, `ownerTeacherId`, scoped unique index | P-3 | `prisma validate`; apply twice; `migrate deploy` reports no pending |
| **P-6** | `frontend/lib/roles.js` + `frontend/proxy.js` branches, and a `/teacher/security` page that exists | P-1 | Login as `TEACHER` lands on `/teacher`; `/account` does not loop |
| **P-7** | Session-lifetime plumbing E-1…E-4 and the F-4 fix | P-2 | Unit tests: configured TTL reaches DB `expiresAt` and both cookies; dedupe map keyed per user |
| **P-8** | Domain module scaffolding with `authorize('TEACHER')` + `requirePermission` wiring, mounted additively | P-1 | Regression matrix R-1…R-20 |
| **P-9** | `TOKEN_REFRESH_TTL` / `SESSION_TTL` documented in the env example with the `T3 + T4 + slack` rule | P-2 | Doc review; boot assertion fires on a too-small value |
| **P-10** | Test for the F-32 redirect loop (`TEACHER` → `/account`) | P-6 | Test fails before P-6, passes after |
| **P-11** | Existing suites green in both modes (memory and Redis), Biome clean, `next build` clean | P-4…P-8 | No skip increase; no weakened assertions |
| **P-12** | Import matching order and conflict codes (`IDENTIFIER_CONFLICT`) specified in `business_rules.md` before Phase 3 | P-3 | Doc review |
| **P-13** | Limiter design for autosave decided (session-keyed or none) | P-1 | Recorded decision; no IP-keyed autosave bucket in code |
| **P-14** | `task.md` updated with the Phase 0.2 outcome and the residual findings carried forward | — | This phase's entry appended |

`[PROPOSED]` P-4, P-5 and P-8 must land **together** in the first Phase 1 change set: a seeded role with no route is inert, a route with no role is unreachable, and a schema without the identifier decision is a migration to redo.

---

## Appendix — Findings index

| Finding | One line | Status |
| --- | --- | --- |
| F-1 | Refresh session decays on three clocks; DB and cookies hard-code 2 h | Open — A-2 |
| F-4 | Refresh dedupe key is `undefined` for all users (cross-user token share) | Open — A-2-e |
| F-5 | Role/permissions re-read per request | Verified, no action |
| F-6 | Session revocation enforced per request | Verified, no action |
| F-7 | `authorize` is a strict allowlist | Verified, no action |
| F-8 | `requirePermission` bypasses `ADMIN`/`SUPERADMIN` | Verified — enforces "authorize first" rule |
| F-9 | No route calls `requirePermission` today | Open — documented, Phase 1 |
| F-11 | `/api/users`, `/api/webhooks`, `/api/notifications` are not role-gated | Open — AC-31 correction |
| F-13 | `ADMIN` may assign `TEACHER` to self | Open — A-1-b |
| F-15 | `seed.js` cannot run in production | Open — A-1-h / P-4 |
| F-25/F-26 | `userId` undefined after a refresh | Open — A-2-e |
| F-32 | `/account` self-redirect loop for unknown roles | Open — A-1-i / P-6 |
| F-39 | No attempts/autosave/sweeper exists | Verified — scope statement |

**End of Phase 0.2 deliverable.**
---

# Addendum A — Phase 0.2.1: `ownerTeacherId` contradiction, A-2/F-4 re-verification, A-1 corrections (2026-11-01)

> **What this addendum is.** A correction pass over § 3, § 4, § 5, § 7 and § 8 of this document, produced by re-reading the seven Phase 0 architecture documents and re-inspecting the current implementation. **Nothing above this line has been edited.** Where Addendum A contradicts an earlier section, Addendum A supersedes it, and the superseded text is quoted verbatim so the correction is auditable.
>
> **What this addendum is not.** It is not an approval, not an implementation and not a Phase 1 start. No application code, auth code, Prisma schema, migration, dependency, test or database was changed; no state-mutating command was run.
>
> **Labels.** `[VERIFIED]` — directly supported by a source document or inspected implementation (file and line given). `[VERIFIED — derived]` — deterministic arithmetic over verified inputs. `[PROPOSED]` — a suggested design, **not** approved. `[OWNER DECISION REQUIRED]` — needs explicit owner approval before it may be treated as decided. `[UNVERIFIED]` — insufficient evidence.

## A1. Executive summary

`[VERIFIED]` **The central proposal of § 5 is architecturally invalid and must be withdrawn.** § 5 (line 476) proposes `StudentProfile.ownerTeacherId` plus `@@unique([ownerTeacherId, studentNumberNormalized])`. `database_relationships.md` § 3.10 states that "The academic domain adds **no** new relationship to the identity tables", and § 5 lists `StudentProfile.class` under "Explicit non-relationships" with the reason "membership must be `Enrollment`". A teacher-ownership foreign key from `student_profiles` to `users.id` is exactly such a relationship: an authority link attached to the student's profile row, where § 3.4 and `database_schema.md` § 2.4 place membership authority in `Enrollment` alone ("Enrollment is the sole authority for 'is this student in this class' — no `classId` column exists on `StudentProfile` or `User`"). The proposal was written as a migration-safety improvement; it is in fact a change to the project's stated identity/access model, and a decision-closure report cannot adopt it.

`[VERIFIED]` **It is also internally inconsistent with the 1:1 identity rule it claims to preserve.** `database_schema.md` § 2.3 makes `StudentProfile.userId` `UQ`, with `@@unique([userId])` — one profile per `User`. Under that constraint, a second teacher importing a student who already exists (matched by email, `business_rules.md` BR-3.16) cannot create a second profile, so per-teacher scoping protects nothing at creation time; the second teacher must be granted access through `Enrollment` regardless. The column therefore buys no isolation, while adding two workflows no requirement defines (ownership transfer, ownership-aware import).

`[VERIFIED]` **The student-identifier decision can be closed with no new column.** Global `@@unique([studentNumber])` — already the documented rule in `database_schema.md` § 2.3 and `api_contracts.md` § 3 — is sufficient for the single-institution MVP, provided the normalisation rule and the single-institution assumption are stated explicitly. Reuse across academic years and any future multi-institution scope remain owner decisions (A-4-e, A-4-f).

`[VERIFIED]` **A-2's configuration-only remedy remains disproved, and "raise T1" is not its replacement.** `system_architecture.md` § 5.3 already records that a server-side refresh cannot persist cookies. The five frontend route handlers that call `verifySession` (`app/api/auth/session-check`, `app/api/notifications/*`) never write `accessToken`, and `proxy.js` excludes `/api`. § 4.4 (line 344) computes refresh volume as a function of T1 ("with T1 = 10 min, ~3/min"), contradicting its own preceding sentence that "autosave cadence, not T1, dominates request volume": with no cookie persistence, a route-handler request after expiry refreshes on **every** request, so T1 changes nothing in the exam path. The "~90 → ~10 refreshes" figure in § 4.5 is `[UNVERIFIED]` and, as written, false.

`[VERIFIED]` **F-4 is a live cross-user token-disclosure defect and a Phase 1 prerequisite, not a Phase 5 item.** `frontend/data-access/auth/dal.js:15` keeps `inFlightRefresh` at module scope; line 90 keys it on `accessDecoded.id`, a property absent from the session payload (which carries `userId`, `role`, `permissions`, `exp`, `sessionId` — `backend/src/core/middlewares/auth.middleware.js:106-114`), so the key is the string `"undefined"` for every session in the process. Two concurrent proactive refreshes from different users share one promise, and the waiter receives the first caller's `accessToken` and then loads that user's profile through `getUser()`. § 8 schedules the fix for Phase 5.

`[VERIFIED]` **Two counts in § 7/§ 8 are wrong.** § 3.3 grants **15 academic** permissions plus **2 account** permissions (`profile:read`, `profile:write`) — 17 granted, not "17 academic" (line 581). The A-1 sub-decision table has **nine** items (`A-1-a`…`A-1-i`), not "eight" (line 620).

`[VERIFIED]` **`ADMIN` can still grant itself `TEACHER`.** `backend/src/modules/auth/services/admin.service.js:148-190` guards only assignments involving `SUPERADMIN` (line 158) and a `SUPERADMIN` target (line 172); there is no self-assignment guard. `A-1-b` asks the owner *who may grant `TEACHER`* but states no implementation requirement; A6.1 closes that gap.

**Verdict: Phase 1 is BLOCKED (NO-GO).** The analysis is complete; three owner approvals are outstanding (A-1, A-2, A-4), and A-4 can no longer be closed by the text of § 5 because that text proposes a relationship the architecture forbids. The blocker is a *decision*, not missing investigation: § A8 states what must be signed and what each signature unlocks.

## A2. The confirmed contradiction, with exact documentary evidence

### A2.1 Governing passages (verbatim)

**1. `database_relationships.md` § 3.10 (line 264):**

> The academic domain adds **no** new relationship to the identity tables. `User → UserRole` already exists and now carries a fourth system role, `TEACHER` (Phase 0.1 D-2′), alongside `SUPERADMIN`/`ADMIN`/`USER`. The separation is expressed through `role_permissions`, not through new tables or columns: a teacher owns academic rows through `ClassGroup.teacherId` / `Assessment.teacherId` (the existing ownership chain), while platform-admin capability stays in the untouched `ADMIN` permission set. No academic table references a role, and no query in this document filters by role name — authorization is decided in Express, not in the schema.

**2. `database_relationships.md` § 3.4 (line 228):**

> ### 3.4 Enrollment is the single source of class membership
>
> - No `StudentProfile.classId`.
> - No `User.classId`.
> - Availability check = `EXISTS (enrollment ACTIVE for classGroupId in version.assignedClasses)`.
>
> This keeps results correct after a student changes class: old attempts stay tied to the enrollment that authorized them.

**3. `database_relationships.md` § 5 (line 289), rows:**

> | `StudentProfile.class` | Explicitly forbidden: membership must be `Enrollment`. |
> | `User.studentNumber` | Student-specific data belongs in `StudentProfile`, keeping the auth user model untouched. |

Reinforced by `database_schema.md` § 2.4:

> Enrollment is the sole authority for "is this student in this class" — no `classId` column exists on `StudentProfile` or `User`.

and by `database_schema.md` § 2.3:

> | userId | String | FK → `users.id`, `onDelete: Cascade`, **UQ** (1:1 identity) |
> - UQ: `@@unique([userId])`, `@@unique([studentNumber])`

### A2.2 The conflicting proposal (verbatim)

§ 5, line 476:

> **Why uniqueness is scoped per teacher for `studentNumber`.** `[PROPOSED]` Add `StudentProfile.ownerTeacherId String` (FK → `users.id`, `onDelete: Restrict`, not null) and `@@unique([ownerTeacherId, studentNumberNormalized])`. This is one column and one index, it matches the existing ownership model (`ClassGroup.teacherId`, `Assessment.teacherId`), and it makes multi-teacher/multi-institution safe without a redesign.

§ 5, line 478:

> `[PROPOSED]` If the owner prefers zero new columns in migration 1, the fallback is: global `@@unique([studentNumber])` **plus** a documented limitation, and the `ownerTeacherId` column added in the same migration as `Enrollment` (Phase 2).

The amended migration (lines 516, 524), the A-4-c decision (line 611) and prerequisite P-5 (line 640) all embed the same column.

### A2.3 Why the two cannot both stand

`[VERIFIED]` The proposal's own justification is the contradiction: it claims to "match the existing ownership model (`ClassGroup.teacherId`, `Assessment.teacherId`)". § 3.10 says that model **is** the ownership chain and that no new relationship to the identity tables is added. `ClassGroup.teacherId` and `Assessment.teacherId` relate academic rows to `User`; `StudentProfile` is the one academic table the architecture singles out as identity-shaped (1:1 with `User`, carrying the login identity's name). Adding `ownerTeacherId` to it:

1. creates a second authorization path to the same student — `Enrollment` and teacher ownership — and the two can disagree;
2. makes a student row carry a teacher identity reference, which is the pattern § 3.10 and § 5 exist to exclude;
3. adds `onDelete: Restrict` from `users.id` into `student_profiles`, turning teacher offboarding into a data-migration prerequisite rather than an authorization change.

`[UNVERIFIED]` No document forbids `StudentProfile` from referencing `users.id` at all — it already does, via `userId`. The violation is narrower and still decisive: the proposal adds a **teacher-authority** relationship, whereas § 3.4, § 5 and § 2.4 place membership authority in `Enrollment` and § 3.10 confines the academic domain's identity surface to `userId`.

### A2.4 What the code says

`[VERIFIED]` The codebase contains no academic domain yet (`phase_0_1_review.md` § 2; `phase_0_2` finding F-39: "No attempts/autosave/sweeper exists"). There is therefore no implementation evidence for or against `ownerTeacherId`: the contradiction is purely architectural. This is also why the remedy is cheap — nothing has to be un-migrated, so the decision can be taken on architecture alone.

`[VERIFIED]` No existing code depends on teacher ownership of student rows. `backend/src/core/middlewares/tenant.middleware.js` is a no-op extension point. `D-4` (`system_architecture.md` § 5.2) derives teacher access to an attempt from **assessment** ownership ("teacher access only if the attempt's version belongs to an assessment owned by the teacher") and student access from `studentProfile.userId === req.user.userId`. No guard reads a teacher field on a profile.

`[VERIFIED]` `User.roleId` is single-valued, so one person cannot hold `ADMIN` and `TEACHER` at once — relevant to A-1-g, not A-4.

## A3. `ownerTeacherId` impact analysis

### A3.1 The five required questions

**Q1 — Does it create a new relationship between an academic-domain entity and an identity table?**

`[VERIFIED]` Yes. `StudentProfile.ownerTeacherId → users.id` relates an academic table (`student_profiles`) to the identity table (`users`), with `onDelete: Restrict`. § 3.10 states the academic domain adds no new relationship to the identity tables. The relationship is also new in kind: `userId` expresses identity (who logs in), `ownerTeacherId` expresses authority (who may act). Authority over a student is modelled by `Enrollment` plus `ClassGroup.teacherId`.

**Q2 — Does it introduce profile-level membership, directly or indirectly?**

`[VERIFIED]` Indirectly, and unavoidably. Class membership stays in `Enrollment`, but membership of a *teacher's roster* becomes a property of the profile. `database_relationships.md` § 5 forbids `StudentProfile.class` because "membership must be `Enrollment`"; `ownerTeacherId` is the same construct one level up (roster instead of class), reproducing the pattern § 5 excludes.

**Q3 — Does it violate the existing architecture as documented?**

`[VERIFIED]` Yes, on three counts: § 3.10 (no new identity relationship), § 3.4 with § 2.4 (Enrollment is the sole membership authority), § 5 (profile-level membership is an explicit non-relationship). It also conflicts with `software_requirements.md` § 1 ("There is no institutional hierarchy (Filière → Niveau → Groupe) in the MVP. Classes are independent groups.") by introducing a roster grouping that is neither a class nor an institution.

**Q4 — Can the teacher-ownership requirement be fulfilled without violating these constraints?**

`[VERIFIED]` Yes, because **the requirement does not exist in the documentation.** Every documented access rule derives teacher authority from classes or assessments:

| Document | Rule |
| --- | --- |
| `database_relationships.md` § 3.10 | Teacher owns academic rows via `ClassGroup.teacherId` / `Assessment.teacherId` |
| `system_architecture.md` § 5.2 (D-4) | `loadOwnedAssessment` / `loadOwnAttempt` — assessment-derived |
| `api_contracts.md` line 41 | "Every teacher route applies an ownership guard (`D-4`)" |
| `software_requirements.md` § 1 | Teacher "Owns classes, students, content, grading and appeals" — capability scope, not identity |

`[VERIFIED]` The only requirement the column would serve is uniqueness scoping for `studentNumber` ("Why uniqueness is scoped per teacher"). That is a uniqueness question, not an ownership question, and it already has a documented answer: `database_schema.md` § 2.3 (`@@unique([studentNumber])`, "unique when present") and `api_contracts.md` § 3 (PATCH must keep it "unique when non-null"). The architecture chose global uniqueness and accepted the single-institution assumption.

**Q5 — If not, which rule would need explicit amendment?**

`[VERIFIED]` Adopting `ownerTeacherId` would require the owner to amend, in writing: `database_relationships.md` § 3.10 (exception for a teacher-ownership FK), § 3.4 (membership authority becomes "Enrollment **or** profile ownership"), § 5 (delete the profile-level-membership prohibition), and `database_schema.md` § 2.3/§ 2.4. That changes the project's identity/access model; it is not a migration detail. It is not authorized here and is not proposed.

### A3.2 What the column would actually do (if approved)

`[VERIFIED — derived]` Assume it were added. Then, by `StudentProfile.userId @unique` (schema § 2.3):

| Situation | With `ownerTeacherId` | Without it (documented model) |
| --- | --- | --- |
| Student in two teachers' classes | One profile, one owner; the non-owner teacher must still read it via `Enrollment`, so the column does not gate access | One profile; both teachers reach it through their classes |
| Second teacher imports an already-existing student (BR-3.16 email match) *(**2026-11-06**: an email match no longer reaches either resolution — it is refused with `SKIP` only, so this row now contrasts the two identifier-based resolutions; see `phase_0_2_3_owner_decisions.md` § 21.2)* | `CREATE` illegal (`userId` unique); `UPDATE_EXISTING` silently keeps teacher 1 as owner, so teacher 2 sees a student "owned" by someone else | `ENROLL_EXISTING`; both teachers see the roster they enrolled in |
| Teacher leaves | `onDelete: Restrict` blocks deletion; ownership must be reassigned by a job no requirement defines | Nothing to reassign |
| Class handover | Ownership and enrollments can disagree permanently | Enrollment is the only truth |
| One teacher, two schools (post-MVP) | `(ownerTeacherId, studentNumber)` still cannot produce a second profile per `User` without dropping `userId` uniqueness — a second migration | Deferred to `Organization` (`software_requirements.md` § 10) |

`[VERIFIED]` The second row is decisive: with `userId @unique` in place, per-teacher uniqueness scoping is unreachable for an existing student, so the column's stated purpose is not achieved by the column.

### A3.3 Consequences of withdrawal

`[PROPOSED]` Withdrawing the column costs nothing in use: no code reads it, no migration contains it, and no document other than this report mentions it. It removes one column, one index, one FK and one `RESTRICT` from migration 1 and removes two undefined workflows (ownership transfer, ownership-aware import) from the design. The only thing it was meant to buy — protection against a future multi-institution deployment — is explicitly deferred by `software_requirements.md` § 10.
## A4. `[PROPOSED]` alternatives and trade-offs

`[PROPOSED]` Four identity/ownership shapes were compared. None is approved. All four are compatible with everything except one specific rule each, named in the "what it would change" column.

| # | Model | Student identity | Who may act on a student | What it would change | Assessment |
| --- | --- | --- | --- | --- | --- |
| **A-α** | Teacher-owned profile (the § 5 proposal) | `StudentProfile` + `ownerTeacherId` | Owning teacher for the profile; enrollments for classes | `database_relationships.md` § 3.4, § 3.10, § 5; `database_schema.md` § 2.3 | **Rejected** — see A2/A3; unreachable for existing students under `userId @unique`, and contradicts three documented rules |
| **A-β** | Institution-owned profile | `StudentProfile` + `organizationId` | Any teacher in the same institution whose class the student is enrolled in | Adds `Organization` + `OrganizationMember` now; `software_requirements.md` § 1 forbids institutional hierarchy in the MVP | **Rejected for MVP** — premature; the documented extension path (`software_requirements.md` § 10) already covers it |
| **A-γ** | Shared identity profile, access via classes (**the documented model**) | `User` 1:1 `StudentProfile`, global `studentNumber` uniqueness | Any teacher who owns a class the student is `ACTIVE`-enrolled in; students act on themselves via `studentProfile.userId` | Nothing — this *is* the current architecture | **Recommended** `[OWNER DECISION REQUIRED]` A-4 |
| **A-δ** | Global person + membership-only access + deferred institution scope | As A-γ | As A-γ | Same as A-γ, plus an explicit statement that the deployment is one institution | **Recommended framing** for A-γ, because it makes the uniqueness assumption explicit rather than implicit |

`[VERIFIED]` A-γ's access rule is exactly what `D-4` already specifies: teacher authority is assessment-derived, student authority is `studentProfile.userId === req.user.userId`. No new guard is needed and no column is added.

`[PROPOSED]` Under A-γ the only open question is the *scope* of `studentNumber` uniqueness (A3.2 showed that per-teacher scope is meaningless). The three real options:

| Option | Rule | Consequence | Verdict |
| --- | --- | --- | --- |
| **U-1** | Global unique on the normalised value | One institution per deployment; the same number can never label two students; a number reused next year fails until the old profile is edited | **Recommended** for MVP |
| **U-2** | Unique per academic year | Requires a non-null `academicYearId` on `StudentProfile` or `Enrollment`; today `ClassGroup.academicYearId` is **nullable** (`database_schema.md` § 2.2), so it cannot anchor a key | Rejected until the year model is mandatory |
| **U-3** | Unique per enrollment | Two students may share a number in different classes; global duplicate detection is lost; import matching by number becomes ambiguous | Rejected |

`[OWNER DECISION REQUIRED]` U-2 is the only option that accommodates per-year renumbering, and it needs a schema change the phase plan does not have. Choosing U-1 is therefore a decision about the institution's numbering practice, not a technical preference: if the school reuses numbers every year, U-1 will eventually reject a legitimate new student.

## A5. `[OWNER DECISION REQUIRED]` register

Every item below is unresolved in the documentation, unresolved by this addendum, and cannot be inferred from code. Silence is not approval.

| ID | Decision | Recommended default | Blocks |
| --- | --- | --- | --- |
| **DEC-1** | Withdraw `StudentProfile.ownerTeacherId`; adopt A-γ (shared profile, access via `Enrollment`, teacher authority via classes/assessments) | Withdraw and adopt A-γ | Phase 1, migration 1 |
| **DEC-2** | `studentNumber` uniqueness scope: U-1 global (one institution) | U-1 | Migration 1 |
| **DEC-3** | Is one deployment one institution, and are student numbers institution-wide and never reused? | Yes (stated explicitly in the docs) | Migration 1 |
| **DEC-4** | Is a national identifier (`massarCode` / CNE) collected at all in the MVP? | No separate column; `studentNumber` is the only external identifier | Migration 1 |
| **DEC-5** | `ADMIN` cannot assign or revoke `TEACHER`; only `SUPERADMIN` may, and nobody may change their own role | As stated | Phase 1 |
| **DEC-6** | Access-token T1 = 10 min, session T2 = 12 h absolute, T3 = 180 min, T4 = 60 min, T5 = 30 s | As stated | Phase 1 |
| **DEC-7** | Authorise the A-2 code changes (E-1…E-5), which are a documented exception to "no auth changes" | Authorise | Phase 1 |
| **DEC-8** | Fix F-4 in Phase 1, before any academic route renders user data | Fix in Phase 1 | Phase 1 |
| **DEC-9** | Persist the refreshed access token from route handlers so T1 actually reduces refreshes | Yes | Phase 1 (exam path), not migration 1 |
| **DEC-10** | Import: an email match whose name or identifier disagrees must not merge; the row goes to manual review | As stated *(extended 2026-11-06: **every** email match is now refused outright, not only a disagreeing one — `SKIP` only, and no identifier comparison can rescue it; see `phase_0_2_3_owner_decisions.md` § 21.2)* | Phase 2 |

## A6. A-1, A-2 and A-4 blocker status

### A6.1 A-1 — TEACHER role and authorization boundaries

**Current documented rule.** `[VERIFIED]` `software_requirements.md` § 1 requires a dedicated `TEACHER` role with no platform-administration capability; NFR-21 requires least privilege and forbids any teacher-accessible route from reading or mutating platform users, roles, invitations, API keys, webhooks or audit logs, and forbids `ADMIN` from gaining academic capability. `api_contracts.md` § 1.1 gives the route-by-role matrix.

**Implementation evidence.** `[VERIFIED]` Role resolution is DB-driven: `auth.middleware.js` loads `user.userRole` and that role's permissions into `req.user.role` / `req.user.permissions`, so adding a `TEACHER` row needs no code change to work. `authorize` is a strict allowlist; `requirePermission` bypasses only `ADMIN`/`SUPERADMIN`. `ADMIN` therefore cannot pass `authorize('TEACHER')`, which is the correct direction for NFR-21.

**Corrections to § 3 and § 7.** `[VERIFIED]`

1. **Count.** § 3.3's academic table has 15 rows; `profile:read`/`profile:write` are account permissions, not academic ones. The correct sentence is "15 academic + 2 account = 17 granted permissions".
2. **Sub-decisions.** There are nine (`A-1-a`…`A-1-i`). Line 620's "eight" is wrong, and A-1's own text ("A-1-a…A-1-i") already contradicts it.
3. **Permission names diverge from `api_contracts.md`.** § 3.3's `assessments:write` covers result publication and `appeals:write` covers appeal decisions, but `api_contracts.md` § 1.1 gates `publish-results` and `appeals/decide` on `grading:write`. Since `TEACHER` holds both, no security difference exists today; the divergence is still a documentation defect (X-26, X-27) and must be resolved in favour of one spelling before routes are written.
4. **`/api/attempts*` teacher verbs.** `api_contracts.md` § 1.1 places override/void/finalize under the teacher column of `/api/attempts`, while § 3.4 of this report treats attempts as student-only. Both can be true (teacher routes exist, student routes are self-scoped), but the matrix must say so explicitly, otherwise Phase 1 will implement one and test the other.

**Role assignment — the correction § 3 does not state.** `[VERIFIED]` `admin.service.js:148-190` allows an `ADMIN` to assign `TEACHER` to any account, including its own. Because `User.roleId` is single-valued, that is a capability **swap** (lose `ADMIN`, gain academic access), not stacking. The acceptance criteria (`AC-31`) do not cover it. `[PROPOSED]` Guard shape:

```text
// [PROPOSED] admin.service.js — updateUserRole, before any write
if (actorRole !== 'SUPERADMIN') {
  if (targetRoleName === 'TEACHER') throw AppError('Forbidden', 403);
  if (targetUser.roleName === 'TEACHER') throw AppError('Forbidden', 403);
}
if (targetUserId === actorUserId) throw AppError('Cannot change own role', 403);
```

Either half alone is insufficient: the first stops escalation, the second stops self-demotion into academic access. `[OWNER DECISION REQUIRED]` DEC-5 fixes the policy; `A-1-b` fixes only the "who" question.

**Tests required** (none exist today — `frontend/__tests__` holds a single component test; `backend/src/__tests__` has no role-assignment suite): `ADMIN → TEACHER` on self → 403; `ADMIN → TEACHER` on another user → 403; `ADMIN → USER` on another user → 200 (unchanged); `SUPERADMIN → TEACHER` → 200; `SUPERADMIN` revokes `TEACHER` → 200; `ADMIN → SUPERADMIN` still 403; `SUPERADMIN` changes own role → 403; the change is visible on the next request (role is read per request).

**Owner decision required:** A-1, A-1-a…A-1-i plus DEC-5.
**Blocks:** Phase 1 (role seed and routing branches).

### A6.2 A-2 — authentication and session lifecycle

#### A6.2.1 Where the session lifetime actually lives

`[VERIFIED]` Six database-expiry sites, all `rememberMe ? 30 d : 2 h`:

| Function | Line | `rememberMe` source |
| --- | --- | --- |
| `login` | 446 | controller (`!!body.rememberMe`) |
| `loginWithOAuth` | 659 | **function default `true`**, but every controller call passes a boolean → default is dead code that would mint a 30-day session if a new caller appeared |
| `refresh` | ~897 | `storedToken.rememberMe` (rotation path — forbidden on exam paths) |
| `googleLogin` | 1237 | controller (`!!body.rememberMe`) |
| `verifyMfa` | 1521 | MFA challenge |
| `finalizePasskeyLogin` | 1731 | function default `false` |

`[VERIFIED]` Three cookie setters, each hardcoding the same pair: `backend/.../auth.controller.js:21-31` (`maxAge` 2 h / 30 d, used by login, register, OAuth, MFA, passkey and the two WebAuthn challenge cookies), `frontend/lib/session.js:32-45` (`createSession`, called from `frontend/actions/auth.js:179-236`, 2 h refresh / 15 min access), and `proxy.js` (~169, 15 min). The backend sets the **access** cookie with the **refresh** lifetime (lines 73-81), so its own cookies disagree with T1.

`[VERIFIED]` The login response (`auth.controller.js:82-92`) returns `user`, `accessToken`, `refreshToken`, `rememberMe` — **no expiry**. Any frontend that must honour T2 therefore needs an additive field (E-3).

`[VERIFIED]` `refreshAccessOnly` (line 985) rejects on `expiresAt`; line 1018 reuses `sessionId`, so the identifier is stable across exam-path refresh. `/auth/session-status` is skipped by the global limiter (`distributed-limiter.middleware.js:47-77`).

#### A6.2.2 Refresh volume — the corrected arithmetic

`[VERIFIED]` Five request classes reach the backend:

| Class | Path | Refreshes on expiry? | Persists the new token? |
| --- | --- | --- | --- |
| Document navigation | `proxy.js` (matcher excludes `/api`) | Yes | **Yes** |
| Server action | `proxy.js` → action → `verifySession()` | Yes | Yes (proxy) |
| Route handler `/api/*` | no proxy → `verifySession()` | Yes | **No** |
| Direct browser → Express | none in the current app | n/a | n/a |
| Server component render | `verifySession()` | Yes | **No** |

`[VERIFIED]` Autosave is a Next route handler (`system_architecture.md` § 4.3), so during an exam it lands in the "no persistence" row: after the token expires, **every** autosave performs one `/auth/refresh` (`access_only`) plus its own business call. T1 does not enter that arithmetic.

`[VERIFIED — derived]` 30 students, 90-minute exam, 30-second autosave: 180 saves per student → 5 400 saves and 5 400 refreshes. Per 15-minute window: 30 students × 2 saves/min × 2 requests = **120 req/min ≈ 1 800 per window**, before page loads and `getUser()` calls, against a global budget of 2 000 (`distributed-limiter.middleware.js`). At a 10-second cadence the figure triples and the class hits `429`.

`[VERIFIED — derived]` With token persistence in route handlers and T1 = 10 min: refreshes fall to ≈ 9 per student (270 per class per exam), halving the window to ≈ 900 and leaving the limiter margin intact. **Persistence is what makes the 90 → 10 claim true**; T1 alone does not.

`[UNVERIFIED]` Real classroom cadence, NAT fan-out and page-load rate. The estimate must be confirmed by a measured 30-client run (Phase 8 in the roadmap; Phase 1 for the limiter design).

#### A6.2.3 T1–T5

`[PROPOSED]` The values in § 4.5 survive re-verification, with one correction and one addition:

| Duration | Value | Status |
| --- | --- | --- |
| **T1** access token | 10 min | Keep — justified because revocation and role are read from the DB on every request (`auth.middleware.js:34-42`), so T1 widens only the replay window |
| **T2** session | 12 h absolute, non-sliding | Keep — covers login 08:00 → exam 14:00–15:30; `software_requirements.md` NFR-23 still says "8 h" and must be aligned (X-31) |
| **T3** exam cap | 180 min | Keep — publish validator currently allows 1–600 min |
| **T4** login lead | 60 min | Keep — 720 − 180 = 540 min of slack |
| **T5** submit grace | 30 s | Keep — deadline concern, not session recovery |
| **T-persist** *(new)* | Persist the refreshed token in route handlers | `[OWNER DECISION REQUIRED]` DEC-9 — without it, T1 has no effect on exam-path volume |

`[VERIFIED]` Correction to § 4.5: the claim "10 min cuts exam-path refreshes from ~90 to ~10 per student" is only true with T-persist. Without it the count is driven by autosaves (180 per student at 30 s). The table in § 4.5 must say so, and `system_architecture.md` § 5.3, which already states that "a server-side refresh cannot persist cookies", must stop implying otherwise one paragraph earlier.

`[VERIFIED]` Additional T2 obligation: the value must be applied at all six DB sites, all three cookie setters and the PASETO lifetime, or the session will expire at three different times. `[PROPOSED]` One configurable value, one helper per layer, and the WebAuthn challenge cookies keep their explicit 5-minute override (`auth.controller.js:553-593`) — the shared helper must not force `expires`, or those overrides will behave inconsistently.

#### A6.2.4 F-4 — root cause and deduplication design

`[VERIFIED]` **Root cause, in four parts:**

1. `frontend/lib/session.js` `decrypt()` returns `json.data.user`, and the `session-status` payload carries `userId`, not `id` (`auth.middleware.js:106-114`). `session.js:107` therefore produces `userId: undefined`.
2. `dal.js:90` calls `dedupeRefresh(accessDecoded.id, fn)`; `.id` is also absent, so `dedupeRefresh` stores under `String(undefined)` — one shared key for the whole process.
3. `inFlightRefresh` is module-scoped (`dal.js:15`), so the key is shared across users **and** sessions.
4. The promise resolves with the first caller's refresh result; every later waiter receives that user's `accessToken`, and `getUser()` then loads that user's profile.

`[VERIFIED — derived]` Impact: wrong-user data is rendered to the waiter's page, and any subsequent mutation from that request runs as the first user. Trigger conditions are ordinary — two concurrent proactive refreshes inside the 15-second window — and a class logging in together then expiring together makes them likely, not theoretical. Severity: **High** (confidentiality and integrity).

`[VERIFIED]` Two aggravating factors: dedupe is applied only in the proactive branch (Case 3), so Cases 1–2 refresh without any coordination; and `refreshAccessOnly` itself calls `decrypt`, costing an extra `/auth/session-status` per refresh.

`[PROPOSED]` **Design.** Key the map on `sessionId`.

- `sessionId` is present in the payload (`session-status` spreads `req.user`), is **per session**, and is stable across `access_only` (line 1018 reuses it). Two sessions of the same user must not share a promise, which rules out `userId`; a refresh-token fingerprint would require hashing a secret and changes on rotation.
- If `sessionId` is absent, **do not dedupe** — call `fn()` directly. Never fall back to a constant key.
- Delete the entry in `finally` (already done) and never cache a rejection; add a bounded timeout so a hung refresh cannot pin the entry forever.
- Fix `session.js:107` to `userId: decoded.userId`, and have `refreshAccessOnly` return `userId` and `sessionId` so the caller never re-derives them.
- Optionally extend dedupe to Cases 1–2, keyed the same way; that is a volume optimisation, not part of the correctness fix.

`[PROPOSED]` **Tests** (Vitest, frontend; no mocking framework beyond `vi.fn` is needed):

1. Two concurrent calls with different `sessionId` values issue two `fetch` calls and each receives its own token.
2. Two concurrent calls with the same `sessionId` issue one `fetch` call and both receive the same token.
3. A payload without `sessionId` never dedupes (two calls, two fetches).
4. A rejected refresh is not cached; the next call retries.
5. `decrypt` maps `userId` correctly, and `verifySession` exposes it.
6. Case 3 with `result.success === false` must not return the stale token as success.
7. A refresh whose `/auth/session-status` follow-up fails does not leak the previous user's identity.

`[OWNER DECISION REQUIRED]` DEC-8. **Blocks:** Phase 1 — not Phase 5, because Phase 1 is the first phase that renders academic data behind `getUser()`.

### A6.3 A-4 — student identity (status after A2/A3)

`[VERIFIED]` **Documented rule:** `software_requirements.md` O-3 leaves the identifier open with the default "Optional `studentNumber` (unique when present), no format assumption"; `database_schema.md` § 2.3 implements exactly that; `business_rules.md` BR-3.14 requires name + email for creation and does **not** require any identifier; `api_contracts.md` § 3 states PATCH must keep it "unique when non-null".

`[VERIFIED]` **Conclusion of this addendum:** the documented rule is internally consistent and needs no new column. A-4's earlier blocking status came from the `ownerTeacherId` proposal, not from the requirement. With that withdrawn, A-4 reduces to three statements the owner must confirm: one institution per deployment (DEC-3), numbers are institution-wide and not reused (DEC-2), and no separate national-identifier column in migration 1 (DEC-4).

`[PROPOSED]` **Normalisation.** `studentNumberNormalized` (trim, collapse internal whitespace, uppercase) plus `@@unique` on it, because Prisma has no case-insensitive unique constraint without a `citext` extension the docs never adopt. Store the raw value for display.

`[PROPOSED]` **Privacy.** A Massar/CNE value is a national identifier. Storing one is a data-protection decision with a legal basis, retention and erasure implication that no document states (`database_relationships.md` § 3.11 already defers erasure to an out-of-scope anonymisation job). Collecting it must not become a prerequisite of the MVP: BR-3.14 does not need it, import can match on email, and `studentNumber` can hold whatever identifier the institution already uses. `[OWNER DECISION REQUIRED]` DEC-4. *(2026-11-06: "import can match on email" no longer supports this argument — an email owned by an existing `User` now refuses the row rather than matching it. The surviving key is the number lookup of BR-3.14; the conclusion is unaffected.)*

`[PROPOSED]` **Import matching, made deterministic.** `business_rules.md` BR-3.16 orders matching email → student number → name; BR-3.17 defaults an `EXISTING_STUDENT` match to `ENROLL_EXISTING`. Two gaps follow: an email match can silently merge two different people who share a family address (`User.email @unique` means a sibling cannot have their own account with that address, and BR-3.18a blocks creation), and an identifier match can attach a row to the wrong profile when the number was mistyped. Proposed order, with an explicit conflict gate:

| Step | Match found | Action | Conflict condition |
| --- | --- | --- | --- |
| 1 | duplicate inside the file | `SKIP` + report | same number, or same email, two names |
| 2 | existing profile by normalised `studentNumber` | `ENROLL_EXISTING` | row email owned by **any** existing `User` → the row is an **email conflict**: refused, `SKIP` only, `STUDENT_EMAIL_TAKEN`, regardless of the number match (amended 2026-11-06, § 21.2 — the earlier `IDENTITY_CONFLICT` outcome is superseded) |
| 3 | existing `User` by email, with `StudentProfile` | `ENROLL_EXISTING` after name check *(**Superseded 2026-11-06**: an email match never enrols — the row is an email conflict, `SKIP` only, even with a legitimate `StudentProfile`. See § 21.2.)* | row carries a number owned by another profile → `IDENTIFIER_CONFLICT`; names materially different → `IDENTITY_CONFLICT` *(moot for an email match: the email collision alone decides the row)* |
| 4 | existing `User` by email, without `StudentProfile` (staff account) | `INVALID_ROW` | always (`STUDENT_EMAIL_TAKEN`, uniform for every owner — the `PRIVILEGED_EMAIL_CONFLICT` marker is withdrawn, `phase_0_2_3_owner_decisions.md` § 20.2) |
| 5 | no match | `CREATE` | email already used → `STUDENT_EMAIL_TAKEN` (BR-3.18a; the code is fixed by `phase_0_2_3_owner_decisions.md` § 20.1 — the provisional name `EMAIL_CONFLICT` is not used) *(2026-11-06: this is a first-class refusal, not merely a condition on `CREATE`. An owned email blocks the row and fixes its resolution at `SKIP`; `CREATE` is never legal — § 21.1.)* |
| 6 | already enrolled in the target class | `SKIP` | — |

`[PROPOSED]` Every conflict row is reported and never auto-resolved; the teacher resolves it explicitly. This keeps BR-3.16's order while preventing the one outcome the rules currently allow: merging a sibling into an existing student's profile. `[OWNER DECISION REQUIRED]` DEC-10.

> **Amended 2026-11-06** (`phase_0_2_3_owner_decisions.md` § 21). Email is no longer a **matching** key, only a **refusal** key: step 3 is superseded, and step 2 survives only for a row whose email is owned by no existing `User`. The table's "email → student number → name" ordering is therefore read as "email blocks first; the surviving identifier comparison is the number lookup of BR-3.14". The only legal resolution for any email conflict is `SKIP`, uniform across roles and statuses, so the row's available actions reveal nothing about the owner. *(Extended 2026-11-06, § 22: the email check also precedes `IN_FILE` classification for the row's primary error and legal resolution, an illegal resolution is refused with the existing `400 VALIDATION_FAILED` mechanism, and a coincident `ALREADY_ENROLLED` cannot bypass the refusal — the row is counted in `skippedCount`, never in `createdCount`/`enrolledCount`. Whether such a row also carries a `duplicateKind` value remains unspecified.)*

`[VERIFIED]` Consequence to state plainly: a sibling with no distinct email address cannot be added as a student under the current rules. That is a product limitation, not a bug, and it needs the owner's acknowledgement rather than a workaround (invented placeholder addresses would create unreachable accounts and a second identity space).
## A7. Cross-document impact matrix

`[VERIFIED]` No architecture document was modified by this addendum. The table records what *would* need editing once the owner decides, so the edit can be applied in one pass later.

| Document | Section | Impact | Triggered by |
| --- | --- | --- | --- |
| `software_requirements.md` | § 1 actors ("only administrative user in the application domain", while the same table lists `ADMIN` as institution administrator) | Wording contradiction, independent of A-4 | A-1 |
| `software_requirements.md` | § 9 O-3, O-7 | O-3 default now needs the institution-scope sentence; O-7 still recommends a temporary password that BR-3.25 replaced | DEC-3, DEC-4, X-13 |
| `software_requirements.md` | NFR-23 | Says "default deployment value 8 h" where A-2 now says 12 h | DEC-6 |
| `software_requirements.md` | AC-31 | Asserts `403` from `/api/users`, `/api/webhooks` etc., which the route map does not enforce | A-1 |
| `system_architecture.md` | § 5.3 | Already correct that a refresh cannot persist cookies; must stop implying T1 alone reduces refreshes | DEC-9 |
| `system_architecture.md` | § 5.2 (D-4) | Unaffected — it is the rule that *supports* withdrawing `ownerTeacherId` | DEC-1 |
| `database_schema.md` | § 2.2 (`ClassGroup.academicYearId` nullable) | Blocks U-2 as a key | DEC-2 |
| `database_schema.md` | § 2.3 | Add the normalisation rule and the single-institution sentence; **no new column** | DEC-1, DEC-2, DEC-4 |
| `database_schema.md` | § 2.4 | Unchanged — it is the authority A-γ relies on | — |
| `database_relationships.md` | § 3.4, § 3.10, § 5 | Unchanged; they are the basis for rejecting the proposal | — |
| `database_relationships.md` | § 2 cardinality table | Would have needed a new edge for `ownerTeacherId`; **no longer** | DEC-1 |
| `business_rules.md` | BR-3.16, BR-3.17 | Add the conflict gates (identifier/identity/email) | DEC-10 |
| `business_rules.md` | BR-3.14 | Unchanged — no identifier required | DEC-4 |
| `api_contracts.md` | § 1.1 matrix | `grading:write` vs `assessments:write`/`appeals:write`; teacher verbs on `/api/attempts` | A-1-d |
| `api_contracts.md` | § 3 | "unique when non-null" is already correct; add normalisation | DEC-2 |
| `implementation_roadmap.md` | item 1.9 ("no code change") | False once A-2 is approved | DEC-7 |
| `implementation_roadmap.md` | § 13 line 338 | Lists O-3 as a **Phase 2** blocker; identity is decided in Phase 1 | DEC-1 |
| `phase_0_1_review.md` | § 3.3 (permission list omits `enrollments:*`), § 9 | Historical record; corrections land in `phase_0_2` and this addendum, not in Phase 0.1 | A-1-c |
| `phase_0_2_decision_closure.md` | § 5 lines 476/478/516/524/611/640 | Superseded by A2/A3 | DEC-1 |
| `phase_0_2_decision_closure.md` | § 4.4/§ 4.5 volume claims | Superseded by A6.2.2 | DEC-9 |
| `phase_0_2_decision_closure.md` | § 7.1 line 581, § 8 line 620 | Count errors corrected in A1/A6.1 | — |
| `phase_0_2_decision_closure.md` | § 8 A-2 row ("blocks Phase 5") | F-4 blocks **Phase 1** | DEC-8 |

## A8. Phase 1 readiness assessment

### A8.1 Verdict

**NO-GO.** Phase 1 remains blocked. This is a decision blocker, not an analysis gap: the architecture is now internally consistent about identity (A-γ), the session model is quantified (A6.2), and the permission matrix is corrected (A6.1) — but none of it may be implemented until the owner signs A-1, A-2 and A-4, because each signature changes files the other two depend on.

`[VERIFIED]` Nothing in this addendum has been implemented, and the repository still contains no academic domain, so no part of Phase 1 is partially done.

### A8.2 Change register — exact scope if the decisions are approved

Each row is `[PROPOSED]`. No row is authorised by this document.

| ID | Files | Behaviour change | Why | Risk | Tests | Approval |
| --- | --- | --- | --- | --- | --- | --- |
| **E-1** | `backend/src/modules/auth/controllers/auth.controller.js` (21-31, 73-81 and the other five setters) | One helper derives cookie lifetime from the configured T2; the access cookie gets the T1 lifetime instead of the refresh lifetime; the WebAuthn 5-minute overrides keep working | Today T2 is hardcoded in three layers | A wrong `expires`/`maxAge` pair can silently shorten or lengthen sessions; the shared helper touches challenge cookies | Cookie assertions per endpoint; challenge cookie still 5 min | DEC-6, DEC-7 |
| **E-2** | `backend/src/modules/auth/services/auth.service.js` (446, 659, 897, 1237, 1521, 1731) + config | All six DB expiry sites read T2 from one value; `loginWithOAuth`'s dead `rememberMe = true` default is removed | Six copies of `rememberMe ? 30 d : 2 h` | A missed site produces a session that dies earlier than the others | Unit: each path yields the configured expiry; grep-level check that no literal remains | DEC-6 |
| **E-3** | `frontend/lib/session.js`, `frontend/actions/auth.js`, `proxy.js`, plus an additive `sessionExpiresAt` in the login response | Frontend cookies use T1/T2 instead of 2 h/15 min and stop drifting from the backend | The login response has no expiry field today | A mismatch shortens the session invisibly | Cookie assertions in the login action; header-expiry equality | DEC-6 |
| **E-4** | `frontend/data-access/auth/dal.js`, `frontend/lib/session.js` | Dedupe keyed on `sessionId`; no dedupe without it; `userId` mapped correctly; timeout on the refresh | F-4 | Wrong key choice reintroduces the leak; a timeout that is too short causes refresh storms | Seven tests in A6.2.4 | DEC-8 |
| **E-5** | The five (then seven) `verifySession` route handlers | Persist the refreshed access token in the response | Without it T1 does nothing for autosave | Writing a cookie from a route handler must match the proxy's attributes exactly, or two cookies will fight | Two consecutive autosaves after expiry → exactly one refresh | DEC-9 |
| **E-6** | `backend/src/modules/auth/services/admin.service.js:148-190` | TEACHER assignment restricted to `SUPERADMIN`; no self role change | `ADMIN` can grant itself academic access | Locks out an existing workflow if deployments rely on `ADMIN` promotion | Eight tests in A6.1 | DEC-5 |
| **S-1** | `prisma/schema.prisma` + migration 1 (`core/config/database` unrelated) | `student_profiles` with `studentNumber` + `studentNumberNormalized`, global unique, **no** `ownerTeacherId`, **no** `massarCode` | A-γ | A wrong uniqueness scope fails on real data and needs a second migration | `prisma validate`; migration applied twice; duplicate insert rejected | DEC-1…DEC-4 |
| **S-2** | `business_rules.md` BR-3.16/BR-3.17, import service (Phase 2) | Conflict gates from A6.3 | Sibling merge risk | Over-strict gates make imports manual | Row-level tests per conflict code | DEC-10 |

### A8.3 Prerequisites that must exist before Phase 1 code

1. `TEACHER` role seed that works in production (no demo users) and a documented promotion runbook.
2. `enrollments:read`/`enrollments:write` in the seed, or the enrollment routes will always `403`.
3. `ADMIN`/`SUPERADMIN` handling decided for academic routers (A-1-a) and a test that proves it.
4. One configurable T2 with a documented minimum of `T3 + T4 + slack`.
5. F-4 fixed and its seven tests green before any academic route renders user data.
6. A measured 30-client run (or an explicitly accepted estimate) before any limiter change, since the arithmetic in A6.2.2 leaves little margin at a 30-second cadence.
7. An explicit statement in the docs that one deployment serves one institution, or a decision to add `organizationId` now.

### A8.4 Final status

| Decision | Status | Remaining blocker | Required owner action |
| --- | --- | --- | --- |
| **A-1** TEACHER role + permissions | OPEN — matrix corrected, nine sub-decisions | Count and permission-name contradictions (§ A6.1); no `ADMIN`/`TEACHER` assignment policy | Sign A-1 and A-1-a…A-1-i; sign DEC-5 |
| **A-1-b** Who may grant `TEACHER` | OPEN — policy unclear, code permits self-assignment | `admin.service.js:148-190` has no TEACHER guard and no self-guard | Choose `SUPERADMIN`-only (recommended) or `ADMIN`-but-never-self; authorise E-6 |
| **A-2** Session lifecycle | OPEN — remedy re-scoped, not closed | Configuration-only fix disproved; T2 lives in nine places; no expiry in the login response; refresh volume unmeasured | Sign DEC-6, DEC-7, DEC-9 |
| **A-2/F-4** Cross-user token disclosure | OPEN — **High**, live defect | `dal.js:15/90` shared `"undefined"` key; Phase 5 currently | Sign DEC-8; authorise E-4 in Phase 1 |
| **A-4** Student identity | OPEN — model corrected | § 5's `ownerTeacherId` contradicts § 3.4/§ 3.10/§ 5 of `database_relationships.md`; institution scope unstated | Sign DEC-1…DEC-4; withdraw the column |
| **A-4** `studentNumber` scope | OPEN | Per-teacher scope is unreachable under `userId @unique`; per-year scope needs a non-null year | Choose U-1 (recommended), U-2 or U-3 |
| **A-4** National identifier | OPEN | Legal basis, retention and necessity are undocumented | Sign DEC-4 (recommended: no separate column) |
| **A-3** Limiter | OPEN — unchanged | Autosave limiter would be IP-keyed; global budget ≈ 1 800/2 000 at 30 s cadence | Approve the measurement, then the design |
| **Phase 1** | **BLOCKED (NO-GO)** | A-1, A-2 and A-4 unsigned; F-4 unfixed; migration 1 still contains a column the architecture forbids | The signatures above |

---

## Addendum A — verification record

**Documents read in full:** `AGENTS.md`, `task.md`, `software_requirements.md`, `system_architecture.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`, `phase_0_1_review.md`, `phase_0_2_decision_closure.md` (all 673 pre-existing lines).

**Implementation inspected (read-only):** `backend/src/core/middlewares/auth.middleware.js`, `api-key.middleware.js`, `tenant.middleware.js`, `distributed-limiter.middleware.js`; `backend/src/modules/auth/controllers/auth.controller.js`; `backend/src/modules/auth/services/auth.service.js`, `api-key.service.js`, `admin.service.js`; `backend/src/index.js`; `frontend/data-access/auth/dal.js`; `frontend/lib/session.js`, `roles.js`; `frontend/actions/auth.js`; `frontend/proxy.js`; `frontend/app/api/**` route handlers.

**Checks performed:** documentary cross-reference of every claim above; `grep`/`sed` extraction of the quoted passages to confirm wording and line numbers; arithmetic re-derivation of refresh volume and limiter utilisation; `wc -l` and structural inspection of this file after editing. No build, test suite, Prisma command or database command was run, because no code was changed.

**Files created or changed by this addendum:** `docs/architecture/phase_0_2_decision_closure.md` (this appended section only; the original 673 lines are byte-identical) and `task.md` (status entry only). No other file was created, modified or deleted.

**Correction summary:** `ownerTeacherId` is withdrawn as a proposal because it contradicts `database_relationships.md` § 3.4, § 3.10 and § 5 and is unreachable under `StudentProfile.userId @unique`; A-2's T1-only remedy is shown not to reduce exam-path refresh volume without token persistence; F-4 is reclassified from a Phase 5 item to a Phase 1 blocker; the A-1 permission count (15 + 2) and sub-decision count (nine) are corrected; `ADMIN` self-assignment of `TEACHER` is recorded as an open policy gap with a concrete guard and test list.
