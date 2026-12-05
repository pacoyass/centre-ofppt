# TOPOS — Homepage Implementation (Phase 2)

**Status:** Implemented, verified, awaiting review
**Date:** 2026-11-03
**Scope:** public Homepage + user-facing TOPOS branding migration. Workspaces, auth logic, schema and themes untouched.

---

## A. Implementation summary

The Homepage was rebuilt from the approved direction: an editorial 7/5 hero, a role map taken from
Direction B, a six-row capability index with Direction C's table density, a numbered "how access
works" sequence, a restrained security section and a colophon footer. It is a **server component**
composed of small server sections; the only client component is the header, which needs a mobile menu.

The brand was implemented as code, not as an image: `ToposMark` is a hand-drawn SVG (three square
nodes joined by two orthogonal routed links inside a hairline square) that inherits `currentColor`,
so it works in both themes without a second asset. `ToposWordmark` pairs it with the spaced-caps
name. A decorative `TopologyDiagram` (also SVG, `aria-hidden`) carries the network language in the
hero — nodes, routed links, one crimson signal path — with no fake metrics or instrumentation.

Everything uses the existing token set (`bg-background`, `text-foreground`, `border-border`,
`bg-primary`, `text-muted-foreground`). No new palette, no new dependency, no theme change.

---

## B. Brand migration

### Changed (user-facing)

| Location | Change |
| --- | --- |
| `app/layout.js` | title template `"<page> | TOPOS"`, default "TOPOS — Academic workspace", description, Open Graph title/description |
| `app/page.jsx` | fully rewritten; TOPOS hero, no starter copy |
| `app/privacy/page.js` | title, description, body copy, wordmark, copyright → TOPOS; invented `privacy@authsystem.dev` removed (replaced by "the platform administrator") |
| `app/terms/page.js` | title, description, five body references, wordmark, copyright → TOPOS |
| `app/threat-model/page.js` | title, description, body reference, wordmark, copyright → TOPOS |
| `app/auth/mfa-recovery-setup/page.jsx` | title + wordmark |
| `app/auth/{login,signup,forgot-password,reset-password,verify-email}/page.*` | leftover `| Antigravity` titles → plain page titles (rendered as "<page> | TOPOS") |
| `app/appeal/page.jsx` | removed the invented `support@antigravityos.com` address; wording now asks to contact the platform administrator |
| `components/auth/AuthShell.jsx`, `ForgotPasswordClient`, `ResetPasswordClient`, `VerifyEmailClient` | `Auth<span>System</span>` → `TOPOS` |
| `components/layout/Navbar.jsx` | same |
| `backend/src/core/config/index.js`, `.env.example` | email sender display name default `"Auth System"` → `"Topos"` |
| `backend/src/modules/auth/services/mfa.service.js` | authenticator-app issuer `AdvancedAuthSystem` → `Topos` (display only; TOTP secret and algorithm unchanged) |
| `backend/src/modules/auth/services/passkey.service.js` | passkey prompt `rpName` `Advanced Auth System` → `Topos` (display only; `rpId` unchanged) |
| `backend/src/__tests__/passkey-service.test.js` | expectation updated to the new `rpName` |

### Intentionally retained

| Location | Why |
| --- | --- |
| `package.json` names (`my-app`, backend package), Prisma database name, env var names (`SMTP_FROM`, `REDIS_*`…) | technical identifiers; renaming risks deployment/config breakage and was explicitly out of scope |
| `backend/src/core/utils/hibp.service.js` — `User-Agent: AdvancedAuthSystem-BreachCheck` | not user-facing; external API identifier |
| `README.md`, `AGENTS.md`, `auth_diagrams.md`, `threat_model.md`, `implementation.md` | repository documentation describing the starter/history, not product UI. Historical audit docs are left intact on purpose |
| `.agent/**` (Antigravity Kit) | vendored agent tooling, not product branding |
| `.playwright-mcp/**` snapshots | stale test artefacts, not shipped |
| `frontend/app/favicon.ico` | starter icon; a proper TOPOS icon needs a separate design/asset decision |

No remaining `AuthSystem` or `Antigravity` reference exists in any **frontend application source**.

---

## C. Homepage structure

| # | Section | Purpose |
| --- | --- | --- |
| 1 | Header (`SiteHeader`, client) | TOPOS mark + wordmark, in-page nav (Platform / Who it is for / How it works / Security), Sign in + Create account (or "Open workspace" when authenticated), mobile panel, skip link |
| 2 | Hero (`Hero`) | Academic positioning in one sentence, one H1, one primary + one secondary CTA, factual platform line, topology diagram |
| 3 | Role map (`RoleMap`) | "One workspace, two sides of the course" — professor's view and student's view, plus an explicit note that course/assessment features are planned, not available |
| 4 | Capability index (`CapabilityIndex`) | Six verified capabilities as hairline rows with mono index and area tag |
| 5 | How it works (`HowItWorks`) | Three numbered clauses: invite → sign in → review the record |
| 6 | Security (`SecuritySection`) | PASETO v4, hashed refresh tokens, revocable sessions, audit records; links to the real audit/privacy/terms pages |
| 7 | Closing band (`ClosingBand`) | One line + the same two real CTAs |
| 8 | Footer (`SiteFooter`) | Wordmark, description, three link columns (all real routes/anchors), no company name, no fake legal entity |

