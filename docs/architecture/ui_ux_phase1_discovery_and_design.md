# UI/UX Phase 1 — Product Discovery & Stitch Design Exploration

**Status:** Draft for owner review — **no implementation authorised yet**
**Date:** 2026-11-03
**Author:** implementation agent (DSH)
**Scope of this phase:** read-only audit, Stitch exploration, design-system proposal, roadmap.
No application source, tokens, auth, API, schema or dependency was modified.

---

## 0. Method, tooling and evidence limits

### Skills loaded (exact)

| Skill | Why |
| --- | --- |
| `frontend-design` | Design direction, typography and anti-template discipline |
| `stitch-generate-design` | Correct Stitch MCP workflow, prompt rules, no-token-leakage rule |
| `stitch-design-taste` | Semantic design-system rules for Stitch (anti-slop constraints) |

Project agent rules followed: `.agent/agents/frontend-specialist.md` (Purple Ban, Template Ban),
`AGENTS.md` §"Mandatory Skills & MCP Preflight", §"Data Security Rules".

### MCP tools actually called

| Tool | Result |
| --- | --- |
| `mcp__stitch__list_projects` | 1 pre-existing unrelated project; no academic project |
| `mcp__stitch__create_project` | `projects/5635677992549916952` — "Centre OFPPT Réseaux — Academic Platform" |
| `mcp__stitch__create_design_system` ×2 | `assets/16342806982667892953` (Registrar Ledger — Light), `assets/14817860599188863311` (Workshop Instrument — Dark) |
| `mcp__stitch__generate_screen_from_text` ×4 | 2 screens produced (IDs below); 1 attempt timed out twice with no artifact; 1 succeeded |
| `mcp__stitch__list_screens` ×3 | returned `{}` every time — unreliable for this project type |

**Not used, and why:** `context7` (no library API decision in this phase), `next-devtools`
(no dev server running), `chrome-devtools` (no browser verification authorised),
`tavily` (no external research needed), `shadcn-ui` (no component installs authorised),
`prisma` (verified disconnected in an earlier session step).

### Generated Stitch artifacts

| Ref | Artefact | Design system used |
| --- | --- | --- |
| `projects/5635677992549916952/screens/a403e80788dd4c9e9b74a62a2c31db0f` | Superadmin console — Platform overview (light) | Registrar Ledger — Light |
| `projects/5635677992549916952/screens/276c13c9bf4e4748b67fb3e630ec3fc0` | Teacher workspace (light, horizontal shell) | **auto-derived** `assets/f0cf1ce043fe4776bcb41fc20e911ce6` |
| `assets/14817860599188863311` | Dark direction defined, **no screen rendered** (generation timed out) | — |

### Evidence limits (stated, not hidden)

