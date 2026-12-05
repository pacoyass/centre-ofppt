# Phase 0.1 — Architecture Review & Decision Refinement

**Document status:** Review of the Phase 0 documentation set. Documentation only; no code, schema, migration or authentication change is produced here.
**Date:** 2026-11-01
**Reviewer role:** Principal Software Architect (independent review of Phase 0).
**Supersedes:** the parts of Phase 0 explicitly marked **REJECTED** below. Everything else in the Phase 0 set stands.
**Companions:** `software_requirements.md`, `system_architecture.md`, `database_schema.md`, `database_relationships.md`, `business_rules.md`, `api_contracts.md`, `implementation_roadmap.md`.

Every claim about the existing repository in this document was verified by reading the file cited in the margin notes. Claims about the *proposed* system are marked **[P]**.

---

## 1. Executive architecture review

### 1.1 Verdict

The Phase 0 architecture is structurally sound: the two-application split is preserved, authorization stays in Express, published assessment content is immutable, grading is deterministic and pure, timing is server-authoritative, and every mutation reuses the existing CSRF/rate-limit/audit machinery. Eleven of the twelve original decisions survive (five of them with amendments, listed in § 2.3); one is rejected.

**One decision is rejected outright** and must be replaced: mapping the teacher onto the existing platform `ADMIN` role (Phase 0 D-2). It was acceptable only under the assumption that the teacher is the deployment's sole administrative user; the owner has rejected that assumption and it was anyway the weakest link in the design, because it grants user management, invitations, API-key visibility and webhook administration to a role whose job is teaching.

**A second class of findings concerns exam sessions.** Reading the actual refresh implementation surfaced three properties that Phase 0 asserted loosely and must now be stated precisely, because a 90-minute exam sits exactly on their failure modes:

1. The **rotating** refresh path invalidates the CSRF binding, because the CSRF session identifier is the SHA-256 of the refresh token (`csrf.middleware.js` `getSessionIdentifier`). Rotating mid-exam would break every subsequent mutation with `403`.
2. The **non-rotating** `access_only` path is the correct primitive for server-side refresh during an exam, and it is what the frontend already uses (`lib/session.js` `refreshAccessOnly`, `proxy.js`). It re-issues the access token without touching the refresh cookie, so the CSRF binding stays valid.
3. The refresh token has a **hard 2-hour lifetime** set at login (30 days with "remember me"). A 90-minute exam that starts 45 minutes after login ends *after* the refresh token expires. Nothing in the code base extends it: `access_only` refreshes update `lastUsedAt`, not `expiresAt`. This is the single most likely cause of a real-world failure in the MVP, and it is fixable by configuration rather than code.

**A third finding is operational, not architectural:** the global API limiter is **2 000 requests / 15 min keyed by IP**. Thirty students behind one classroom NAT, each autosaving during a 90-minute exam, can exhaust it and lock the entire class out mid-exam. Phase 0 set an autosave latency target but never modelled aggregate request volume per source IP.

### 1.2 What this review changes in practice

| Area | Phase 0 | Phase 0.1 |
| --- | --- | --- |
| Teacher identity | `ADMIN` | **new `TEACHER` role**, seeded, domain-only permissions |
| Student identity | `USER` + `StudentProfile` | unchanged, with a documented residual finding (§ 3.4) |
| Auth code changes | "none" | still **none in authentication logic**; two additive frontend routing branches are required and must be approved |
| Exam session | "refresh works, retry once" | a ten-row session behaviour table plus nine named integration tests (§ 5.1, § 5.3) |
| Grading | rule-based, partial credit | per-type normative algorithms, explicit unsupported-answer policy, penalty semantics fixed, no regex scoring |
| Import | preview + confirm | privileged-account hard stop, credential handoff via existing hashed reset tokens, confidence gating for PDFs |
| Grade integrity | append-only ledger | ledger gains a revision snapshot; all grade mutations, not just appeals, take a row lock |

### 1.3 Review method and limits

Reviewed: all seven Phase 0 documents, plus `backend/src/core/middlewares/auth.middleware.js`, `csrf.middleware.js`, `rate-limit.middleware.js`, `distributed-limiter.middleware.js`, `core/utils/auth.js`, `core/utils/token.service.js`, `modules/auth/services/auth.service.js` (login, `refresh`, `refreshAccessOnly`), `modules/auth/services/admin.service.js` (`updateUserRole`), `prisma/schema.prisma` (role/permission/token models), `prisma/seed.js`, `frontend/proxy.js`, `frontend/lib/session.js`, `frontend/lib/roles.js`, `frontend/lib/actions.js`, `frontend/data-access/auth/dal.js`.

Not performed (out of scope or impossible without approval): running the test suites, exercising a real 90-minute session, load-testing a classroom, reading production configuration values.

---

## 2. Rejected and accepted decisions

### 2.1 Rejected

