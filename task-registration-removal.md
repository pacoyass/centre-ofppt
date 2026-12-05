# task-registration-removal — Phase 3

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Status:** ✅ Done (2026-11-03)
**Goal:** remove public self-registration (frontend + backend). No schema, role, theme or shared-auth
behaviour change without separate approval.

## Verified inventory

**Backend:** `POST /auth/register` (`auth.routes.js`) → `AuthController.register`
(`auth.controller.js:33`) → `AuthService.register` (`auth.service.js:111-222`) → `registerSchema`
(`auth.schemas.js`). Only the controller calls the service. `passwordSchema` is shared with
`resetPasswordSchema` → keep. `AuditAction.REGISTER_SUCCESS` is also emitted by both OAuth flows → keep.

**Frontend:** `app/auth/signup/page.js`, `components/auth/UserSignupClient.jsx`, the `signup` action in
`actions/auth.js`, the `/auth/signup` entry in `proxy.js`, signup tests in
`actions/__tests__/auth-actions.test.js`, a README line.

**Alternate public creation path — reported, not removed:** both OAuth flows create a user on first
sign-in (`auth.service.js:519-534`, `:1152-1167`), reachable anonymously via `/auth/google`/Apple.
Blocking it changes shared login behaviour → needs approval.

## Steps

1. Frontend removal (route, component, action, allowlist, tests, README).
2. Backend removal (route, controller, service, schema, comment).
3. Convert registration tests into removal guards; keep all other auth tests.
4. Verify: frontend + backend suites, Biome, builds.
5. Direct anonymous HTTP test against the former endpoint.
6. Report, including the OAuth decision and the missing internal provisioning path.

## Result

- Frontend: signup page, `UserSignupClient`, `signup` action, allowlist entry and signup tests removed;
  `/auth/signup` now answers **308 → /auth/login**.
- Backend: `POST /auth/register`, controller method, service method and `registerSchema` removed;
  anonymous request returns **404** and creates no row (`users` 11 → 11, probe 0).
- Guards: backend tests assert the endpoint is gone and never calls `prisma.user.create`; the frontend
  `signup-removal` suite (15 tests) proves the code, not just the links, is absent.
- Suites: backend 401 passed / 0 failed (exit 1 from the skipped Redis suite); frontend 121/121;
  Biome clean; `next build` exit 0; theme hashes unchanged.
- Open decision: OAuth first sign-in still creates accounts (see the phase report, §15).
