# System Architecture — OFPPT Class & Online Assessment Platform

**Document status:** Phase 0 deliverable, reconciled by Phase 0.2.4.
**Companions:** `software_requirements.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`.

> **Revision 0.2.3.5 (2026-11-02) — `DEC-6` `O-4`/`O-5`/`O-6` approved as design decisions.** The refresh cookie is persistent by default with one absolute deadline (`INV-S1`), Next.js is the sole browser-cookie writer, and CSRF stays session-scoped with a per-mutation handshake. Implementation is **not** authorised (`O-11`) and the runtime is unchanged. Where the banner or body text below lists `O-4`/`O-5`/`O-6` as pending, it is superseded **only as to those three**.
>
> **Revision 0.2.3.4 (2026-11-02) — `DEC-6` `O-1` (`T1`) is approved as a value only.** `T1` = 600 s (10 min) is now a decided value, not a pending one; the effective runtime value remains **60 s** and implementation is still unauthorised (`O-11`). Where the banner below still lists `T1` among the pending `DEC-6` items, it is superseded **only as to `T1`**; `T3`–`T5`, `DEC-6-R`/`O-4`, `O-5`, `O-6`, `O-10`, `O-11` and `O-12` remain as stated, and `C-10` remains an unfixed defect.
>
> **Phase 0.2.4 reconciliation.** This document was reconciled with `phase_0_2_3_owner_decisions.md` revision 0.2.3.1, then revision 0.2.3.2 (`DEC-4` closure, 2026-11-02), then revision 0.2.3.3 (`DEC-6` `O-2`/`O-3` approval, 2026-11-02). Approved decisions `DEC-1`, `DEC-2`, `DEC-3`, `DEC-4`, `DEC-7`, `DEC-8`, `DEC-9` and `DEC-10` constrain the text. `DEC-4` (**CLOSED 2026-11-02**: backend-generated internal student number, globally unique; `Enrollment` is the only membership); `DEC-6` (**`T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding APPROVED as values 2026-11-02**; `T1`/`T3`–`T5`, refresh-cookie persistence (`DEC-6-R`/`O-4`), `O-5`/`O-6`, NFR-23 (`O-10`) and implementation (`O-11`) remain pending; `DEC-6` is still PARTIAL/OPEN); `A-1-a` (UNDECIDED / NEEDS DESIGN), `A-1-c` (**IMPLEMENTED 2026-11-02 after owner approval**: the 12-permission academic set is seeded for `TEACHER`), `A-1-d` (**IMPLEMENTED 2026-11-02 after owner approval**: `publish-results` → `assessments:write`), `A-1-f` (**RESOLVED 2026-11-02**: AC-31 corrected to the verified route map; no webhook role gate) and `A-1-g` (**IMPLEMENTED 2026-11-02**: many-to-many `user_role_assignments`; see `a1g_multi_role.md`) are marked as such. No unresolved item is silently decided. Phase 1 remains **NO-GO**.

This document describes the system **as it exists today** (verified by reading the repository) and the **proposed** architecture for the academic/assessment domain. It never claims that a proposed module already exists.

---

## 1. Verified current state of the repository

### 1.1 Monorepo layout (no npm workspaces)

```
/
├── backend/                  Express 5 API (ESM, JavaScript, Node >= 20)
│   ├── prisma/               schema.prisma, seed.js, migrations/ (append-only)
│   ├── src/
│   │   ├── index.js          app assembly + middleware chain + route mounting
│   │   ├── core/             config, errors, middlewares, security, utils, services
│   │   ├── modules/auth/     the only domain module today
│   │   ├── queues/           BullMQ connection + notification/webhook workers
│   │   ├── utils/            legacy helpers
│   │   └── __tests__/             28 Vitest suites (mocked Prisma + a few real-DB suites)
│   ├── e2e/                  Playwright journeys (separate config)
│   └── Dockerfile, Dockerfile.migrate, docker-entrypoint.sh, biome.json
├── frontend/                 Next.js 16 App Router (JSX only, React 19)
│   ├── app/                  route groups: admin, account, auth, superadmin, api, public pages
│   ├── actions/              "use server" actions (the only mutation bridge)
│   ├── data-access/          server-only DAL (fetch to Express with Bearer token)
│   ├── components/           ui/ + feature components + layout/AppShell
│   ├── lib/                  config, session, roles, csrf helper, utils
│   ├── proxy.js              Next middleware: CSP, session check, token refresh
│   └── __tests__/            Vitest + Testing Library (component tier)
├── docs/architecture/        ← this Phase 0 documentation set
└── docker-compose.yml        postgres + migrate profile + redis (local only)
```

**[C]** There is no root `package.json` and no workspace tooling; each app has its own lockfile and `npm ci` workflow. `.nvmrc` and both `engines` fields pin Node 20+.

**[C]** `frontend/` is its own git repository; the workspace root is not a git repository.

### 1.2 Existing backend facts

| Aspect | Verified fact |
| --- | --- |
| Framework | `express@^5.2.1`, `"type": "module"`, no build step (`start: node src/index.js`) |
| Validation | Zod v4 schemas shaped `{ body, query, params }`, applied by `validate(schema)` middleware which writes parsed `body`/`params` back onto `req` |
| Errors | `AppError` family (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`) + single `errorHandler` returning `{ status: 'error', message }` |
| Success envelope | Controllers return `{ status: 'success', data: {...}, message? }` |
| RBAC | `authenticate` (PASETO access token from `Authorization: Bearer` or `accessToken` cookie, or `x-api-key`) → `req.user = { userId, role, permissions, name, email, exp, sessionId }`; `authorize(...roles)`; `requirePermission(name)` with ADMIN/SUPERADMIN bypass |
| Roles seeded | `SUPERADMIN`, `ADMIN`, `USER` (+ ~22 `resource:action` permissions) |
| Sessions | Refresh tokens hashed in DB with rotation + reuse detection; `authenticate` rejects revoked sessions by looking up `RefreshToken.id`; sessions/device endpoints exist |
| MFA | TOTP + recovery codes + email recovery, one-time server-side challenge (Redis or memory), fail-closed |
| CSRF | `csrf-csrf` double-submit; `setAnonCookie` + `setCsrfCookie` global; mutations require `X-CSRF-Token` **except** `/auth/refresh`, `/auth/logout`, `/auth/test*` which use Origin/Referer checks instead |
| Uploads | `multer` disk storage → `public/uploads`, served publicly by `express.static`; extension derived from validated MIME, magic-byte verification, image ≤ 5 MB / video ≤ 15 MB |
| Rate limiting | Global `/api` limiter + per-route limiters. The store is Redis when `REDIS_REQUIRED=true` (production sets it) **or** when the client already reports `ready` at module load — which in development it never does, since the limiter module is what creates the client. Otherwise the default in-memory store, so development counters are per-process, are not shared between instances, and reset on restart. Deliberate; see `createStore` in `core/middlewares/rate-limit.middleware.js`. |
| Observability | Winston logger (`httpLogger`), Sentry with `beforeSend` redaction (cookies, credential headers, request body) plus a browser-side `beforeBreadcrumb` hook that strips query strings and fragments from `fetch`/`xhr` breadcrumb URLs. Active only when a DSN is configured — `Sentry.init({ dsn: '' })` is the SDK's off switch. Event delivery is verified for both projects (`topos-frontend`, `topos-backend`) as of 2026-11-23; cookie redaction is partial and custom-header redaction is **not yet verified** against a real event. `/health/live` and `/health` readiness |
| Jobs | BullMQ connection + notification & webhook workers started in `index.js` |
| Data access | Prisma 7 client with `@prisma/adapter-pg` over a `pg.Pool` singleton (`core/config/prisma.js`) |
| Tests | Vitest (`fileParallelism: false`), supertest integration tests with heavily mocked Prisma; some suites require a real Postgres; Redis-mode suites probe `127.0.0.1:6399` |
| Lint | Biome (`npm run lint`), 2-space, single quotes |

