# Task brief — UI redesign, Slice 3: the teacher academic workspace

Status: **Done (2026-12-03).** Scope agreed 2026-12-03. Slice 1 (shared tokens +
public homepage + shared public header/footer) and slice 2 (the student academic
workspace) are both closed. **This is slice 3 of several and the application has
NOT been redesigned.** `/teacher` (the dashboard) was the visual reference for
slices 1–2 and is deliberately **left untouched** here.

## Scope — exactly this, and nothing else

The teacher **academic** workspace: the class and assessment surfaces, including
their authoring and results-entry routes because those are part of the same
route families.

| Surface | Route | Files |
| --- | --- | --- |
| Classes index | `/teacher/classes` | `page.jsx`, `ClassesToolbar.jsx` |
| Create class | `/teacher/classes/new` | `page.jsx` |
| Class detail | `/teacher/classes/[classId]` | `page.jsx`, `EnrollStudentForm.jsx`, `EnrollmentStatusForm.jsx` |
| Edit class | `/teacher/classes/[classId]/edit` | `page.jsx` |
| Import students | `/teacher/classes/[classId]/import` | `page.jsx`, `ImportClient.jsx`, `ImportRowsTable.jsx` |
| Assessments index | `/teacher/assessments` | `page.jsx`, `AssessmentsToolbar.jsx`, `AssessmentActions.jsx` |
| Create assessment | `/teacher/assessments/new` | `page.jsx`, `AssessmentForm.jsx` |
| Assessment detail + authoring | `/teacher/assessments/[assessmentId]` | `page.jsx`, `QuestionEditor.jsx`, `QuestionForm.jsx`, `QuestionDelete.jsx` |
| Submissions + publish | `/teacher/assessments/[assessmentId]/submissions` | `page.jsx`, `PublishResultsForm.jsx` |
| One submission | `…/submissions/[attemptId]` | `page.jsx` |

**Out of scope — deliberately not touched:**

- `/teacher` (dashboard) — the reference. Unchanged.
- **`/teacher/appeals`** — its own slice, per the slice-3 instruction. It is not
  inseparable from this route group: appeals are a separate route family with a
  separate permission (`appeals:read`), and nothing in the class/assessment pages
  imports `app/teacher/appeals/**`. Left for slice 4.
- `/teacher/students`, `/teacher/security`, `/teacher/notifications`.
- `app/admin/**`, `app/superadmin/**`, `app/auth/**`, `/account/**`, the bodies of
  the legal pages, `/no-access`, `/design/primitives`.
- `app/teacher/{loading,error}.jsx` and `app/teacher/layout.jsx` — shared states and
  the shell, already redesigned in slice 2 and covered by pinned guards.

**No backend, API, schema, migration or dependency change.** No new package.

## The reference language, read from `/teacher/page.jsx`

The dashboard establishes the vocabulary this slice extends rather than replaces:

- `PageHeader` (eyebrow + title + description + an actions slot) for every page top.
- `StatGrid` / `StatTile` for countable facts, `icon` + `hint` included.
- `Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardContent` for ruled
  surfaces; `Table` + `TableEmpty` for tabular data.
- `StatusPill` with an explicit, meaningful `tone` for state.
- `EmptyState` for "nothing here yet" — an invitation, never a wall of zeroes.
- `Button` variants; `asChild` + `Link` for navigation actions.

### 60 / 30 / 10, as the dashboard defines it

- **60% neutral surface** — `topos-canvas` / `topos-surface` / `topos-surface-sunken`.
- **30% structure** — `topos-line`, `topos-ink`, `topos-ink-muted`, `topos-ink-subtle`.
- **10% brand accent** — the eyebrow, the link colour, and **one** primary action.
  Warning/danger tones appear **only** when a value genuinely means "needs
  attention", never as decoration.

### What the audit of these pages actually found

These screens are *not* on a divergent palette — the same correction slice 2 made
for `/account/*` applies. `bg-primary`, `text-muted-foreground` and `border-border`
are the correct Ink & Bone colours under older names. The real defects are
structural, and three of the four turned out to be **bugs, not styling**:

1. **Raw machine enums reach the teacher.** `components/…/submissions/page.jsx`
   rendered `{item.status}` straight into a `StatusPill`, so the results table said
   `IN_PROGRESS`, `GRADED`, `VOID`. Fixed with an explicit `STATUS_LABELS` map; an
   unrecognised status keeps an em dash rather than leaking a new enum.
2. **A score of zero was displayed as "no score".** The score cell used
   `item.score ? … : "—"` and the per-version summary used
   `if (!item.published && item.score)`. `score` is `null` **or a number**
   (`data-access/results/dto.js` → `toDecimalOrNull`), so a genuine `0` fell through
   both checks: the teacher saw "—" for a student who scored nothing, and the
   summary under-counted unpublished results. Now tested with `!= null`. This is
   the same distinction `data-access/dashboard/dto.js` calls out for BR-10.6
   ("no graded attempts" versus "everyone scored zero").
3. **Error text failed WCAG AA contrast.** `--destructive` is `#b4453a` — **3.27:1
   on surface** — while `--topos-danger` is `#d3645a` at **4.88:1**. Every
   `text-destructive` error message on these pages was below AA for normal text.
   Moved to `text-topos-danger` / `border-topos-danger/40` / `bg-topos-danger-soft`.
4. **Six pages hand-rolled the same failure banner**, and they had drifted between
   `text-destructive` and `text-topos-danger`. Replaced by a shared `AlertPanel`
   (`components/ui/alert-panel.jsx`), distinct from `ErrorState`, which is a
   full-page `py-32` error boundary with a `reset()` button and is the wrong shape
   for an inline, page-level read failure.

Also fixed: both index pages and the class roster hand-rolled `<table>` markup;
they now use the shared `Table`, which supplies its own horizontal scroller
(so a wide roster scrolls inside its panel instead of scrolling the page),
explicit `th scope` (§D.8) and numeric alignment. A hand-rolled uppercase count
badge on the roster became the sanctioned `StatusPill`.

**A correction to this brief's own earlier claim.** An earlier draft of this file
said the design language uses "0–2px radii". That is wrong, and the tokens say so:
`--topos-radius-1..4` are **4 / 8 / 12 / 16px**, and the shared `Card` uses
`rounded-topos-3` (**12px**). So the real divergence was 16px surfaces
(`rounded-2xl`) sitting beside 12px shared cards — a 4px inconsistency, not a
dramatic one. It was normalised to `rounded-topos-3`, and the brief corrected
rather than left overstated.

## Contracts that must not change (verified against the code before editing)

- Every `requireRole` / permission gate and every `redirect` in the layouts and
  pages, including `requireRole(user, [ROLES.TEACHER])`.
- Every route path and every `href` target. **No route is added, removed or renamed.**
- Every server action signature `(prevState, formData)` and the `useActionState`
  wiring, including `enroll`, `setEnrollmentStatus`, assessment create/update,
  question create/update/delete, and publish.
- Autosave and any debounced behaviour in the import client.
- The academic rule that a **published** `AssessmentVersion` is never mutated, and
  that results are published through the dedicated action only.
- `403`/`404`/validation-error handling: a backend refusal is surfaced as itself,
  never swallowed and never shown as success.

## The shared focus-indicator fix

The only non-teacher change in this slice, and the one with the widest blast
radius. `context7` MCP → Tailwind docs and the CSS spec both confirm that
`box-shadow` is **not** painted in forced-colors mode, while `outline-color` **is**
repainted in a system colour.

- `components/ui/button.jsx` — was `outline-none` + `focus-visible:ring-1`. Now
  `focus-visible:outline-2 focus-visible:outline-offset-2
  focus-visible:outline-topos-focus`, keeping the existing ring (normal focus
  styling deliberately unchanged).
- `components/theme-toggle.jsx` — was `focus-visible:outline-none
  focus-visible:ring-2`. Same treatment.

