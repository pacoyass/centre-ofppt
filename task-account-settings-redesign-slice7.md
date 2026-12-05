# Task brief — UI redesign, Slice 7: account settings and privacy surfaces

Status: **Done (2026-12-03).** Scope agreed 2026-12-03. Slices 1–6 are closed. **This
is slice 7 and the application as a whole is still NOT redesigned.**

**Correction to this brief's own plan.** The verification plan below originally said
the bell would be "checked where it renders publicly". That was wrong, and I checked
rather than assumed: `NotificationBell` is rendered **only** by `ConsoleShell` and
`WorkspaceShell` (grep: 2 call sites, both shells), and every route using either
shell is gated. So **no surface in this slice is browser-renderable**, and the
browser pass was limited to confirming the gates and checking the public site for
regression. That is a weaker position than slice 6, where the pages were public, and
the record says so.

## Scope — bounded by what the code actually contains

| Surface | Route | Files |
| --- | --- | --- |
| Security | `/account/security` | `app/account/security/page.jsx` → shared `SecurityDashboardClient` |
| Notifications | `/account/notifications` | `app/account/notifications/page.jsx` → shared `NotificationsPage` |
| Notification bell | shared across consoles | `components/notifications/NotificationBell.jsx` |
| Email preferences | `/account/preferences` | `page.jsx`, `components/account/EmailPreferencesForm.jsx` |
| Data export | `/account/export` | `page.jsx`, `DataExportClient.jsx` |
| Account deletion | `/account/delete` | `page.jsx`, `components/account/DeleteAccountClient.jsx` |

**Already done, verified rather than re-done:** `/account/security` and
`/account/notifications` are thin wrappers (32 and 8 lines) whose entire UI is
`SecurityDashboardClient` and `NotificationsPage` — both rewritten in **slice 4**,
and `NotificationItem` with them. Their wrappers are gates plus metadata, so there
is nothing left to restyle inside the route. The bell's *dropdown rows* use that
same slice-4 `NotificationItem`; only the bell's own chrome is left.

**Out of scope:** `/account` (profile), `/account/appeals/**`,
`/account/assessments/**`, `/account/results/**`, the teacher/admin/superadmin
consoles, `/auth/**` (slice 6), and the public site. No backend, schema, migration,
auth-middleware, `proxy.js` or allow-list change. No preview route. No new
capability.

## Defects found while inspecting (before any edit)

1. **The preference labels are not wired to their controls.**
   `EmailPreferencesForm` renders `<Label htmlFor={key}>` while the `Toggle` it
   pairs with renders a checkbox with **no `id` at all**. So every `htmlFor` points
   at nothing: clicking the visible label does nothing, and a screen reader
   announces the checkbox with no name. This is the one defect here that breaks a
   control rather than styling it.
2. **The toggle has no visible focus state.** The real `<input>` is `sr-only`, and
   focus styling lives on a sibling `div`, so a keyboard user tabbing through the
   page cannot see which preference they are on.
3. **The bell dropdown cannot be closed from the keyboard.** It handles
   `mousedown` outside only — no Escape, no focus return — and the trigger never
   announces `aria-expanded`, so a screen-reader user is not told a menu opened.
   (The account menu in `WorkspaceShell` gained exactly this in slice 2; the bell
   was missed.)
4. **The export can fail silently.** `DataExportClient` calls the action, and on a
   falsy result just stops the spinner — no message, no error state. The user
   clicks and nothing happens, with no way to tell a failure from a slow network.
5. **Error text on the wrong token.** `DeleteAccountClient` paints
   `text-destructive-foreground` (**white**) on `bg-destructive/10` — white on
   near-white in the light theme. Same defect fixed in slice 6.
6. **A banned glow.** `shadow-lg shadow-primary/25` on export, `shadow-lg
   shadow-destructive/25` on delete.
7. **Degraded ink.** `text-muted-foreground/30…70` across the bell, the export and
   delete pages, including the "type DELETE to confirm" label at `/40`.
8. **Unlabelled and unoutlined controls.** The password reveal on the delete form is
   an icon-only button with no accessible name; both delete inputs signal focus with
   a border-colour change only, which forced-colors does not paint.
9. `Deleting Account...`, `Exporting...`, `Saving...` — three dots instead of `…`.

## Security-sensitive surfaces — what I will and will not touch

`/account/export` and `/account/delete` are treated as security-sensitive.

**Preserved exactly, not "improved":**
- `deleteAccount` is called through `useActionState` with the `password` field; the
  `DELETE`-text gate, the disabled state, the redirect-on-success and the
  `requireRole([ROLES.USER])` gate all stay as they are.