### 1.3 Existing frontend facts

| Aspect | Verified fact |
| --- | --- |
| Framework | Next.js `^16.3.6`, App Router, `output: "standalone"`, React 19, JSX only |
| Middleware | `proxy.js` — computes a per-request CSP with a nonce, verifies the access token with the backend (`/auth/session-status`), proactively refreshes via `/auth/refresh` (`mode: access_only`), redirects unauthenticated traffic to `/auth/login` |
| Session read | `data-access/auth/dal.js` → `verifySession()` (React `cache()`d): Authorization header → cookie → emergency/proactive refresh |
| Server→API | Server-only DAL modules fetch `${NEXT_PUBLIC_API_URL}` with `Authorization: Bearer <accessToken>`; no CSRF needed for GETs |
| Mutations | `actions/*.js` (`"use server"`) call `getCsrfConfig()` from `lib/actions.js` (fetches `/api/auth/csrf` through the Next boundary with `x-action-secret`, forwards CSRF cookies) and then POST/PATCH/DELETE to Express with `X-CSRF-Token` |
| Client→API | A small set of Next Route Handlers (`app/api/**/route.js`) proxy to Express using `verifySession()` |
| Shell | `components/layout/AppShell.jsx` (client component, `ICON_MAP`, sidebar/topbar) + per-area `layout.jsx` doing `requireRole(...)` |
| Guards | `proxy.js` (redirect if no session) + `lib/roles.js` (`requireRole`, `getPostLoginUrl`) + per-layout redirect |
| Styling | Tailwind v4 + shadcn-style components in `components/ui` |
| Tests | Vitest + Testing Library (`__tests__/components`), 33 tests |

### 1.4 Domain code inventory

**[C]** A repository-wide search for `class`, `student`, `exam`, `enrollment`, `assessment`, `appeal` in both `backend/src` and `frontend` (excluding `node_modules`, `.next`, lockfiles) returns **zero** matches. There is **no previous implementation attempt** of the academic domain to reuse or clean up.

**[C]** The existing `frontend/app/appeal/page.jsx` is **unrelated** to grade appeals: it is the public "Account Suspended / how to appeal a suspension" page and is listed in `publicRoutes`. It must not be repurposed; grade appeals live under the authenticated student area.

---

## 2. System boundaries

```mermaid
flowchart LR
  subgraph Browser
    B1[Server-rendered pages / RSC]
    B2[Client components<br/>exam runner, editors]
  end

  subgraph "Next.js server (SSR)"
    N1[proxy.js<br/>CSP + session + refresh]
    N2[Server Components<br/>layouts, pages]
    N3[data-access/* DAL<br/>server-only]
    N4[actions/* server actions]
    N5["app/api/* route handlers<br/>(autosave, polling)"]
  end

  subgraph "Express API"
    E1[helmet, cors, cookies, logger]
    E2[global rate limit + CSRF]
    E3[authenticate + authorize]
    E4[module routers<br/>auth / users / admin / superadmin / notifications / webhooks]
    E5["NEW: academics + assessments modules"]
    E6[services + Prisma]
    E7[grading engine (pure)]
  end

  DB[(PostgreSQL)]
  R[(Redis<br/>rate limit, MFA, queues)]
  S3[(Local disk<br/>imports temp dir)]

  B1 --> N2
  B2 --> N5
  B2 --> N4
  N2 --> N3
  N4 --> E5
  N5 --> E5
  N3 --> E4
  N3 --> E5
  E4 --> E6
  E5 --> E6
  E5 --> E7
  E6 --> DB
  E2 --> R
  E5 --> S3
```

Rules that follow from the boundary:

