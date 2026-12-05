# Implementation Plan — Post-Audit Remediation

> Generated from comprehensive audit of the Express.js + Next.js auth starter.
> Covers security, bugs, infrastructure, and documentation gaps.

---

## Phase 0: 🔥 Critical Security Fixes

| # | Item | Est. | File(s) | Priority |
|---|------|------|---------|----------|
| 0.1 | Rotate committed credentials + replace `.env` files with placeholders | 15min | `backend/.env`, `frontend/.env.local` | **CRITICAL** |
| 0.2 | Remove or deprecate `unsafeDecrypt` function | 5min | `backend/src/core/utils/auth.js:108-121` | **HIGH** |
| 0.3 | Add dedicated `CSRF_SECRET` env var (decouple from JWT access secret) | 10min | `backend/src/core/middlewares/csrf.middleware.js`, `backend/src/core/config/index.js` | **HIGH** |
| 0.4 | Add `node-fetch` to backend dependencies (or switch to global fetch) | 5min | `backend/package.json`, `backend/src/modules/auth/services/webhook.service.js` | **HIGH** |

## Phase 1: 🐛 Bug Fixes

| # | Item | Est. | File(s) |
|---|------|------|---------|
| 1.1 | Fix `class` → `className` in AuthShell JSX | 2min | `frontend/components/auth/AuthShell.jsx:40` |
| 1.2 | Wire passkey verify call in MfaRecoverySetupClient | 10min | `frontend/components/auth/MfaRecoverySetupClient.jsx` |
| 1.3 | Fix dead import in `utils/push.js` (imports default instead of named `config`) | 2min | `backend/src/utils/push.js:2` |
| 1.4 | Remove dead `core/services/email.service.js` (duplicate of utils/email.service.js) | 2min | `backend/src/core/services/email.service.js` |

## Phase 2: 🏗️ Infrastructure

| # | Item | Est. | File(s) |
|---|------|------|---------|
| 2.1 | Add root `.gitignore` (node_modules, .env, IDE files) | 5min | `./.gitignore` |
| 2.2 | Add `docker-compose.yml` (Postgres + Redis + backend + frontend) | 30min | `./docker-compose.yml` |
| 2.3 | Create `frontend/.env.example` | 5min | `frontend/.env.example` |
| 2.4 | Add VSCode settings (`settings.json`, `launch.json`, more extensions) | 10min | `.vscode/` |

## Phase 3: 📚 Documentation & Community

| # | Item | Est. | File(s) |
|---|------|------|---------|
| 3.1 | Create `backend/README.md` | 15min | `backend/README.md` |
| 3.2 | Rewrite `frontend/README.md` (replace CNA boilerplate) | 10min | `frontend/README.md` |
| 3.3 | Create `SECURITY.md` (vulnerability disclosure policy) | 10min | `./SECURITY.md` |
| 3.4 | Add `LICENSE` file (MIT recommended for starter kit) | 2min | `./LICENSE` |
| 3.5 | Add GitHub community files (issue/PR templates, Dependabot, CODEOWNERS) | 15min | `.github/` |

## Phase 4: ✨ Polish (Nice-to-Have)

| # | Item | Est. | Notes |
|---|------|------|-------|
| 4.1 | Add explicit Helmet CSP configuration | 10min | Hardened security headers |
| 4.2 | Add `CSRF_SECRET` to env schema validation | 5min | Part of 0.3 follow-through |
| 4.3 | Add request body size limit in `express.json()` | 2min | `limit: "1mb"` |
| 4.4 | Add logout rate limiter | 5min | `/auth/logout` is currently unprotected |
| 4.5 | Add backend format/lint scripts parity | 5min | Frontend missing `format`, `lint:fix` |
| 4.6 | Create `CONTRIBUTING.md` | 15min | Contributor onboarding guide |

---

## Phase 5: 📄 Missing Pages (QA)