- `fetchExportData` keeps its current call shape and payload. It is a **read that
  downloads**, not a mutation, so it is not converted to a `<form>` — that would
  change the action signature and push a large payload through `useActionState`.
- The confirmation steps are **not** weakened, and nothing is added to make them
  look stronger than they are.

**An observation recorded, not acted on:** the type-`DELETE` confirmation is
**client-side only** — the input is rendered outside the `<form>` and no
`confirmText` field is submitted, so the server action receives `password` alone.
The password is the real check. Making the text gate server-enforced would change
the action contract and is an owner decision, so it is reported rather than
silently implemented.

## Files changed

| File | Change |
| --- | --- |
| `components/account/EmailPreferencesForm.jsx` | **checkbox `id` added so the existing `htmlFor` resolves**; **`peer-focus-visible` outline on the switch**; tokens; `Saving…` |
| `components/notifications/NotificationBell.jsx` | **Escape closes + returns focus**; `aria-expanded`/`aria-haspopup`/`aria-controls`; focus rings; labelled loading region; tokens; `size-*`; dropdown shadow → rule border |
| `app/account/export/DataExportClient.jsx` | **error state for a failed export** (was silent); `aria-live` status; tokens; glow removed; `Exporting…` |
| `components/account/DeleteAccountClient.jsx` | tokens; **`aria-label` on the password reveal**; focus outlines on both inputs; `autoComplete`; error ink; glow removed; `Deleting account…` |
| `app/account/preferences/page.jsx` | `PageHeader` + `Card` |
| `app/account/export/page.jsx` | `PageHeader` + `Card` |
| `app/account/delete/page.jsx` | `PageHeader` + danger-tinted `Card` |

New tests: `__tests__/app/account-settings.test.jsx` (15).

## Guards proven non-vacuous

Both key fixes were reverted to confirm the tests catch them:

| Fix reverted | Result |
| --- | --- |
| Checkbox `id` removed (the label-association defect) | **3 failures** |
| Escape handler removed | **1 failure** |
| Both restored | **15/15** |

## Verification record

| Check | Result |
| --- | --- |
| **Full suite** (`npx vitest run`) | **1718 / 1718 passing, 99 / 99 files** — baseline 1703/98 **plus exactly the 15 new tests** in 1 new file. No existing test broken. |
| Focused slice-7 suite | **15/15** |
| Lint (`biome check .`) | **0 errors, 391 files** |
| Production build | **Compiled successfully**; all five `/account/**` routes present, none added or renamed |
| Route gating | `/account/{security,notifications,preferences,export,delete}` all answer **307** |
| Public pages, 390 / 1024 / 1440 | **0px overflow at every width** |
| Auth middleware / public allow-list | **Untouched** — `publicRoutes` still its original five entries; no preview route |

### What the browser pass proves, and what it cannot

**Nothing in this slice was rendered in a browser.** All five routes are
authenticated-only (**307**), and the bell's only two call sites are the gated
`ConsoleShell` and `WorkspaceShell`. This slice made **no global stylesheet
change**, so the public-page check is a regression guard on shared surfaces, not
evidence about these screens.

Therefore **every claim about the bell's keyboard contract, the preference label
association, the export error state and the delete form is jsdom/source evidence
only.** No authenticated browser session was obtained and none was attempted; no
preview route was created, because the brief forbids it. A 307 was never treated as
UI evidence.

### Security-sensitive surfaces — explicitly not exercised

- **No account deletion was triggered.** The confirmation gate, the password
  requirement and the disabled state are covered as *behaviour* in jsdom; no real
  credential was used and no request was sent.
- **No export was downloaded from a live session**; the download path is exercised
  with a stubbed action and a stubbed `createObjectURL`.
- **Preserved unchanged:** the `DELETE`-text gate, the password requirement,
  `requireRole([ROLES.USER])` on every page, redirect-on-success, and
  `fetchExportData`'s call shape.

### Follow-ups recorded, not acted on

- **The type-`DELETE` confirmation is client-side only.** The input sits outside the
  `<form>` and no `confirmText` is submitted, so the action receives `password`
  alone. Server-enforcing it would change the `deleteAccount` contract — an owner
  decision, not a redesign.
- `DataExportClient` calls its action from an `onClick` with manual loading state
  rather than through `useActionState`. It is a **read that downloads**, not a
  mutation, and it already layers UI → Action → DAL → DTO; converting it would push
  the whole export payload through `useActionState` and change the action signature.
  Recorded rather than changed.
- `/no-access` still has no sign-out control — **explicitly excluded by this brief**
  as an owner decision.

**Slice 7 only — the application as a whole is NOT redesigned.**