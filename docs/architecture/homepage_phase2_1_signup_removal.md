# TOPOS — Phase 2.1: Public Signup Removal

**Status:** Implemented and verified — awaiting review
**Date:** 2026-11-03
**Scope:** remove every public-facing self-registration entry point; record the future
teacher-managed student-account requirement. No backend, schema, auth-logic or theme change.

---

## 1. Initial findings

The repository had six public-facing registration entry points, all pointing at `/auth/signup`.

Inspected and deliberately **not** treated as public entry points: the `/auth/signup` route and its
`UserSignupClient`, the `signup` server action, backend `POST /auth/register`, the `/auth/signup`
public-path entry in `proxy.js`, the admin `signupsByDay` statistic, and passkey "registered" strings.

## 2. Exact public-facing signup entry points found

| # | File | Element | Route |
| --- | --- | --- | --- |
| 1 | `components/landing/SiteHeader.jsx` | desktop CTA "Create account" | `/auth/signup` |
| 2 | `components/landing/SiteHeader.jsx` | mobile panel CTA "Create account" | `/auth/signup` |
| 3 | `components/landing/Hero.jsx` | hero primary CTA "Create account" | `/auth/signup` |
| 4 | `components/landing/ClosingBand.jsx` | closing-section CTA "Create account" | `/auth/signup` |
| 5 | `components/landing/SiteFooter.jsx` | footer "Account" column link | `/auth/signup` |
| 6 | `components/auth/UserLoginClient.jsx` | "Don't have an account? Create one" | `/auth/signup` |

## 3. Exact changes made

1. Header (desktop + mobile) → single **Sign in** action; authenticated branch keeps "Open workspace".
2. Hero → one primary **Sign in**; the secondary registration button removed.
3. Closing band → one primary **Sign in**.
4. Footer "Account" column → **Sign in** only.
5. Login page → "Create one" replaced by *"Accounts are created by invitation from the platform administrator."*
6. Tests → homepage assertions inverted; a source-level guard suite added.

No disabled button, placeholder, dead link or misleading registration action remains.

## 4. Files changed

| File | Change |
| --- | --- |
| `frontend/components/landing/SiteHeader.jsx` | CTA consolidation |
| `frontend/components/landing/Hero.jsx` | CTA consolidation |
| `frontend/components/landing/ClosingBand.jsx` | CTA consolidation |
| `frontend/components/landing/SiteFooter.jsx` | Account column reduced to Sign in |
| `frontend/components/auth/UserLoginClient.jsx` | link removed, invitation note added |
| `frontend/__tests__/homepage.test.jsx` | "no public signup" assertions |
| `frontend/__tests__/signup-removal.test.js` | **new** guard (11 tests) |
| `docs/architecture/homepage_phase2_1_signup_removal.md` | this report |
| `docs/architecture/future_teacher_managed_student_accounts.md` | future requirement |
| `task.md`, `task-homepage-phase1.md` | phase status |

Backend files changed: **none** (confirmed by modification-time sweep).

## 5. Future requirement recorded

Recorded in `docs/architecture/future_teacher_managed_student_accounts.md`: students never
self-register; the teacher adds a student to a class; the platform creates the credentials;
credentials are delivered or made available securely; the student signs in with them; a temporary
password requiring a change at first login is a candidate **if** the authentication design supports
it. The delivery mechanism is deliberately undecided. This is a future workflow, not Phase 2.1 work.

## 6. Backend registration behaviour — NOT changed

`POST /auth/register`, `actions/auth.js#signup`, the `/auth/signup` route, `UserSignupClient` and the
`proxy.js` public-path list are untouched. **Removing a link is not a security control**: public
registration is **not** technically blocked — a direct POST to the endpoint still succeeds. Closing
it requires a separately approved authentication phase.

## 7. Skills actually loaded and used

| Skill | Use |
| --- | --- |
| `web-design-guidelines` | accessible naming and link semantics during the review; the guard suite encodes its "every interactive element has an accessible name / real destination" rule |
| `frontend-design` | removing a CTA from the editorial composition without leaving a visual gap or a dead button |
| `nextjs-app-router-patterns` | route and link correctness for `/auth/login` |

Project rules: `AGENTS.md` preflight, agent routing and task lifecycle.

## 8. MCP tools actually used

`chrome-devtools` only — `new_page`, `resize_page`, `evaluate_script` (link inventory, theme-class
switching, computed-style measurement, overflow check), `take_screenshot`, `list_console_messages`.
No other MCP server was called; Stitch was not used in this phase.

## 9. Commands and test results

| Command | Result |
| --- | --- |
| `biome check --write <7 changed files>` | exit 0 (2 files reformatted) |
| `biome check .` | 180 files, **exit 0** |
| `vitest run __tests__/homepage.test.jsx __tests__/signup-removal.test.js` | **20/20 pass**, exit 0 |
| `vitest run` (full frontend suite) | **13 files, 122/122 pass**, exit 0 |
| `next build` | **exit 0** |

**Browser evidence (page rendered and inspected programmatically):** the homepage DOM contained
20 links, **0** of them matching `signup`, and 4 links to `/auth/login` (header, hero, closing band,
footer). Body text contained neither "create account" nor "signup". Horizontal overflow was 0 px at
1440 px and 390 px.

Computed styles, light mode: body `rgb(247,247,247)` on `rgb(20,20,20)` ink; H1 68 px dark ink;
primary CTA `rgb(198,16,16)` crimson with white label.
Computed styles, dark mode: `color-scheme: dark`, body `rgb(10,10,10)`, H1 `rgb(237,237,237)`, same
crimson CTA. Both themes applied through the existing tokens with no hardcoded colours added.

**Console errors:** 4 pre-existing CSP violations (the inline theme-flash script in `app/layout.js`
and three inline-style applications from the globally mounted floating `ModeToggle`). No new error
originates from the files changed in this phase.

**Visual-inspection limitation:** screenshots were captured, but the model serving this phase cannot
accept image input, so they could not be visually reviewed. Theme and layout verification is
therefore reported as DOM- and computed-style-based, **not** as visual confirmation.

## 10. Theme SHA-256 comparison

| File | Phase 2 baseline | Phase 2.1 | Verdict |
| --- | --- | --- | --- |
| `frontend/app/globals.css` | `37844d163244…` | `37844d163244…` | **SAME** |
| `frontend/components/theme-provider.jsx` | `4560a90d0f97…` | `4560a90d0f97…` | **SAME** |
| `frontend/components/theme-toggle.jsx` | `a886cfaff99e…` | `a886cfaff99e…` | **SAME** |
| `frontend/app/layout.js` | `1529e7ae60fd…` | `1529e7ae60fd…` | **SAME** |

No protected theme file required modification.

## 11. Remaining issues and limitations

1. **The registration route still exists** and remains reachable by direct URL; the backend
   `/auth/register` endpoint is untouched. Public registration is unlinked, not blocked — an
   authentication-phase decision.
2. `app/auth/signup/page.js` still carries the title "Create account" and `UserSignupClient` still
   contains registration copy. Removing the page is explicitly out of scope for this phase.
3. The homepage test asserts the absence of the word "register" — if a future legitimate copy uses
   that word (e.g. "registered devices"), the test must be narrowed rather than deleted.
4. Pre-existing CSP errors (see §9) remain, unchanged by this phase.
5. Teacher-managed student accounts are documented but **not implemented**, and class/student models
   do not exist.
6. Existing account creation is still invitation-based via the administrative consoles; the login
   page note ("created by invitation from the platform administrator") reflects that.