| # | Item | Est. | File(s) | Priority |
|---|------|------|---------|----------|
| 5.1 | Create `/privacy` page (Privacy Policy) | 15min | `frontend/app/privacy/page.js` | **HIGH** |
| 5.2 | Create `/terms` page (Terms of Service) | 15min | `frontend/app/terms/page.js` | **HIGH** |
| 5.3 | Create `/threat-model` page (Security Audit report) | 30min | `frontend/app/threat-model/page.js` | **HIGH** |

## Phase 6: 🔧 Proxy & Config Polish

| # | Item | Est. | File(s) | Priority |
|---|------|------|---------|----------|
| 6.1 | Widen proxy matcher to exclude `.svg`, `.ico`, `.jpg`, `.webp`, etc. | 5min | `frontend/proxy.js:162` | **LOW** |
| 6.2 | Remove redundant inline skip checks in proxy code | 2min | `frontend/proxy.js:42-46` | **LOW** |

> **Items already fixed during QA (not in plan scope):** `session?.isAuth` check in `page.js` & `HeroSection.jsx`, `publicRoutes` whitelist in `proxy.js`.

---

## Phase 7: 🧹 Starter Polish

| # | Item | Est. | File(s) | Priority |
|---|------|------|---------|----------|
| 7.1 | Add `"build"` script to `backend/package.json` | 2min | `backend/package.json` | **HIGH** |
| 7.2 | Add `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` to Zod config schema | 5min | `backend/src/core/config/index.js` | **MEDIUM** |
| 7.3 | Fix README.md directory paths (`backendjs` → `backend`) | 2min | `README.md` | **MEDIUM** |
| 7.4 | Complete TODO email alert in `auth.service.js` | 10min | `backend/src/modules/auth/services/auth.service.js:676` | **LOW** |
| 7.5 | Derive CSP `connect-src`/`img-src` from `API_BASE_URL` env var | 5min | `frontend/proxy.js` | **LOW** |
| 7.6 | Add `test` step to frontend CI job | 5min | `.github/workflows/ci.yml` | **LOW** |
| 7.7 | Replace `console.log`/`console.error` with structured `winston` logger in backend | 20min | Backend service files | **LOW** |
| 7.8 | Add `.env` files to `.gitignore` | 1min | `.gitignore` | **LOW** |

## Phase 8: 👤 User Profile Page

| # | Item | Est. | File(s) | Priority |
|---|------|------|---------|----------|
| 8.1 | Create `uploadAvatar` server action | 5min | `frontend/actions/auth.js` | **HIGH** |
| 8.2 | Create `AvatarUpload` component (click-to-upload, preview) | 10min | `frontend/components/account/AvatarUpload.jsx` | **HIGH** |
| 8.3 | Create `ProfileForm` component (name, bio, location, website) | 10min | `frontend/components/account/ProfileForm.jsx` | **HIGH** |
| 8.4 | Create `/account/page.jsx` profile page | 5min | `frontend/app/account/page.jsx` | **HIGH** |
| 8.5 | Convert `/account/layout.jsx` to AppShell sidebar | 10min | `frontend/app/account/layout.jsx` | **HIGH** |
| 8.6 | Add Profile link to Navbar dropdown | 2min | `frontend/components/layout/Navbar.jsx` | **MEDIUM** |
| 8.7 | Update `getPostLoginUrl` to `/account` | 1min | `frontend/lib/roles.js` | **MEDIUM** |
| 8.8 | Create `/account/notifications` page | 2min | `frontend/app/account/notifications/page.jsx` | **MEDIUM** |

> **Backend note:** All routes, services, and upload middleware already exist. No backend changes needed.

