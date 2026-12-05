# TOPOS — Phase 3: Public Registration Removal (Frontend + Backend)

**Status:** Implemented and verified — awaiting review
**Date:** 2026-11-03
**Result:** the public registration feature is gone from the codebase; the retired endpoint returns
`404` and creates no account; login and the rest of authentication are intact.

---

## 1. Initial architecture findings

Registration was a single vertical slice: Next.js page → server action → backend `POST /auth/register`
→ controller → `AuthService.register` (hash password, create user + profile + verification token in a
transaction, send verification email). Nothing else called `AuthService.register`, so the slice could
be removed without touching login, MFA, passkeys, password reset or sessions.

Two facts shaped the plan:
- `passwordSchema` in `auth.schemas.js` is **shared** with `resetPasswordSchema` → kept.
- `AuditAction.REGISTER_SUCCESS` is **also emitted by both OAuth flows** → kept.

## 2. Public registration entry points (inventory)

| Surface | Location |
| --- | --- |
| Page | `frontend/app/auth/signup/page.js` |
| Client form | `frontend/components/auth/UserSignupClient.jsx` |
| Server action | `frontend/actions/auth.js` (`signup`) |
| Middleware allowlist | `frontend/proxy.js` (`authRoutes`) |
| API endpoint | `POST /api/auth/register` |
| Controller | `AuthController.register` |
| Service | `AuthService.register` |
| Validation | `registerSchema` |

## 3. Frontend modules removed

- `frontend/app/auth/signup/` (route deleted → no page renders)
- `frontend/components/auth/UserSignupClient.jsx`
- the `signup` server action in `frontend/actions/auth.js`
- the `/auth/signup` entry in the `authRoutes` allowlist
- the `describe("Auth Actions - signup")` test block (5 tests)
- a boilerplate line in `frontend/README.md`

## 4. Backend modules removed

- `POST /register` route block in `modules/auth/routes/auth.routes.js` (+ its `registerSchema` import)
- `AuthController.register` (`modules/auth/controllers/auth.controller.js`)
- `AuthService.register` (`modules/auth/services/auth.service.js`)
- `registerSchema` export (`modules/auth/schemas/auth.schemas.js`)
- registration tests, replaced by removal guards (see §11)
- one comment in `rate-limit.middleware.js` ("login/signup" → "login"); no behaviour change

**Preserved:** `passwordSchema` (reset password), `AuditAction.REGISTER_SUCCESS` (OAuth flows),
email-verification endpoints and services, invitation accept/assign flow, every other auth module.

## 5. Routes and endpoints removed

| Surface | Before | After |
| --- | --- | --- |
| `GET /auth/signup` | rendered the registration form | **308 → `/auth/login`** (permanent retirement) |
| `POST /api/auth/register` | 201 + created account | **404** `Cannot POST /api/auth/register` |

## 6. Shared authentication — deliberately preserved

Login, logout, refresh-token rotation, forgot/reset password, email verification, MFA enrollment and
verification, recovery codes, passkeys, session and device management, blacklist, invitations and the
audit/activity logging were not modified. `AuthService.register` was the only function removed; no
other service consumed it.

## 7. Allowlist and middleware changes

`/auth/signup` was removed from the `authRoutes` allowlist and replaced by an explicit, narrow rule at
the top of the matcher: a request for that pathname is answered with a **308 permanent redirect** to
`/auth/login`. No other route, CSP directive, or session rule changed.

## 8. Database and schema impact

**None.** No Prisma schema change, no migration, no data deletion. `VerificationToken`, `Profile`,
`Account` and `RefreshToken` remain untouched and are still used by existing accounts and by OAuth.

## 9. Security verification — direct anonymous HTTP test

Against a **running backend** (port 5000, real PostgreSQL), with a valid CSRF token obtained the same
way the browser does (so the request reaches the router rather than being rejected by CSRF):

```
GET  /api/auth/csrf          → token (x-action-secret handshake)
POST /api/auth/register      → 404
body: "Cannot POST /api/auth/register"
POST /api/auth/login         → 401  (route alive, credentials rejected)
```

The first attempt without a CSRF token returned `403 EBADCSRFTOKEN`; that is the global CSRF guard,
not the route, which is why the token was acquired before drawing conclusions.