1. **[C]** The browser never talks to PostgreSQL and never holds a long-lived token (httpOnly cookies only).
2. **[P]** New domain reads go through `data-access/<domain>/dal.js` (server-only) so RSC pages stay server-rendered.
3. **[P]** New domain mutations go through `actions/<domain>.js` (server actions) so the existing CSRF helper is reused. The only exception is high-frequency autosave, which uses a Next Route Handler because server actions are not appropriate for debounced per-keystroke writes.
4. **[P]** Authorization is enforced **only** in Express. Next-level redirects remain UX.
5. **[C]** Prisma is used only inside Express services.

---

## 3. Next.js ↔ Express communication

**[P]** Keep the repository's existing pattern; do not introduce a second transport.

| Interaction | Mechanism |
| --- | --- |
| RSC page data | `data-access/<domain>/dal.js` → `fetch(`${config.API_BASE_URL}/<resource>`, { headers: { Authorization: Bearer <session.accessToken> }, cache: 'no-store' or next.revalidate })` |
| Form / one-shot mutation | `actions/<domain>.js` → `getCsrfConfig()` → `fetch(..., { method, headers: { Authorization, Cookie, 'X-CSRF-Token' } })` → return a serializable state object |
| Debounced autosave, countdown sync | `app/api/attempts/[attemptId]/answers/route.js` → `verifySession()` → forward with Bearer + CSRF |
| Token refresh | Unchanged: `proxy.js` and `verifySession()` call `/auth/refresh` |

**[P]** A shared thin helper `data-access/api-client.js` is proposed to centralize: base URL, auth header injection, error mapping (`{ status: 'error', message }` → typed result), `no-store` default, and Decimal/Date JSON normalization. Rationale: currently every DAL file re-implements the same fetch block; the assessment domain has ~20 read paths, which would multiply the duplication. This helper is additive and does not modify existing DAL files.

### 3.1 Response shape at the Next boundary

**[P]** DAL functions normalize Express envelopes into plain serializable objects (the current DTO pattern in `data-access/*/dto.js`). Prisma `Decimal` must be converted to `number` (scores) or `string` (money-like precision display) **inside the DAL/DTO layer**, never passed to a client component raw — `Decimal` is not JSON-serializable by React's RSC serializer.

---

## 4. Request lifecycle

### 4.1 Authenticated read (teacher dashboard)

```
Browser → GET /teacher (Next)
  → proxy.js: CSP nonce, verify accessToken via Express /auth/session-status,
              refresh if needed, inject Authorization header downstream
  → app/teacher/layout.jsx (RSC): fetchUser() → requireRole(user, ['TEACHER'])
  → app/teacher/page.jsx (RSC): dashboard DAL calls (cached per request)
  → DAL → Express GET /api/dashboard/teacher
       → globalApiLimiter → setAnonCookie/setCsrfCookie (no-op for GET)
       → authenticate (PASETO verify, session-revocation check, user reload)
       → authorize('TEACHER')
       → controller + service + Prisma (indexed aggregates)
  → JSON { status:'success', data:{...} }
  → RSC renders; no secret reaches the client bundle
```

### 4.2 Authenticated mutation (teacher publishes an assessment)

```
Client component form → server action `publishAssessment(prevState, formData)`
  → requireRole check (defense in depth; backend re-checks)
  → getCsrfConfig() (CSRF token + forwarded cookies)
  → POST /api/assessments/:id/publish with X-CSRF-Token
       → csrfProtection (double submit)
       → authenticate → authorize('TEACHER')
       → validate(zodSchema)
       → service: teacher-ownership check, validation, transaction
         (create AssessmentVersion + Questions + snapshot + publish)
       → AuditLog write
  → action returns { ok: true } | { ok: false, message, fieldErrors }
  → useActionState renders result; revalidatePath('/teacher/...')
```

### 4.3 Student autosave (high frequency)

```
Client (exam runner) → debounce 1.5 s per question
  → POST /api/attempts/:id/answers (Next route handler, same-origin)
      → verifySession() → 401 if not authenticated
      → fetch(`${API_BASE_URL}/attempts/:id/answers`, POST,
              Bearer + X-CSRF-Token from lib/actions.getCsrfConfig())
  → Express: authenticate → authorize('USER') → ownership check
      → server clock check (now <= expiresAt + grace)
      → upsert answer (idempotent) → 200 { savedAt, revision }
  → handler maps result; client shows "saved"/"retrying"
```

**[P]** Autosave is *not* a server action because: server actions are POSTed through Next's action queue (serialized, not tunable for debouncing), they revalidate routes by default, and they are not designed for high-frequency partial updates.

---

## 5. Authentication & authorization integration

### 5.1 What is reused unchanged

| Existing mechanism | How the domain uses it |
| --- | --- |
| `authenticate` | Every domain route. Supplies `req.user.userId` (never trust a body-supplied user id). |
| `authorize('TEACHER')` | Teacher-only routes. The `TEACHER` role row exists and holds the 12 approved academic permissions (`A-1-c`, 2026-11-02); no teacher route exists yet (§ 5.2), and every such route must enforce ownership itself. |
| `authorize('USER')` | Student routes; the learner identity is then resolved by ownership, never by a request field. |
| `requirePermission(...)` | **Wired as middleware, still unused by any route.** The approved policy (2026-11-02) gates mark overrides on `grading:write`, `publish-results` on `assessments:write` (`A-1-d`) and appeal decisions on `appeals:write` (B-3); `ACADEMIC_OPERATION_PERMISSIONS` in `prisma/role-catalogue.js` records those mappings. No academic route exists. The middleware still bypasses `ADMIN`/`SUPERADMIN`, so on the owner's `SUPERADMIN` + `TEACHER` account the permission check is shadowed — academic routes must enforce ownership rather than rely on the bypass being absent. |
| CSRF middleware | Untouched. Domain mutations use it automatically. |
| Rate limiting | New limiters created with the existing `createRateLimiter` factory; no new limiter library. |
| `AuditLog` + `AuditService` | Domain audit events (publish, grade override, appeal decision, import commit). |
| `Notification` + email utils | Optional: appeal created / appeal resolved notifications. **[F]** for email, structure ready. |
| `validate(zodSchema)` | All new payloads. |

