# Task brief — UI redesign, Slice 5: the Admin and Superadmin consoles

Status: **Done (2026-12-03).** Scope agreed 2026-12-03. Slices 1–4 are closed. **This
is slice 5 and the application as a whole is still NOT redesigned.**

## What the inspection actually found — and why it narrows the slice

All 36 route/component files under `app/admin` and `app/superadmin` (4,465 lines)
were inspected against the established language before choosing scope. The result
was not what the file count suggests:

- **`/superadmin` is already largely on the language.** Its `UsersTableClient`,
  `AuditLogsClient`, `BlacklistClient`, `InvitationsManagerClient` and
  `SuperadminDashboardClient` already use the shared `Table` and `topos-*` tokens;
  a pattern audit found **zero** divergent hits in them. Touching them would be
  churn with regression risk, so they are **out of scope**.
- **`/admin` is the laggard**, and one file dominates: `AdminDashboardClient.jsx`
  carried 22 of the ~40 divergent hits across the whole tree.
- Both consoles share `ConsoleShell`, which is already metric-driven
  (`SHELL_METRICS`, `--topos-nav-width`) but still degrades text with
  `text-muted-foreground/30` and `/50`.

So the slice is: the Admin console, the two small remaining Superadmin items, and
`ConsoleShell` (which serves only these two consoles — verified: its only importers
are `app/admin/layout.jsx` and `app/superadmin/layout.jsx`).

## Scope — exactly this

| Surface | Route | Files |
| --- | --- | --- |
| Admin shell | both consoles | `components/layout/ConsoleShell.jsx` |
| Admin dashboard | `/admin` | `app/admin/AdminDashboardClient.jsx` |
| Admin users | `/admin/users` | `page.jsx`, `AdminUsersToolbar.jsx`, `AdminUserAccountControls.jsx`, `AdminUserRoleControls.jsx` |
| Admin roles | `/admin/roles` | `page.jsx` |
| Admin profile | `/admin/profile` | `page.jsx` |
| Admin preferences | `/admin/preferences` | `page.jsx` |
| Superadmin security page | `/superadmin/security` | `page.jsx` |
| Superadmin reactivation banner | `/superadmin` | `ReactivationBanner.jsx` |
| Superadmin roles | `/superadmin/roles` | `RolesManagerClient.jsx` |

**Out of scope, deliberately:** `/superadmin/{users,audit-logs,blacklist,invitations,academic}`
and `/superadmin` itself — already tokenised, zero divergent hits. `/admin/security`
and `/admin/notifications` are thin wrappers around the shared components redesigned
in slice 4. `/auth/**`, `/account/**`, `/teacher/**` and the public site.

**Out of scope by rule:** backend behaviour, Prisma schema, migrations, auth
middleware, `proxy.js`, public-route allow-lists. No preview route; no auth bypass.
No route added, removed or renamed. **No new dependency.**

## Defects found while inspecting (before any edit)

1. **A control that does not work for the role that sees it.** The *admin*
   dashboard's "Manage users" link pointed at **`/superadmin/users`**
   (`AdminDashboardClient.jsx:292`). An ADMIN-only account fails
   `requireRole(user, ["SUPERADMIN"])` on `/superadmin/**` and is redirected away,
   so the one link the panel offered for its own primary task was a dead end. It
   should be `/admin/users`, which exists. The brief explicitly forbids displaying
   controls that do not work.
2. **A banned colour.** The user-growth chart hardcoded **`#6366f1`** (Tailwind
   indigo-500) for its stroke, gradient stops and tooltip, plus
   `rgba(255,255,255,0.04)` gridlines and `rgba(255,255,255,0.25)` tick labels —
   both of which assume dark mode and are invisible or wrong in light mode. The
   project bans purple/indigo and has no colour literals outside the token layer.
3. **Text far below AA contrast.** `text-muted-foreground/20`, `/30`, `/40`, `/50`,
   `/60`, `/70` throughout the admin dashboard and the shell. `--topos-ink-muted` is
   already the muted token; reducing it to 20–30% opacity makes text effectively
   invisible, and at `/40`–`/60` it fails AA on the canvas.