- I did **not** render or pixel-inspect the screenshots: Stitch download URLs require
  credentials, and `download_file` would return megabytes of base64 into the session.
  Evaluation below is based on the generation responses (layout structure, emitted design
  tokens, Stitch's own summaries) and on the repository audit — not on visual inspection.
- `list_screens` returns an empty object even for screens that exist, so screen IDs come
  from generation responses only.
- The dark-mode screen was not produced. Dark-mode consistency is therefore **proposed**,
  not demonstrated.

---

## A. Repository UX audit

### A.1 Stack and UI dependencies (verified in `frontend/package.json`)

Next.js 16.3.6 (App Router), React 19.2.7, Tailwind CSS 4 (`@theme` tokens), `framer-motion`
12, `gsap` 3.15, `lenis` 1.3, `recharts` 3.8, `radix-ui` + `@radix-ui/react-*`,
`lucide-react`, `sonner`, `next-themes` (installed but **not used** — a custom provider is),
`class-variance-authority`, `tailwind-merge`, `tailwindcss-animate`, `tw-animate-css`.
Biome (not ESLint), JavaScript only, no TypeScript.

### A.2 Route inventory (57 route files)

| Group | Routes |
| --- | --- |
| Public | `/` (landing), `/privacy`, `/terms`, `/threat-model`, `/appeal` |
| Auth | `/auth/login`, `/auth/signup`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`, `/auth/mfa-recovery-setup`, `/auth/invite/accept` |
| Account (USER — currently the "student" surface) | `/account` (profile), `/account/security`, `/account/preferences`, `/account/notifications`, `/account/export`, `/account/delete` |
| Teacher | `/teacher`, `/teacher/security`, `/teacher/notifications` |
| Admin | `/admin`, `/admin/profile`, `/admin/preferences`, `/admin/security`, `/admin/notifications`, `/admin/webhooks`, `/admin/api-keys` |
| Superadmin | `/superadmin`, `/superadmin/users`, `/superadmin/roles`, `/superadmin/invitations`, `/superadmin/audit-logs`, `/superadmin/blacklist`, `/superadmin/webhooks`, `/superadmin/api-keys`, `/superadmin/notifications`, `/superadmin/profile`, `/superadmin/preferences`, `/superadmin/security` |
| Route handlers | `/api/auth/csrf`, `/api/auth/session-check`, `/api/notifications`, `/api/notifications/[id]`, `/api/notifications/unread-count` |

### A.3 Layout architecture

| Workspace | Layout file | Shell | Navigation |
| --- | --- | --- | --- |
| Root | `app/layout.js` | fonts (Geist/Geist Mono), custom ThemeProvider, `ModeToggle`, `SessionCheck`, Lenis smooth scroll | floating theme toggle on **every** page |
| Account | `app/account/layout.jsx` | `components/layout/Navbar.jsx` | horizontal, account menu |
| Teacher | `app/teacher/layout.jsx` | `components/layout/AppShell.jsx` | **sidebar** (`TEACHER_NAV`, 2 groups) |
| Admin | `app/admin/layout.jsx` | `AppShell` | sidebar (3 groups) |
| Superadmin | `app/superadmin/layout.jsx` | `AppShell` | sidebar (5 groups + conditional Teaching group) |

**Direct conflict with the target architecture:** teacher (and therefore student) must have
**no sidebar**, yet both use `AppShell`, the same component as the administrative consoles.
There is one shell, three roles.

### A.4 Roles, permissions and reachability (verified)

- Roles: `SUPERADMIN`, `ADMIN`, `TEACHER`, `USER` (`lib/roles.js`). **There is no STUDENT role.**
- A session may hold several roles; `getUserRoles` unions `roles[]`, `role`, `userRole`.
- Post-login precedence (`getPostLoginUrl`): SUPERADMIN → `/superadmin`, ADMIN → `/admin`,
  TEACHER → `/teacher`, else `/account`.
- Superadmin+teacher accounts see a "Teaching" group inside the console sidebar instead of a
  workspace switch (`app/superadmin/layout.jsx:120-145`).
- `ADMIN` is a reduced console: no users/roles/invitations/audit surfaces.
- Security invariant (C-10): access token **and** live session row; `requireRole` only guards
  layouts/pages, server actions re-verify inside the DAL.

### A.5 Feature availability — the decisive finding

Prisma has **24 models, all identity/security/notification/integration**
(`User`, `Profile`, `UserDevice`, `Account`, `RefreshToken`, `BlacklistedToken`,
`PasswordResetToken`, `VerificationToken`, `MfaRecoveryCode`, `Authenticator`,
`PushSubscription`, `UserRole`, `UserRoleAssignment`, `Permission`, `RolePermission`,
`AuditLog`, `ActivityLog`, `Webhook`, `WebhookLog`, `ApiKey`, `Subscription`,
`TeamInvitation`, `Notification`, `SecurityBlacklist`).

There is **no academic domain**: no Centre, Filière, Module, Group/Class, Enrollment,
Assessment, Grade, Appeal, Attendance or Bulletin model, and no academic route.

The teacher page states it explicitly (`app/teacher/page.jsx:33-38`):
"Teaching workspaces, classes and assessments are not enabled yet."

| Capability (target) | State | Evidence |
| --- | --- | --- |
| Accounts, roles, permissions, invitations | **Exists** | `/superadmin/users`, `/roles`, `/invitations` |
| Audit log, security blacklist | **Exists** | `/superadmin/audit-logs`, `/superadmin/blacklist` |
| Webhooks, API keys | **Exists** | `/superadmin/*`, `/admin/*` |
| Notifications, preferences, profile, security, export, delete | **Exists** | account/teacher/admin/superadmin |
| Passkeys / MFA | **Exists** | `components/dashboard/*`, security pages |
| Classes / modules / groups | **Missing** | no model, no route |
| Assessments / grading | **Missing** | no model, no route |
| Grade appeals workflow | **Missing** (only a static `/appeal` page for **suspended accounts**) | `app/appeal/page.jsx` |
| Student workspace | **Missing as a role**; `/account` is the closest surface | `lib/roles.js`, `app/account/*` |

**Consequence:** the three-workspace IA is a *target*, not a description of today. The design
can define the shells and navigation now; academic screens cannot be designed from real
workflows because none exist. Stitch's teacher screen therefore contains **invented academic
content** (`Réseaux informatiques · DEV-1A`, grade appeals) that must be treated as
illustrative only.

### A.6 Design tokens today

`frontend/app/globals.css`:

- Dark is the **default** (`:root` = near-black `0 0% 4%`, `viewport.themeColor #050505`); light is `.light`.
- Primary: **crimson** `hsl(0 85% 50%)` (hover/gradient language derived from it).
- `--radius: 0.125rem` (**2px**), `--primary-rgb` for glow effects.
- Type: Geist + Geist Mono via `next/font`.
- Shadows: Tailwind defaults; no custom elevation scale.

**Token/component conflict:** tokens declare 2px geometry, but components use
`rounded-xl`, `rounded-2xl`, `rounded-full` (e.g. `app/teacher/page.jsx:9`,
`components/admin/AdminDashboardClient.jsx:36`), producing mixed geometry and the
"one radius everywhere" SaaS look the brief rejects.

### A.7 Theme implementation

`components/theme-provider.jsx` — custom provider (not `next-themes`): theme in cookie
`theme=` **and** `localStorage`, inline `<script>` in `app/layout.js` prevents flash, system
detection via `matchMedia`, `ModeToggle` cycles light/dark/system with **14 random
page-transition styles** (`components/theme-toggle.jsx:20-33`). Theme toggle is rendered
globally at the root, floating over every page.

### A.8 UI problem inventory (evidence-based)

1. **One shell for three products.** `AppShell` sidebar for admin/superadmin/teacher; target forbids it for teacher/student.
2. **No workspace switcher.** Dual-role users navigate via a sidebar group link; no explicit "switch workspace" affordance, and no memory of the chosen workspace.
3. **No student surface.** `USER` is the fallback account layout; nothing is designed for a trainee's academic life.
4. **Crimson + glow identity** (`primary/25` shadows, red radial glows on the landing) reads as "security product", not "academic institution".
5. **Mixed geometry** (2px tokens vs `rounded-xl/2xl` components).
6. **Oversized display type** on the landing (`text-8xl`), while dashboard typography is incidental.
7. **Floating global theme toggle** overlaps content on dense pages and belongs in the shell chrome, not the root.
8. **Two admin consoles with overlapping IA** (`/admin` and `/superadmin` both expose Webhooks/API keys/Notifications; only superadmin has governance).
9. **Product naming is still "AuthSystem"** in metadata, landing, and email templates; the academic product has no name.
10. **Empty/error states exist but are generic** (`components/ui/loading-state.jsx`, `error-state.jsx`, per-route `error.jsx`), not designed per workspace.
11. **Data tables are hand-rolled per page** (users, audit logs, webhooks, api keys), so density, alignment and numeric formatting differ.
12. **Landing motion stack** (GSAP + Lenis + magnetic cursor) is heavy and unrelated to the academic task; `prefers-reduced-motion` handling needs verification per surface.

### A.9 Component inventory (55 files)

`layout/` (AppShell, Navbar), `ui/` (button, card, input, label, loading-state, error-state),
`auth/` (9), `dashboard/` (security cards, passkey buttons), `account/` (5),
`superadmin/` (7), `admin/` (1), `webhooks/` (4 incl. `SecretReveal`), `api-keys/` (2),
`notifications/` (3), `landing/` (Hero, Feature, cursor, smooth scroll), theme provider/toggle.
Only six primitives exist — there is no table, dialog, tabs shell, toast panel or nav primitive
in `ui/`.

---

## B. Product navigation architecture (proposal)

Three products, one identity, one account. The workspace is a **mode**, not a role: a
SUPERADMIN+TEACHER account holds both capabilities; the active workspace decides the chrome.

### B.1 SUPERADMIN — administrative console (sidebar)

Fixed 240px rail, grouped 5 sections, persistent. This is the only workspace with a sidebar.

```
[seal] Centre name · Admin Console
Overview      Platform overview
Access        Users · Roles & permissions · Invitations
Integrations  Webhooks · API keys · Notifications
Governance    Audit log · Security blacklist · Subscription
Account       Profile · Security · Preferences
──────────────
[workspace switcher]  Console ▾   (Teacher area, Student area)
[account] Name · Superadmin · sign out
```

Rationale: administrative work is long-session, many-destination, and benefits from a
persistent rail. It is also the only workspace where a dense rail does not compete with a
mobile-first reading task.

### B.2 TEACHER — horizontal shell, no sidebar

```
[seal] Centre · A3 Teacher
Overview  Classes  Assessments  Grade appeals  Students        [term] [search] [bell] [theme] [account]
──────────────────────────────────────────────────────────────────────────────────────────────
Teaching / Overview            2025–2026 · S1 · 12 weeks          Handbook
```

- One 64px bar with the primary destinations; a 40px context strip below it.
- Section-level navigation (a class, an assessment) becomes **tabs inside the page**, not a second rail.
- Teacher's destinations are permission-filtered; only `TEACHER` capability renders them.
- Today only `/teacher`, `/teacher/security`, `/teacher/notifications` exist: the bar should
  ship with **real** items and academic items gated by a feature flag, not mock screens.

### B.3 STUDENT — horizontal shell, no sidebar

```
[seal] Centre · Trainee
Overview  My classes  Assessments  Results  Appeals           [term] [search] [bell] [theme] [account]
──────────────────────────────────────────────────────────────────────────────────────────────
Student / Overview             2025–2026 · S1                 Handbook
```

Same shell mechanics as teacher, different vocabulary and read-only posture: results and
feedback are read, appeals are the only write path. Today this surface maps to `/account`
(profile, security, notifications, preferences, export, delete) — so Phase 2 either renames
`/account` to a student workspace or introduces `/student` and keeps `/account` as the
account-settings modal/route.

### B.4 Workspace switching for a SUPERADMIN+TEACHER account

- **Explicit switcher** in the console rail footer and in the teacher/student account menu
  ("Switch workspace: Console / Teacher area"), never a silent redirect.
- The chosen workspace persists per session (cookie, e.g. `workspace=teacher`), validated
  against the session's capabilities; a stale or forbidden value fails closed to the
  highest-precedence allowed workspace.
- Layout is resolved from the **active workspace**, not from the highest role:
  `/superadmin/**` always renders the console, `/teacher/**` always renders the horizontal shell.
- Switching never re-authenticates and never changes the session's roles.
- Deep links keep the workspace implicit in the route, so a bookmarked `/teacher/…` opens the
  teacher shell even for an account whose highest role is SUPERADMIN.

---

## C. Design exploration

### C.1 Direction A — "Registrar Ledger"

Paper-warm canvas, ink type, one **mineral green** accent (zellige/registry stamp), hairline
rules instead of cards, 44px table rows, tabular numerals, 2px radii, no shadows, no glow.
Identity: an institution's records office, not a SaaS dashboard.

- **Strengths:** distinctive in this category; academic authority; excellent for dense
  registries; naturally accessible (high contrast, no colour-only meaning); scales to
  grading tables; light mode is paper, dark is "ledger after hours".
- **Risks:** can read austere/cold for students; green must not collide with success-only
  semantics; requires discipline to avoid "spreadsheet UI" without hierarchy.
- **Stitch evidence:** `screens/a403e80788dd4c9e9b74a62a2c31db0f` (superadmin, light) —
  rail with grouped nav, hairline metric strip, 2:1 registry table + ledger blocks,
  audit footer. Matches the intent; Stitch's own rewrite hinted at an "editorial serif"
  title, which the design system had not asked for (see C.4).

### C.2 Direction B — "Workshop Instrument"

Graphite surfaces, one **brass/amber** signal colour, monospaced tabular data, 4px radii,
technical instrument-panel structure, red reserved for destructive/suspended states.
Identity: the control panel of a vocational workshop — appropriate for a réseau/électrotechnique
network.

- **Strengths:** dark-native, technical credibility, excellent for operational data
  (sessions, deliveries, security), less "school admin".
- **Risks:** low warmth for teachers/students; dark-first can hurt long reading sessions;
  risk of looking like a monitoring tool rather than an academic product.
- **Stitch evidence:** design system `assets/14817860599188863311` created with full rules;
  **no screen rendered** (generation timed out twice). Direction B is specified but unverified
  visually.

### C.3 Recommendation: Direction A, with B's discipline

Adopt **Registrar Ledger** as the identity (paper + ink + one green accent) because:
1. it is specific to academic records rather than generic SaaS;
2. it is the only direction that comfortably serves all three audiences (console, teaching,
   student results) with one language;
3. it preserves existing product DNA — sharp geometry (2px) and a restrained palette — so the
   redesign is a refinement, not a repaint;
4. it is cheaper to implement with Tailwind + existing primitives (no new chart/glow layers).

Borrow from B: tabular monospace numerals, hairline status markers, and a dark mode that is a
calm graphite-paper rather than pure black.

### C.4 Critique of the Stitch output (not accepted as-is)

- The teacher screen was generated against an **auto-derived design system**
  (`assets/f0cf1ce043fe4776bcb41fc20e911ce6`) that introduced **Source Serif 4 headlines**,
  **Inter body**, JetBrains Mono labels and **0px radii** — contradicting the brief (serif is
  banned in dashboards; Inter is banned; radius must be a decision, not drift).
- It **invented** an institution ("ISTA NTIC Sidi Maârouf") and French navigation labels;
  neither is approved product copy.
- It invented academic rows (modules, grade appeals) that do not exist in the product.
- The superadmin screen is structurally strong (rail, metric strip, 2:1 ledger) but its
  right-hand column packs three ledgers; at 1280px this needs an explicit priority order.

---

## D. Design system proposal (proposal only — nothing implemented)

### D.1 Colour foundations

**Direction A — Registrar Ledger (recommended)**

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | `#F7F4EC` warm paper | `#151614` graphite paper |
| Surface (elevated sheet) | `#FFFFFF` | `#1C1E1B` |
| Ink (primary text) | `#1A1915` | `#EDEAE2` |
| Muted ink | `#6B675E` | `#A5A196` |
| Hairline rule | `#DDD7C9` | `#2C2F2A` |
| Accent (confirmation/active) | `#0E5B4A` mineral green | `#4FA98F` lifted green |
| Accent hover | `#0A4638` | `#63BFA4` |
| Alert (suspended/failed) | `#A8332A` vermilion | `#E0716A` |
| Focus ring | `#0E5B4A` @ 40% | `#4FA98F` @ 45% |

**Direction B — Workshop Instrument (alternative)**

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | `#F2F1ED` | `#14161A` |
| Surface | `#FFFFFF` | `#1B1E24` |
| Ink | `#14161A` | `#E6E8EC` |
| Muted | `#5E6167` | `#9AA0A8` |
| Hairline | `#D6D5D0` | `#2A2E36` |
| Accent | `#A85D12` brass | `#D08A2E` brass |
| Alert | `#B3261E` | `#E06A63` |

Rules for either direction: one accent only; status is never colour-only (square marker + text);
contrast ≥ 4.5:1 for body, ≥ 3:1 for large text and UI boundaries; no pure `#000`/`#FFF` fills.
**Crimson (today's primary) is not proposed** — it reads as a security/alert brand, and it
collides with the alert colour.

### D.2 Typography

- **Direction A:** `Geist` or `IBM Plex Sans` for UI; `Geist Mono` for identifiers, dates,
  scores, CNE/CIN. Serif is **not** used in workspace chrome; if an editorial serif is wanted
  on the public site only, `Source Serif 4` — owner decision, not a default.
- **Direction B:** `Geist` + `Geist Mono`.
- Scale (rem): 0.75 / 0.8125 / 0.875 / 1 / 1.25 / 1.5 / 2 (12 → 32px).
  Workspace page title 32px/600, section 20px/600, table header 12px/500 uppercase-free,
  body 14px/400, metadata 12px/400 mono-numeric.
- Line length ≤ 70ch; body line-height 1.5–1.6; tabular numerals everywhere numbers align.
- **Ban:** Inter, generic serifs, `text-7xl`+ in workspaces, all-caps labels as decoration.

### D.3 Spacing and layout

4px base; 8px rhythm; scale 4/8/12/16/24/32/48/64. Workspace content max-width 1200–1440px
with 24–40px side margins; console rail 240px; teacher/student top bar 64px + context strip 40px;
table row 44px; section gap 32px. CSS Grid for page composition, flex only inside rows.

### D.4 Radii, borders, elevation

- Radius: **2px** (Direction A) or **4px** (Direction B); inputs/buttons/rows share the same
  scale — remove `rounded-xl/2xl/full` from workspace surfaces (pills only for avatars/status
  dots if needed).
- Borders: 1px hairline; the only "elevation" is a tonal step or a 1px border. No drop shadows
  in workspaces; one soft shadow permitted for overlays only.
- Focus: 2px offset ring in accent; visible on every interactive element.

### D.5 Surfaces hierarchy

Ground (canvas) → sheet (table/panel) → raised (selected row, menu, dialog). Implemented by
tone + rule, never by shadow. Sidebars and top bars sit on the ground with a single bottom/right rule.

### D.6 Components to standardise

Buttons (primary/secondary/ghost/destructive, 36px and 32px), inputs + labels + helper/error
text, select, checkbox/switch, table (sticky header, numeric alignment, row density, empty row),
pagination strip, tabs (underlined, not pills), dialog/sheet (used for account settings),
toast, breadcrumb, status marker (square + text), metric figure, ledger block, empty state
(statement + one action), error state (what failed + retry), skeleton matching layout.

### D.7 Responsive breakpoints

`<640` single column, top bar collapses to menu; `640–1024` two-column tables become stacked
rows with label/value pairs; `1024–1280` console rail collapses to icon rail; `≥1280` full
layouts. No horizontal scroll; 44px touch targets; tables scroll within their own container,
never the page.

### D.8 Accessibility rules

WCAG 2.2 AA: contrast, visible focus, keyboard-complete navigation (rail, tabs, dialogs),
focus trap + return in dialogs, `aria-current` on active nav, table semantics (`th scope`),
no colour-only status, respect `prefers-reduced-motion` for the 14 theme transitions and the
landing motion, target sizes ≥ 24px (44px for primary actions).

---

## E. Screen inventory (priority)

| P | Workspace | Screen | Exists | Notes |
| --- | --- | --- | --- | --- |
| 1 | Superadmin | Platform overview | yes | highest information density; reference screen |
| 1 | Teacher | Overview | yes | shell proof: horizontal nav, no sidebar |
| 1 | Student | Overview (`/account` today) | partial | role/route decision needed |
| 2 | All | Sign in / sign up / verify / reset | yes | first impression; unify with new identity |
| 2 | Superadmin | Users list + user detail | yes | table primitives, role editing |
| 2 | Superadmin | Roles & permissions matrix | yes | dense matrix, needs its own pattern |
| 2 | Superadmin | Invitations | yes | table + create dialog |
| 3 | Superadmin | Audit log | yes | filterable log, mono timestamps |
| 3 | Superadmin | Security blacklist | yes | list + revoke |
| 3 | Superadmin / Admin | Webhooks + logs | yes | `SecretReveal` one-time pattern must survive |
| 3 | Superadmin / Admin | API keys | yes | one-time key reveal |
| 3 | Account | Security (MFA, passkeys, sessions) | yes | shared component set |
| 3 | Account | Preferences, notifications, export, delete | yes | forms + destructive dialog |
| 4 | Teacher | Security, notifications | yes | inherits horizontal shell |
| 4 | Public | Landing, privacy, terms, threat model | yes | brand decision first |
| 5 | Teacher/Student | Classes, assessments, grading, appeals | **no** | blocked on academic domain |

---

## F. Implementation roadmap (small, reviewable phases)

- **Phase 0 — Decisions (this review).** Brand name, language, direction A/B, accent, serif
  policy, student role strategy. No code.
- **Phase 1 — Token layer, no visual change to screens.** Introduce a semantic token set
  (surface/ink/rule/accent/alert/focus) for light+dark in `globals.css`, replace the 2px
  `--radius` with a scale, add a focus-ring token, remove radius drift in `ui/*`. Feature-flag
  the old values so rollback is one commit.
- **Phase 2 — Primitives.** Button, input, label, table, pagination, tabs, dialog, toast,
  status marker, metric figure, empty/error state. Storybook-style page (dev-only route) for review.
- **Phase 3 — Shells.** New `ConsoleShell` (rail) and `WorkspaceShell` (horizontal), workspace
  resolution from active workspace, switcher + cookie. Teacher moves off `AppShell`.
- **Phase 4 — Screen migration in priority order** (superadmin overview → users → roles →
  invitations → audit → integrations → account/security → teacher → auth).
- **Phase 5 — Student workspace** once the role/route decision is made; academic screens only
  after the academic domain exists.

---

## Open decisions requiring owner approval

1. **Brand name.** The product is still "AuthSystem" in metadata, landing and email templates.
   Is there an approved academic product name (and does the centre/network name appear in the UI)?
2. **UI language.** The codebase is English; Stitch localised the teacher screen to French
   (`Vue d'ensemble`, `Contrôles continus`, `Recours`). Which is the product language — English,
   French, or bilingual/ar?
3. **Primary colour.** Keep crimson, adopt mineral green (Direction A) or brass (Direction B)?
   The brief said "do not select a primary colour yet" — this is the decision that unlocks Phase 1.
4. **Serif policy.** Stitch produced serif headlines for the teacher screen. Serifs in dashboards
   conflict with the design rules; serif on the public site only is defensible. Approve or reject.
5. **Student role.** Is a trainee a `USER` (rename `/account` → student workspace) or a new
   `STUDENT` role (schema + seeding + permission changes)?
6. **Academic scope.** Classes/assessments/grading/appeals do not exist in the data model.
   Do we design shells now and academic screens later (recommended), or is the academic domain
   being specified next?
7. **Dark direction verification.** The dark screen was not rendered. Should Phase 1 be extended
   with a dark-mode exploration run before approval?
8. **Rendering fidelity.** Do you want the Stitch screenshots exported into the repository
   (e.g. `docs/design/stitch/`) for review, given they currently live only in Stitch?