### 5.2 Identity mapping decisions

**D-2 ~~[P] Teacher = existing `ADMIN` role; Student = existing `USER` role + `StudentProfile`~~ — REJECTED in Phase 0.1.** Mapping the teacher onto `ADMIN` hands user management, invitations, API-key visibility, webhooks and audit logs to a role that needs none of them. See `phase_0_1_review.md` § 2.1.

**D-2′ [P] Teacher = new `TEACHER` role (seeded: role row plus the 12 approved academic permissions); Student = existing `USER` + `StudentProfile`.**

> **Scope note.** D-2′ defines the `TEACHER` **role**; it does not decide how the owner's one account also holds `SUPERADMIN`. How one account holds both is now implemented as many-to-many membership (`A-1-g`, `a1g_multi_role.md`). That settles role **representation** only: it approves no second account, no academic permission set and no academic route.

Why this needs no authentication-logic change (verified in `core/middlewares/auth.middleware.js`):

- `authenticate` resolves the **full assigned role set** from the database (`user_role_assignments`) on every request and unions those roles' permissions; role claims in the token are display-only. A new `user_roles` row is usable immediately, and a grant or revocation takes effect on the next request.
- `authorize(...roles)` passes when **any** assigned role is in the supplied list → `authorize('TEACHER')` and `authorize('SUPERADMIN')` both succeed on the same account.
- `requirePermission` bypasses only `ADMIN`/`SUPERADMIN`; a teacher is subject to permission checks, which is the desired least-privilege behaviour.
- Registration assigns the role named `USER`, so self-registration can never produce a teacher; promotion uses the existing audited `updateUserRole` action. That describes the current code path, **not** an approved onboarding policy: `DEC-5` records that there is no second approver and does not approve the pack's "`SUPERADMIN` only" rule. The control flow is B-2 and remains unfixed.

**`TEACHER` permission set (12 academic, owner-approved 2026-11-02):** `classes:read/write`, `students:read/write`, `enrollments:read/write`, `assessments:read/write`, `grading:read/write`, `appeals:read/write`. Publishing results is covered by `assessments:write` (`A-1-d`); deciding an appeal by `appeals:write` (B-3). Explicitly **not** granted: `users:*`, `roles:*`, `permissions:*`, `audit-logs:read`, `invitations:*`, `security:*`, `webhooks:*`, `settings:*`, and also no `dashboard:read`, no `imports:*` (deferred to Phase 3) and no `profile:*` (the account surface is `authenticate`-only). The role **row** is seeded by migration `20261102090000_a1g_multi_role_assignments`; the 12 permissions and their grants are seeded by `npm run seed:roles` from `prisma/role-catalogue.js`. No academic route, model or migration exists yet, so the keys are not enforced until Phase 1 routes apply them together with ownership checks.

**Required non-authentication edits (A-1) — the two routing branches below were AUTHORIZED on 2026-11-05; that does not authorise any other A-1 change:** `frontend/lib/roles.js` gains `TEACHER` plus its `getPostLoginUrl`/`getRoleSecurityUrl` branches; `frontend/proxy.js` gains one branch in the existing authenticated-on-auth-route redirect (`TEACHER → /teacher`). Without them a teacher logs in and is sent to `/`. *(**Authorization, 2026-11-05:** the owner adopted these **two existing** branches, the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. **Authorisation is not acceptance** — the teacher-area behaviour was verified only **partially** (`PARTIALLY VERIFIED — NOT ACCEPTED`). **No permission is inferred for anything else:** the `TEACHER` role seed (item 1.7) and migration 1 remain **NOT AUTHORIZED**, and `A-1-g` is unchanged.)* No CSP, cookie, session, refresh or CSRF logic changes **for this role work**. That sentence does not revoke the separately authorised bounded changes: E-1/E-2/E-3/E-5 (`DEC-7`, existing effective defaults only) and access-token persistence (`DEC-9`). The approved `T1` = 600 s value and the `T2`–`T5` lifetimes, the approved `O-4`/`O-5`/`O-6` designs, the limiter, CSP, CSRF, PASETO, hashing and rotation remain unchanged and unauthorised (implementation requires `O-11`).

**Student side:** `USER` is kept — its permissions are self-scoped (`profile:*`, `webhooks:*`, `settings:read`) and confer no academic or administrative capability. The unneeded webhook grant is recorded as a residual finding (`phase_0_1_review.md` § 3.4, A-12).

**D-3 [P] Domain route prefix and shells**

| Area | Path | Gate |
| --- | --- | --- |
| Teacher console | `frontend/app/teacher/**` (new route group with its own `layout.jsx`) | `requireRole(user, ['TEACHER'])` in layout, `authorize('TEACHER')` in Express |
| Student portal | `frontend/app/student/**` (new route group with its own `layout.jsx`) | authenticated `USER` with `StudentProfile` presence (otherwise 404/redirect); `authorize('USER')` in Express |
| Existing account/security | `/account/**` (unchanged) | unchanged |