4. **Content invisible until JavaScript runs.** `AdminDashboardClient` wrapped its
   stat grid, charts and recent-users table in Framer `motion.div` with
   `initial="hidden"` (`opacity: 0`), so the server-rendered HTML for those blocks
   ships at zero opacity and only becomes visible after hydration. Framer *is*
   reduced-motion-safe here (`ConsoleShell` hosts `MotionConfig
   reducedMotion="user"`), so this is a **robustness** defect, not a motion one.
5. **Hand-rolled tables and headings.** `admin/{users,roles}` and the admin
   dashboard build raw `<table>`s instead of the shared `Table` (no `th scope`, no
   numeric alignment, no own scroller), and four admin pages hand-roll an `<h1>`
   instead of `PageHeader`.
6. **Hand-rolled pills and empty states.** Role badges are bespoke
   `rounded-full` spans rather than `StatusPill`; empty states are ad-hoc rather
   than `EmptyState`; a failed read is not distinguished from an empty one.
7. **Non-deterministic date formatting.** `toLocaleString()` /
   `toLocaleDateString()` with no locale or timezone, where the rest of the app
   uses `Intl.DateTimeFormat("fr-MA", …, timeZone: "Africa/Casablanca")`.

## Design language — inherited, unchanged

60 / 30 / 10: 60% neutral surface (`topos-canvas` / `topos-surface` /
`topos-surface-sunken`), 30% structure (`topos-line`, `topos-ink`, `-muted`,
`-subtle`), 10% brand — eyebrow, link colour, one primary action; warning/danger
tones only where a value genuinely needs attention.

Primitives: `PageHeader`, `Card`, `Table`, `StatTile`/`StatGrid`, `StatusPill`,
`EmptyState`, `Button`, and `AlertPanel` (added in slice 3).

## Contracts that must not change

- `requireRole(user, ["ADMIN"])` in `app/admin/layout.jsx` and
  `requireRole(user, ["SUPERADMIN"])` in `app/superadmin/layout.jsx`.
- Every route, `href` target and nav item, including the deliberate absences
  documented in `superadmin/layout.jsx` (no Classes, Students, Teachers or
  Learning Activity items — the reason is recorded there and still holds).
- Every server-action signature `(prevState, formData)` and its `useActionState`
  wiring in `AdminUserAccountControls`, `AdminUserRoleControls`,
  `RolesManagerClient` and the invitation/blacklist controls.
- The DTO allow-lists: components render only mapped fields.
- `SHELL_METRICS` usage and the breakpoint strings pinned by
  `shell-conformance.test.js` §D.7 (`md:hidden`, `hidden md:flex`, absence of
  `w-[260px]`) and by `layout-shells.test.jsx`.

## Files changed

| File | Change |
| --- | --- |
| `app/admin/AdminDashboardClient.jsx` | rewritten presentation — see below |
| `app/admin/users/page.jsx` | `PageHeader`; shared `Table`; `AlertPanel` for forbidden/error; `StatusPill` for sign-in state; `Intl` dates |
| `app/admin/roles/page.jsx` | `PageHeader`; shared `Table`; `AlertPanel`; `StatusPill` for built-in/custom |
| `app/admin/profile/page.jsx` | `PageHeader`; `Card` surfaces; danger-tinted destructive panel |
| `app/admin/preferences/page.jsx` | `PageHeader`; `Card` surface |
| `app/admin/users/AdminUserRoleControls.jsx` | AA danger token, focus ring, `…` not `...` |
| `components/layout/ConsoleShell.jsx` | **added the missing `aria-label` on the drawer close control**; `/30` and `/50` inks raised to tokens; focus rings on four icon controls |
| `app/globals.css` | new `.topos-chart` block colouring Recharts from tokens |
| `app/superadmin/roles/RolesManagerClient.jsx` | `text-[10px]` → `text-[11px]` (3 labels) |
| `app/superadmin/ReactivationBanner.jsx` | `rounded-xl` → `rounded-topos-2`, wraps instead of clipping |

New tests: `__tests__/app/admin-dashboard.test.jsx` (8),
`__tests__/components/admin-screen-conformance.test.js` (45).

## The dashboard rewrite

Removed: the hardcoded **`#6366f1`** indigo on the chart's stroke, gradient stops
and tooltip, plus `rgba(255,255,255,0.04)` gridlines and `rgba(255,255,255,0.25)`
tick labels — the last two are invisible in light mode. Every `text-muted-foreground`
opacity step (`/20` … `/70`). The bespoke `rounded-full` role badge, the ad-hoc
empty state, the raw `<table>`, `max-w-[1400px]`, and the Framer `motion.div`
wrappers. Dates now use `Intl.DateTimeFormat("fr-MA", …, Africa/Casablanca)`.