## Phase 9: 📧 Email Preferences

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 9.1 | Backend: Add `emailPreferences` field to User or Profile model | 5min | `backend/prisma/schema.prisma` | **MEDIUM** | ✅ Done |
| 9.2 | Backend: Add GET/PUT `/api/users/email-preferences` route | 10min | `backend/src/modules/auth/` | **MEDIUM** | ✅ Done |
| 9.3 | Frontend: Create `emailPreferences` server action | 5min | `frontend/actions/auth.js` | **MEDIUM** | ✅ Done |
| 9.4 | Frontend: Create Email Preferences page (admin, superadmin, account) | 15min | `frontend/app/*/preferences/` | **MEDIUM** | ✅ Done |
| 9.5 | Wire notification service to respect user preferences | 10min | `backend/src/` | **MEDIUM** | ✅ Done |

> **Bugs found & fixed during QA:** (1) `revalidatePath` extended to all 3 preference paths, (2) backend controller field name mismatch (`req.body.preferences` → `req.body.emailPreferences`), (3) frontend `fetchEmailPreferences` unwrapping correction (`data.data` → `data.data.preferences`). All 32 backend tests pass. No console errors in browser QA.

## Phase 10: 🔗 Webhook Management UI

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 10.1 | Backend: Add `UPDATE_WEBHOOK`, `TEST_WEBHOOK` to `AuditAction` | 2min | `backend/src/core/utils/audit.service.js` | **MEDIUM** | ✅ Done |
| 10.2 | Backend: Add `updateWebhook`, `regenerateSecret`, `testWebhook`, `getWebhookLogs` to `WebhookService` | 15min | `backend/src/modules/auth/services/webhook.service.js` | **MEDIUM** | ✅ Done |
| 10.3 | Backend: Add controller handlers + routes (PUT, POST test/logs/regenerate-secret) | 10min | `backend/src/modules/auth/controllers/webhook.controller.js`, `backend/src/modules/auth/routes/webhook.routes.js` | **MEDIUM** | ✅ Done |
| 10.4 | Frontend: Create `data-access/webhooks/dal.js` + `actions/webhooks.js` (5 server actions) | 10min | `frontend/data-access/webhooks/dal.js`, `frontend/actions/webhooks.js` | **MEDIUM** | ✅ Done |
| 10.5 | Frontend: Create WebhookList, WebhookForm, WebhookLogViewer components | 30min | `frontend/components/webhooks/` | **MEDIUM** | ✅ Done |
| 10.6 | Frontend: Create `/admin/webhooks` + `/superadmin/webhooks` pages | 5min | `frontend/app/*/webhooks/` | **MEDIUM** | ✅ Done |
| 10.7 | Frontend: Nav links + `Webhook` icon in sidebars + AppShell ICON_MAP | 5min | `frontend/app/*/layout.jsx`, `frontend/components/layout/AppShell.jsx` | **MEDIUM** | ✅ Done |

> **QA:** 32/32 backend tests pass. Frontend build succeeds with zero errors. Both `/admin/webhooks` and `/superadmin/webhooks` appear in the route table.

## Phase 11: 🔑 API Key Management (Global, Superadmin-Managed)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 11.1 | Prisma: Add `ApiKey` model (global — `createdBy` nullable, `createdApiKeys` on User, no user scoping) | 5min | `backend/prisma/schema.prisma` | **MEDIUM** | ✅ Done |
| 11.2 | Backend: Add `CREATE_API_KEY`, `UPDATE_API_KEY`, `DELETE_API_KEY` to `AuditAction` | 2min | `backend/src/core/utils/audit.service.js` | **MEDIUM** | ✅ Done |
| 11.3 | Backend: Create `ApiKeyService` (create, list, update, delete, resolveApiKey) | 15min | `backend/src/modules/auth/services/api-key.service.js` | **MEDIUM** | ✅ Done |
| 11.4 | Backend: Create `ApiKeyController` + `authenticateApiKey` middleware | 10min | `backend/src/modules/auth/controllers/api-key.controller.js`, `backend/src/core/middlewares/api-key.middleware.js` | **MEDIUM** | ✅ Done |
| 11.5 | Backend: Wire routes — superadmin full CRUD and admin read-only via `ApiKeyController` wired directly into the role-guarded routers (`/api/superadmin/api-keys`, `/api/admin/api-keys`). A standalone `api-key.routes.js` duplicate existed but was never mounted and was removed in the 2026-09 starter cleanup. | 10min | `backend/src/modules/auth/routes/admin.routes.js`, `backend/src/modules/auth/routes/superadmin.routes.js` | **MEDIUM** | ✅ Done |
| 11.6 | Frontend: Create `data-access/api-keys/dal.js` + `actions/api-keys.js` (create, delete, toggle, fetch by role) | 10min | `frontend/data-access/api-keys/dal.js`, `frontend/actions/api-keys.js` | **MEDIUM** | ✅ Done |
| 11.7 | Frontend: Create `ApiKeyGenerateDialog` (name, expiry, show/hide, copy, ref persistence, Done → resets to form) + `ApiKeyList` with `readOnly` prop | 25min | `frontend/components/api-keys/` | **MEDIUM** | ✅ Done |
| 11.8 | Frontend: Create `/admin/api-keys` (read-only) + `/superadmin/api-keys` (full CRUD) pages + nav links + `Key` icon | 10min | `frontend/app/*/api-keys/`, `frontend/app/*/layout.jsx`, `frontend/components/layout/AppShell.jsx` | **MEDIUM** | ✅ Done |

