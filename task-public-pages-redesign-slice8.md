# Task brief — UI redesign, Slice 8: public informational and system pages

Status: **Done** (2026-12-04). Slices 1–7 are closed. **This is slice 8, and the
application as a whole is still NOT redesigned** — the route inventory below is the
only claim this slice supports.

## Scope — decided after inspecting all six routes

| Route | Decision | Files |
| --- | --- | --- |
| `/privacy` | **redesigned** | `app/privacy/page.jsx` |
| `/terms` | **redesigned** | `app/terms/page.jsx` |
| `/threat-model` | **redesigned** | `app/threat-model/page.jsx` |
| `/appeal` | **redesigned** | `app/appeal/page.jsx` |
| `/no-access` | **no change — already done** | `app/no-access/page.jsx` |
| `/design/primitives` | **excluded, justified below** | — |
| shared | **new** | `components/public/DocumentPageShell.jsx` |

**`/no-access` needed nothing.** Slice 6 already moved it onto `PageHeader` + `Card`
with AA muted ink, and the brief repeats the standing instruction not to add a
sign-out control. Verified rather than assumed: the file imports `PageHeader` and
`Card`, has no raw `<h1>`, no degraded ink, and no button. Re-doing it would be
churn; it is now guarded instead (see *Guards*).

**`/design/primitives` is excluded, and this is a scope decision rather than an
omission.** The file is a **dev-only** route: `if (process.env.NODE_ENV ===
"production") notFound()` plus `robots: { index: false, follow: false }`. It
**renders in no production build**, it sits behind the ordinary `proxy.js` gate,
and its purpose is to *display* the primitives — its own chrome is incidental. It
is also one of the two audited places where colour literals are allowed, which is
only safe because it 404s outside development; the new conformance test pins that
gate so the assumption cannot rot silently.

### The shell is named `DocumentPageShell`, not `LegalPageShell`

The slice first created `components/legal/LegalPageShell.jsx` for `/privacy` and
`/terms`. Once `/threat-model` and `/appeal` turned out to need the same header
treatment, "legal" was the wrong name and `legal/` the wrong home: `/threat-model`
is a security disclosure and `/appeal` is a terminal notice. The component was
renamed and moved to `components/public/DocumentPageShell.jsx` (the single
occurrence of the old name was two imports) and the old file deleted. It now takes
either prose `sections` or a page-owned `children` body, plus an optional `intro`
lead and a `width` preset (`prose` / `reading`), because the four documents are
shaped differently.

## Defects found while inspecting (before any edit)

1. **A dark-mode-only "page ambience" block, duplicated three times.** `/privacy`,
   `/terms` and `/threat-model` each opened with a `fixed inset-0` overlay painting
   a grid from hardcoded `rgba(255,255,255,0.025)` — **invisible in the light theme
   and wrong by construction** — plus one or two `blur-[100–150px]` primary-tinted
   blobs. `privacy` and `terms` carried **byte-identical copies**.
2. **Legal and security body text far below AA.** Body at
   `text-muted-foreground/60`, the "Last updated" line at `/50`, and `/threat-model`
   at `/40`, `/50` and `/60` throughout — including on control descriptions.
   Reduced-opacity muted ink on the documents that state the platform's
   obligations is the worst place to spend contrast.
3. **AA-failing danger ink on `/appeal`.** `text-destructive` on `bg-destructive/10`
   (`#b4453a`, **3.27:1**) where `--topos-danger` is `#d3645a` at **4.88:1** — the
   same swap made in slices 3, 6 and 7.
4. **Arbitrary opacity for the eyebrow** — `border-primary/25 bg-primary/[0.04]` —
   instead of the token treatment the other public pages use.
5. **Radii and surfaces off-language.** `rounded-xl`, `rounded-full` blobs,
   `bg-card border-border`, `text-foreground` rather than the `topos-*` tokens and
   the 4/8/12px scale.
6. **`/threat-model` pasted colour utility strings into its data model** —
   `color: "text-muted-foreground/60"` was a *value in the content array*.
7. **`/appeal` was a `"use client"` page with no state, handler or data**, so the
   directive bought nothing and pulled the page frame into the client bundle; and
   its "centred" splash used `min-h-full`, which on a child of a flex item whose
   height is not definite resolves to `auto` — it did not fill or reliably centre
   anything.

## What was done

- **One frame for four documents.** `DocumentPageShell` renders the eyebrow, the
  single `h1`, the optional date line and lead, and then either the prose sections
  or the page's own body. `WebsiteLayout` still supplies the navbar, the single
  `<main id="main">` landmark and the footer; no page re-declares any of them.
