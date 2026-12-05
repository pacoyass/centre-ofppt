# Task brief — UI redesign, Slice 9: shared UI primitives and the two orphaned routes

Status: **Done** (2026-12-04). Slices 1–8 were closed before this one. **The
application is still not complete and not production-ready**; what follows is the
scope that was actually shipped and the evidence that exists for it.

This document also **corrects the read-only audit** that preceded the slice. The
corrections come first, because two of its claims were wrong and would otherwise be
inherited by whoever reads this next.

---

## Part 1 — Corrections to the audit record

The audit was delivered as prose and carried no file, so the corrections live here
and are cross-referenced from `task.md` rows 13, 14 and 16.

### 1.1 WRONG: "zero backend tests for grading / submit / appeals"

**What the audit said:** *"Zero backend tests for the entire assessment→attempt→
grade→appeal chain… `backend/src/__tests__/` contains no file matching
attempt/grading/appeal/submit."*

**Why it was wrong:** the statement was true of `backend/src/__tests__/` and false of
the backend. The suites live in **`backend/src/modules/academics/__tests__/`**, which
`vitest.config.js` includes via `include: ['src/**/*.test.js']`. The audit enumerated
one directory and generalised to the repository.

**What actually exists — ten focused suites, 249 tests, all passing** (executed by me
on 2026-12-04, exact commands and counts in Part 3):

| Suite | Tests | Covers |
| --- | --- | --- |
| `grading.test.js` | 53 | the pure grading engine |
| `grading-service.test.js` | 35 | `GradingService` — persistence, locking, idempotency |
| `attempt-submit-routes.test.js` | 16 | `POST` submit route |
| `attempt-answers-routes.test.js` | 34 | answer save/replace route |
| `attempt-deadline.test.js` | 12 | deadline/expiry behaviour |
| `student-assessment-routes.test.js` | 18 | student-side discovery |
| `results-routes.test.js` | 19 | published results |
| `appeals-routes.test.js` | 33 | the appeal routes and their authorization |
| `appeals-workflow.test.js` | 25 | submit → decide → ledger |
| `appeals-rate-limit.test.js` | 4 | the appeal write limiter |

**What is still genuinely missing, and is not what the audit said:** these are
**focused service- and route-level suites**, not an end-to-end journey. They run
against a mocked/stubbed Prisma, so no real HTTP request reaches a running API, no
real database write is proven, and no browser journey exists. Calling them a
"complete journey" would repeat the audit's mistake in the opposite direction.

### 1.2 PARTLY WRONG: "the `closedAt` migration was never applied"

**What the audit said:** *"an authored migration is not an applied migration — I have
no database evidence"*, and it listed applied-migration as **never proven**.

**What the record already said, and the audit missed:** a prior **Codex** verification
(2026-12-03, reported by the owner; no application file edited by Codex) ran
`prisma migrate deploy` against a **temporary, empty PostgreSQL bound only to
`127.0.0.1:55432`**. All **four** migrations applied from empty, **through
`20261203011200_appeal_previous_state`**; `prisma migrate status` reported *up to
date* and a second deploy was a **no-op**. PostgreSQL catalog checks confirmed
`answer_grades."previousPoints"` = `numeric(6,2)` nullable and
`attempt_results."previousScore"` = `numeric(7,2)` nullable. A real Prisma run
through `AppealsService` then showed a two-adjustment decision writing two
`GradeHistory` rows carrying the same final total, an invalid second adjustment
rolling the first one back completely, and two concurrent decisions committing once
with a single `revision` increment and a single audit call.

**The scope of that evidence, stated rather than implied:** it was a **disposable
database**. The container was stopped and removed with no volume; the **development
database was not touched and nothing was migrated there**. It is **not evidence of
production deployment**, and it does not substitute for the end-to-end lifecycle
scenarios. The audit measurement in that run used a **spy**, so the real `AuditLog`
insert was not exercised.