Added: `PageHeader`, a six-column `StatGrid` (the primitive's own comment says a
console overview reads best as one band of six), `Card` sections, the shared
`Table`, `StatusPill` for role and MFA, `EmptyState`, and `AlertPanel` for the
failed read — which previously showed a bare "Unable to load dashboard stats."
that read as "there is nothing here".

**Why the chart needed a CSS block rather than props.** Recharts writes `stroke`,
`fill` and `stop-color` as SVG **attributes**, and a presentation attribute cannot
take a `var()` value. It was therefore the one place in the tree carrying colour
literals. `.topos-chart` in `app/globals.css` colours the rendered SVG from the
token layer instead, keyed on Recharts' stable structural class names. The chart is
quiet by design: the single series is brand ink, every axis stays on muted ink, so
the 10% accent is still spent on actions.

**A judgement I made explicitly.** Framer *was* reduced-motion-safe here —
`ConsoleShell` hosts `MotionConfig reducedMotion="user"`, so the entrance
animations were not a motion defect. They were removed because `initial="hidden"`
renders `opacity: 0` into the server HTML, so the stat grid, charts and table were
invisible until hydration.

## Verification record

| Check | Result |
| --- | --- |
| **Full suite** (`npx vitest run`) | **1608 / 1608 passing, 96 / 96 files** — baseline 1555/94 **plus exactly the 53 new tests** in 2 new files (8 + 45) |
| Focused suites (shell, conformance, screens) | 248 / 248 across 9 files, including both pinned gates |
| Lint (`biome check .`) | **0 errors, 388 files** |
| Production build | **Compiled successfully**; all 7 `/admin` and 11 `/superadmin` routes present, none added/removed/renamed |
| `.topos-chart` in the built CSS | **present** (with `.recharts-area-curve`, `.recharts-cartesian-axis-tick-value`) |
| Browser, 1440 / 1024 / 390 (public pages) | **0px overflow at every width** |
| Forced-colors (real Chrome) | Focused control keeps an outline **repainted to a system colour** (`rgb(26,235,255)`) |
| `prefers-reduced-motion: reduce` | Honoured — a spin probe computes `animation-name: none` |
| Auth middleware / public allow-list | **Untouched** — `publicRoutes` still its original five entries; no preview route |
| Guard proven non-vacuous | Reintroducing `#6366f1` into the chart made the new conformance guard **fail** (1 failed); restoring it passed 45/45 |

### What the browser verification does and does not prove

**No Admin or Superadmin page was rendered in a browser.** Every `/admin/**` and
`/superadmin/**` route answered **307** to an unauthenticated request — the gates
are intact — and this slice forbade preview routes, allow-list edits and any auth
bypass. So:

- **Verified in a real browser:** the public pages at three widths, forced-colors
  focus repainting and reduced motion. That check is meaningful rather than
  ceremonial because this slice edited the **global stylesheet**, and it proves the
  `.topos-chart` addition regressed nothing global.
- **NOT verified in a browser:** the Admin and Superadmin screens themselves. Their
  layout, spacing and the chart's rendering rest on the test suite — including the
  45 new source-conformance assertions and the 8 behavioural dashboard tests — and
  on static reasoning. **The chart in particular was never seen rendered**: its
  colours depend on Recharts' generated class names, which are asserted only
  indirectly (the rules are proven to ship; the match is not proven in a paint).
- A 307 was never treated as evidence that a UI works.

### Remaining routes, and what is still not redesigned

`/superadmin/{users,audit-logs,blacklist,invitations,academic}` and `/superadmin`
were inspected and found **already on the language** — shared `Table`, `topos-*`
tokens, `PageHeader`, zero divergent hits — so they were deliberately left alone
rather than churned. `/admin/security` and `/admin/notifications` are thin wrappers
around the components redesigned in slice 4.

Still not redesigned by any slice: `/auth/**`, `/no-access`, `/design/primitives`,
`/account/export`, `/account/delete`, and the `NotificationBell` dropdown chrome
(recorded as a follow-up in slice 4). **The application as a whole has not been
redesigned**, and this slice's browser evidence does not extend to the two consoles
it targeted.