- **The ambience is gone rather than duplicated twice more.** No `fixed inset-0`,
  no `blur-[…]`, no inline `backgroundImage`, no `rgba(`/hex literal in the four
  pages or the shell.
- **Ink at token strength.** Body `--topos-ink-muted`, supporting lines
  `--topos-ink-subtle` (4.78:1), status `--topos-success`, danger
  `--topos-danger` on `--topos-danger-soft`.
- **Shared primitives instead of hand-rolled equivalents.** The audit's summary
  cards are `StatGrid`/`StatTile` with a semantic `tone` (the raw colour string is
  gone from the data), and both card grids use `Card`/`CardContent`.
- **Accessibility.** Every control states `(implemented)` / `(not implemented)` in
  `sr-only` text, because a strikethrough is visual-only; the ✓/✗ glyphs and the
  shield are `aria-hidden`; `/appeal`'s only route out is a 44px-tall link with an
  underline and the shared focus ring.
- **`/appeal` is a Server Component again** and its notice panel is capped to the
  same 68ch measure as the paragraphs beneath it.

## One regression, introduced here and caught by a pre-existing guard

The shell's title block was first a `<header>`. HTML-AAM gives `<header>` the
`banner` role only when it is **not** nested in `article`/`aside`/`main`/`nav`/
`section`, so inside `<main>` it is a plain group in a browser — but
`dom-accessibility-api` maps **every** `<header>` to `banner` unconditionally
(`getRole.js:40`). `public-legal-pages.test.jsx` therefore saw **two navbars** and
failed on all four routes. Fixed by using a `<div>`, with the reason recorded in
the shell's own doc comment *and* pinned by a new conformance test, so nobody
"restores" the landmark without reading why.

## Content is frozen — and this was verified, not asserted

The brief is explicit: do not paraphrase or remove obligations, dates, policy
details or threat disclosures.

**How it was verified.** This workspace has **no git repository** (`git rev-parse`
fails at the project root), so a `git diff` against the previous revision was not
available. Instead the **pre-edit sources were recovered from slice 7's production
build source maps** — `.next/server/chunks/**/*.map`, indexed maps carrying
`sourcesContent` — and both generations were rendered in a temporary harness that
compared the `<main>` text of each page:

| Page | Result |
| --- | --- |
| `/privacy` | **byte-identical** |
| `/terms` | **byte-identical** |
| `/threat-model` | identical except `StatTile`'s label-before-value order and the new screen-reader status wording |
| `/appeal` | identical except the shell's "Account" eyebrow |

Those three differences are the whole delta: two presentational, one an addition
for assistive technology. The harness and its scratch copies were deleted after
the run; the durable guard is `public-document-content-freeze.test.jsx`.

**What that leaves protected, in full:** both policies' eight and nine sections
character-for-character — including "Last updated: June 9, 2026", 90-day log
retention, 30-day response, Argon2id, the 99.9% uptime claim, the 12-month
liability window and the State of California / San Francisco arbitration clause —
plus every threat-model category, score, `maxScore`, control label and STRIDE
mitigation, the 29/30 total and the single unmet control, and `/appeal`'s
"Account Suspended" wording, `"Account Appeal"` subject line, account-email
instruction and 24–48 hour window. Each page keeps exactly one `h1` and one `h2`
per section.

## Contracts that did not change

- `metadata` exports on the redesigned routes (`/appeal` never had one — see
  *Deferred*).
- `WebsiteLayout` remains the frame for all four public pages.
- **No access-control change of any kind.** The four routes stay public;
  `/no-access` keeps its "authenticated only, no role gate" contract.
- **No `proxy.js`, auth-middleware, allow-list, backend, schema or migration
  change. No preview route and no auth bypass.** `publicRoutes` still holds its
  original five entries, asserted by the new conformance test.

## Guards (24 new tests in 2 new files)

`__tests__/app/public-document-content-freeze.test.jsx` (8) — pins the text itself,
one string per assertion, by rendering: both policies' `[title, content]` pairs,
the audit's figures, STRIDE entries, all 36 control labels in order with their
per-category counts (`7,6,6,6,6,5`), the exactly-one unmet control, the closing
disclosure, and the appeal instructions. A hash was rejected because it hides what
is protected; a substring was rejected because it lets a clause be deleted around
it.