Rationale for new route groups instead of extending `/admin`: `frontend/app/admin/layout.jsx` is existing working code with a fixed nav; new shells keep domain UI out of the auth-console UI and avoid modifying existing pages. ~~`proxy.js` needs **no** change: authenticated users may request any non-public path, and the layout performs role gating.~~ *(**Superseded 2026-11-05 — the original D-3 [P] wording is preserved verbatim in the strike-through above.** It was a **design assumption** made when D-3 was written: that layout-level role gating alone would suffice, because authenticated users may request any non-public path. That assumption held for **protected-page authorisation**, but **not** for the **post-login landing redirect**.)* **Current architecture:** `frontend/proxy.js` carries one `TEACHER` branch in its existing authenticated-on-auth-route redirect (`TEACHER → /teacher`), so a session carrying `TEACHER` but neither `SUPERADMIN` nor `ADMIN` that reaches the authenticated-on-auth-route redirect is sent to `/teacher` (see the `A-1` routing edits above). Precedence is unchanged: `SUPERADMIN` is evaluated first, so a `SUPERADMIN` + `TEACHER` account's default landing remains `/superadmin`. **Unchanged behaviour:** that branch does **not** replace layout-level authorization — role gating for protected pages remains in the layouts (`requireRole` / per-layout redirect), and the branch's responsibility is the **authenticated-on-auth-route redirect** only — it decides where an already-authenticated request to an auth route is sent, not whether a protected page may be viewed. **Owner authorization:** the owner explicitly authorised this existing branch — together with the existing `/teacher` shell and the live browser verification of `A-1-i` — on **2026-11-05**. **Authorisation is not acceptance:** teacher-area behaviour remains **`PARTIALLY VERIFIED — NOT ACCEPTED`**, and no other A-1 change inherits that authorisation — the `TEACHER` role seed (item 1.7) and migration 1 remain **NOT AUTHORIZED**.

**D-4 [P] Ownership is a first-class guard, not a role check.**

Two module-level middlewares:

- `loadOwnedAssessment` — resolves `:assessmentId` → assessment → `teacherId === req.user.userId` or `404`/`403`.
- `loadOwnAttempt` — resolves `:attemptId` → attempt → `studentProfile.userId === req.user.userId`; teacher access only if the attempt's version belongs to an assessment owned by the teacher.

Both attach the resolved entity to `req.domain` so controllers never re-query by IDs from the URL without ownership proof. This mirrors the existing BOLA-hardening convention noted in `task.md`.

### 5.3 Session/token facets relevant to exams

- Access token TTL defaults to `TOKEN_ACCESS_TTL=1m`. During a 90-minute exam the access token **will** expire repeatedly.
- `proxy.js` refreshes on page navigation and `verifySession()` refreshes for DAL calls. The `proxy.js` matcher **excludes `/api`**, so a Next route handler performing autosave gets no refresh from middleware: **[P]** exam route handlers must call `verifySession()` and must never read cookies directly.
- **[P]** Refresh performed during an attempt must use `mode: 'access_only'` (non-rotating). The rotating refresh replaces the refresh token, and the CSRF session identifier is `sha256(refreshToken)` — rotating mid-exam invalidates every outstanding CSRF token and the browser's refresh cookie. `access_only` re-issues the access token, updates `lastUsedAt` and leaves the session identifier intact.
- Access tokens carry `sessionId` (the `RefreshToken` row id); `authenticate` verifies that row exists, so any revocation takes effect on the next request despite the 1-minute TTL.
- The refresh-session lifetime is **not fixed at issuance in the current code**: the browser's `access_only` path leaves `expiresAt` unchanged (2 h default / 30 d with "remember me"), while the rotating path recomputes it. The owner has approved **`T2` = 12 h, absolute and non-sliding**, and **Remember Me = 30 d, absolute and non-sliding**, with rotation inheriting the original deadline (2026-11-02, `O-2`/`O-3`). These are **approved values, not implemented**: the current 2 h / 30 d behaviour remains until `O-11`, and `T3`–`T5` plus the NFR-23 correction (`O-10`) are still pending, while `T1` = 600 s is approved as a value only (runtime still 60 s). `DEC-7` authorises only reading the configured values, not choosing or applying new ones. A sliding expiry would contradict the approved absolute/non-sliding shape.
- **Persistent login across browser restarts is an approved requirement, and the session values are now decided, but it is not yet implementable.** `DEC-6` remains partial: `T2` = 12 h absolute and Remember Me = 30 d absolute are **approved as values** (`O-2`/`O-3`) and the persistence, cookie-ownership and CSRF designs are **approved** (`O-4`/`O-5`/`O-6`, 2026-11-02), but implementation authorisation (`O-11`) is pending. `DEC-9` persists refreshed **access** tokens from route handlers; it does not change the refresh cookie's `Max-Age` and does not by itself deliver persistent login. Do not describe the current 2 h/30 d cookie as satisfying the requirement, and do not implement the approved values without `O-11`.
- A server-side refresh cannot persist cookies, so the browser keeps its expired `accessToken` cookie and refreshes again on the next request. Correct, but it adds a refresh hop to every exam request — budget for it in autosave latency.
- The global API limiter is **2 000 requests / 15 min keyed by client IP**. A classroom behind one NAT can reach that with autosave alone. **[P]** Client policy: save only on change, debounce ≥ 3 s, 30 s heartbeat floor; measure a 30-student run before release. Any change to the limiter is a change to existing middleware and needs approval. The limiter is **not** part of `DEC-7` or `DEC-9`; `A-3` requires the measured 30-client run (M-1/M-2) and a separate approval.
- **[P]** Autosave responses must never invalidate the attempt on a 401; the client retries once after a refresh and otherwise shows "disconnected" while buffering the pending answer. Because `start` is idempotent and answers live server-side, a lost session delays work but never loses it.

---

## 6. Security boundaries and threat model deltas

The existing threat model (`/threat_model.md`) covers the auth system. The academic domain adds these trust boundaries:

| Boundary | Threat | Control |
| --- | --- | --- |
| Student → attempt endpoints | IDOR/BOLA on `attemptId`, `answerId`, `appealId`, `resultId` | Ownership middleware; UUIDs; 404 vs 403 chosen to avoid existence leaks (404 for other users' resources) |
| Student → answer payload | Injecting a `questionId` from another assessment/version | Server validates `question` belongs to `attempt.assessmentVersionId`; unknown → 400 |
| Student → timing | Client clock manipulation, replaying saves after deadline | Server clock only; `expiresAt` fixed at attempt start; late writes 409 |
| Student → grade | Modifying own score; submitting crafted option ids | No client-supplied points; grading server-side from stored selection rows validated against version options |
| Teacher → other teacher's data | Cross-teacher access | `teacherId` ownership checks on every teacher route |
| Upload → server | Malicious CSV/PDF, path traversal, decompression/row bombs, stored XSS via `/uploads` | Dedicated memory-storage multer, MIME allowlist (`text/csv`, `text/plain`, `application/pdf`), PDF magic `%PDF-`, 5 MB cap, 1 000-row cap, 200-char cell cap, no disk persistence in `public/`, HTML escaping on render |
| CSV content → spreadsheet | Formula injection (`=`, `+`, `-`, `@` prefixes) when the teacher re-exports | Prefix `'` on export and on any CSV the app generates **[P]** |
| Tenant | Future multi-teacher leakage | Out of MVP: `DEC-3` approves no tenant, `Organization` or additional-teacher model. The single-teacher ownership chain (`teacherId` on `ClassGroup`/`Assessment`) is still enforced; `resolveOrganization` is **not** an authorised extension point. |
| Grading | Non-determinism / tampering | Pure functions, versioned engine, breakdown persisted, no external calls |
| Appeal workflow | Silent grade overwrite | Append-only `GradeHistory`; no update/delete endpoints |

Security invariants to test explicitly (see `implementation_roadmap.md`):

1. Student A cannot read or write any of Student B's attempts, answers, results, appeals.
2. Teacher cannot touch another teacher's assessment/class.
3. Answer writes outside the attempt window are rejected with server time.
4. Score fields are never accepted from a request body.
5. `GradeHistory` has no write path other than the service's internal `append` function.
6. Import upload rejects wrong MIME/magic bytes and oversized files before parsing.
7. A `TEACHER` token is refused by every `/api/admin` and `/api/superadmin` route, and an `ADMIN` token is refused by every academic route. Self-scoped account routes (`/api/users/*` own resources and `/api/webhooks*`) remain available to any authenticated account: they are scoped by the session user id and answer `403` for another account's row. They are not platform-admin surfaces (`A-1-f`, resolved 2026-11-02 — AC-31 corrected, no role gate).
8. An autosave with an expired access token succeeds after exactly one `access_only` refresh and creates no new refresh-token row.
9. An import row targeting an existing `ADMIN`/`SUPERADMIN`/`TEACHER` account is unresolvable — no override path exists.
10. **Student identity is server-generated (`DEC-4`).** No request body, query, header or import row supplies or changes `studentNumber`; the value is generated once at profile creation and is independent of every `Enrollment` and `ClassGroup`. A number collision on `studentNumberNormalized` is resolved by regeneration and the unique index, never by accepting a duplicate.
11. **Student creation inside a class is atomic.** A `POST /api/students` either produces `User` + `StudentProfile` + `Enrollment`, or produces nothing and returns the enrollment error; no orphan profile and no partially created student can be observed.

---

## 7. Proposed module architecture (backend)

**[P]** Two new domain modules, mirroring `modules/auth` exactly (`controllers/`, `routes/`, `schemas/`, `services/`, `types/` if needed):

```
backend/src/modules/
├── academics/
│   ├── controllers/
│   │   ├── class.controller.js
│   │   ├── student.controller.js
│   │   ├── enrollment.controller.js
│   │   └── import.controller.js
│   ├── routes/
│   │   ├── class.routes.js
│   │   ├── student.routes.js
│   │   ├── import.routes.js
│   │   └── dashboard.routes.js   ← teacher aggregates (read-only)
│   ├── schemas/
│   │   ├── class.schemas.js
│   │   ├── student.schemas.js
│   │   └── import.schemas.js
│   ├── services/
│   │   ├── class.service.js
│   │   ├── student.service.js
│   │   ├── enrollment.service.js
│   │   ├── import.service.js
│   │   ├── csv-parser.js
│   │   ├── pdf-extractor.js
│   │   ├── import-validator.js
│   │   └── dashboard.service.js
│   └── middlewares/
│       └── ownership.middleware.js
└── assessments/
    ├── controllers/
    │   ├── assessment.controller.js
    │   ├── version.controller.js
    │   ├── question.controller.js
    │   ├── attempt.controller.js
    │   ├── result.controller.js
    │   └── appeal.controller.js
    ├── routes/
    │   ├── assessment.routes.js
    │   ├── attempt.routes.js
    │   ├── result.routes.js
    │   └── appeal.routes.js
    ├── schemas/
    │   ├── assessment.schemas.js
    │   ├── question.schemas.js
    │   ├── attempt.schemas.js
    │   └── appeal.schemas.js
    ├── services/
    │   ├── assessment.service.js
    │   ├── version.service.js
    │   ├── availability.service.js
    │   ├── attempt.service.js
    │   ├── submission.service.js
    │   ├── result.service.js
    │   ├── appeal.service.js
    │   └── grade-history.service.js
    ├── grading/
    │   ├── index.js            ← registry: type → strategy
    │   ├── normalize.js        ← shared text/token normalization
    │   ├── engine.js           ← gradeAttempt(version, answers) → result
    │   └── strategies/
    │       ├── single-choice.js
    │       ├── multiple-choice.js
    │       ├── true-false.js
    │       ├── short-text.js
    │       └── command.js      ← powershell / linux / cisco share rule shape
    └── middlewares/
        └── ownership.middleware.js
```

Mounting in `backend/src/index.js` (additive lines only):

```js
app.use('/api/classes', classRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/enrollments', enrollmentRoutes);
app.use('/api/imports', importRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/attempts', attemptRoutes);
app.use('/api/results', resultRoutes);
app.use('/api/appeals', appealRoutes);
```

This follows the existing `/api/<resource>` mount convention (`/api/users`, `/api/notifications`, `/api/webhooks`).

### 7.1 Grading engine design (critical)

```
                 ┌───────────────────────────────────────────┐
version snapshot │ Question { type, points, gradingConfig }  │
                 │ QuestionOption[]  AcceptedAnswer[]        │
                 └───────────────┬───────────────────────────┘
                                 │
stored answers ──────────────► engine.gradeAttempt()
   (Answer + AnswerSelection)    │
                                 ├─ resolveStrategy(question.type)
                                 ├─ strategy.grade({question, answer}) 
                                 │     → { awardedPoints, breakdown[] }
                                 ├─ clamp(0, question.points)
                                 └─ sum → AttemptResult + AnswerGrade[]
```

Invariants:

- **Purity:** strategies receive plain data; no Prisma, no clock, no I/O. Same inputs → same outputs (unit-testable, property-testable).
- **Registry:** `strategies[type]`; a missing strategy is a validation error at publish time, not a runtime surprise at grading time.
- **Versioning:** `GRADING_ENGINE_VERSION = '1'` (constant) stored on `AnswerGrade` and `AttemptResult`.
- **Breakdown:** every strategy returns rule-level detail (`{ ruleId, described, expected, actual, points }`) persisted as JSON for transparency and appeals.
- **No execution:** command strategies treat input as text only.
- **Extensibility:** new strategy = new file + registry entry + (optionally) new `gradingConfig` Zod schema branch. No change to `Answer`, `AttemptResult` or `Appeal`.

### 7.2 Frontend module architecture

```
frontend/
├── app/teacher/                     NEW shell (gate: TEACHER)
│   ├── layout.jsx                   AppShell + nav (Classes, Students, Assessments, Submissions, Appeals, Dashboard)
│   ├── page.jsx                     dashboard
│   ├── classes/[classId]/page.jsx   class detail + roster + import entry
│   ├── classes/[classId]/import/page.jsx  upload → preview → confirm (wizard, client state)
│   ├── assessments/page.jsx         list + filters
│   ├── assessments/[id]/edit/page.jsx     draft editor (client, heavy local state)
│   ├── assessments/[id]/submissions/page.jsx
│   ├── appeals/page.jsx
│   └── appeals/[appealId]/page.jsx
├── app/student/                     NEW shell (gate: authenticated + StudentProfile)
│   ├── layout.jsx
│   ├── page.jsx                     "my assessments" + upcoming deadlines
│   ├── assessments/[id]/page.jsx    detail + start
│   ├── attempts/[attemptId]/page.jsx  exam runner (client)
│   ├── results/page.jsx
│   ├── results/[attemptId]/page.jsx   per-question breakdown + appeal buttons
│   └── appeals/page.jsx, appeals/[appealId]/page.jsx
├── app/api/attempts/[attemptId]/answers/route.js   NEW autosave handler
├── data-access/{classes,students,assessments,attempts,results,appeals,imports}/dal.js + dto.js
├── actions/{classes,students,assessments,attempts,appeals,imports}.js
└── components/{classes,imports,assessments,exam,appeals}/...
```

Rendering strategy: **Server Components by default**. Client components are limited to: the exam runner (timers, autosave, editor), the draft editor (questions/options/grading rules), the import wizard (file preview, inline corrections), and small interactive controls.

### 7.3 New frontend dependencies (proposed, not installed)

| Need | Proposal | Rationale / risk |
| --- | --- | --- |
| Command/code input for PowerShell, Linux, Cisco | **CodeMirror 6** (`@uiw/react-codemirror` + a shell grammar) | Pure ESM, **no web workers**, small (~150–250 kB), compatible with the existing `script-src 'self' 'nonce-…' 'strict-dynamic'` CSP. Monaco is rejected: it requires web workers and `worker-src`/blob CSP relaxations in `proxy.js`. |
| CSV parsing (backend) | `csv-parse` **or** a hand-written RFC 4180 parser | Deterministic either way. Prefer the library unless the team accepts maintenance of a custom parser; final choice in Phase 3. |
| PDF text extraction (backend) | `pdfjs-dist` (legacy build) or `pdf-parse` | Both pull notable transitive weight; `pdf-parse` is smaller but less maintained. Must not introduce native addons (deployment is a plain Node container). Final choice in Phase 3 with a size/CVE review. |

Nothing is installed in Phase 0. Every addition must be listed with this justification before installation (NFR-15).

---

## 8. Data flow for grading and results

```mermaid
sequenceDiagram
  participant S as Student (browser)
  participant N as Next route handler
  participant A as Express attempts module
  participant G as Grading engine
  participant D as PostgreSQL

  S->>N: POST /api/attempts/:id/answers (batch)
  N->>A: POST /api/attempts/:id/answers + Bearer + CSRF
  A->>D: load attempt (status, expiresAt) + version questions
  A->>A: check ownership, status IN_PROGRESS, now <= expiresAt+grace
  A->>D: upsert Answer / AnswerSelection
  A-->>N: 200 { revision, savedAt }
  N-->>S: 200

  S->>N: POST /api/attempts/:id/submit
  N->>A: POST /api/attempts/:id/submit
  A->>D: CAS update status IN_PROGRESS → SUBMITTED (count must be 1)
  A->>D: load answers + version snapshot
  A->>G: gradeAttempt(version, answers)
  G-->>A: per-answer grades + totals + breakdown
  A->>D: transaction: AnswerGrade[], AttemptResult, AuditLog
  A->>D: CAS SUBMITTED → GRADED
  A-->>N: 200 { result }
  N-->>S: 200 (score hidden unless published)
```

The **compare-and-set** transition (mirroring the existing refresh-token rotation fix) is what makes concurrent submission safe: the loser's `count !== 1` path returns the already-computed result instead of double-grading.

---

## 9. Configuration

**[C]** Configuration is a single Zod-validated object in `backend/src/core/config/index.js`; unknown keys are ignored, required keys fail boot.

**[P] — proposed, not approved.** New optional config keys (all with safe defaults, no secrets):

| Key | Proposed default | Purpose |
| --- | --- | --- |
| `IMPORT_MAX_FILE_BYTES` | `5242880` (5 MB) | Import upload ceiling |
| `IMPORT_MAX_ROWS` | `1000` | Row-count guard after parsing |
| `IMPORT_TEMP_DIR` | `os.tmpdir()` | Where a pending PDF/CSV is held during the preview window (never `public/`) |
| `IMPORT_REVIEW_TTL_MINUTES` | `120` | Staging batch expiry |
| `ATTEMPT_SUBMIT_GRACE_SECONDS` | `30` | Server grace after `expiresAt` for network latency |
| `APPEAL_WINDOW_DAYS` | `7` | Default appeal window (overridable per assessment version) |

> **Status — proposals only, not approved and not effective (recorded 2026-11-05).** Every key in the table above is a **proposal**. **None** is an approved owner decision and **none** is an effective runtime value: no key here exists in `backend/src/core/config/index.js`, so nothing reads them. The "Proposed default" column states an intent, **not** a configured or effective value.
>
> Roadmap item **1.3** — which would have added `IMPORT_*`, `ATTEMPT_SUBMIT_GRACE_SECONDS` and `APPEAL_WINDOW_DAYS` — was **administratively closed on 2026-11-05** as **`CLOSED — OWNER-DEFERRED / NOT IMPLEMENTED`**: no key was added and no value was approved. `ATTEMPT_SUBMIT_GRACE_SECONDS = 30` and `APPEAL_WINDOW_DAYS = 7` therefore remain **unapproved**.
>
> This wording **resolves the contradiction recorded as `C-5`** in `dec_6_persistent_login_owner_decision_pack.md` § 11.1 by making the status explicit — **not** by approving any value. Implementing any of these keys requires a fresh, explicit owner decision.

No new secret is required. Redis is reused for rate limiting and (optionally) import-batch staging locks; the feature must work in memory mode for local dev, exactly like the MFA challenge store does.

---

## 10. Architectural decisions register

| ID | Decision | Alternatives rejected | Consequence |
| --- | --- | --- | --- |
| D-1 | Keep two-app split (Next for UI/SSR, Express for API/business logic) | Next route handlers as the only backend | Preserves the repository's architecture and existing auth; the domain lives in Express only |
| D-2 | ~~Teacher = `ADMIN`, Student = `USER` + `StudentProfile`~~ **REJECTED (Phase 0.1)** | — | Granted platform-admin powers to a teaching role |
| D-2′ | Teacher = proposed `TEACHER` role (domain permissions only; not seeded); Student = `USER` + `StudentProfile` | Mapping teacher to `ADMIN` | Least privilege with **no auth-logic change**; requires an additive role seed and two frontend routing branches (`phase_0_1_review.md` § 3) |
| D-3 | New `/teacher` and `/student` route groups with own layouts | Extend `/admin` shell | No modification of existing admin/account pages |
| D-4 | Ownership middleware per domain module | Inline checks per controller | One place to audit BOLA; less duplication |
| D-5 | One `Assessment` model with `type` EXERCISE/EXAM | Two parallel models | Avoids duplicated question/attempt/grading logic (see `database_schema.md` D-5) |
| D-6 | Immutable `AssessmentVersion` snapshots | Mutable assessment content | Satisfies non-retroactivity requirement for taken exams |
| D-7 | Embedded `gradingConfig` JSON per question + `AcceptedAnswer` rows | Separate `GradingConfig` table | Config is 1:1 with a question and always read whole; JSON keeps question types extensible |
| D-8 | Server-authoritative timing with CAS state transitions | Client timers, soft checks | Correctness under concurrency and interrupted connections |
| D-9 | Reuse `AuditLog`; add domain-specific append-only `GradeHistory` | One generic event table | Audit queries stay in the existing admin UI; grade history is student-visible and queryable per attempt |
| D-10 | CodeMirror 6 for command answers | Monaco / plain textarea | CSP-compatible, no workers, no CSP relaxation in `proxy.js` |
| D-11 | Autosave via Next Route Handler, all other mutations via server actions | Uniform server actions | Server actions are unsuitable for debounced high-frequency writes |
| D-12 | Dedicated import upload pipeline (memory storage) separate from the existing avatar/video uploader | Extend `core/middlewares/upload.middleware.js` | Existing upload security tests and behaviour remain untouched |

---

## 11. Risks introduced by this architecture

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Role seeding drift (role exists in code but not in a deployed database) | Teacher cannot log in usefully | Seed is idempotent and runs in the deploy pipeline; a boot check asserts the `TEACHER` role exists; documented runbook for promotion |
| Long exam vs 2-hour refresh session | Session ends mid-exam | `T2` = 12 h absolute/non-sliding and Remember Me = 30 d absolute/non-sliding are **approved as values (2026-11-02, `O-2`/`O-3`) but not implemented**. Current effective defaults (2 h / 30 d) must be preserved until `O-11`; `T1` = 600 s is approved as a value only (runtime still 60 s); `T3`–`T5` and NFR-23 (`O-10`) are still pending. Resume-after-login path tested (S-6/S-9) |
| Classroom NAT vs IP-based global limiter (2 000/15 min) | Whole class gets `429` mid-exam | Client autosave policy (≥ 3 s debounce, 30 s heartbeat), pre-release load measurement, explicit owner decision before any limiter change |
| Versioning complexity | Extra joins, more code | Version content is written once and read-only afterwards; one `versionId` on the attempt |
| Autosave load | Many small writes per student | Debounce client-side (1.5 s per question), batch per request, index `(attemptId, questionId)` |
| Long exams vs 1-minute access tokens | 401 storms mid-exam | `verifySession()` refresh in route handlers + single client retry |
| PDF extraction fragility | Wrong rows imported | Preview + row-level validation + explicit confirmation; no silent import |
| Decimal serialization | Broken RSC payloads | Convert in DTOs; contract tests |
| CSP vs code editor | Editor fails to load | CodeMirror (no workers); verify real CSP in staging |
| Unbounded regex in grading rules | ReDoS on teacher-authored patterns | Cap pattern length (≤ 200 chars) and answer length (≤ 2 000 chars); prefer token-group rules over regex; document risk |