| Phase 0 decision | Why it is rejected | Replaced by |
| --- | --- | --- |
| **D-2** — Teacher = `ADMIN`, Student = `USER` | Grants a teacher every platform capability (`users:*`, `roles:read`, `invitations:*`, `webhooks:*`, `audit-logs:read`, API-key visibility). Violates least privilege for a role that only needs its own classes. The "single teacher is the only admin" argument is an operational assumption, not an architectural property. | **D-2′** (§ 3) |
| **D-3 gate** — `requireRole(user, ['ADMIN'])` on the teacher area | Follows from D-2; would let any platform admin into the teaching console and any teacher into platform admin. | § 1.1 and § 3.3 (gate = `TEACHER`, `ADMIN` refused) |
| Phase 0 statement "introducing `TEACHER`/`STUDENT` would require touching `authenticate`, `authorize`, `proxy.js` and `lib/roles.js`" | **Factually wrong for three of the four.** `authenticate` resolves the role from the database (`user.userRole.name`), `authorize` compares `req.user.role` against a variadic list, `requirePermission` only whitelists `ADMIN`/`SUPERADMIN`. A new role therefore needs no authentication-logic change. Only the two frontend *routing* helpers need an additive branch. | corrected § 3.2 |
| Phase 0 assumption "the teacher is the deployment's only administrative user" | Explicitly refused by the owner. | removed |

### 2.2 Accepted unchanged

D-1 (two-app split), D-4 (ownership middleware), D-5 (single `Assessment` + `type`), D-6 (`AssessmentVersion` immutability), D-7 (`gradingConfig` JSON + `AcceptedAnswer`), D-8 (server-authoritative timing + CAS), D-9 (`AuditLog` + append-only `GradeHistory`), D-10 (CodeMirror 6), D-11 (autosave route handler, other mutations via server actions), D-12 (dedicated import upload pipeline).

### 2.3 Accepted with amendments

| Decision | Amendment |
| --- | --- |
| D-3 (route groups) | Gates change from `ADMIN`/`USER` to `TEACHER`/`USER`; layouts unchanged in structure. |
| D-8 (CAS) | Extended: **every** score-changing path takes `SELECT … FOR UPDATE` on the attempt row, not only app-held decisions (R-9). |
| D-9 (ledger) | `GradeHistory` gains `resultRevisionAfter` so ordering is causal, not timestamp-based (R-10). |
| D-11 (autosave transport) | Plus D-19: server-side refresh in exam paths must use `access_only` only. |
| Import (Phase 0 § 3) | Plus R-7 (privileged-account hard stop) and R-8 (credential handoff). |

---

## 3. Revised role and permission architecture

### 3.1 Target model

| Actor | Role | How it is obtained | Capabilities |
| --- | --- | --- | --- |
| Platform operator | `SUPERADMIN` | unchanged seed | full platform, including assigning any role |
| Institution administrator (existing starter feature) | `ADMIN` | unchanged seed / existing admin UI | users, invitations, audit logs, webhooks — **no academic data** |
| **Teacher** | **`TEACHER` (new)** | seeded role; assigned by a `SUPERADMIN`/`ADMIN` through the existing `updateUserRole` endpoint, or created by the seed for the deployment owner | own classes, students, imports, assessments, grading, appeals, own dashboard, own profile |
| Student | `USER` | assigned automatically at registration and explicitly by import | own profile/settings; academic access only through `StudentProfile` ownership |

`TEACHER` is a **new `UserRole` row plus role-permission rows**. It is *data*, not schema and not logic: `user_roles` and `role_permissions` already exist (`schema.prisma` models `UserRole`, `Permission`, `RolePermission`), so no migration with DDL is needed — only seed/insert rows (and a re-runnable seed script, which is the existing convention in `prisma/seed.js`).

### 3.2 Why no authentication code changes

| Mechanism | Code today | Effect for `TEACHER` |
| --- | --- | --- |
| Access-token issuance | `generateAccessToken({ userId, roleId, role, sessionId })` — the role travels in the PASETO payload, but only for display | no change; `roleId` may be null-safe, `role` is informational |
| `authenticate` | loads the user and `userRole.permissions` **from the database**, sets `req.user.role = user.userRole?.name` | a `TEACHER` row is resolved with no code change |
| `authorize(...roles)` | `allowedRoles.includes(req.user.role)` | `authorize('TEACHER')` works as-is |
| `requirePermission(name)` | bypasses for `ADMIN`/`SUPERADMIN`, otherwise checks `req.user.permissions` | a `TEACHER` is **not** bypassed → seeded permissions are actually enforced (desired) |
| Session revocation check | `authenticate` verifies `RefreshToken.id` from `sessionId` | unaffected |
| `refresh` / `refreshAccessOnly` | read `storedToken.user.userRole.name` at refresh time | a role change made by an operator takes effect within the access-token TTL (≤ 1 min) and is reflected in refreshed tokens |
| Registration | assigns the role named `USER` | unaffected; self-registration can never yield `TEACHER` |
| `updateUserRole` | refuses to assign or modify `SUPERADMIN` unless the actor is `SUPERADMIN`; otherwise general | an `ADMIN` (or `SUPERADMIN`) can promote a user to `TEACHER`; audited as `UPDATE_ROLE` |

Rate limiting and CSRF are role-agnostic and remain untouched.

### 3.3 Exact authorization changes required (for Phase 1 approval)