So the accurate position is: **applied on disposable infrastructure, verified at the
catalog and service level, never deployed anywhere.** The audit's "no database
evidence" was too strong; "production-verified" would be too strong in the other
direction.

### 1.3 The audit's finding that did hold

The cross-cutting defect it identified was real and is what this slice fixes: every
completed slice removed reduced-opacity ink from **its own directory**, and every
guard was per-directory, so the **shared primitives they all consume** were never in
any slice — while rendering the error and loading boundary of all four roles.

---

## Part 2 — Slice 9 scope and what was done

### 2.1 Shared state primitives (the reason the gap existed)

| File | Defect found | Fix |
| --- | --- | --- |
| `components/ui/loading-state.jsx` | `muted-foreground/50` (≈2.8:1), legacy spinner tokens, `Loading...`, **no live region at all** | `text-topos-ink-muted`, `border-topos-line`/`border-t-topos-brand`, `Loading…`, `role="status"`, spinner `aria-hidden` + `motion-reduce:animate-none` |
| `components/ui/error-state.jsx` | `text-destructive` (3.27:1) on `bg-destructive/10`, `muted-foreground/60` (≈3.5:1), `bg-primary text-primary-foreground`, **no focus ring**, no alert role | `text-topos-danger` on `bg-topos-danger-soft`, `text-topos-ink-muted`, `bg-topos-brand` + outline focus ring, `role="alert"` |
| `components/ui/tabs.jsx` | trigger at `text-foreground/60`, box-shadow-only focus, `transition-all` | `text-topos-ink-muted`, `focus-visible:outline-2 outline-topos-focus`, `transition-colors` |
| `components/account/AvatarUpload.jsx` | `muted-foreground/40`, legacy `bg-muted`/`border-border`, `text-destructive`, **and the control was unreachable by keyboard** | see §2.2 |
| `components/layout/WorkspaceSwitcher.jsx` | `/50` on the toggle (≈2.8:1), `/30` on the group heading (≈1.9:1), legacy `bg-card border-border bg-secondary`, and **the collapsed rail had no accessible name** (only `title`) | full-strength tokens; `aria-label="Switch workspace"` in both states |
| `components/dashboard/PushNotificationsCard.jsx` | `/40`, `/60`, `/70`, `rounded-xl`, `rounded-3xl`, `transition-all`, no reduced-motion, **no focus ring on either button** | tokens, `rounded-topos-3/4`, `transition-colors`, `motion-reduce:animate-none`, outline rings, `Disabling…`/`Enabling…` |

### 2.2 The avatar control was broken, not merely dim

`AvatarUpload` wrapped its file input in a `<label>` and gave the input
`className="hidden"`. `hidden` is `display: none`, which **removes the element from
the tab order**; the label is not focusable; and the only visible affordance (the
camera glyph) was `opacity-0` until hover. A keyboard user could not reach the avatar
upload **at all**, and a screen-reader user was never told it existed.

It is now one real `<button>` wrapping the avatar (accessible name
`Change avatar` / `Choose a different avatar`, outline focus ring painted **on the
focused element**, camera glyph revealed on `group-focus-visible` as well as
`group-hover`), with the file input `sr-only` + `tabIndex={-1}` + `aria-hidden` so it
stays functional without duplicating the tab stop. The `bg-black/40` hover scrim is
kept as a **literal black** on purpose — it is drawn over a user-supplied photo and
must darken it in both themes.

### 2.3 The two orphaned routes

| Route | Why it was orphaned | What changed |
| --- | --- | --- |
| `/account` (student profile) | In **no slice**. Slice 2 took the academic routes, slice 7 took settings/export/delete, and this one was in neither — while being the shell's first nav entry. | raw `<h1>`, `/60` subtitle and three `border-border rounded-lg` panels → `PageHeader` + `Card`/`CardContent`; danger zone on `bg-topos-danger-soft`/`border-topos-danger` |
| `/auth/mfa-recovery-setup` | **Listed in slice 6's scope table**, but that slice's run notes record only ellipsis fixes here, and its guard asked only about ink — so it kept the full **legacy page ambience** (`fixed inset-0` + inline `rgba(255,255,255,0.025)` grid + `blur-[150px]`), `bg-primary`, `min-h-screen`, and a `group-transition-colors` class that is not a Tailwind class. | ambience removed; `min-h-dvh`; `bg-topos-canvas`; `Card`/`CardTitle` composition; brand eyebrow; one `h1` |