Section order follows the approved report; the closing band was added because the page needed one
final conversion point after the security argument.

---

## D. Design and responsive behavior

**Desktop (1440×1000) — inspected in both themes.** Two-column hero with a vertical hairline, 7/5
split; display type `clamp(2.4rem, 5.6vw, 4.25rem)`; hairline capability rows; no cards, no shadows,
no gradients, no glass. Light mode is paper-and-ink; dark mode keeps the same structure with the
existing dark tokens. Crimson appears only as the primary action, the kicker square and the signal
path in the diagram.

**Mobile (390×844) — inspected.** Header collapses to mark + hamburger; the mobile panel opens under
the header with 44px targets and closes correctly (`aria-expanded` verified). Hero stacks, CTAs go
full width, capability rows stack index → title → body → area, footer stacks into one column.

**Tablet (768–1024):** not captured as a screenshot. The layout switches at `md` (768px) to the
two-column hero and 12-column rows; this is CSS-verified, not visually verified.

**Overflow:** measured `scrollWidth - clientWidth = 0` at 390px.

---

## E. Accessibility

| Fix | Evidence |
| --- | --- |
| Hero heading has a real accessible name | `h1` textContent = "The place where networks are taught."; zero `[aria-hidden="true"]` descendants (measured in the rendered page) |
| Reduced motion | No JS animation anywhere on the page; only colour transitions, each with `motion-reduce:transition-none`. Nothing depends on motion to be readable |
| Light-mode grid defect | The hardcoded white grid and the glow layer were removed entirely (they belonged to the deleted hero) |
| Skip link | "Skip to content" → `#main`, visible on focus |
| Mobile menu | `aria-expanded`, `aria-controls="mobile-nav"`, label toggles Open/Close, 44×44 target |
| Landmarks | `header`, `nav[aria-label]`, `main#main`, `footer` (contentinfo) |
| Decorative SVG | Mark and diagram are `aria-hidden` unless a title is supplied |
| Contrast | Body copy uses `text-muted-foreground` on `bg-background` at 14–16px; mono metadata is decorative-supporting, never the only carrier of meaning |

---

## F. Product truth

- No course, class, assessment, grade, exam, attendance or analytics capability is claimed.
- The role map says explicitly: *"Course and assessment features — modules, grades, appeals — are
  planned, not available yet."*
- The security section says grades/assessment records are *not part of the platform yet*.
- No statistics, logos, testimonials, certifications, uptime or compliance claims. A test asserts the
  absence of `99.9%`, `2.5M`, `<1ms`, `View Demo`, `SOC 2`, `ISO 27001`, `immutable`, `tamper-proof`,
  `hardware enclave`, `enterprise`, `pricing`, `free trial`.
- The "View Demo" CTA is gone; the two CTAs point at `/auth/signup` and `/auth/login`, both real.

---

## G. Files changed

**New (12):**
`components/brand/ToposMark.jsx`, `components/brand/ToposWordmark.jsx`,
`components/landing/TopologyDiagram.jsx`, `SiteHeader.jsx`, `Hero.jsx`, `RoleMap.jsx`,
`CapabilityIndex.jsx`, `HowItWorks.jsx`, `SecuritySection.jsx`, `ClosingBand.jsx`, `SiteFooter.jsx`,
`__tests__/homepage.test.jsx`.

**Rewritten / renamed:** `app/page.js` → `app/page.jsx` (Next supported; `.jsx` also lets Vitest parse JSX).

**Modified (frontend):** `app/layout.js` (metadata only), `app/privacy/page.js`,
`app/terms/page.js`, `app/threat-model/page.js`, `app/appeal/page.jsx`,
`app/auth/mfa-recovery-setup/page.jsx`, 5 auth page titles, `components/auth/{AuthShell,
ForgotPasswordClient, ResetPasswordClient, VerifyEmailClient}.jsx`, `components/layout/Navbar.jsx`.

**Removed (4 obsolete landing components):** `HeroSection.jsx`, `FeatureSection.jsx`,
`CursorWrapper.jsx`, `MagneticCursor.jsx` (all had invented statistics, the fake demo CTA, the
custom cursor and the character animation; nothing else imported them).

**Backend (5):** `core/config/index.js`, `.env.example`, `mfa.service.js`, `passkey.service.js`,
`__tests__/passkey-service.test.js`.

**Docs:** this report, `docs/architecture/theme_baseline_phase2.sha256`, task files.