`__tests__/components/public-document-conformance.test.js` (16) — source-level, in
the style of `auth-conformance.test.js`: the shared shell and no page-owned
landmark, no fixed/blurred/inline-background ambience, no colour literal (with a
`(?<!&)` guard so `&#10003;` is not mistaken for a hex colour), no degraded ink or
`--destructive`, no legacy `bg-card`/`text-foreground`, no `<header>` in the shell,
`/appeal` ships no client directive, `/no-access` gains no sign-out control, the
route allow-list is unchanged, and the dev-only primitives page still 404s in
production.

**Non-vacuity was proven by reverting each fix and observing the failure**, then
restoring: reintroduced degraded ink + `bg-card` + `text-destructive` → 3 failures;
`"use client"` → 1; `fixed inset-0` + `blur-[100px]` in the shell → 1 (plus 5 in the
pre-existing site-frame suite); `<header>` in the shell → 1 (plus the banner
failures); an `rgba(` literal → 1; one control label changed from "Argon2id" to
"Argon2" → 1 in the content-freeze file.

## Verification (2026-12-04)

- **Frontend: 1742/1742 tests passing across 101 files** — the **1718/99 baseline
  plus exactly the 24 new tests in 2 new files**.
- **Biome lint: 0 errors across 394 files**; `npm run build` exit 0, compiled
  successfully, with `/privacy`, `/terms`, `/threat-model` and `/appeal` present
  and **no route file created, deleted or renamed** (four edited in place; one
  component added, one superseded component deleted).
- **Browser — real production build** (`next start -p 3100`, `npm run build`
  output), not a redirect and not a dev server:
  - **0px horizontal overflow on all four routes at 390 / 1024 / 1440**, measured
    as `scrollWidth − innerWidth` plus an element-level scan that flags anything
    crossing the viewport: no offender at any of the twelve measurements.
    (`−15` at 1024/1440 is `innerWidth` including the scrollbar, i.e. inside the
    viewport.)
  - **Measured inks:** body `rgb(168,162,158)`, supporting line `rgb(138,131,125)`
    (4.78:1), eyebrow `rgb(208,118,90)`, danger `rgb(211,100,90)` on
    `--topos-danger-soft`, success `rgb(92,143,114)`; the audit's strikethrough
    control renders `line-through` at `--topos-ink-subtle`.
  - **Keyboard focus** paints a 2px `--topos-focus` ring (`#c4563c`, 4.29:1 on the
    canvas) with a 2px offset, and it **survives `forced-colors: active`**, where
    the failed control also keeps its strikethrough and the ✗ glyph is painted in
    the system text colour.
  - **`prefers-reduced-motion: reduce`** collapses the 26 animated transitions
    from 0.15s to ~0.01ms and leaves 0 running animations.
  - Layout: container 768px for the prose pages and 1200px for the audit
    (`--topos-width-reading`); the stat and STRIDE grids are 1 column at 390,
    3 at 1024 and 1440; `/appeal`'s notice panel and prose both measure 513px at
    x=360.
- **`/no-access` and `/design/primitives` answer `307` anonymously and were checked
  with `curl` only.** They are reported as source/test evidence. **A redirect is
  not evidence that a page renders correctly, and no rendered evidence is claimed
  for either.** Neither route was changed by this slice.
- **CSP `frame-ancestors 'none'`** blocked an attempt to measure the four pages in
  same-origin iframes; the sweep was redone with real navigations, so every number
  above comes from a real page load.

## Limitations

- **Graphify was not used**: `graphify-out/graph.json` is stale (mtime 12/01/2026)
  against sources edited 12/03–12/04, so this slice read source directly.
- The pre-edit comparison rests on **build artefacts recovered from `.next`**, not
  on version control. It is strong evidence for the four files it covers; it is not
  a repository-wide audit. Building again overwrites those maps.
- **No authenticated page could be reviewed in a browser** in any slice, and none
  is claimed here: the slice's four routes are public, which is precisely why this
  is the best-evidenced slice since slice 6.
- Screenshots cannot be written into the workspace; they exist only as tool
  attachments, so the visual record is this document plus the measurements above.

## Deferred — owner decisions, not implemented

1. **`/appeal` has no `metadata` export**, so its tab title falls back to the
   workspace title ("TOPOS — Academic workspace") rather than naming the page.
   Every other public page names itself. Adding one means authoring new copy, so it
   is left as a decision.
2. **The `/no-access` sign-out control** — briefed twice, still not added. Now
   guarded so it cannot appear by accident.
3. **`publicRoutes` still covers only these five paths.** `/appeal` is reachable
   anonymously by design; if that is ever meant to change it is a routing decision,
   not a redesign one.