Both keep every guard, redirect and child form unchanged. `/account` keeps its
`USER` gate; `/auth/mfa-recovery-setup` keeps `fetchUser` → `mfaRecoveryPending` →
`redirect(config.PLATFORM_URL)` and both forms.

### 2.4 Admin control on the old vocabulary

`app/admin/users/AdminUserRoleControls.jsx` — the select and the role chips used
`bg-background`, `bg-muted`, `border-border`, `text-foreground`. Now
`bg-topos-surface-sunken`, `bg-topos-surface-sunken`, `border-topos-line`,
`text-topos-ink`, plus a focus ring on the select. The `locked` prop, the narrowed
role lists and both `<form>`s are untouched, so the permission model is unchanged.

### 2.5 The import confirmation is a real dialog

`ImportClient` rendered `<div role="dialog" aria-modal="true" aria-labelledby>` — it
*claimed* modality without the behaviour: **Escape did nothing**, focus stayed on the
trigger behind the overlay, Tab walked into the page behind it, and closing never
returned focus. Confirming this dialog creates student accounts.

It now uses the shared Radix `Dialog` (`components/ui/dialog.jsx`), which supplies the
focus trap, Escape, initial focus, focus return and `aria-modal`. Preserved exactly:

- `open={summaryOpen}` with `onOpenChange` **refusing to close while `confirmPending`**
  — the previously-disabled "Go back" button was the only thing enforcing that;
- the `<form action={confirmAction}>`, its `batchId`/`classGroupId` hidden inputs and
  the `acknowledgeSkipped` field;
- the counts, the acknowledgement gate, the disabled-until-acknowledged submit, and
  "Go back";
- `onCloseAutoFocus` pointed at the trigger button via a ref, because Radix restores
  focus to its own `Dialog.Trigger` and this dialog is opened by state — without that
  ref, close dropped focus onto `<body>`. This is Radix's own hook, not a hand-rolled
  trap.

One pre-existing source assertion had to change: `import-wizard.test.js` pinned the
literal `role="dialog"` in the source. That is an implementation detail the primitive
now supplies at runtime, so the assertion was rewritten to pin the **intent** (the
confirm form sits *inside* `<DialogContent>`) rather than the old markup.

### 2.6 The tree-wide guard

`__tests__/components/design-conformance-tree.test.js` scans **all** of `app/**` and
`components/**` (195 files: 188 `.jsx` + 7 `.js`) and bans only patterns that are defects wherever they
appear:

1. reduced-alpha ink (`muted-foreground/NN`, `topos-ink*/NN`, `text-foreground/NN`);
2. `text-destructive` / `text-destructive-foreground` (**tinted surfaces stay allowed**
   — asserted non-empty, so the rule cannot silently over-reach);
3. an inline colour literal in a `style` attribute;
4. **`fixed inset-0` *together with* `pointer-events-none`** — the decorative ambience
   signature, not `fixed inset-0` on its own. A second assertion requires that real
   modals still exist and are clean, so the rule cannot start banning dialogs.

**Deliberately not banned** (documented in the file): `bg-card`, `border-border`,
`text-foreground`, `bg-muted`, `bg-background`, `bg-primary` — these are older *names*
for the same Ink & Bone values, and banning them would be a mass rename, not a fix;
`rounded-xl`, `rounded-3xl`, `transition-all`, `blur-[…]`, `animate-in` — the audit
found examples but none is a defect inherently (a modal backdrop blur is legitimate).

**Exemptions: exactly one** — `app/design/primitives/page.jsx`, the dev-only page that
404s in production; the guard asserts that gate still holds, so the exemption cannot
rot into a lie. It currently satisfies all four rules anyway.

