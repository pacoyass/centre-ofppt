# TOPOS — Phase 4: OAuth Restriction, Apple Removal & Phase 3 Completion Audit

**Status:** ✅ Done and verified (2026-11-04) — report: `docs/architecture/registration_removal_phase4.md`
**Date:** 2026-11-03
**Plan file mandated by:** `AGENTS.md` (COMPLEX CODE classification → `{task-slug}.md` required)

---

## 1. Scope (four workstreams)

- **A** — Google OAuth authenticates existing eligible accounts only; no user provisioning.
- **B** — Apple OAuth removed from every layer.
- **C** — Account-creation path audit and classification.
- **D** — Phase 3 completion gaps (checklist, tests, DB proof, doc reconciliation).

## 2. Owner decisions approved 2026-11-03

1. **Google matching = strict.** Authenticate **only** when an `Account` row already exists for
   `provider='google'` + `providerAccountId=sub`. **No** email-based matching, **no** auto-linking on
   login. Linking an existing account happens only through the authenticated
   `POST /api/users/accounts` flow.
2. **Delete** dead `AuthService.googleLogin` (`auth.service.js:998-1184`, zero callers).
3. **Isolate dev/test routes** — they get their own seed helper so `loginWithOAuth` stays purely
   existing-account-only with no exceptions.
4. **Apple data retained.** Remove Apple code/UI/config; keep existing `accounts` rows with
   `provider='apple'`. No schema change, no migration. Update only docs asserting *current*
   capability; historical phase reports stay intact with a superseded note.
5. **Safety** — ZIP snapshot before any edit; per-write approval for the out-of-workspace path.

## 3. Verified findings (source-checked, not inferred from names)

- **F1** `AuthController.googleLogin` (`auth.controller.js:83`) does **not** call
  `AuthService.googleLogin`; it calls `OAuthService.verifyGoogleToken` → **`AuthService.loginWithOAuth`**
  (`auth.service.js:386`), which creates `User`+`Profile`+`Account` at `:406-437`.
- **F2** `AuthService.googleLogin` (`auth.service.js:998-1184`) is **dead code** (grep: zero callers).
  There is **no Apple branch in `auth.service.js`** — Apple reaches the same `loginWithOAuth` via
  `AuthController.appleLogin`. Phase 3's `registration_removal_phase3.md:152` is inaccurate here.
- **F3** `loginWithOAuth:401` matches on **email**, and auto-creates the `Account` link at `:461-465`
  when the email matches an existing user.
- **F4** Authenticated explicit linking already exists: `POST /api/users/accounts`
  (`user.controller.js:91`) → `UserService.linkAccount`. Preserve.
- **F5** `loginWithOAuth` is also called by dev-only `test.routes.js:197`; that file seeds via
  `prisma.user.upsert` (`:78,:92,:106`).
- **F6** No other production account-creation site: grep for `user.create|createUser|user.upsert`
  across `backend/src` finds only `auth.service.js:411` and `:1046` in production code.

## 4. Plan of record

### Workstream A
- `backend/src/modules/auth/services/auth.service.js` → `loginWithOAuth` (`:386-600`): remove the
  creation branch (`:406-437`), remove the email-based auto-link (`:455-465`), require an existing
  account row. Single enumeration-safe `401` for any unmatched identity.
- Delete `AuthService.googleLogin` (`:998-1184`).
- Preserve: blacklist check, MFA challenge, PASETO issuance, device/session handling, audit +
  activity logs, `EmailService` new-login alerts.

### Workstream B — Apple removal
Backend: `oauth.service.js` (import `:1`, `verifyAppleToken` `:62-100`), `auth.routes.js`
(import `:20`, route `:63-68`), `auth.controller.js` (`appleLogin` `:132-~180`), `auth.schemas.js`
(`appleLoginSchema` `:35-40`), `user.controller.js` (`:103-104`), `user.schemas.js`
(provider enums `:39-40,:51-52`), `config/index.js` (`APPLE_*` `:32-42`, `auth.apple` `:145-151`),
`index.js` CSP `connectSrc` `:98`, `package.json` (`apple-signin-auth`), `.env.example:47-52`,
tests (`oauth-nonce`, `integration`, `redis-recovery-app`, `upload-security`).
Frontend: `UserLoginClient.jsx` (import `:24`, `:26`, state/handlers `:113,:153-183`, button
`:503-510`, error block `:481-488`), `actions/auth.js` (`appleLoginAction` `:805-810`),
`package.json` (`react-apple-signin-auth`), `.env.example:26`.

### Workstream C
Classify: Google login (fixed) · dead `googleLogin` (deleted) · `/apple` (removed) · public register
(gone, Phase 3) · invitation accept (existing users) · dev/test routes (gated) · seeds (ops) ·
authenticated link flow (approved).

### Workstream D
1. `python .agent/scripts/checklist.py .`
2. Fix only in-scope failures; never bypass or falsify.
3. Backend + frontend suites with exact counts and exit codes.
4. Reconcile 405 vs 401 — **limited: no git history exists**, so reconciliation is arithmetic from
   documented counts plus the current test inventory.
5. Anonymous HTTP probes of removed routes + Google first-sign-in attempt.
6. DB proof: rejected Google attempt creates no rows.
7. Proof: existing Google-linked account still logs in.
8. Proof: Apple routes and UI gone.
9. Update `registration_removal_phase3.md` + `task.md` with verified facts only.

## 5. Constraints honoured

Preserve stack/architecture, DAL/DTO `server-only` boundary, PASETO (no JWT). No SaaS, pricing,
subscriptions, multi-tenancy. No new academic models, no student provisioning. No unrelated
refactor/redesign/theme change/dependency upgrade. No schema or migration change. `AGENTS.md` and IDE
config untouched. No commit, deploy, publish or external action.

## 6. Change log

| When | File | Change |
| --- | --- | --- |
| 2026-11-03 | `C:\Users\pacoy\Desktop\proposals\centre-ofppt-reseaux-1_snapshot_20261103-233730.zip` | Pre-edit snapshot created (9.26 MB zip, 1367 files, 107.6 MB payload) |
| 2026-11-03 | `task-oauth-restriction-phase4.md` | This plan file created |
| 2026-11-03 | `task.md` | Phase 4 marked 🔄 In Progress |