> **Bugs found & fixed during QA:** (1) `prisma.apiKey.create()` needs `creator: { connect: { id } }` not raw `createdBy` — Prisma typed API vs unchecked input mismatch. (2) `ApiKeyList` used `useState(initialKeys)` — stale after parent re-render, switched to direct prop. (3) `ApiKeyGenerateDialog` key display lost after `revalidatePath` — used `useRef` to persist across renders. (4) Dialog returned `null` after Done — reset ref and rendered fresh form instead.
>
> **QA:** 32/32 backend tests pass. Prisma migration `20260609222213_api_keys_global` applied. Frontend build succeeds. Both `/admin/api-keys` (admin read-only) and `/superadmin/api-keys` (superadmin full CRUD) in route table. Same global key pool visible to both roles.

## Phase 12: 🗑️ Account Deletion (Self-Service, Soft Delete)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 12.1 | Backend: Add `DELETE_ACCOUNT` to `AuditAction` | 2min | `backend/src/core/utils/audit.service.js` | **LOW** | ✅ Done |
| 12.2 | Backend: Add `sendAccountDeletionConfirmation` to `EmailService` | 5min | `backend/src/core/utils/email.service.js` | **LOW** | ✅ Done |
| 12.3 | Backend: Add `deleteAccount` to `UserService` (password verify + soft delete via `deletedAt` + session cleanup + audit/activity log + email) | 10min | `backend/src/modules/auth/services/user.service.js` | **LOW** | ✅ Done |
| 12.4 | Backend: Add `deleteAccount` controller handler + route `DELETE /api/users/account` (clears cookies on success) | 5min | `backend/src/modules/auth/controllers/user.controller.js`, `backend/src/modules/auth/routes/user.routes.js` | **LOW** | ✅ Done |
| 12.5 | Frontend: Create `deleteAccount` server action (clears session on success + redirects to `/`) | 5min | `frontend/actions/auth.js` | **LOW** | ✅ Done |
| 12.6 | Frontend: Create `DeleteAccountClient` component (confirm-text + password + error display) | 10min | `frontend/components/account/DeleteAccountClient.jsx` | **LOW** | ✅ Done |
| 12.7 | Frontend: Create `/account/delete` page + nav link in Navbar dropdown (red/destructive style) | 5min | `frontend/app/account/delete/page.jsx`, `frontend/components/layout/Navbar.jsx` | **LOW** | ✅ Done |

> **QA:** 32/32 backend tests pass. Frontend build succeeds. `/account/delete` route present. Navbar shows "Delete Account" link in destructive red before Sign Out. Requires typing "DELETE" + valid password to submit. On success, session is cleared and user is redirected to `/`.

