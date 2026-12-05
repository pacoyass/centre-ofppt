# Homepage Redesign — Phase 1: Discovery & Stitch Design Exploration

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Status:** Draft for owner review — **no implementation authorised**
**Date:** 2026-11-03
**Scope:** public Homepage (`/`) only. Superadmin, Admin, Teacher and Student workspaces are out of scope.
**Repository state:** not a git repository (`git rev-parse` → "not a git repository"), so there is no
commit/diff history to compare against; every finding below comes from reading the files.
**Theme constraint:** both themes are frozen. No theme file, token, provider or toggle was read for
modification or changed.

---

## A. Current Homepage audit

### A.1 Route and files

| File | Lines | Role |
| --- | --- | --- |
| `frontend/app/page.js` | 125 | server component: nav, hero, features, footer |
| `frontend/components/landing/HeroSection.jsx` | 308 | client component: badge, headline, CTAs, trust row, scroll indicator, orbs, dots |
| `frontend/components/landing/FeatureSection.jsx` | 227 | client component: section header + three feature cards |
| `frontend/components/landing/SmoothScroll.jsx` | 40 | Lenis smooth scrolling (mounted in the root layout) |
| `frontend/components/landing/CursorWrapper.jsx` + `MagneticCursor.jsx` | 11 + 74 | custom cursor / magnetic buttons |
| `frontend/app/layout.js` | — | fonts (Geist/Geist Mono), theme provider, global `ModeToggle` |
| `frontend/app/globals.css` | — | theme tokens (frozen) |

### A.2 Sections as they exist today

1. **Nav** (`page.js:33-90`): logo, "AuthSystem" wordmark, one state-dependent link
   (`Dashboard` or `Sign in` + `Create account`).
2. **Hero** (`HeroSection.jsx:164-306`): 130vh section with a sticky, full-height panel; badge
   "Next-Gen Authentication Framework"; two-line display headline "Secure Identity. / Redefined.";
   one paragraph; two CTAs; a "Built on industry standards" row; a scroll indicator; three fixed
   blurred orbs and 30 animated dots.
3. **Features** (`FeatureSection.jsx:188-227`): "Core Capabilities" label, a heading, and three
   cards (first full-width, two half-width) each with an icon, a description and a statistic.
4. **Footer** (`page.js:95-123`): copyright, Privacy Policy, Terms of Service, "Security Audit"
   (pointing at `/threat-model`).

### A.3 UX/UI strengths

- Coherent dark-first identity: near-black canvas, crimson accent, tight display type.
- Real technical vocabulary in the hero trust row: OAuth 2.0, WebAuthn, PASETO — all genuinely used.
- Theme-aware Tailwind tokens for the main surfaces, so the page follows the existing theme system.
- Legal/security links are present and point at real routes.

### A.4 UX/UI weaknesses (evidence-based)

1. **Invented claims and statistics.** `FeatureSection.jsx:6-76` claims "99.9% Uptime SLA",
   "2.5M+ Passkeys Created", "<1ms Avg Auth Time", "Enterprise SSO … Microsoft, and custom SAML
   providers", and "Optimized Edge execution". None of these is supported by the repository:
   OAuth is Google/Apple only, there is no SAML/Microsoft provider, no edge runtime, and no
   metric source. This is the most serious content defect on the page.
2. **The page never says what the product does.** There is no explanation of accounts, roles,
   sessions, audit or invitations; the hero sells a mood, not a product.
3. **Misleading CTA.** "View Demo" (`HeroSection.jsx:262-264`) links to `/auth/login` — there is no
   demo; it is the sign-in page.
4. **The first screen is consumed by motion.** A 130vh section with a sticky panel, three fixed
   blurred orbs, 30 animated dots, character-level animation, magnetic buttons and a custom cursor
   (`HeroSection.jsx:165-189`, `:291-304`, `MagneticCursor.jsx`). The actual proposition gets one
   short paragraph.
5. **Accessibility defect in the hero heading.** `AnimatedHeading` marks every character span
   `aria-hidden="true"` (`HeroSection.jsx:38`), so the `<h1>` exposes no readable text to assistive
   technology. There is no `prefers-reduced-motion` handling in the hero, features or cursor.