### 2.7 Four instances the guard surfaced outside the declared file list

Banning `text-destructive` tree-wide revealed it in four more files:
`components/classes/ClassForm.jsx` (2), `components/classes/ClassLifecycleForm.jsx`
(1), `components/students/StudentForm.jsx` (3) and `components/ui/button.jsx` (1 — the
live `destructive` variant used by blacklist, invitations, roles and admin user
controls). They were fixed to `text-topos-danger`. Excluding them by name would have
been a false exemption; a tree-wide rule that permits its own counter-examples is not
a rule.

---

## Part 3 — Verification

Every command below was **executed by me on 2026-12-04**. Nothing here is
IDE-reported.

### 3.1 Frontend

```
npx vitest run --hookTimeout 120000 --testTimeout 60000
  → Test Files  105 passed (105)
  → Tests      1790 passed (1790)
```
Baseline was **1742 tests / 101 files** → **+48 tests in +4 files**, exactly the four
new suites (21 + 8 + 11 + 8). One existing file, `import-wizard.test.js`, was
modified (one assertion, §2.5) and still passes 15/15.

```
npm run lint  → Checked 398 files in 2s. No fixes applied.   (exit 0)
npm run build → ✓ Compiled successfully in 20.3s              (exit 0)
```
No route was added, removed or renamed: `/account`, `/appeal`,
`/auth/mfa-recovery-setup` and `/privacy` all still appear in the route table.

**RED before GREEN — the tests were proven non-vacuous.** Before any implementation
the four new suites produced **37 failures**, including `expected '' to contain
'<PageHeader'`, `Unable to find role="status"`, and:
- `tree-wide … finds none` (degraded ink),
- `tree-wide … uses no text-destructive`,
- `tree-wide … finds no fixed inset-0 paired with pointer-events-none`,
- all 8 dialog tests (Escape, focus-in, focus-return, title, form, acknowledgement,
  counts, go-back).

### 3.2 Backend (for the corrected record, not for this slice's changes)

This slice changes **no backend file**, so these cannot have been affected by it. They
were run to replace the audit's false claim with measured numbers:

```
npx vitest run src/modules/academics/__tests__/{grading,grading-service,
  attempt-submit-routes,appeals-routes,appeals-workflow,appeals-rate-limit}.test.js
  → 6 files, 166 passed (166)

npx vitest run src/modules/academics/__tests__/{attempt-answers-routes,
  attempt-deadline,student-assessment-routes,results-routes}.test.js
  → 4 files, 83 passed (83)
```
**249 focused backend tests pass.** They are service/route suites against a stubbed
Prisma — **not** an end-to-end journey, and no database write was performed by me.

### 3.3 Browser — built production server (`next start -p 3100`)

| Route | Status | Evidence |
| --- | --- | --- |
| `/`, `/privacy`, `/terms`, `/threat-model`, `/appeal` | **200** | rendered |
| `/auth/{login,student,forgot-password,reset-password,verify-email}` | **200** | rendered |
| `/account` | **307** | **not** rendered — see limitations |
| `/auth/mfa-recovery-setup` | **307** | **not** rendered — see limitations |

Measured on the real built pages:
- `/auth/login` at **390 px**: `overflowPx 0`, no overflowing element, label ink
  `rgb(168,162,158)` at full opacity, `bodyBg rgb(18,16,14)`.
- `/auth/login` at **1024 px**: `overflowPx −15` (scrollbar), no offender.
- `/privacy` at 1024 px: `overflowPx −15`, 8 sections, body ink
  `rgb(168,162,158)` at `opacity 1`, **console clean** (no errors or warnings).

### 3.4 Built-CSS cross-check (a signal the tests cannot give)

The degraded-ink utilities are **absent from the compiled stylesheet**:
`text-muted-foreground/{30,40,50,60,70}`, `text-foreground/{60,80}` and
`text-topos-ink-*/\d` all compile to **0 rules** — Tailwind only emits classes that are
used, so this is independent confirmation that no component still references them. The
token replacements are present (`text-topos-ink-muted`, `text-topos-danger`,
`text-topos-ink-subtle`, `bg-topos-danger-soft`).