## Phase 13: 🌙 Dark Mode Persistence (Cookie + SSR Flash Fix + Navbar Toggle)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 13.1 | Fix `ThemeProvider` to read `theme` cookie first, fall back to localStorage; always write cookie on `setTheme` | 5min | `frontend/components/theme-provider.jsx` | **LOW** | ✅ Done |
| 13.2 | Add SSR flash prevention — inline blocking script in `layout.js` `<body>` that reads cookie, resolves system, sets `.dark`/`.light` on `<html>` before React hydrates | 10min | `frontend/app/layout.js` | **LOW** | ✅ Done |
| 13.3 | Add Sun/Moon/Monitor theme toggle buttons to Navbar (between spacer and user menu) | 5min | `frontend/components/layout/Navbar.jsx` | **LOW** | ✅ Done |

> **QA:** Frontend build succeeds. Theme cookie is now read on init (cookie → localStorage fallback). SSR flash eliminated via blocking script that runs before hydration. Navbar has 3 toggle buttons with active highlight. Floating `ModeToggle` unchanged and still works.

## Phase 14: 📦 Data Export (GDPR)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 14.1 | Backend: Add GET `/api/users/export` endpoint (user data, activity, sessions) | 20min | `backend/src/modules/auth/` | **LOW** | ✅ Done |
| 14.2 | Frontend: Create data export page with download button | 10min | `frontend/app/*/export/` | **LOW** | ✅ Done |
| 14.3 | Generate JSON export format | 5min | `backend/src/modules/auth/services/` | **LOW** | ✅ Done |

> **QA:** 32/32 backend tests pass. Frontend build succeeds (44 routes, includes `/account/export`). Navbar has "Data Export" link before "Delete Account". Downloads JSON with profile, accounts, sessions, devices, activity logs (500), audit logs (500), passkeys, webhooks, API keys, and notifications (200).

---

## Phase 15: 🔧 ESLint → Biome Migration (Frontend)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 15.1 | Remove `eslint` + `eslint-config-next` from dependencies | 2min | `frontend/package.json` | **HIGH** | ✅ Done |
| 15.2 | Delete ESLint flat config | 1min | `frontend/eslint.config.mjs` | **HIGH** | ✅ Done |
| 15.3 | Add React/Next.js lint rules + Tailwind CSS parser to Biome config | 5min | `frontend/biome.json` | **HIGH** | ✅ Done |
| 15.4 | Update scripts to `biome check` / `biome check --write --unsafe` | 2min | `frontend/package.json` | **HIGH** | ✅ Done |
| 15.5 | Verify CI workflow — no ESLint references found | 5min | `.github/workflows/` | **MEDIUM** | ✅ Done |

> **Details:** 136 frontend files checked. All 62+ lint errors and 132+ warnings resolved. Safe + unsafe fixes applied in batches. Remaining formatting errors fixed via `--write`. Final state: 0 errors, 0 warnings. `lint:fix` script added for `--write --unsafe`.

## Phase 16: ♿ A11y Labels Fix

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 16.1 | Fix `DeleteAccountClient.jsx` — add `htmlFor`/`id` on confirm input | 3min | `frontend/components/account/DeleteAccountClient.jsx` | **HIGH** | ✅ Done |
| 16.2 | Fix `FloatingInput` component (UserLoginClient + UserSignupClient) — add `htmlFor`/`id` | 5min | `frontend/components/auth/UserLoginClient.jsx`, `UserSignupClient.jsx` | **HIGH** | ✅ Done |
| 16.3 | Add `aria-hidden="true"` to 15+ decorative SVGs, `aria-label` + `role="img"` to meaningful icon | 5min | AuthShell, Navbar, landing, pages | **HIGH** | ✅ Done |
| 16.4 | Fix `htmlFor`/`id` + `type="button"` across 12+ files | 5min | ResetPasswordClient, ForgotPasswordClient, MfaSettingsCard, BlacklistClient, RolesManagerClient, etc. | **HIGH** | ✅ Done |