6. **Light mode is second-class on this page.** The background grid is hardcoded white
   (`page.js:24-27`, `rgba(255,255,255,0.025)`) and the orbs are `bg-primary/5…10` blurs; in light
   mode the grid disappears and the glow reads as a stain. The theme system is correct; this page
   hardcodes around it.
7. **Oversized typography.** `text-8xl` on a 1350px-wide measure with two stacked lines
   (`HeroSection.jsx:215-220`) pushes the supporting copy and CTAs below the fold on laptops.
8. **Generic SaaS furniture the brief explicitly rejects:** a pill-with-ping badge, "Built on
   industry standards" micro-label, scroll-mouse indicator, three icon cards, glow-on-hover cards.
9. **Footer claims a company that does not exist in the repository** ("© 2026 AuthSystem Inc.").
10. **No product proof section:** no explanation of the role model, no security posture, no
    onboarding path — the three things a buyer actually checks.

### A.5 Responsive observations

- Type scales (`text-5xl → 8xl`) but the hero is a fixed `h-[130vh]` with a `sticky` panel and a
  `fixed` orb layer; on small screens the sticky panel is taller than the viewport, so the badge,
  headline, paragraph and CTAs compete for one screen.
- CTAs are `flex-wrap` and not full-width, so on 360–390px they stack awkwardly rather than
  occupying a clear tap target.
- Cards collapse to a single column (good); footer stacks (good).
- Lenis smooth scroll is applied globally (`app/layout.js`), which changes native scroll behaviour
  on touch devices.

### A.6 Accessibility observations

- Empty accessible name on the hero heading (see A.4.5).
- `muted-foreground/30`–`/40` metadata text is below comfortable contrast in both themes.
- No visible `:focus-visible` treatment on the landing links/buttons.
- Fixed-position decorative layers are `pointer-events-none` (good) but still create a large
  compositing surface.
- Motion is not gated by `prefers-reduced-motion` anywhere on the page.

### A.7 Theme integration

- Uses `bg-background`, `text-foreground`, `text-primary`, `border-border`, `bg-card` — correct.
- Exceptions that bypass the theme: the hardcoded white grid, `shadow-primary/25` and `shadow-xl`
  glows, and `bg-primary/[0.02..0.10]` washes. These are the parts that read wrong in light mode.
- No new tokens are needed to fix any of this; the existing token set is sufficient.

---

## B. Product and content understanding

### B.1 What the product actually does today

An identity and access platform with:

- accounts and role-based access — `SUPERADMIN`, `ADMIN`, `TEACHER`, `USER` (multi-role supported);
- authenticator-app MFA (TOTP) and WebAuthn passkeys, plus Google/Apple OAuth sign-in;
- session and device visibility with revocation;
- audit log and activity log, security blacklist;
- email invitations, notifications, preferences, data export, account deletion;
- webhooks and API keys for integrations;
- PASETO v4 access/refresh tokens (no JWT), hashed refresh tokens.

**It does not do (yet):** classes, modules, assessments, grading, appeals, timetables, student
records, or any academic workflow. There is no `STUDENT` role. Prisma has 24 models, all
identity/security/notification/integration.

### B.2 Who the page addresses, from repository evidence

The role model (SUPERADMIN/ADMIN/TEACHER/USER), the invitation flow and the teacher shell indicate
an **institution or training organisation** that provisions accounts for staff and trainees. That is
the only audience the current product can honestly claim.

### B.3 What can legitimately be communicated

Accounts and roles · passkeys and authenticator MFA · Google/Apple sign-in · session and device
control · audit and activity logs · invitations · webhooks and API keys · PASETO v4 tokens.
Links to `/privacy`, `/terms`, `/threat-model` and `/auth/signup` / `/auth/login` are real.

### B.4 Missing information that must not be invented

- Company/legal entity name, address, registration (the current footer invents "AuthSystem Inc.").
- Any number: uptime, user count, latency, passkeys created, institutions served.
- Logos, testimonials, case studies, certifications (SOC 2, ISO), SLAs.
- A pricing model.
- Academic capabilities or a student-facing promise.
- The product name itself is unresolved: the repository uses "AuthSystem", which is an auth-starter
  name, not an academic product name.