1. **Seed data** (no DDL, `prisma/seed.js` or a dedicated `prisma/seed-roles.js`):
   - `UserRole { name: 'TEACHER', description: 'Owns classes, students, assessments and grading', isSystem: true }`.
   - Permissions and grants (`resource:action`, matching the repository's naming):
     `classes:read`, `classes:write`, `students:read`, `students:write`, `imports:read`, `imports:write`, `assessments:read`, `assessments:write`, `grading:read`, `grading:write`, `appeals:read`, `appeals:write`, `dashboard:read`, `profile:read`, `profile:write`.
   - **Not granted:** `users:*`, `roles:read`, `invitations:*`, `audit-logs:read`, `webhooks:*`, `settings:read`, and any API-key permission.
   - Seed must be idempotent (`upsert`), preserved on re-run, and must not modify the existing `ADMIN`/`USER` grants.
2. **Route gates** (new domain routers only):
   - `router.use(authenticate, authorize('TEACHER'))` on `/api/classes`, `/api/students`, `/api/enrollments`, `/api/imports`, `/api/dashboard`, and the teacher-side of `/api/assessments`, `/api/appeals`.
   - `requirePermission('grading:write')` additionally on the three score-changing endpoints (override, appeal decision, publish-results), to prove the permission table is wired and to leave room for a future read-only inspector role.
   - Student routes: `authorize('USER')` + ownership middleware (unchanged from Phase 0).
3. **Frontend layout gates**: `requireRole(user, ['TEACHER'])` in `app/teacher/layout.jsx`; `app/student/layout.jsx` requires an authenticated session **and** a resolvable `StudentProfile`, returning `notFound()`/redirect otherwise. Backend remains the enforcement point.
4. **Two additive frontend routing edits** (the only existing files this design touches; they are routing, not authentication):
   - `frontend/lib/roles.js`: add `TEACHER` to `ROLES`, plus `getPostLoginUrl` → `/teacher` and `getRoleSecurityUrl` → `/teacher/security`. Existing `SUPERADMIN`/`ADMIN`/`USER` branches untouched.
   - `frontend/proxy.js`: add one branch to the already-authenticated-on-auth-route redirect (`authSession.role === 'TEACHER'` → `/teacher`). Placement is inside the existing `if (isAuthRoute && accessSession)` block; no CSP, session, refresh or cookie logic changes.
   - Without these two branches a teacher who logs in is redirected to `/` (the public landing page) by the existing fallback, which is a functional defect, not a preference.
5. **Bootstrapping**: the deployment's first teacher is either (a) created by the seed with `TEACHER` when `ALLOW_DEMO_SEED=true`, or (b) an existing `USER` promoted through `PATCH /api/admin/users/:id/role` by a `SUPERADMIN`. No new endpoint is required. Document the runbook step; do not add a "first user becomes teacher" shortcut.
6. **Regression requirement**: existing tests asserting `ADMIN`/`USER`/`SUPERADMIN` behaviour must pass unchanged; new tests assert that `TEACHER` is refused by `/api/admin/*`, `/api/users`, `/api/superadmin/*` and `/api/webhooks` (403), and that `ADMIN` is refused by every domain router (403).

### 3.4 Student role: reuse `USER`, with a recorded residual

`USER` permissions today: `profile:read`, `profile:write`, `webhooks:read`, `webhooks:write`, `webhooks:delete`, `settings:read`. No cross-user read, no academic capability, no administrative capability.

**Decision: keep `USER` for students in the MVP.** Reasons: it is strictly self-scoped; registration and import both produce it without touching auth; the webhook capability is self-owned, outbound-only, SSRF-guarded (`core/utils/ssrf-guard.js`) and irrelevant to academic data.

**Residual finding (documented, not fixed now):** students inherit webhook management they do not need. A future `STUDENT` role with only `profile:read/write` is a pure data change; it is deferred because it widens the surface reviewed in this phase and would also change the registration default. If the owner prefers the tighter model, it costs one extra seeded role and one extra proxy branch — not a redesign.

---

## 4. Authentication integration review

### 4.1 Verified lifecycle (as implemented today)

| Stage | Implementation | Consequence for the domain |
| --- | --- | --- |
| Access token | PASETO v4, payload `{ userId, roleId, role, sessionId, iss, aud, exp, iat, nonce }`; lifetime `TOKEN_ACCESS_TTL` (default `1m`) | expires ~60 times during a 90-minute exam |
| Access-token use | Express `authenticate`: Bearer header or `accessToken` cookie, or `x-api-key`; role re-read from DB; session revocation check via `RefreshToken.id` | authorization is always current, unlike the token's display claim |
| Refresh store | SHA-256 hash in `refresh_tokens`; row id **is** the session id; fingerprint + IP recorded | sessions are per-device and auditable |
| Refresh token TTL | **2 hours** at login, **30 days** with `rememberMe`; fixed at issuance | see R-3: a 90-minute exam can outlive it |
| Rotating refresh (`POST /auth/refresh`, default mode) | verify → blacklist/fingerprint policy → issue access + refresh → **CAS** `updateMany({ where: { id, tokenHash }, data: { tokenHash: 'consumed:'+hash } })`; loser → plain `401`; new `RefreshToken` row created with the new `sessionId` | the refresh cookie must be replaced by whoever performed it |
| Non-rotating refresh (`mode: 'access_only'`) | verify → same security policy → new access token, **same** refresh token, `lastUsedAt` updated | safe for server-side refresh; does **not** extend the 2-hour deadline |
| Reuse detection | blacklisted token with a critical reason (`Token reuse`, fingerprint mismatch, suspicious activity) → `deleteMany` all sessions + audit; non-critical → `401`; consumed-token loser → plain `401` | a lost race is not a nuclear logout |
| CSRF | `csrf-csrf` double submit; token bound to `sha256(refreshToken)`; `ps-csrf-token` cookie is a **session** cookie; ignored methods GET/HEAD/OPTIONS; exempt paths `/auth/refresh`, `/auth/logout`, `/auth/test*` (Origin/Referer checked) | rotating the refresh token **invalidates outstanding CSRF tokens** |
| Server-side session read | `verifySession()` is `cache()`d per request; prefers the upstream `Authorization` header injected by `proxy.js`; falls back to the cookie; refreshes via `access_only` and dedupes within the request | a server component can never set the browser cookie, so the browser keeps its (expired) access cookie and refreshes again next request |
| Middleware coverage | `proxy.js` matcher excludes `/api`, `_next`, static assets | **Next route handlers (autosave) get no refresh help** — they must call `verifySession()` themselves |
| Rate limiting | global 2 000 / 15 min per IP (+ per-route limiters) | see R-5 |

### 4.2 Integration rules this imposes on the domain (normative)

- **I-1** Autosave and every other exam-path route handler must call `verifySession()`; it must never read `cookies()` directly.
- **I-2** Exam-path refresh must be `mode: 'access_only'`. The rotating mode must not be invoked while an attempt is `IN_PROGRESS` (it would invalidate CSRF tokens and the browser's refresh cookie).
- **I-3** A `401` from Express on an autosave must trigger exactly one `verifySession()` retry; a second failure returns a "disconnected" state to the UI without discarding the pending answer (kept in memory/localStorage, replayed on reconnect).
- **I-4** The client must never treat a failed autosave as "answer lost". The attempt id is in the URL; re-authentication returns the student to the same attempt (`start` is idempotent, resume returns `IN_PROGRESS`).
- **I-5** CSRF config must be obtained through the existing `getCsrfConfig()` helper (it mints a fresh token and forwards `ps-csrf-token`/`ps-anon-id`), including from route handlers. No hand-rolled CSRF headers.
- **I-6** No new endpoint may bypass `csrfProtection`; the domain adds nothing to the exemption list.
- **I-7** `authorize('TEACHER')` never grants an `ADMIN` entry; `ADMIN` must not be added to domain gates "for convenience".

---

## 5. Exam session lifecycle (90-minute exam)

### 5.1 Timeline of a realistic session

Assumptions for the table: login at `t=0`; refresh token TTL 2 h (default); access TTL 1 min; exam opened at `t=+10 min`; duration 90 min; autosave every 20–30 s per answer change.

| `t` | Event | Expected behaviour |
| --- | --- | --- |
| +10 min | `POST /api/attempts` (start) | access token valid; attempt created with `expiresAt = min(startedAt+90 min, closeAt)` |
| +11 … +99 min | autosave batches | each request's access token is expired → `verifySession()` performs `access_only` refresh → retried with a fresh Bearer; CSRF token re-minted. **No cookie rotation, no CSRF break.** |
| any | two autosaves in flight simultaneously | both may trigger a refresh; `access_only` inserts no rows and rotates nothing → both succeed (no CAS loser). `dedupeRefresh` collapses them per request |
| any | network drop 30 s | client buffers, shows "reconnecting", replays the same payload; upsert makes it idempotent |
| +99 min | submit | `CAS IN_PROGRESS → SUBMITTED`; grading in the same transaction; result returned with score hidden until published |
| +99 min | duplicate submit / sweeper race | one transition wins; the other reads the existing result (200 with the same payload) |
| +100 min | late autosave | `409` + `finalized: true` + server time; attempt already graded |
| **+120 min** | **refresh token reaches its 2-hour expiry** | if the exam is still running (e.g. started at +45 min), the next refresh fails with `401`; `proxy.js` clears cookies and redirects to `/auth/login`; the attempt stays `IN_PROGRESS` on the server with all saved answers |
| +121 min | student logs in again | `proxy.js` → `/teacher`/`/account` per role; navigating to the attempt resumes it (idempotent start) with the remaining time computed from `expiresAt` |
| any | refresh token revoked (operator/session revocation) | same as expiry: 401 → re-login → resume |

### 5.2 Findings

- **R-3 (high, configuration-level):** the 2-hour refresh TTL means a long exam begun more than ~30 minutes after login can lose its session before submission. No code bug — a sizing error. **Recommended fix, no code change:** set `TOKEN_REFRESH_TTL=8h` (and keep `TOKEN_ACCESS_TTL=1m`) for this deployment. Accepting the 2-hour default is only safe if students authenticate immediately before the exam; that assumption must be written down, not implied. Sliding expiry on use would require editing `refreshAccessOnly` — **rejected** as an auth-logic change.
- **R-4 (medium):** server-side refreshes cannot persist cookies, so the browser keeps an expired `accessToken` cookie and every page/route handler re-refreshes. Functionally correct, but it doubles latency on every exam request; the autosave budget must be measured with that extra hop included.
- **R-5 (high, operational):** global limiter 2 000 req / 15 min **per IP**. 30 students behind one classroom NAT, autosaving every 20 s for 90 minutes, generate ≈ 1 350 requests / 15 min of autosave alone, before page loads and refreshes; two classes in one room, or a 10 s cadence, exceeds the cap and returns `429` for **everyone** on that IP.
  **Mitigation without touching shared middleware:** (a) autosave only on change, debounce ≥ 3 s, plus a 30 s heartbeat floor — this is a client-side policy, free; (b) measure actual classroom volume during Phase 5 acceptance with a scripted 30-client run; (c) if the measured load approaches the cap, the owner must approve **either** a `skip` exemption for `/api/attempts/*/answers` in `globalApiLimiter` **or** a raised `max` — both are edits to existing rate-limit code and are therefore **out of bounds without explicit approval**.
- **R-6 (normative):** refresh during an attempt must be `access_only` (I-2). If someone "improves" autosave by calling the rotating refresh, the CSRF binding (`sha256(refreshToken)`) invalidates and every subsequent mutation fails with `403` until a fresh CSRF token is fetched — a mid-exam outage caused by a well-intentioned change. Add a code comment and the test below.
- **Positive finding:** because answers live server-side and `start` is idempotent, a lost session never loses work. This holds only while autosave is the write path; a "submit only at the end" mode would break it and is explicitly rejected.

### 5.3 Required integration tests (proof that a 90-minute exam is safe)

Nine tests, all runnable with a shortened TTL (`TOKEN_ACCESS_TTL=2s`) and a fake clock for the deadline; none of them requires changing auth code:

| # | Test | Assertion |
| --- | --- | --- |
| S-1 | Autosave with an expired access token through the Next route handler | exactly one refresh, request succeeds; backend sees a valid Bearer; attempt revision incremented once |
| S-2 | 20 sequential autosaves at 2 s access-TTL | all `200`; zero `401` surfaced to the client; `refresh_tokens` row count unchanged (proves `access_only`, no rotation) |
| S-3 | Two parallel autosaves while the access token is expired | both `200`; no `consumed:` row created; no session revoked |
| S-4 | CSRF token minted before the first refresh, reused after 10 refreshes | mutation still accepted (proves the CSRF binding survived; fails loudly if rotation is introduced) |
| S-5 | Rotating refresh performed mid-attempt (negative test) | subsequent mutation with the pre-rotation CSRF token returns `403` — this test exists to document *why* I-2 is normative |
| S-6 | Refresh token revoked mid-attempt, then student re-authenticates and resumes | attempt resumes with remaining time; previously saved answers intact; no duplicate attempt |
| S-7 | Final submit at `expiresAt − 1 s` with an access token that expired 40 s earlier | submit accepted, one `AttemptResult`, score hidden per visibility |
| S-8 | 30 simulated students, one source IP, 20 s autosave cadence, 90 min (compressed clock) | request count per 15 min stays under the limiter cap, or the run fails with the measured number (evidence for R-5) |
| S-9 | Browser-like flow: login → 45 min idle → 90 min exam | with the default 2 h TTL the session ends at +120 min (documented failure); with `TOKEN_REFRESH_TTL=8h` the exam completes |

S-8 and S-9 are the two tests that would have caught the deployment-level failures; they belong in the Phase 5 exit criteria and the Phase 8 pre-release run.

---

## 6. Refined grading strategy

Normative rules live in `business_rules.md` § 6 (rewritten in this phase). This section states the *policy* and its boundaries.

### 6.1 Supported deterministic answers

| Type | Deterministic input | Award rule | Partial credit | Notes |
| --- | --- | --- | --- | --- |
| `SINGLE_CHOICE` | exactly one selected option id | full or zero | no | exactly one correct option enforced at publish |
| `MULTIPLE_CHOICE` | set of selected option ids | `ALL_OR_NOTHING` (default) or `PROPORTIONAL` with optional per-wrong penalty | yes, configured | floor 0, ceiling `question.points` |
| `TRUE_FALSE` | one of two fixed options | full or zero | no | implemented as single-choice with fixed options |
| `SHORT_TEXT` | one line of text | normalized exact match against a closed list | no | never semantic, never fuzzy |
| `POWERSHELL` / `LINUX_SHELL` / `CISCO_CLI` | command text | `EXACT_ONE_OF` (all-or-nothing) or `TOKEN_GROUPS` (per-group points, minus penalties) | yes, in `TOKEN_GROUPS` only | never executed, never interpreted |

### 6.2 Explicitly unsupported

- **Arbitrary free-text / essay answers** — no semantic scoring, no "closeness" score, no LLM, no embeddings. Not in the MVP; if a teacher needs essays, the MVP offers `SHORT_TEXT` with a closed answer list or manual override after submission (O-10).
- **Command equivalence inference** — the engine has no parser, no abbreviation expansion, no pipe/variable/device-state model. A correct command the teacher did not list scores 0.
- **Punctuation/diacritic tolerance beyond the declared normalization** — controlled by explicit flags only.
- **Regex scoring** — teacher-authored regex is **removed as a scoring mechanism** (Phase 0 left it half-allowed). It may appear only in a non-scoring "must contain" hint, or not at all. No ReDoS surface in the grading path.

### 6.3 Command grading contract (tightened)

- `EXACT_ONE_OF`: the teacher lists **every** acceptable form; matching is normalized-exact. No wildcard, no abbreviation inference.
- `TOKEN_GROUPS`: each group is an independent requirement (unordered across groups), satisfied when any listed alternative is a contiguous ordered token subsequence of the answer; `allowExtraTokens = false` turns that into full-line equality; `Σ groups[].points` must equal `question.points` at publish.
- Forbidden patterns: a **sequence** (1..n tokens) whose presence subtracts a fixed penalty, **at most once per pattern per answer** (not per occurrence — that made penalties depend on repetition). Penalty is clamped so the answer cannot go below 0.
- Tokenization: split on whitespace; quoted substrings stay single tokens; quotes are normalized to ASCII; no token reordering, no token removal, no comment stripping unless explicitly configured (Cisco `!` is never stripped — it is a negation).
- Every award must be explainable: the persisted breakdown lists each group/pattern with `satisfied`, `points`, `expected`, `actual`. A score with no matching breakdown entry is a bug.

### 6.4 Copy requirements (UI must not overpromise)

Next to the accepted-answer editor and on the student result page: "Réponses comparées textuellement après normalisation. Les commandes ne sont jamais exécutées. Toute forme équivalente non listée par l'enseignant est notée 0." Stating this is a requirement (FR-F-09/FR-G-09 level), not a nicety, because the product cannot otherwise justify a zero.

---

## 7. Import security review

### 7.1 Confirmed controls (kept)

Dedicated memory-storage multer; MIME allowlist + magic bytes; `IMPORT_MAX_FILE_BYTES`; `IMPORT_MAX_ROWS`; 200-char cells; mandatory preview; explicit per-row resolution; explicit confirmation; batch CAS `PARSED → CONFIRMED`; chunked transactions with truthful per-row outcomes; staging rows retained for audit; never written to `public/uploads`.

### 7.2 New or tightened controls

| # | Control | Rationale |
| --- | --- | --- |
| R-7 | **Privileged-account hard stop.** Before creating anything, the importer looks up every candidate email against `User` **including soft-deleted rows and all roles**. If it matches an existing `ADMIN`, `SUPERADMIN` or `TEACHER`, the row is marked `PRIVILEGED_EMAIL_CONFLICT` and **can never be resolved** to `CREATE`/`UPDATE_EXISTING`/`ENROLL_EXISTING` (the last one only if a legitimate `StudentProfile` already exists under that account — see below). There is no teacher override. *(Amended 2026-11-06: the `PRIVILEGED_EMAIL_CONFLICT` marker and the role lookup it required are withdrawn — see `phase_0_2_3_owner_decisions.md` § 20.2. The refusal itself is unchanged and now follows from the uniform existing-user conflict (BR-3.18a), which reads no role. The outcome this rule protects — no privilege escalation, no silent demotion, no account takeover — still holds. **Further amendment 2026-11-06** (`phase_0_2_3_owner_decisions.md` § 21.1–21.3): the `ENROLL_EXISTING` exception recorded in the original sentence is **withdrawn** — an email collision is `SKIP` only, **even when a legitimate `StudentProfile` already exists under that account** — and the same `SKIP`-only set applies to every owner, so the actions offered disclose neither privilege nor activation state.)* | An import must never be a privilege-escalation or account-takeover vector, and must never silently demote an administrator into a student. |
| R-8 | **Credential handoff without plaintext.** Imported students are created `isActive: true` with a random 32-byte password (hashed, never revealed). The teacher obtains a **one-time password-reset link** per student, generated at handout time via the existing hashed `password_reset_tokens` mechanism (1-hour expiry, single use, raw value never stored). The teacher prints/hands the link; no bulk email in the MVP; no temporary password is ever displayed or logged. | Reuses an existing, already-audited mechanism; avoids inventing a `mustSetPassword` column (which does not exist) or storing a plaintext password. *(Superseded 2026-11-06: the owner chose the one-time temporary password instead of the reset-link handout — see `phase_0_2_3_owner_decisions.md` § 17.)* |
| R-8b | If an existing `User` (non-privileged) is the same person as the imported student, the resolution is `ENROLL_EXISTING` **plus** an optional `UPDATE_EXISTING` of profile fields only — never a password reset, never a role change. | Prevents an import from taking over an existing account. *(Amended 2026-11-06: this path survives **only** when the person is established by the non-email identifier of BR-3.14/BR-3.16. If the existing account is identified **by email**, the row is an email conflict with `SKIP` as its only legal resolution — no `ENROLL_EXISTING` and no `UPDATE_EXISTING`. See `phase_0_2_3_owner_decisions.md` § 21.2.)* |
| R-11 | **No partial class creation.** The class must exist before an import; the import creates students and enrollments only. Parse-time failure creates nothing. Confirmation is chunked: committed chunks are reported as committed, failed rows as failed, and the batch ends `FAILED`/`CONFIRMED` truthfully. Re-confirming an already-committed row is a no-op. | "No partially imported classes" is satisfied structurally, not by optimism. |
| R-12 | **PDF confidence gating.** A PDF is accepted for parsing only if it has a text layer and yields ≥ 1 plausible row; each extracted row carries `extractionConfidence` derived from (a) presence of an email, (b) ≥ 2 name tokens, (c) consistent column separators. Rows below the threshold are `NEEDS_REVIEW` and cannot be confirmed without per-row correction. Zero-text or implausible extraction → `PDF_NOT_RELIABLY_PARSEABLE`, never "0 students". | Scanned PDFs must fail loudly, not produce a confident empty result. *(Partially superseded 2026-11-06: the owner withdrew the `extractionConfidence` score entirely — Option 2, no score and no `NEEDS_REVIEW` — while keeping the text-layer + ≥ 1 plausible-row gate and the fail-loud requirement. See `phase_0_2_3_owner_decisions.md` § 18.)* |
| R-13 | Formula-injection prefixes are neutralized in any CSV the application generates (export/report), not on import. | Import stores data; rendering/export is where injection matters. |

### 7.3 Still open

OCR (O-4), duplicate policy for a student already enrolled in a *different* class (allowed, two enrollments), and whether the teacher may deactivate a student created by a previous import (yes — `isActive=false`, records retained; BR-2 covers withdrawal).

---

## 8. Database consistency findings

Reviewed against `database_schema.md`. Constraints that exist are adequate; the gaps below are real.

| # | Finding | Severity | Resolution |
| --- | --- | --- | --- |
| C-1 | **Grade mutation races are wider than Phase 0 stated.** Phase 0 took `SELECT … FOR UPDATE` only for appeal decisions. A teacher override concurrent with an appeal decision (or two overrides in two tabs) can interleave `AnswerGrade` writes, making `Σ awarded ≠ score`. | High | **R-9:** every score-mutating transaction (auto-grading, override, appeal decision, future regrade) begins by locking the attempt row (`SELECT id FROM attempts WHERE id = $1 FOR UPDATE`) and recomputes the total from `AnswerGrade` rows inside that transaction. The invariant assertion runs before commit. |
| C-2 | **`GradeHistory` ordering is not causal.** `ORDER BY createdAt, id` can invert two rows written in the same millisecond, and UUIDs are not monotonic. An appeal thread could display "new score" before "old score". | Medium | **R-10:** add `resultRevisionAfter Int NOT NULL` to `GradeHistory` (the `AttemptResult.revision` after the change). Ordering uses it; `createdAt` is display only. Additive column, no data migration (new table). |
| C-3 | **`Appeal` uniqueness is not enforced for `OVERALL`** (nullable `answerId` defeats the composite unique). Phase 0 acknowledged it; application-level `FOR UPDATE` is the only guard today. | Medium | Keep the partial unique index in the hardening migration: `UNIQUE (attempt_id) WHERE scope='OVERALL' AND status IN ('SUBMITTED','UNDER_REVIEW')`, plus the per-answer equivalent. Adopt in the **same** migration as appeals, not later. |
| C-4 | **Nothing prevents a second `AttemptResult` for an attempt** beyond the unique index on `attemptId` — which is sufficient, but Phase 0's "one result" wording implied grading idempotence at the service level too. | Low | Keep the UQ; assert in tests that re-grading attempts create zero new rows and one ledger row at most. |
| C-5 | **`AnswerGrade.attemptId`/`studentProfileId` denormalization has no trigger** keeping them consistent with the parent attempt. | Low | Service-level invariant + a test; acceptable for MVP (all writes go through one service). |
| C-6 | **Version immutability is only enforced in the service.** A Prisma `update` on a published version would succeed. | Medium | Adopt the trigger in the same migration as the version tables (Phase 4), not "once stable" as Phase 0 suggested. The risk of an accidental edit silently rewriting history outweighs the development-time inconvenience; dev databases can drop the trigger locally. |
| C-7 | **`ImportBatch` lacks a stored parse fingerprint**, so "the same file twice" is only detected row-by-row. | Low | Keep row-level detection (it is the correctness requirement); optionally store `sha256(file)` for audit/UX only. |
| C-8 | **`User.roleId` is nullable** and `authenticate` falls back to `'USER'` when no role is set. A mis-created teacher without a role is silently a student. | Medium | Import/seed must always set `roleId`; add a test asserting every created domain user has a role; document that a null role is treated as `USER` by design. |
| C-9 | **No constraint couples `Attempt.assessmentVersionId` to the student's class** (by design — enrollment is proven at start and stored). | Accepted | `enrollmentId` is the historical proof; document it, do not constrain it. |
| C-10 | **`AcademicYear` is created but unused**; if it is dropped later it is an append-only migration. | Low | Keep (cheap extensibility) or remove from migration 1 — owner's call, no design impact. |

No schema change is proposed as *required* beyond R-10 (`GradeHistory.resultRevisionAfter`) and the C-3/C-6 indexes/triggers. Neither is executed in this phase.

---

## 9. Updated decision register

| ID | Decision | Status | Supersedes |
| --- | --- | --- | --- |
| D-1 | Two-app split: Next for UI/SSR, Express for API/business logic | Accepted | — |
| **D-2′** | **Teacher = new `TEACHER` role (seeded, domain permissions only); platform `ADMIN` keeps platform capabilities and gets no academic access** | **Adopted** | D-2 (rejected), O-1 |
| **D-2″** | **Student = `USER` + `StudentProfile`; residual webhook permission accepted for MVP; `STUDENT` role deferred** | Adopted | O-2 |
| D-3 | New `/teacher` and `/student` route groups with own layouts | Accepted, gate changed to `TEACHER` | — |
| **D-3b** | **Two additive frontend routing branches** (`lib/roles.js`, `proxy.js`) are required and must be approved before Phase 1 | Proposed | Phase 0's "no frontend change" claim |
| D-4 | Ownership middleware per domain module | Accepted | — |
| D-5 | One `Assessment` with `type` EXERCISE/EXAM | Accepted | — |
| D-6 | Immutable `AssessmentVersion` snapshots; attempts pinned | Accepted, trigger moved earlier (C-6) | — |
| D-7 | `gradingConfig` JSON + `AcceptedAnswer` | Accepted | — |
| D-8 | Server-authoritative timing with CAS transitions | Accepted, extended by R-9 | — |
| D-9 | `AuditLog` + append-only `GradeHistory` | Accepted, extended by R-10 | — |
| D-10 | CodeMirror 6 | Accepted | — |
| D-11 | Autosave via route handler; other mutations via server actions | Accepted | — |
| D-12 | Dedicated in-memory import pipeline | Accepted | — |
| **D-19** | **Exam-path refresh is always `access_only`; rotating refresh is forbidden while an attempt is in progress** | Adopted (normative, I-2) | — |
| **D-20** | **Import credential handoff via single-use hashed reset links; never a displayed or stored plaintext password** *(Superseded 2026-11-06: the owner ratified one-time temporary passwords — the credential is displayed exactly once and is never stored in plaintext. See `phase_0_2_3_owner_decisions.md` § 17.)* | Proposed | — |
| **D-21** | **Privileged-account hard stop in import (no teacher override)** | Adopted | — |
| **D-22** | **No regex scoring; command matching is exact-list or token-groups only; no semantic claims** | Adopted | Phase 0's conditional regex allowance |
| **D-23** | **Identical grading of a command answer and its teacher-listed alternative is textual, not semantic** — accepted product limitation, disclosed in the UI | Adopted | — |
| **D-24** | **`TEACHER` is seeded data, not auth logic; `authorize('TEACHER')` + seeded permissions only** | Adopted | — |

*Numbering note: `D-1`…`D-12` come from Phase 0 (`system_architecture.md` § 9). The identifier `D-13` is already taken in `database_schema.md` § 1 (Prisma-enum deviation), so this review's new decisions start at `D-19` rather than reusing it.*

---

## 10. Remaining questions requiring owner approval

Phase 1 stays blocked until these are answered. Items marked **blocking** prevent the first migration.

| ID | Question | Default proposed | Blocking? |
| --- | --- | --- | --- |
| **A-1** | Approve the `TEACHER` role design, its permission list, and the two additive frontend routing branches? | Yes, as specified in § 3.3 | **Yes** |
| **A-2** | Approve `TOKEN_REFRESH_TTL=8h` (config only, no code) for deployments running long exams? | Yes; keep `TOKEN_ACCESS_TTL=1m` | **Yes** (deployment) |
| **A-3** | Accept the 2 000 req / 15 min IP limiter as-is, or authorise a measured exemption/raise for autosave after the S-8 test? | Measure first, then decide; no change until measured | No (Phase 5) |
| **A-4** | Student identifier authority (O-3): Massar / CNE / internal number / optional? | Optional `studentNumber`, unique when present | **Yes** (unique constraint) |
| **A-5** | Credential delivery (O-7): reset-link handout (R-8) vs one-time password display? | Reset-link handout | No (Phase 3). **Superseded 2026-11-06:** the owner chose the **one-time temporary password** (option 1); the reset-link handout proposed here is **not** adopted for import. See `phase_0_2_3_owner_decisions.md` § 17. |
| **A-6** | Appeal window (O-6): 7 days from publication, teacher-adjustable per version? | 7 days, adjustable | No (Phase 7) |
| **A-7** | Re-appeal after rejection (O-12)? | Not allowed in MVP | No |
| **A-8** | Manual override outside appeals (O-10)? | Allowed with mandatory reason + ledger row | No |
| **A-9** | "Close now" on a published version (O-11): audited `closeAt` update, or new version? | **Resolved 2026-11-29 (owner decision `P0-4`)** — neither: closure is stored in `Assessment.closedAt`, and the published version is never mutated | No (Phase 4) |
| **A-10** | Scanned-PDF OCR (O-4)? | Out of MVP; R-12 makes failure explicit | No. **Owner-ratified 2026-11-06:** OCR is out of MVP and scanned/image-only PDFs are rejected explicitly. See § 17. |
| **A-11** | UI language (O-8) and question-score floor (O-9)? | French only; floor 0 | No |
| **A-12** | Is `USER`'s webhook permission acceptable for students, or seed `STUDENT` now? | Accept `USER` for MVP | No |
| **A-13** | Keep the unused `AcademicYear` table in migration 1 (C-10)? | Keep | No |
| **A-14** | Approve embedding an autosave cadence floor (≥ 3 s debounce, 30 s heartbeat) as a client policy? | Yes | No |

---

## Appendix A — Traceability of changes to the Phase 0 set

Not one of the ten required sections; kept so a reviewer can see every amended document in one place.

| Document | Change in this phase |
| --- | --- |
| `software_requirements.md` | Actor table (teacher = `TEACHER`), O-1/O-2 rewritten and resolved, new NFRs for session durability and least privilege, new ACs for role separation and exam-session resilience, UC-01 precondition. |
| `system_architecture.md` | D-2 replaced (original kept, marked rejected), authorization table and request lifecycles use `TEACHER`, expanded session/token section, risks table updated (over-privilege removed, session/limiter risks added). |
| `database_schema.md` | Seeding section now defines the `TEACHER` role and permissions; `GradeHistory.resultRevisionAfter` added; hardening migration now includes the appeal partial unique index and the version-immutability trigger at first deploy. |
| `database_relationships.md` | Note that `UserRole` now has four system roles; no new relationship. |
| `business_rules.md` | Grading § 6 rewritten (supported/unsupported answers, penalty semantics, no regex scoring, disclosure requirement); grade-mutation locking rule; import privileged-account stop and credential handoff; appeal/version edge cases. |
| `api_contracts.md` | Role names in the authorization matrix; import conflict code `PRIVILEGED_EMAIL_CONFLICT` *(withdrawn 2026-11-06 — the code is `STUDENT_EMAIL_TAKEN`, see `phase_0_2_3_owner_decisions.md` § 20.1)*; credential-handoff endpoint; explicit "no score in student payload before publication" statement. |
| `implementation_roadmap.md` | Phase 1 gains role seeding + the two routing branches + role-separation tests; Phase 5 gains S-1…S-9; Phase 8 gains the classroom load run. |
| `task.md` | Phase 0.1 status entry appended (previous entry preserved). |