## 10. No account was created

User count in the `users` table, measured immediately before and after the anonymous attempt:

| Point | Total users | Rows for the probe email |
| --- | --- | --- |
| before | **11** | 0 |
| after | **11** | 0 |

No row was inserted; the endpoint cannot create accounts because the route, handler, service and
schema no longer exist.

## 11. Tests, commands and results

| Command | Result |
| --- | --- |
| backend: `vitest run auth.test.js auth-fallback.test.js integration.test.js` | **60/60 pass**, exit 0 |
| backend: full `vitest run` | **33 files passed, 2 skipped; 401 passed, 13 skipped, 0 failed**; process **exit 1** |
| frontend: full `vitest run` | **13 files, 121/121 pass**, exit 0 |
| frontend: `biome check .` | 178 files, exit 0 |
| frontend: `next build` | exit 0 |

New guards: `auth.test.js` asserts `AuthService.register` is `undefined`; `integration.test.js`
asserts the endpoint answers 404/405 and never calls `prisma.user.create`; the frontend
`signup-removal` suite (15 tests) now also proves the route, component, action, allowlist entry and all
four backend pieces are gone.

**Backend exit-code note:** every executed test passed (0 failed). The non-zero exit comes from the
two skipped Redis/Docker suites logging an unhandled `ioredis ECONNREFUSED 127.0.0.1:6399` — the same
pre-existing environment behaviour reported in earlier phases. Not a regression.

## 12. Theme SHA-256 comparison

| File | Phase-2 baseline | Phase 3 | Verdict |
| --- | --- | --- | --- |
| `frontend/app/globals.css` | `37844d163244…` | `37844d163244…` | **SAME** |
| `frontend/components/theme-provider.jsx` | `4560a90d0f97…` | `4560a90d0f97…` | **SAME** |
| `frontend/components/theme-toggle.jsx` | `a886cfaff99e…` | `a886cfaff99e…` | **SAME** |
| `frontend/app/layout.js` | `1529e7ae60fd…` | `1529e7ae60fd…` | **SAME** |

## 13. Skills actually loaded and used

`security-review` (loaded this phase — applied its checklist to the endpoint, CSRF path, error
messages and the "removing a route is not authorisation" reasoning), `nextjs-app-router-patterns`
(route removal/redirect semantics), `web-design-guidelines` (dead-link and redirect correctness on the
public surfaces). Project rules: `AGENTS.md` preflight and task lifecycle.

## 14. MCP tools actually used

No MCP server was called in this phase. Verification used the real runtime instead: `node`/`vitest`,
`next build`, `Invoke-WebRequest` against the running backend and frontend, and a direct `pg` query for
the user count. (Stitch was not relevant; `chrome-devtools` was not needed because the check was
HTTP-level, not visual.)

## 15. Remaining dependencies and limitations

1. **OAuth still provisioned accounts (closed in Phase 4).** At the time of Phase 3 the single
   `AuthService.loginWithOAuth` path created a user on first sign-in for either provider, reachable
   anonymously via `/auth/google` and the Apple route. *(Correction: there was never a separate Apple
   branch inside `auth.service.js` — `AuthController.googleLogin` and `AuthController.appleLogin` both
   called the same `loginWithOAuth`.)* Phase 4 replaced that with a strict lookup of an existing
   `Account` row and removed Apple OAuth entirely, so no anonymous OAuth path can create an account.
2. **No internal provisioning path exists.** Invitations only assign roles to *existing* users
   (`acceptInvitation` requires a signed-in user whose email matches). After Phase 4 the only way an
   account is created outside production is the dev-only test routes
   (`NODE_ENV !== production` + `ENABLE_TEST_ROUTES=true`), which provision their own fixtures. The
   future teacher-managed workflow is documented but unbuilt; this removal does not block it.
3. **Dev test routes** (`/api/auth/test/*`) can create users when explicitly enabled outside
   production. They are gated and unauthenticated-by-design for local testing; worth revisiting in the
   provisioning phase.
4. The retired route returns **308**, which browsers cache permanently; if the product ever re-enables
   registration the redirect must be removed deliberately.
5. `graphify-out/` files in the tree changed during the session; they are generated by an external
   indexing tool and were not created or edited by this phase.