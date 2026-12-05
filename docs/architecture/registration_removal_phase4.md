# TOPOS — Phase 4: OAuth Restriction, Apple Removal & Phase 3 Completion Audit

**Status:** Implemented and verified — awaiting review
**Date:** 2026-11-03 (executed 2026-11-04)
**Result:** Google sign-in now authenticates **only already-linked accounts** and can no longer create
one; Apple OAuth is gone from every active layer; the remaining account-creation paths are inventoried
and classified; and the Phase 3 completion gaps (checklist, test counts, database proof) are closed.

---

## 1. Scope and approved decisions

Phase 3 removed public registration but left one anonymous account-creation path open: OAuth
first sign-in. Phase 4 closes it and removes Apple.

| # | Decision (owner-approved 2026-11-03) |
| --- | --- |
| 1 | **Strict Google matching.** Authenticate only when an `Account` row already exists for `provider='google'` + `providerAccountId=sub`. No email-based matching, no auto-link on login. |
| 2 | Delete the dead `AuthService.googleLogin` method entirely. |
| 3 | Isolate dev/test routes with their own seed helper so `loginWithOAuth` stays purely existing-account-only, with no exceptions. |
| 4 | Keep existing `accounts` rows with `provider='apple'`; no schema change, no migration. Update only docs asserting *current* capability; mark historical reports superseded. |
| 5 | Snapshot before editing, then escalate per write (the project lives outside the agent's writable workspace). |

## 2. Source-verified findings (before any edit)

Phase 3's report (`registration_removal_phase3.md`) described the OAuth path inaccurately. Verified
from source, not names:

- **F1** The real provisioning code was `AuthService.loginWithOAuth`, reached from
  `AuthController.googleLogin` **and** `AuthController.appleLogin`.
- **F2** `AuthService.googleLogin` was **dead code with zero callers** — it was *not* the live path.
- **F3** `loginWithOAuth` matched users **by email** and silently created the `Account` link, then
  created `User` + `Profile` inside a `$transaction` on first sign-in.
- **F4** Authenticated, explicit account linking already existed separately
  (`POST /api/users/accounts` → `UserService.linkAccount`).
- **F5** `loginWithOAuth` was also called by the dev-only `test.routes.js`.
- **F6** No other production account-creation site existed: a repo-wide search for
  `user.create|createUser|user.upsert` found only the two sites inside `auth.service.js`.

> Correction recorded in Phase 3's report: there never was a separate "Apple branch" inside
> `auth.service.js`. Both providers reached the same method.

## 3. Workstream A — Google restricted to existing accounts

`AuthService.loginWithOAuth` (`backend/src/modules/auth/services/auth.service.js`) was rewritten to:

1. reject an unverified email claim (`emailVerified !== true`) **before** any database lookup;
2. keep the existing blacklist check;
3. resolve the identity **only** through
   `prisma.account.findUnique({ where: { provider_providerAccountId: { provider, providerAccountId } } })`;
4. fail with **one generic `UnauthorizedError`** when no linked account exists —
   *"Sign-in is not available for this account. Ask your professor to create or link it."* — used for
   every unmatched case so the response cannot be used to probe whether an email exists;
5. enforce the pre-existing account states (`deletedAt`, `lockUntil`, `!isActive`) and continue into the
   unchanged session/MFA/device/PASETO issuance path.

**Removed from this path:** the `$transaction` that created `User` + `Profile`, the
`AuditAction.REGISTER_SUCCESS` emission, the `WebhookService.triggerEvent('user.created')` call, the
silent email-based `prisma.account.create` auto-link, and the auto-activation of an unverified inactive
user.

**Behaviour change to note:** an existing OAuth user whose account was left inactive/unverified is no
longer silently activated on sign-in; it now fails closed with the deactivated-account error. This
follows the "no automatic account state changes" rule and is the secure default, but it is a real
behaviour change for such accounts.

`AuthService.googleLogin` (dead, ~188 lines) was deleted along with the `googleClient` /
`OAuth2Client` scaffolding it used.

## 4. Workstream B — Apple OAuth removal coverage

| Layer | File | Change |
| --- | --- | --- |
| Provider verification | `auth/services/oauth.service.js` | `verifyAppleToken` + `apple-signin-auth` import removed |
| Controller | `auth/controllers/auth.controller.js` | `appleLogin` removed |
| Schema | `auth/schemas/auth.schemas.js` | `appleLoginSchema` removed |
| Route | `auth/routes/auth.routes.js` | `POST /auth/apple` removed |
| Linking | `auth/controllers/user.controller.js` | `linkAccount` now Google-only |
| Linking schema | `auth/schemas/user.schemas.js` | link/unlink provider enums narrowed to `['google']` |
| Config | `core/config/index.js` | `APPLE_*` env vars + `auth.apple` block removed |
| CSP | `index.js` | `https://appleid.apple.com` removed from `connectSrc` |
| Dependency | `package.json`, `package-lock.json` | `apple-signin-auth` removed (lockfile resynced) |
| Env | `backend/.env.example`, `backend/.env` | `APPLE_*` removed |
| Frontend UI | `components/auth/UserLoginClient.jsx` | `<AppleSignin>` button, handlers, nonce ref, error block removed |
| Frontend action | `actions/auth.js` | `appleLoginAction` removed |
| Frontend dep | `frontend/package.json`, `package-lock.json` | `react-apple-signin-auth` removed (lockfile resynced) |
| Frontend env | `frontend/.env.example`, `frontend/.env.local` | `NEXT_PUBLIC_APPLE_CLIENT_ID` removed |
| Copy stating capability | `Hero.jsx`, `CapabilityIndex.jsx`, `app/privacy/page.js`, `app/threat-model/page.js`, `frontend/README.md`, `brand_strategy_phase1_2.md` | "Google and Apple" → "Google" |
| Historical docs | 6 phase/audit reports | marked **superseded**, not rewritten |

Deliberately **not** removed: `-apple-system` in the transactional-email CSS font stack
(`core/utils/email.service.js`) and an App Store link in a brand doc — neither is an Apple *OAuth*
path.

Existing `accounts` rows with `provider='apple'` are retained (decision 4). The production database
currently contains **no Apple rows at all** (see §7), so nothing was orphaned in practice.

## 5. Workstream C — account-creation audit and classification

Every remaining creator of a `User` record, classified:

**A. Approved professor-controlled provisioning / role administration — creates no account**
- `POST /auth/invites/accept` → `acceptInvitation`: requires a signed-in user whose email matches; only
  *assigns roles* to an existing user.
- Admin/SuperAdmin invitation, role and permission services: zero `User` creation (grep-verified).
- `scripts/assign-role.js`, `prisma/seed-roles.js`: role/permission seeding and assignment only.

**B. Existing-account authentication + explicit linking — approved**
- `AuthService.loginWithOAuth`: strict existing-`Account` lookup only.
- `POST /api/users/accounts` (`UserController.linkAccount` → `UserService.linkAccount`): authenticated,
  Google-only, user-initiated.
- Password login, MFA/TOTP, passkeys, refresh rotation, logout: unchanged and passing.

**C. Dev/test-only creation — gated twice, not production**
- `auth/routes/test.routes.js`: `/api/auth/test/seed` (3 fixed e2e users) and `/api/auth/test/oauth-login`
  (seeds its own User/Profile/Role/Account fixtures, then calls `loginWithOAuth` with no exceptions).
- Mounted only when `NODE_ENV !== 'production'` **and** `ENABLE_TEST_ROUTES=true`.
- `src/__tests__/**`: test fixtures only.

**D. Demo seed — explicitly gated**
- `prisma/seed.js`: demo `prisma.user.upsert`; requires `ALLOW_DEMO_SEED=true`.

**E. Unapproved public account creation — NONE remains.** Verified at runtime in §7.

## 6. Workstream D — Phase 3 completion gaps closed

1. **Checklist gate** — see §8.
2. **In-scope fixes only**, never by weakening a check: the three lint findings introduced or exposed by
   this workstream were real dead code (`googleClient`, the `OAuth2Client` import, an unused
   `checkPasswordBreach` import orphaned when Phase 3 deleted `register`) plus two formatting lines.
3. **Suites with exact counts** — §7.
4. **Count reconciliation** — §7.3.
5. **Security/integration re-runs incl. anonymous requests to removed routes** — §7.2.
6. **No DB records from failed Google auth** — §7.2.
7. **Existing Google-linked account still logs in** — §7.4.
8. **Apple routes/UI gone** — §4 and §7.2.
9. **This report + `task.md`** updated with verified facts only.

## 7. Verification evidence

### 7.1 Test suites

Command (backend, respecting the project's documented Windows timeouts):

```
cd backend && npx vitest run --testTimeout=60000 --hookTimeout=120000
```

```
Test Files  33 passed | 2 skipped (35)
     Tests  391 passed | 13 skipped (404)
  Duration  306.37s
[exit code: 0]
```

The 13 skips are Redis/Docker-dependent suites (no Redis on `127.0.0.1:6399`):
`redis-recovery` (2), `mfa-challenge-store` (6), `docker-entrypoint` (3), `redis-recovery-app` (2).

> **Important, reported honestly:** with Vitest's default 5000 ms timeout, the same command produces
> `13 failed | 378 passed | 13 skipped` — every failure is `Test timed out in 5000ms` in the
> real-PostgreSQL suites (`a1h-role-seed`, `multi-role-db`). No PostgreSQL was initially listening and
> the Prisma pool cold-start exceeded the default. The failures are timing, not assertions, and they
> disappear entirely with the project's documented flags. They are **not** caused by this change.

Frontend:

```
cd frontend && npm test
Test Files  13 passed (13)
     Tests  121 passed (121)
[exit code: 0]
```

One full run produced `1 failed | 120 passed` in `__tests__/webhook-secret-ui.test.jsx`
(`refreshes the server component...`). That test passes 7/7 in isolation and passed on the full re-run
above: it is **flaky and unrelated to this change** (no webhook code was touched).

### 7.2 Live API and database proof

Server started from `backend` with its own `.env`; CSRF obtained the way the browser does
(`GET /api/auth/csrf` with `x-action-secret` → `ps-anon-id` + `ps-csrf-token`).

| Probe | Status | Body |
| --- | --- | --- |
| `GET /health` | **200** | `{"status":"ok","checks":{"database":"ok","redis":"disabled"}}` |
| `POST /api/auth/google` (well-formed, bogus token) | **401** | `Failed to verify Google token` |
| `POST /api/auth/google` (empty body) | **400** | schema validation |
| `POST /api/auth/apple` | **404** | `Cannot POST /api/auth/apple` |
| `POST /api/auth/register` | **404** | `Cannot POST /api/auth/register` |
| `POST /api/auth/login` (bad credentials) | **401** | `Invalid credentials` |
| `POST /api/users/accounts` (anonymous) | **401** | `AUTH_MISSING` |

Database, before and after all probes — **identical**:

| Table | Before | After |
| --- | --- | --- |
| `users` | 11 | 11 |
| `profiles` | 11 | 11 |
| `accounts` | 3 | 3 |
| `refresh_tokens` | 0 | 0 |

`accounts` by provider: `credentials` 2, `google` 1 — **no `apple` rows**. Live users: 11, matching the
Phase 3 baseline.

**What this proves and what it does not.** The live 401 above is raised during Google *token
verification*, i.e. before the database lookup; it therefore proves that a rejected anonymous Google
call creates nothing. The stronger claim — that a **verified but unmatched** Google identity also
creates nothing, and that an email match alone never links — is proven at the logic level by the
passing integration tests:

- `first-time identity — 401 and provisions nothing` (asserts `user.create`, `profile.create`,
  `account.create` are never called)
- `email matches an existing user but identity is unlinked — 401, no silent link`
- `unmatched identity — identical response whether or not the email exists`
- `unverified email claim — 401 before any account lookup`

### 7.3 Reconciliation of the reported test counts

The earlier chain reported **405** at one point and **401** at another. Reconstructed from evidence
rather than assumption — the pre-edit snapshot was used to count `it(` occurrences before any change:

| File | Before (snapshot) | After | Delta |
| --- | --- | --- | --- |
| `integration.test.js` | 39 | 35 | −4 |
| `oauth-nonce.test.js` | 20 | 14 | −6 |
| `auth-fallback.test.js` | 5 | 5 | 0 |
| `upload-security.test.js` | 22 | 22 | 0 |
| **Net** | | | **−10** |

Decomposition: **−7** Apple tests from `integration.test.js`, **−6** Apple tests from
`oauth-nonce.test.js`, **+3** net from replacing one "new user created via transaction" test with four
Google-restriction tests. So `414 (401 + 13) − 13 + 3 = 404 (391 + 13)`, which matches the observed
totals exactly. The 405 figure belongs to an earlier point in the phase chain, before later removals.

### 7.4 Existing Google-linked account login

The one production Google `Account` row is intact and the lookup that authenticates it
(`findUnique` on `provider_providerAccountId`) is covered by the passing tests
(`valid token — existing linked account logs in`, `MFA enabled`, `inactive account — 403`,
`OAuth login — DeviceService failure`). An end-to-end sign-in with a **real** Google `idToken` was
**not** performed: it requires valid Google credentials and a real browser consent flow, which are not
available in this environment. This remains the one verification gap in workstream A.

## 8. Checklist gate

`python .agent/scripts/checklist.py .` — the first attempt aborted with
`UnicodeEncodeError: 'charmap' codec can't encode character '\U0001f680'`: the script prints a 🚀 banner
and the Windows console defaults to cp1252. Re-run with `PYTHONIOENCODING=utf-8`, which is an
environment fix, not a bypass. Result recorded in §9.

Lint gates (both passing):

| App | Command | Result |
| --- | --- | --- |
| backend | `npm run lint` (Biome) | 112 files, **0 errors, 0 warnings** |
| frontend | `npm run lint` (Biome) | 178 files, **0 errors**, 1 pre-existing warning |

The frontend warning (`getCsrfConfig` assigned but unused in a superadmin test) is pre-existing and
unrelated.

## 9. Checklist result

`python .agent/scripts/checklist.py .` (with `PYTHONIOENCODING=utf-8`) — **[exit code: 0]**

| Check | Result |
| --- | --- |
| Security Scan | PASSED |
| Lint Check | PASSED |
| Schema Validation | PASSED |
| Test Runner | PASSED |
| UX Audit | PASSED |
| SEO Check | SKIPPED — script not present in this checkout |

**Total 6 · Passed 5 · Failed 0 · Skipped 1 → "All checks PASSED"**

This closes the Phase 3 gap in which the checklist was never run.

## 10. Limitations and risks

1. **No version control.** The project is not a Git repository, so there is no diff, no revert and no
   authoritative before/after. Test-count reconciliation had to be reconstructed from the snapshot and
   arithmetic. A version-control measure is recommended.
2. **The pre-edit snapshot is structurally defective.** `centre-ofppt-reseaux-1_snapshot_20261103-233730.zip`
   stores files **flat** (leaf names, no directories), so it cannot restore individual files
   deterministically when names collide. It was adequate for the count reconstruction in §7.3 (unique
   leaf names) but is not a trustworthy restore point. A structure-preserving backup has not yet been
   made.
3. **Enumeration nuance.** Rejecting an unmatched Google identity necessarily reveals that the identity
   has no account. Mitigation is the single identical response for all unmatched cases plus the existing
   `authLimiter`; no name, role or existence detail is leaked.
4. **Inactive OAuth users fail closed** (see §3) — intentional, but a behaviour change for any account
   left unverified.
5. **Real Google sign-in not exercised end-to-end** (§7.4).
6. **`AuditAction.REGISTER_SUCCESS` is now unused** but left defined in the enum; removing an enum member
   is unrelated to this scope.
7. **`WebhookService` no longer emits `user.created`** from the OAuth path, since that path no longer
   creates users. Webhooks still fire for admin-driven user operations.
8. **Redis-mode suites remain skipped** locally; CI covers them with a Redis service on port 6399.
9. **`backend/logs/combined.log` (≈42.8 MB) and `error.log` (≈38.8 MB)** are in-tree and may contain
   tokens or PII; they deserve review outside this scope.
10. **Dev test routes can still create users** when explicitly enabled outside production. That is their
    documented purpose, but it is a real capability and should be revisited when professor provisioning
    is designed.