Covered by a **new** focused regression test, `__tests__/components/focus-indicator.test.jsx`,
written and **proven red before the fix** (7 failures, exactly the bug's shape).

## Verification record — what was actually run

| Check | Result |
| --- | --- |
| Frontend tests (`npx vitest run`) | **1520 / 1520 passing, 90 / 90 files** — baseline 1507/88 **plus exactly the 13 new tests** in 2 new files (9 + 4). No existing test changed, skipped or broken. |
| Lint (`biome check .`) | **0 errors, 382 files** (379 baseline + 3 new source/test files) |
| Production build (`npm run build`) | **Compiled successfully**; all 17 `/teacher/**` routes present, none added/removed/renamed |
| `focus-indicator.test.jsx` | Written **first, proven red** (7 failures) before the fix, then 9/9 green |
| `teacher-submissions.test.jsx` | Written **first, proven red** (3 failures) before the fix, then 4/4 green |
| Forced-colors, real Chrome (`forced-colors: active`) | Before fix: `outline-style: none` + `box-shadow: none` → **no indicator**. After: `solid 1.6px`, **repainted to a system colour** `rgb(26,235,255)`. A/B measured on the same page. |
| `prefers-reduced-motion: reduce` | Honoured — probe with `animate-spin motion-reduce:animate-none` computes `animation-name: none` |
| Horizontal overflow, 390px (public page) | **0 px** |
| Horizontal overflow, 768px (public page) | **90 px — PRE-EXISTING, out of scope, not fixed** (see below) |
| Auth middleware / public allow-list | **Untouched.** `publicRoutes` still holds its original five entries; no preview route exists (`app/preview-student` absent). |

### What the browser verification does and does not prove

**A real teacher session is unavailable, and this was verified rather than
assumed:** `ARCHITECTURE.md` §8 records that the owner's account has not been
provisioned with `TEACHER`, the gate is `requireRole(user, [ROLES.TEACHER])`, and
`/teacher/classes` answers **307** to an unauthenticated request. Obtaining a
session would require a database write, outside this slice.

This slice **forbade** temporary public preview routes and middleware changes, so —
unlike slice 2 — **no preview route was created and `proxy.js` was never edited**.
The consequence is stated plainly rather than papered over:

- **Verified in a real browser:** the shared `Button`/`ModeToggle` focus indicator
  under forced-colors (A/B, on the built production server), reduced motion, and
  390px overflow on a genuine public page.
- **NOT verified in a browser:** the teacher pages themselves. `/teacher/classes`,
  the class detail, the assessment detail and the results review were **never
  rendered in a browser this slice**. Their layout, spacing and responsive
  behaviour rest on the **1520-test suite** (which includes the 20-test
  `/teacher/classes` behavioural suite and the 25-test class-detail suite, both
  written against roles and text so they survive a re-skin) plus static reasoning
  about the shared primitives. The forced-colors probe used the real compiled CSS
  class string on a live page, but it was **not** a render of a teacher route.
- A login redirect was never treated as evidence that the UI works.

### Pre-existing defect found while measuring — outside scope, deliberately NOT fixed

The public `SiteHeader` overflows by **90px at 768px** on every public page
(`documentElement.scrollWidth` 843 against a 753px content box). The culprits are
`div.hidden items-center gap-2 md:flex` and its `min-h-10` link. That component is
a **slice-1** surface and renders no `Button`, so this slice did not cause it; it is
the same `md`-breakpoint class of bug that was fixed in `WorkspaceShell` during
slice 2. Left unfixed and recorded here rather than folded into a slice that was
told to keep scope tight — it belongs to its own change to the public header.

### Deliberately not changed

`bg-muted`, `text-muted-foreground` and `border-border` were left as they are.
They resolve to the same Ink & Bone values as `topos-surface-sunken`,
`topos-ink-muted` and `topos-line`, so renaming them across 15 files would be churn
with real regression risk (`hover:`/`dark:` variants, `/80` opacities) and no visual
gain — the same call slice 2 recorded.

The import confirmation dialog keeps `shadow-lg`: it is a genuine modal overlay
(`fixed inset-0`), where elevation communicates hierarchy. The rule-border-not-shadow
language applies to page shells, not to a dialog floating above one.