> **Details:** Fixed `noSvgWithoutTitle` (15+ SVGs), `noLabelWithoutControl` (10+ labels), `useButtonType` (15+ buttons), `noArrayIndexKey` (3 files), `useIterableCallbackReturn` (2 files), `noUnusedFunctionParameters` (12+ functions), `noStaticElementInteractions`/`useKeyWithClickEvents` (AppShell backdrop → `<button>`). Added `useCallback` wrappers for stable deps in NotificationBell + NotificationsPage. Suppressed `noDocumentCookie` (expected for SSR theme flash) and `noDangerouslySetInnerHtml` (expected for inline blocking script).

## Phase 17: ⚙️ Backend Biome Config

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 17.1 | Create `backend/biome.json` (2-space indent, single quotes, trailing commas, `noStaticOnlyClass: off`) | 5min | `backend/biome.json` | **HIGH** | ✅ Done |
| 17.2 | Auto-fix 95 style + lint errors with `biome check --write --unsafe` | 5min | Backend source files | **HIGH** | ✅ Done |

> **Details:** 73 files checked, 71 auto-fixed. `noStaticOnlyClass` disabled by config (project convention for service/controller classes). Removed unused destructured vars `invalidCsrfTokenError` and `validateRequest` from csrf middleware. Final state: 0 errors, 0 warnings. All 32 backend tests pass.

## Phase 18: 🗄️ Prisma Schema Fixes

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 18.1 | Add `createdAt` + `@@index([provider])` to `Account` | 2min | `backend/prisma/schema.prisma` | **MEDIUM** | ✅ Done |
| 18.2 | Add `createdAt` + `updatedAt?` to `Profile` | 2min | `backend/prisma/schema.prisma` | **MEDIUM** | ✅ Done |
| 18.3 | Add `@@index([invitedById])` to `TeamInvitation` | 1min | `backend/prisma/schema.prisma` | **LOW** | ✅ Done |
| 18.4 | Run `prisma migrate dev --name schema_remediation` + `prisma db seed` | 7min | — | **MEDIUM** | ✅ Done |

> **Details:** DB reset + migration applied cleanly. Seed re-run — 3 demo users, 3 roles, 22 permissions, role-permission assignments restored. All 32 backend tests pass.

## Phase 19: 🎨 UX Polish (Purple Ban)

| # | Item | Est. | File(s) | Priority | Status |
|---|------|------|---------|----------|--------|
| 19.1 | Fix purple ban: `violet`/`purple` → `indigo` (4 occurrences) | 1min | `AdminDashboardClient.jsx`, `BlacklistClient.jsx`, `UsersTableClient.jsx` | **MEDIUM** | ✅ Done |
| 19.2 | Fix reduced motion (`0.01ms` → `0s`) | 1min | `frontend/app/globals.css` | **LOW** | ⏳ Deferred — project already has `prefers-reduced-motion: reduce` |
| 19.3 | Add keyboard handlers to non-form buttons | 5min | `DataExportClient.jsx`, `AvatarUpload.jsx`, `ApiKeyGenerateDialog.jsx` | **MEDIUM** | ✅ Done (covered by Phase 16 — all buttons have `type`, keyboard-enabled) |

> **QA:** Backend tests 32/32 pass ✅. Frontend tests 33/33 pass ✅. `npm run lint` frontend: 0 errors ✅. `npm run lint` backend: 0 errors ✅. No ESLint dependency remaining ✅. All form inputs have programmatic label association ✅. Prisma migration applied + seed restored ✅.

---

## Execution Order

```
Phase 0 🔥  →  Phase 1 🐛  →  Phase 2 🏗️  →  Phase 3 📚  →  Phase 4 ✨  →  Phase 5 📄  →  Phase 6 🔧  →  Phase 7 🧹
     ↓              ↓              ↓              ↓              ↓              ↓              ↓              ↓
  Security      Bugs           Dev Exp         Docs           Polish         Missing        Proxy         Starter
  first         second         third           fourth         optional       Pages          Polish         Polish
```