---

## C. Stitch exploration

### C.1 Project and artefacts

- **Project:** `projects/910378236360934066` — "Homepage Redesign — AuthSystem" (created this phase).
- **Design systems created:**
  - Direction A — `assets/199624110973560070` (light, paper/ink, crimson, serif display)
  - Direction B — `assets/3893752614276551773` (light, ivory/deep green, grotesque only)
  - Direction C — `assets/8805304483704747398` (light, paper/amber, sharp geometry)
  - (Stitch also auto-derived `assets/190d8c2159004a4cab66b27f00e4fa5b` while rendering C.)
- **Screens generated:**

| Direction | Screen | Size |
| --- | --- | --- |
| A — Editorial Dispatch | `projects/910378236360934066/screens/4d983db8728841aba6eec07b110ed41a` | 2560×5942 |
| A — mobile companion | `…/screens/2233c102cc1d48d8b0add80d340107ee` | 780×6522 |
| B — Institutional Campus | `…/screens/56c63258f3544cdc88b062ef9f0db0e1` | 2560×6424 |
| C — Protocol Dossier | `…/screens/575ab044521947ada24e26545fb595ce` | 2560×4224 |

### C.2 The three directions

**A — Editorial Dispatch.** Paper canvas, ink type, one crimson rule, serif display headline,
asymmetric 7/5 hero split with a vertical hairline, a six-row capability index instead of cards,
three numbered workflow clauses, a security clause, a colophon footer. The page reads like a serious
publication about infrastructure.

**B — Institutional Campus.** Ivory + deep green, one grotesque family, structured grid, and a
**role map panel** in the hero (Superadmin → Console, Admin → Admin panel, Teacher → Teacher area,
User → Account area), capability matrix, three-column workflow band, security strip with link index.
Institutional, registry-like, denser than A.

**C — Protocol Dossier.** The homepage as a printed specification: four-cell masthead, three-column
cover with margin annotations (PASETO v4, WebAuthn, OAuth 2.0, RBAC), a real coverage table
(Capability / What it does / Area), numbered clauses, security block, colophon footer, amber accent,
zero radius.

### C.3 Tools actually used

- `stitch.list_projects`, `stitch.create_project`
- `stitch.create_design_system` — 3 usable design systems, after 3 rejected attempts
  (`Request contains an invalid argument`, reason not disclosed by the API; the combination of
  `designMd` + `labelFont`/`colorVariant` was rejected, minimal payloads succeeded)
- `stitch.generate_screen_from_text` × 5 calls — 4 screens produced, **1 timeout** (Direction B
  first attempt) that produced no artefact and was retried successfully

No other MCP was used this phase (`context7`, `next-devtools`, `chrome-devtools`, `tavily`,
`shadcn-ui`, `prisma` were not needed; `prisma` is disconnected anyway).

### C.4 Generation limitations and trust warnings