One honest caveat found while checking: the built CSS **does** contain
`.text-destructive` and `.text-destructive-foreground`, compiled **from the test files'
own guard strings** — Tailwind scans `__tests__`, and
`shared-state-primitives.test.jsx` names those classes in its `AA_FAILING_DANGER`
regex. No component uses them. Worth knowing before anyone treats "absent from built
CSS" as a general-purpose conformance signal.

---

## Part 4 — Limitations

1. **Neither redesigned route was rendered in a browser.** `/account` and
   `/auth/mfa-recovery-setup` are authenticated and answer 307 anonymously. Their
   evidence is **source-level assertions plus a successful build**, and that is what
   the tests are labelled as. No screenshot, no computed style, no rendered page
   exists for either.
2. **No authenticated journey existed for any role** *at the time of this slice.*
   **SUPERSEDED (2026-12-04):** a real authenticated lifecycle journey now passes for
   the **student and teacher** roles — `backend/e2e/journeys/07-assessment-lifecycle.spec.js`
   signs both in through the real login forms in separate browser contexts and drives
   discovery → autosave → submit → unpublished-score privacy → teacher publication →
   appeal → decision → final result, verified by browser plus database assertions
   (Slice 10, three consecutive passes; Slice 11 re-ran it green after the Start-navigation
   fix). **ADMIN and SUPERADMIN remain browser-unverified as of this note** — Slice 12
   is the work that adds them. The original obstacle still stands and is why this could
   not be done earlier: `ARCHITECTURE.md` §8 records that the owner's account has no
   `TEACHER`, the seed stores only password hashes, and creating an account is a database
   write. What made the journeys possible was the disposable isolated stack plus
   `scripts/assign-role.js`, not a change to production auth.
3. **The `ErrorState`/`LoadingState` fixes are test-verified only**, because both are
   only reachable through a gated route's error or loading state.
4. **Backend suites are focused, not end-to-end** (§3.2). No HTTP request, no real
   database, no migration was run by me. The disposable-database verification in
   §1.2 is a **prior Codex run reported by the owner**, not something I executed.
5. **Graphify was not used**: `graphify-out/graph.json` (12/01 19:06) is stale against
   sources edited through 12/04, so this slice read source directly.
6. **`/no-access` sign-out control and the server-side `DELETE` confirmation remain
   owner decisions** and were deliberately not implemented; the existing guards for
   them still pass.

### Recorded debt (found, deliberately not fixed)

- `transition-all` remains in 12 files, including `components/ui/button.jsx`, where it
  is arguably **required** — the `active:translate-y-px` press feedback needs a
  transform transition.
- `rounded-3xl` remains in `components/dashboard/MfaSettingsCard.jsx` and
  `components/dashboard/SecurityDashboardClient.jsx`.
- `components/ui/dialog.jsx` still uses the legacy `bg-popover`/`text-popover-foreground`
  names. These map to `#221e1a` / `#f5f5f4` — the raised surface and the ink — so
  renaming is churn, not a colour fix.
- `AvatarUpload`'s inline error line and `isPending` spinner can never appear: the
  component calls `uploadAvatar` directly in `handleSubmit` instead of dispatching the
  `useActionState` action it destructures as `_action`, so `state` stays `null` and
  `isPending` stays `false`. Fixing it means changing the mutation path to
  `useActionState` + `<form>`, which is a behaviour change and was left alone; the
  inline error was still moved to the AA ink for when it is wired.
- `app/admin/users/AdminUserAccountControls.jsx` and the four toolbar components were
  not in this slice's scope.

### Routes still incomplete

The product is not complete. Unchanged by this slice and still open: the full
authenticated journeys (§4.2), end-to-end database verification of grading/appeals
(§1.2), and the owner decisions in §4.6.