# Task brief — UI redesign, Slice 2: the student academic workspace

Status: **Done (2026-12-03).** Scope agreed 2026-12-03. Slice 1 (shared tokens +
public homepage + public header/footer) is closed; this is a separate slice and the
rest of the application is still untouched. **Slice 2 only — the application as a
whole has not been redesigned.**

## Scope — exactly this, and nothing else

| Surface | File |
| --- | --- |
| Student shell and navigation | `components/layout/WorkspaceShell.jsx`, `app/account/layout.jsx` |
| Assessment list | `app/account/assessments/page.jsx`, `StartAssessmentForm.jsx` |
| Attempt screen + runner states | `app/account/assessments/[versionId]/page.jsx`, `AttemptRunner.jsx` |
| Result | `app/account/results/[attemptId]/page.jsx` |
| Appeal + thread | `app/account/appeals/[appealId]/page.jsx`, `results/[attemptId]/AppealPanel.jsx`, `appeals/[appealId]/WithdrawAppealForm.jsx` |

**Out of scope:** every other route. Not redesigned: `/teacher/*` subpages,
`/admin/*`, `/superadmin/*`, `/auth/*`, the rest of `/account/*` (security,
notifications, preferences, export, delete), the bodies of the legal pages,
`/no-access`, `/design/primitives`. No backend, API, schema, migration or
dependency change.

## What the audit actually found — correcting the record

Slice 1's row 17 said `/account/*` was "still on the legacy semantic token layer",
which implied those screens had a **different colour language**. They do not. In
`app/globals.css` the legacy names are remapped onto the same palette:

`--background: #12100e` = `--topos-canvas` · `--primary: #b0432f` = `--topos-brand`
· `--muted-foreground: #a8a29e` = `--topos-ink-muted` · `--border: #2c2823` =
`--topos-line` · `--ring: #c4563c` = `--topos-brand-strong`.

So `bg-primary`, `text-muted-foreground` and `border-border` are the correct
colours under older names. The shared primitives are also already tokenised:
`card`, `empty-state`, `page-header`, `status-pill`, `stat-tile`, `ledger`,
`field`, `skeleton` all use `topos-*`.

**Therefore the real defects on these screens are not colour. They are:**

1. **The shell is the weakest surface in the product.** A stock padlock SVG where
   every other surface shows `ToposWordmark`; `rounded-lg` boxes; no
   `focus-visible` ring on *any* nav link, menu item or the mobile toggle, so a
   keyboard user cannot see where they are; `text-muted-foreground/50` chevron;
   `min-h-screen` (jumps on mobile Safari); a dropdown with no Escape handling and
   no focus return.
2. **The attempt runner hides its own save state.** "Saving… / Saved. / error"
   renders in a block *after every question*, so on a real exam the student never
   sees it. Nothing announces a save to a screen reader (no live region), and
   there is no indication of which questions are answered.
3. **The result buries the score.** The number the student came for is inside a
   `CardDescription` string.
4. **Raw machine enums are shown to students.** `UNDER_REVIEW`, `DRAFT`,
   `RESULT_PUBLISHED` and thread `authorSide` values are rendered verbatim.
5. **The appeal form bypasses the shared `Field` primitive**, re-implementing
   label/hint/error wiring by hand and using `text-destructive` for errors while
   the rest of the codebase uses `text-topos-danger`.
6. **A stale docstring** on the appeal page claims there is deliberately no
   withdraw button, while the same file renders `WithdrawAppealForm`. The comment
   contradicts the code it sits above.

Two further defects were found only by measuring the built pages in a browser —
neither is visible in a screenshot at 1440, and no test or linter catches them:

7. **The topbar overflowed the viewport by 44px at 1024px.** The mobile toggle
   collapsed at `md` (768px) while five nav links, the bell, the theme switch and
   the account control (180px, with a 140px-max name) then had to share the same
   row. `documentElement.scrollWidth` was 1068 against a 1024px viewport, so the
   whole page scrolled sideways and the account control sat off-screen.
8. **The topbar overflowed by 208px at 768px** — the worst case, because that is
   exactly where the rail appeared and the hamburger disappeared. The account
   control's right edge was at x=961 in a 753px content box.

Both are fixed by moving the collapse breakpoint from `md` to `lg` (the rail needs
1024px of intrinsic width) and by dropping the decorative workspace label below
`xl`. The label repeats what the page heading already says, while the user's name
in the account control is the stronger identity cue. The pinned breakpoint guard in
`shell-conformance.test.js` reads `ConsoleShell.jsx`, not `WorkspaceShell.jsx`, so
no ratified guard was touched or weakened.

## Design language — the student session