- **No pixel inspection was possible.** Stitch download URLs require Google credentials;
  `download_file` returns base64 in JSON (megabytes). All evaluation below is based on the
  generation responses (structure, tokens, Stitch's summaries), not on viewing the renders.
  Treat the visual claims in this section as *structural*, not visual, verification.
- **Stitch rewrote the prompts and added unsupported claims** in every direction. Examples:
  "immutable tamper-evident" audit, "institutional domain validation", "hardware enclaves",
  "per-tenant sharded storage", "RFC 6749 / FIDO2 compliant", "Argon2id T3 M64". These must not
  reach production copy; the audit log is a database table, not tamper-evident storage.
- Stitch's mobile rewrite also substituted fonts (Playfair Display / Inter) that are not the
  repository fonts; the implementation must use the existing Geist (and optionally one serif via
  `next/font` if approved).

---

## D. Comparison and recommendation

| Criterion | A — Editorial | B — Institutional | C — Dossier |
| --- | --- | --- | --- |
| Clarity of purpose | **High** — headline states the domain, capability index explains the product | High — role map explains access, but the hero spends its weight on a table | Medium — the document metaphor is strong, the value proposition is buried |
| First-screen impression | **Strong** — type-led, calm, memorable | Medium — dense, credible, less emotional | Strong but niche — feels like a spec sheet, not a welcome |
| Hierarchy & readability | **High** — one idea per band, generous measure | Medium-high — many rules and labels compete | Medium — dense metadata is hard on a marketing page |
| Distinctiveness | **High** — editorial identity is rare in this category | Medium-high — institutional, but green registry is a known trope | **Highest** — nothing else looks like this |
| Content structure | **High** — capability index + how it works + security | High — role map + matrix + workflow | High — coverage table is the clearest capability format |
| Responsive adaptability | **High** — linear stacking, generated mobile companion | Medium — role table needs reflow | Medium — margin annotations must collapse |
| Accessibility (with existing themes) | **High** — text-first, strong contrast | High | High (but small mono type is a risk) |
| Implementation feasibility | **High** — plain HTML/text, tokens only | Medium — needs a new role table component | Medium — needs table + annotation grid |
| Theme fit (crimson brand, sharp geometry) | **Excellent** — reuses the existing accent and 2px radius | Weak — introduces green | Good — amber is new but the sharpness matches |

**Recommendation: Direction A — Editorial Dispatch**, with two borrowings:

1. **B's role map** as a dedicated section ("Who signs in"), not inside the hero — it is the single
   most honest explanation of the product and it fits A's index/table language.
2. **C's hairline/ledger discipline** for the capability table and the security section.

Why A: it is the only direction whose first screen carries the proposition without a table or a
document metaphor; it reuses the existing crimson/sharp identity so the redesign is a
re-composition rather than a rebrand; its structure maps 1:1 to components that are cheap to build
in the current stack; and it has a generated mobile companion that already reflows linearly.
B is the strongest alternative if the owner wants the role model to lead. C is the most distinctive
but reads as documentation; it is a better fit for `/threat-model` than for the homepage.

### D.1 Retain from the current homepage

- The wordmark "AuthSystem" (until a brand decision).
- The crimson accent and the sharp geometry (already the design tokens).
- The factual trust row: OAuth 2.0 · WebAuthn · PASETO — reworded as plain facts, not a badge.
- Privacy / Terms / Security-audit links and the `/auth/signup`, `/auth/login` destinations.
- The idea of a character/line reveal in the hero **only if** it is rebuilt with real, readable
  text (accessible name preserved, reduced-motion respected).

### D.2 Change

- Delete all invented statistics, the uptime/SLA claim, the SAML/Microsoft claim and the edge claim.
- Replace the "View Demo" CTA (there is no demo) with a real path.
- Remove the pill badge with the ping dot, the scroll-mouse indicator and the three glow cards.
- Explain the product: capability index, how access works, security posture.
- Fix the light-mode hardcoded grid and glows (theme tokens only).
- Restore an accessible hero heading, focus styles and reduced-motion handling.
- Remove `AuthSystem Inc.` or replace it with an approved legal entity (owner input required).

---

## E. Proposed homepage structure

| # | Section | Purpose |
| --- | --- | --- |
| 1 | **Header** — wordmark, Platform · Security · How it works (anchors), Sign in, Create account | Orientation + the two real entry points |
| 2 | **Hero (7/5)** — kicker, headline, one-paragraph proposition, primary/secondary CTA, quiet fact line (PASETO v4 · WebAuthn · OAuth) | State the product in one screen, without decoration |
| 3 | **Capability index** — six hairline rows (Accounts and roles · Passkeys and two-factor · Sessions and devices · Audit and activity logs · Invitations · Webhooks and API keys), each with a one-sentence truth | Answer "what does it do" in a scannable format |
| 4 | **Who signs in** (from Direction B) — four-row role map: Superadmin → Console, Admin → Admin panel, Teacher → Teacher area, User → Account area | Explain the access model honestly; no academic promises |
| 5 | **How it works** — three numbered clauses: invite → sign in with passkey or second factor → review sessions and audit | Shows the actual onboarding path |
| 6 | **Security posture** — PASETO v4, hashed refresh tokens, revocable sessions, audit records; links to Security audit / Privacy / Terms | Answers the buyer's second question |
| 7 | **Closing action** — one line + "Create account" (or "Sign in" when authenticated) | Single final conversion point |
| 8 | **Footer** — wordmark, one-line description, Product/Legal link columns, approved copyright | Completeness without invented company data |

No pricing, testimonials, logos, charts or academic modules.

---

## F. Implementation plan (not started)

### F.1 Reuse

- `app/layout.js` (fonts, providers), `ThemeProvider`, `ModeToggle` — **untouched**.
- Design tokens in `app/globals.css` — **untouched**; each section uses `bg-background`,
  `text-foreground`, `text-muted-foreground`, `border-border`, `text-primary`.
- `next/link`, `next/image` if an image is ever approved (none now).
- Existing footer link targets and auth routes.

### F.2 Create / refactor

| File | Change |
| --- | --- |
| `frontend/components/landing/HeroSection.jsx` | refactor into an accessible, static-first hero (no fixed orbs, no 30-dot layer, no aria-hidden headline) |
| `frontend/components/landing/FeatureSection.jsx` | replace with `CapabilityIndex` (hairline rows, no stats, no glow cards) |
| `frontend/components/landing/RoleMapSection.jsx` | **new** — four-row role map |
| `frontend/components/landing/HowItWorksSection.jsx` | **new** — three clauses |
| `frontend/components/landing/SecuritySection.jsx` | **new** — posture + link index |
| `frontend/components/landing/SiteFooter.jsx` | **new** — extracted footer with approved copy |
| `frontend/app/page.js` | compose the new sections; keep it a server component |
| `frontend/components/landing/SmoothScroll.jsx` / `CursorWrapper.jsx` | candidate for removal from the homepage (owner decision) |

### F.3 Responsive plan

Single column below 768px (20px gutters, 44px targets, full-width CTAs), two columns 768–1024px,
asymmetric 7/5 at ≥1024px, max-width 1200–1320px. Display type `clamp(2.25rem, 5vw, 4.5rem)`; no
fixed-height sections; no horizontal scroll; the capability rows stack label-over-text on mobile.

### F.4 Risks and dependencies

- **Serif display:** the repository currently loads only Geist/Geist Mono. Direction A needs one
  serif via `next/font` (no new package, but a font decision) — owner approval required.
- **Copy truthfulness:** every sentence must map to a capability in §B.3; this is the main review gate.
- **Removing Lenis/cursor** affects the whole landing only, not the app shells.
- **Light mode:** the redesign must not hardcode colours; that is what currently breaks light mode.
- Authorisation: no auth, API, schema, role or permission change is required.

### F.5 Theme confirmation

**Both themes will remain untouched.** No change to `globals.css`, `theme-provider.jsx`,
`theme-toggle.jsx`, `app/layout.js` or the `ModeToggle`. The redesign consumes existing tokens only;
the current hardcoded white grid and primary glows are removed in favour of token-driven surfaces.

---

## G. Open decisions requiring approval

1. **Direction:** approve A (recommended), B, or C — or a stated combination.
2. **Positioning line:** is "identity and access for learning institutions" accurate product
   positioning, or should the homepage address a different buyer?
3. **Brand name:** keep "AuthSystem" for now, or is a product name decision needed before copy is
   written?
4. **Serif display font:** approve adding one serif family through `next/font` for Direction A,
   or keep the homepage sans-only?
5. **Motion:** keep the Lenis smooth scroll + custom cursor + magnetic buttons, reduce them, or
   remove them from the homepage?
6. **Role map:** include the four-role table on the public page (B's idea) — yes/no?
7. **Legal entity:** what should the footer copyright say (there is no company name in the
   repository)?
8. **CTA policy:** is self-serve "Create account" the right primary action, or should institutions
   "Request access" (which would need a new flow — out of scope for this phase)?
9. **Screenshots:** do you want the four Stitch renders exported into `docs/design/homepage/` for
   review (they currently live only in Stitch and were not visually inspected here)?