---

## H. Tests

| Command | Result |
| --- | --- |
| `vitest run __tests__/homepage.test.jsx` | **9/9 pass**, exit 0 |
| `vitest run` (frontend) | **12 files, 111/111 pass**, exit 0 |
| `biome check --write <changed>` then `biome check .` | 179 files, exit 0 |
| `next build` | exit 0, `/` compiled |
| Backend targeted (`passkey-service`, `auth`, `mfa-key-rotation`, `authn-audit-fixes`) | **49/49 pass**, exit 0 |
| Backend full suite | 33 files passed, 2 skipped; **405 passed, 13 skipped, 0 failed**; process exit **1** (see note) |
| Browser: `/` desktop light + dark, mobile light, mobile menu open/close, overflow check | inspected in a real Chromium session (chrome-devtools MCP) |

**Backend full-suite note:** the process exited 1 while every executed test passed (405/405,
0 failed). The two skipped suites (`redis-recovery-app`, `docker-entrypoint`) log an unhandled
`ioredis` `ECONNREFUSED 127.0.0.1:6399` because Redis/Docker are not running on this host — the same
pre-existing environment behaviour recorded in earlier phases. It is therefore reported as
"tests passed, gate not green", not as a pass.

Not run / not claimed: tablet screenshot, dark-mode mobile screenshot, automated axe audit,
Playwright E2E, Lighthouse.

---

## I. Skills and MCP

**Skills loaded and used:** `web-design-guidelines` (loaded this phase, applied to the accessibility
and interaction review), `frontend-design` (loaded earlier, applied to composition), `nextjs-app-router-patterns`
(loaded earlier, applied to the server-component page/section split), plus the `frontend-specialist`
project rules.

**MCP tools actually called:** `chrome-devtools` — `new_page`, `resize_page`, `evaluate_script`
(theme switching, overflow measurement, mobile-menu state, heading semantics), `take_screenshot`
(desktop light, desktop dark, mobile full page, mobile menu), `list_console_messages`,
`navigate_page`. Stitch was **not** used this phase (no new design generation).

---

## J. Theme integrity

| File | Baseline (Phase 1) | Final | Verdict |
| --- | --- | --- | --- |
| `app/globals.css` | `37844d16…ebd37` | `37844d16…ebd37` | unchanged |
| `theme-provider.jsx` | `4560a90d…2a70` | `4560a90d…2a70` | unchanged |
| `theme-toggle.jsx` | `a886cfaf…d1b8b` | `a886cfaf…d1b8b` | unchanged |
| `app/layout.js` | `691cc902…0fc0` | `1529e7ae…c5e` | **changed — metadata block only** |

`app/layout.js` had to change because it owns the application metadata (title, description, Open
Graph) required by the branding migration. The theme script, `ThemeProvider` usage, fonts, body
classes and `viewport` export are byte-identical; only the `metadata` object changed. This is
recorded, not silent.

---

## K. Remaining issues

1. **CSP violations (pre-existing, out of scope).** The production run logs inline-script and
   inline-style CSP errors: the theme-flash script in `app/layout.js` is blocked by the middleware
   nonce policy, and the global floating `ModeToggle` applies inline styles. On client-side
   navigation to `/auth/login` several Next chunks were also blocked. The Homepage itself renders and
   is interactive, but the theme-flash script being blocked means first paint can flash the default
   class until React hydrates. Fixing this means touching the CSP middleware — a separate decision.
2. **Floating `ModeToggle`** still overlays content at the bottom-right of the Homepage (it is mounted
   globally in the root layout). Moving it into the header would touch the global theme toggle, which
   is frozen.
3. **Tablet and dark-mobile** layouts were not screenshot-verified.
4. **Favicon** is still the starter icon; a TOPOS icon is an asset decision.
5. **Passkey/TOTP display names** changed for *new* enrolments only; existing authenticator entries
   keep the old issuer label. Existing passkeys are unaffected (`rpId` unchanged).
6. **Retained branding** in README/AGENTS/historical docs and the HIBP User-Agent — deliberate.
7. The `app/page.js` → `app/page.jsx` rename is required for Vitest to parse the JSX page; Next
   supports both.

---

## L. Scope confirmation

- This is **not** a SaaS implementation: no pricing, plans, trials, enterprise tier, demo booking,
  sales funnel, customer logos, testimonials or multi-tenant positioning was added.
- **No academic backend feature** was invented or implemented; academic capability is explicitly
  labelled as planned in the copy.
- **No database schema, migration, authentication behaviour, role, permission or session logic** was
  changed. The only backend edits are display strings (email sender name, authenticator issuer,
  passkey `rpName`) and their test expectation.
- **No workspace redesign** was performed; Superadmin/Admin/Teacher/Student layouts were not touched
  in this phase.
- **No deployment and no commit** occurred. The local production server used for visual verification
  was stopped.