Extends slice 1 so the product reads as one thing. The student workspace is a
**record of work**, so the language is ledger-like: hairline rules instead of
boxes, mono uppercase labels for state, `tabular-nums` for every number, generous
row rhythm, and one accent per screen.

- **60 / 30 / 10.** 60% neutral surface (`topos-canvas` / `topos-surface`); 30%
  structure and text (`topos-line`, `topos-ink`, `topos-ink-muted`,
  `topos-ink-subtle`); 10% brand — the single primary action and the active nav
  marker, never both on a page at once unless one *is* the other.
- **No purple.** Unchanged; the palette is warm neutral with oxblood.
- **Semantic tokens and shared components only.** No new colour literal, no
  per-page palette.
- **Sharp geometry.** 0–2px radii via `rounded-topos-1`/`2`; the shell stays
  square, matching the public header.

## Contracts that must not change (verified against the code before editing)

- Autosave: `AUTOSAVE_DELAY_MS` debounce, per-question dirty batches, `baseRevision`,
  `revision` echo, cleared-before-await dirty set, empty value = deliberate clear.
- `conflict` stays a **success with a notice** plus a real reload, not an error.
- Submit carries every answer as a hidden field and the action **saves before
  submitting** — the flush is best-effort, the payload is structural.
- `503 GRADING_UNAVAILABLE` is shown as itself and never as a score.
- An unpublished result renders **no score at all** (`not-published`), and
  `INTERNAL` teacher notes are filtered server-side, so the UI never has to hide
  them.
- `withdraw` renders only when `actions.canWithdraw`; the thread form only while
  the status is `SUBMITTED`/`UNDER_REVIEW`.
- The redirect guards in `app/account/layout.jsx` (`requireRole([ROLES.USER])`).

## Guards this slice must satisfy

Ratified source-reading tests already cover the shell, so the redesign keeps the
exact strings they pin rather than weakening them:

- `__tests__/components/shell-conformance.test.js` → `WorkspaceShell.jsx` must keep
  `border-b border-border`, `max-w-topos-wide`, and no `shadow-*` utility in
  `components/layout/` (§D.5: shells carry rule borders, not shadows).
- `__tests__/lib/theme-tokens.test.js` → must keep `var(--topos-topbar-height)`.
- `__tests__/components/layout-shells.test.jsx` → must keep the `banner` role, no
  `<aside>`, the first `Primary` nav, `aria-current="page"` incl. nested routes,
  the `Open navigation`/`Close navigation` toggle, `#workspace-mobile-nav`, and
  the inline `ModeToggle` inside the banner.

Because `border-border` and `border-topos-line` resolve to the same value, keeping
the pinned name costs nothing visually and avoids editing a ratified guard.

## Verification record — what was actually run

| Check | Result |
| --- | --- |
| Frontend tests (`npx vitest run`) | **1507 / 1507 passing, 88 / 88 files** — identical to the pre-slice baseline |
| Lint (`biome check .`) | **0 errors, 379 files** |
| Production build | **Compiled successfully**; no `/preview-student` in the route table |
| Horizontal overflow, 768 / 1024 / 1440 | **0 px** after the breakpoint fix (was 208 / 44 / 0) |
| Keyboard focus | All **30** focusable elements expose a visible indicator |
| `prefers-reduced-motion: reduce` | Honoured — probe with `animate-spin motion-reduce:animate-none` computes `animation-name: none`; global 0.01 ms override also present |
| Temporary harness removed | Route **deleted**; `proxy.js` allow-list **reverted** and proved at runtime (`/preview-student` → **307**, same as `/account`) |

**What the browser review does and does not prove.** No real authenticated student
page was ever rendered in a browser, and this was verified rather than assumed: the
seed mints each student's password once and stores only its hash
(`backend/prisma/seed.js:371,408`), and `requireRole(user, [ROLES.USER])` excludes
SUPERADMIN and TEACHER, so the owner's admin account cannot open `/account` either.
Creating a password would be a database write, outside this slice. The review used
a temporary unlinked page that rendered the **real components** against fixture
data — production markup and CSS, synthetic content — so it proves layout, colour,
focus and motion, and proves nothing about data flow, autosave, conflict handling or
submission against the backend. None of those were exercised live.

A login redirect was never treated as evidence of a working UI.

**Not verified.** The 390px viewport was measured before the breakpoint change and
is unaffected by it — all three edited utilities (`lg:hidden`, `lg:flex`, the drawer's
`lg:hidden`) are scoped to ≥1024px. Focus rings on the pre-existing shared `Button`
and `ModeToggle` are box-shadow based, so they are suppressed under `forced-colors`;
that is pre-existing, recorded here, and deliberately not changed inside a
verification pass.
