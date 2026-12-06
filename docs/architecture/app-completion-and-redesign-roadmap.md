# App Completion and Redesign Roadmap

> Status snapshot: 2026-12-01. This document consolidates the current completion gaps and proposes a product-wide UI redesign. It is a planning document, not evidence that any listed work has shipped.

## Purpose and scope

Complete the OFPPT centre application as a usable MVP for all three audiences: students, teachers, and administrators. Every MVP feature must work through its real UI, API, authorization rules, and persistent data path. A route or database model alone does not count as a completed feature.

In parallel, replace the current fragmented visual experience with one coherent, professional design system across the public site, authentication, student workspace, teacher workspace, admin console, and superadmin console. Preserve the established backend boundaries, permission model, and data contracts unless a reviewed implementation task explicitly changes them.

This document consolidates rather than replaces the live work queue in `../../task.md`, the system requirements, API contracts, business rules, database schema, and implementation roadmap. Those sources remain authoritative for detailed contracts and current task status. Update this snapshot when implementation begins or a phase closes.

## Current product map

| Area | Present in the checkout | Completion view |
| --- | --- | --- |
| Authentication and account security | Login, password recovery, email verification, MFA, passkeys, session/security screens, role-aware routing | Broad implementation and test coverage exist. Full production and role-by-role verification is still required. |
| Profiles and account provisioning | Profile reads/updates and provisioning paths exist | Backfill and newly created student provisioning still have documented live-verification gaps. |
| Classes, students, and enrollment | Teacher class, roster, student, and enrollment screens and APIs exist | Core paths are present. Verify each role, ownership boundary, empty/error state, and persistent write end-to-end. |
| Student import | Upload, preview, row resolution, confirmation, and one-time credential handoff exist | Documented as implemented; include it in regression and end-to-end release checks. |
| Assessments and questions | Assessment API and teacher draft editor exist | Important authoring and lifecycle gaps remain; see Phase 2. |
| Student assessment taking | Attempt-related backend work is present in the live task notes | API behavior has not been executed end-to-end; the student answer-taking journey is not complete. |
| Grading and appeals | Permission names/contracts are present | Not implemented. Required for the requested complete MVP. |
| Notifications, preferences, and audit | Screens, endpoints, and tests exist | Verify complete user journeys and role visibility; retain audit and privacy controls. |
| Public and legal pages | Homepage, privacy, terms, appeal, and invitation pages exist | Included in the full visual and accessibility redesign. |
| Product-wide visual system | Tokens and reusable primitives exist; multiple shells and screen-specific patterns remain | Existing visual direction has not been accepted by the owner. Redesign the whole experience, not just the homepage. |

## Definition of a complete MVP

A feature is **Done** only when all applicable criteria below are met:

- The intended role can discover and complete the task using the interface, on desktop and mobile.
- The UI uses the approved action → data-access → API flow and shows loading, empty, success, validation, permission-denied, and recoverable error states.
- Server-side authorization and ownership checks reject cross-user and cross-role access; UI hiding alone is not security.
- Data changes persist and read back correctly after a fresh request. One-time credentials are never re-readable or cached unless the approved contract explicitly says otherwise.
- Focused automated tests cover success, validation, authorization, ownership, failure, and important boundary cases. A browser-level journey verifies the user-visible outcome.
- Relevant frontend/backend lint and production builds pass. Database-backed features are tested against a disposable or approved test database; never against production data.
- A phase is not closed by syntax checks, mocked tests alone, an HTTP `401` proving route registration, or an unverified claim in documentation.

## Ordered implementation phases

### Phase 0 — Establish a reliable baseline

**Goal:** Know which flows work in the current checkout and make test results trustworthy before adding more features.

1. Refresh the feature inventory from routes, actions, DAL/DTOs, screens, schema, and tests. Rebuild the Graphify index using the repository's documented process if available; the checked-in graph report is dated 2026-11-04 and is stale against source changes through 2026-11-29.
2. Run frontend and backend suites separately, record exact pass/fail/skip counts, and classify environmental failures (for example, Redis or blocked DNS) separately from product defects. Do not mark a suite green when it was interrupted.
3. Resolve or isolate flaky/network-dependent tests so ordinary local and CI runs give deterministic results. Redis-required suites must run in their documented Redis test mode; Redis absence must not be mistaken for an application pass.
4. Run both linters and the frontend production build; verify the backend boot and health/readiness behavior with documented non-production configuration.
5. Create a role × feature × verification matrix for student, teacher, admin, and superadmin; list test account and seeded-data prerequisites without putting credentials in docs.

**Acceptance:** A dated baseline report exists; CI and local test commands have clear prerequisites; known test failures are tracked; no secret or production data is used in the report.

### Phase 1 — Close account, access, and runtime verification gaps

**Goal:** Make it possible for all intended users to enter the right workspace and safely use their accounts.

1. Verify registration/invitation or provisioning paths for teacher, admin, and student, including creation of required profile records. Complete the documented profile backfill only through an explicitly approved, idempotent data operation.
2. Verify login, logout, refresh, expired/revoked sessions, email verification, password reset, MFA enrollment/challenge/recovery, passkey enrollment/removal, and session revocation in browser journeys.
3. Verify redirects for each supported role, no-role and unknown-role behavior, direct navigation to restricted URLs, and stale session/backend-unavailable behavior.
4. Verify role assignment, permission unions, owner checks, audit entries, rate limits, CSRF behavior, and non-disclosing responses for foreign resources.
5. Resolve the open security-screen migration and production-traffic-only listener warning according to the current task record; explicitly retain owner-approved exclusions instead of presenting them as tested.

**Acceptance:** Each supported account type is provisioned with the required records; expected role journeys pass; unauthorized direct requests fail safely; open exceptions are documented with an owner and a verification condition.

### Phase 2 — Finish assessment authoring and lifecycle

**Goal:** Teachers can create, correct, publish, schedule, and close assessments reliably.

1. Complete the question editor: support `TOKEN_GROUPS` and its partial-credit rules; add an edit form backed by the existing draft-question update contract; test add/edit/delete and validation behavior.
2. Compute and persist `AcceptedAnswer.normalizedValue` at the approved lifecycle point using the question's normalization policy. Test case/whitespace/Unicode and command-specific normalization boundaries against the business rules.
3. Implement the approved early-close behavior: add `Assessment.closedAt` through an additive migration, add the close action/API, and update all availability checks. Never edit an already-applied migration; inspect migration status and obtain explicit approval before applying any migration to a shared or production database.
4. Execute draft, publish, schedule/open-window, close-now, reopen policy (if allowed by requirements), and archived/void scenarios against a disposable database and HTTP API.
5. Add teacher-facing lifecycle states, clear confirmation for publishing/closing, and recovery paths for validation or network failure.

**Acceptance:** A teacher can author every supported question type, edit a draft, publish a valid version, and control availability; immutable published-version rules and audit behavior are preserved; route/service/database tests pass.

### Phase 3 — Deliver the complete student assessment journey

**Goal:** Students can find eligible assessments, start/resume attempts, answer, submit, and understand the result state.

1. Complete the student assessment list and detail views with clear availability, due-window, closed, submitted, and unavailable states.
2. Complete the attempt API and student answer-taking UI, including attempt identity, resume behavior, answer save/submit semantics, idempotency, and safe handling of expired or revoked access.
3. Verify ownership and visibility: a student cannot read another student's attempt; a teacher can only access assessment data they own; invalid/void attempts fail without leaking records.
4. Add attempt-start limits and verify the expected threshold and audit events. Confirm the `ATTEMPT_STARTED` event is created only for a new attempt and not for resume, as specified in the task record.
5. Test concurrent starts/submissions and transaction boundaries against a disposable database.

**Acceptance:** Student assessment flow works from list to persisted submission and survives reload/resume according to the approved rules; role isolation and error states pass API and browser tests.

### Phase 4 — Implement grading and appeals

**Goal:** Complete the currently missing `grading:*` and `appeals:*` user journeys so assessment results can be reviewed and challenged.

1. Before implementation, ratify unresolved business rules in the canonical architecture docs: auto-grading versus teacher grading by question type, partial-credit calculation, when results become visible, score-change audit requirements, appeal window, appeal evidence, reviewer authority, and finality/escalation. Do not invent grading policy in code.
2. Implement answer evaluation and score persistence using the normalized answers from Phase 2. Keep grading logic deterministic, versioned against the published assessment version, and auditable.
3. Add teacher grading screens for responses that require human review, with filters, saved progress, validation, and a final publish/return action as defined by the approved policy.
4. Add student results and feedback screens with the approved release timing and privacy rules.
5. Add student appeal submission, teacher/admin review, decision history, notifications, and immutable audit records, with explicit state transitions and permission checks.
6. Add tests for exact, partial, unanswered, malformed, late, duplicate, changed-version, appealed, and rejected/accepted appeal cases.

**Acceptance:** An assessment can be completed, graded, released, appealed, and decided end-to-end; every score and appeal transition is attributable and authorized; no workflow depends on manually editing database rows.

### Phase 5 — Complete teacher, student, and administration workflows

**Goal:** Remove remaining dead ends in daily use and verify every existing feature as a connected journey.

1. Walk each teacher journey: classes → students/enrollment → import → assessments → grading → notifications → account/security.
2. Walk each student journey: invitation/access → profile → classes/enrollment visibility → assessments → results → appeals → notifications → account/security.
3. Walk admin and superadmin journeys: users, roles, invitations, academic overview, audit logs, platform notifications/reminders, security, profile/preferences, and account actions.
4. Check every list/detail/form for pagination or sensible limits, search/filter consistency, empty/loading/error states, confirmation for destructive actions, and correct accessibility labels.
5. Remove or clearly label navigation to capabilities that are not in the MVP. Verify all displayed actions reach a functioning destination and never leave placeholder or misleading controls.

**Acceptance:** The role × feature matrix has no unexplained blank cells; all MVP navigation entries have an implemented, authorized destination; each workflow passes a browser journey using seeded non-production data.

### Phase 6 — Product-wide visual redesign

**Design read:** A professional learning and administration platform for Moroccan vocational training, used by students, teachers, and administrators. The visual language should feel clear, trustworthy, contemporary, and practical. Keep motion purposeful and restrained; dense workspaces should prioritize readability and task completion.

#### Proposed color system (60/30/10)

Treat the ratio as a visual allocation guideline across each screen, not a requirement that every component mathematically match it.

| Share | Role | Proposed color | Use |
| --- | --- | --- | --- |
| 60% | Canvas and quiet surfaces | `#F4F6F8` cool mist | Main page background, broad work areas, whitespace. |
| 30% | Structure and identity | `#17324D` training navy | Navigation, headings, selected structural areas, dark text where contrast permits. |
| 10% | Action and focus | `#D28A24` workshop amber | Primary actions, active indicators, key progress and focus accents. |

Use semantic success, warning, danger, and information colors only for their meaning; they are not interchangeable decorative accents. Define dark-mode equivalents rather than simply inverting colors. Verify WCAG AA contrast for normal text, controls, focus indicators, and charts before implementation. Confirm these proposed values against any official OFPPT/centre brand guide before finalizing tokens.

#### Typography and language

- Use a highly legible sans-serif family with French/Latin and Arabic glyph coverage; select a distinct but compatible Arabic face only if the chosen Latin family lacks quality Arabic support.
- Establish a consistent scale for page title, section title, body, labels, and table data; use sentence case and avoid tiny, widely tracked all-caps labels.
- Plan French and Arabic copy as first-class UI content. Arabic mode must set `dir="rtl"` and use logical CSS properties; test mixed Arabic/French names, numbers, dates, and form controls.
- Keep iconography consistent and pair icons with text where the action is not universally understood.

#### Information architecture and layout

- Separate the public website, account/security, student workspace, teacher workspace, and administrative workspace while sharing the same foundations and brand tokens.
- Give students a task-first home: next assessment, enrollment/class context, recent results/feedback, and clear due dates.
- Give teachers a workload-first home: classes, pending grading, upcoming assessments, import status, and actionable follow-ups.
- Give admins/superadmins a calm operations console: grouped navigation, clear page hierarchy, compact but readable data tables, and role-appropriate alerts.
- Use a responsive navigation pattern: persistent navigation on desktop where it helps orientation; accessible drawer or compact navigation on mobile. Do not let admin navigation leak into student routes.
- Replace repeated generic cards with layouts that fit the information: summary bands for key status, tables for comparisons, forms grouped by task, timelines for lifecycle, and empty states that explain the next action.
- Standardize spacing, content width, table density, button hierarchy, form validation, dialogs, badges, status language, and page headers through the existing reusable primitive layer.

#### Accessibility, interaction, and responsive behavior

- Meet WCAG 2.2 AA as the target: keyboard navigation, visible focus, correct headings/landmarks, accessible names, contrast, zoom/reflow, and screen-reader status announcements.
- Respect reduced motion. Use motion to clarify state changes and navigation; avoid continuous decorative movement and animation that delays task completion.
- Support touch-sized controls, narrow screens, long names, empty/large datasets, text zoom, and both LTR/RTL layouts.
- Standardize loading/skeleton, empty, error, success, disabled, and destructive-confirmation states across all shells.

#### Redesign delivery order

1. **Audit and prototype:** capture current screens at desktop/mobile; group common tasks by role; identify duplicated shells and inconsistent patterns; agree on navigation and first-screen priorities.
2. **Foundation:** approve color/type/spacing/radius/elevation tokens, semantic colors, RTL rules, accessibility states, and component usage. Map or retire existing `Ink & Bone` / TOPOS tokens deliberately; do not leave two competing token systems.
3. **Shared shell:** rebuild header, navigation, workspace switcher, account menu, notifications, page container, and mobile navigation; verify roles and route-active states.
4. **Student journeys:** access and account, home, classes/enrollment, assessment list/take, results, appeals, notifications.
5. **Teacher journeys:** home, classes/roster, import, assessment authoring/lifecycle, grading, notifications, account/security.
6. **Admin journeys:** admin and superadmin overview, users, roles, invitations, academic overview, audit, security, preferences, notifications.
7. **Public and auth:** homepage, sign-in/recovery/verification/invitation, legal and appeal pages.
8. **Polish and accessibility:** responsive, RTL, contrast, keyboard and screen-reader passes; motion/reduced-motion review; visual regression at agreed viewports.

**Acceptance:** All roles share one coherent design language; all routes use consistent shells and components; role-specific navigation remains isolated; Arabic RTL and French LTR work; accessibility and responsive checks pass; no feature behavior or permission boundary regresses.

### Phase 7 — Release readiness and operational handoff

1. Run complete CI suites, required Redis-mode suites, linters, builds, migration validation, and browser journeys against a production-like test environment.
2. Confirm deployment configuration from `docs/deployment/DEPLOY.md` and current README: HTTPS origins, matching public URLs, secure secrets, Redis readiness, proxy trust, disabled test routes/demo seed, and backup/rollback procedures.
3. Verify migration order and rollback/recovery plan; apply migrations only through the approved release process and never reset a database.
4. Verify monitoring, alerting, audit retention, error redaction, backup restoration, and release health checks.
5. Produce release notes, known limitations, operational runbook, and owner sign-off for all business policies and explicitly deferred items.

**Acceptance:** Release gates pass on a clean deployment candidate; all required data migrations and environment settings are accounted for; restore and rollback paths are documented and rehearsed in a safe environment.

## Checkpoints

| Checkpoint | Must be true before moving on |
| --- | --- |
| After Phase 0 | Test baseline, failing-test causes, runtime prerequisites, and role matrix are explicit. |
| After Phase 1 | All supported account and authorization journeys pass end-to-end. |
| After Phase 2 | Teacher assessment authoring and lifecycle are complete and database-verified. |
| After Phase 3 | Student attempt and submission journey is complete and ownership-safe. |
| After Phase 4 | Grading and appeals business rules are approved and all journeys work. |
| After Phase 5 | All role workflows have no dead-end MVP actions. |
| After Phase 6 | Redesign passes accessibility, responsive, RTL/LTR, and role-navigation checks. |
| Before release | Phase 7 gates pass; no unresolved critical security, data-integrity, or access-control issue remains. |

## Decisions — recorded 2026-12-06

These were open product questions. They are now owner decisions, and dependent
work is scoped against them rather than assumed.

### 1. Palette vs official OFPPT brand — awaiting assets

The owner will supply the official centre/OFPPT brand assets. Until they arrive,
the shipped **Ink & Bone** palette stands unchanged; no colour work is planned
against an imagined brand. When the assets land, the work is: map the brand
colours onto the existing design tokens, re-measure contrast (the AA gate in
`__tests__/components/contrast.test.js`), and update
`brand_strategy_phase1_2.md`. **Not a release blocker** — the current palette is
internally consistent and AA-verified.

### 2. Launch languages — French, Arabic, English; French is the default

This is a substantial feature, not a configuration change, and it is recorded here
so it is neither forgotten nor half-built. Current state, measured: there is **no
i18n layer at all** — no i18n dependency, zero locale files, zero translation
calls, and `app/layout.js:77` hard-codes `lang="en"`. Every string is English and
inline.

Scoped phases, in order:

1. **Foundation — DELIVERED 2026-12-06.** `lib/i18n/` now holds the locale set
   (`fr` default, `ar`, `en`; English marked as the *source* locale so a missing
   entry falls back to authored copy rather than to a key), a nested message
   catalogue per locale, and one lookup helper (`translate`, `getTranslator`).
   `resolveLocale` narrows `fr-FR` → `fr` and maps any unusable value to the
   default; `directionOf` returns `rtl` only for Arabic. A parity test fails the
   build when the three catalogues drift, and a second test forbids blank entries.
   The root layout resolves the preference and exposes it as `data-locale`.
   **Two things were consciously deferred, with reasons:**
   - **The `[locale]` URL segment is not in this phase.** It moves all 67 routes,
     every `redirect()`/`Link href`, and the `proxy.js` matchers, and it breaks
     the route-shape assertions in the existing suites. That is a refactor of its
     own, not a foundation step, and it buys nothing until strings are translated.
     It can be added later; a cookie-based preference is enough for an
     authenticated product, and the public pages can take a prefix when SEO work
     reaches them.
   - **`<html lang>` stays `en`.** `lang` describes the language the document is
     written in, and every visible string is still English; announcing `fr` over
     English text would make a screen reader pronounce it as French. The
     preference travels in `data-locale`, and `lang`/`dir` flip in the phase that
     actually translates the strings.
2. **Shell and public pages — pilot DELIVERED 2026-12-06.**
   `/appeal` is fully translated and is the reference for the remaining pages:
   every visible string comes from the catalogue through `getTranslator`, the
   client step-form receives its labels as a prop (so the client bundle carries one
   translation layer, not two), and the document body is marked with its own
   `lang`/`dir`. That last point is the pattern the rest of this phase copies:
   because the site chrome is still English, `<html lang>` stays `en` and the
   translated block declares its own language — which is standard-conformant,
   leaves the chrome pronounced correctly, and lets Arabic render RTL without
   mirroring a still-LTR frame.
   Two details worth keeping: the subject line the student must quote is its **own
   key** so the `<strong>` emphasis stays in JSX (a catalogue holds text, never
   markup) and each language supplies its own quotation marks; and the *neutral*
   private state is asserted, per locale, to never mention suspension or "your
   account", because that wording is a security property there.
   **The auth screens are DEFERRED, deliberately and as a whole (owner decision,
   2026-12-06).** They are not half-translated. The reason is structural rather
   than a matter of effort: `VerifyEmailClient`, the login form, the reset flow and
   the student access screen render their **error and success text from server
   actions** (`res.message`), and those messages are produced on the server. A
   labels-only translation would ship a screen whose headings are French and whose
   errors are English — worse than leaving it coherent in one language. Doing it
   properly needs server-side localisation and a shared catalogue, which is the
   same problem the workspaces have, so auth is scoped together with them rather
   than patched here. Auth stays in its current language until then.

   **The preference is now settable (same day).** `readLocale()` resolved a cookie
   that nothing ever wrote, so every visitor silently received French with no way
   to choose otherwise — a preference nobody can set is not a feature. Added
   `actions/locale.js` (`setLocaleAction`, validating against `LOCALES` before
   writing, because this is a public unauthenticated action whose value becomes
   cookie input on every later request) and `components/layout/LocaleSwitcher.jsx`
   (a `useActionState` form, per the project's mutation rule). The switcher sits on
   the translated page, where a reader can see the choice take effect. **Per-account
   persistence is still not implemented** — it needs a column on the user record,
   which is a schema change and its own decision; per-session is what ships, and it
   is the lowest-precedence half, so nothing has to be undone later.

   **The public header and footer are translated (same day).** `SiteHeader` is a
   Client Component and `WebsiteLayout` cannot become an async Server Component — a
   client error boundary (`app/auth/error.jsx`) renders it — so the locale cannot
   be resolved inside the chrome. Rather than bundle the catalogue into the public
   bundle, the strings are resolved on the server (`getHeaderLabels`,
   `getFooterLabels`) and passed down as props, with `DEFAULT_HEADER_LABELS` and
   `DEFAULT_FOOTER_LABELS` keeping every existing caller's English output
   byte-identical. The navigation, legal and footer links moved out of module
   constants and into the label sets, so a translated label cannot drift from the
   route it points at; a test asserts the hrefs are identical in all three locales
   — the words change, the destinations do not. The `aria-label`s are translated
   too: a screen reader hears a navigation's name before its links, so leaving
   those English would announce the wrong language at the exact point a reader
   needs orientation.

   **The legal pages are NOT machine-translated, deliberately.** `/privacy`,
   `/terms` and `/threat-model` are binding documents — a privacy policy and terms
   of service, plus a security disclosure making specific claims. Translating them
   without a qualified reviewer would be inventing legal text and security claims
   in three languages, so they stay in English until a human translator (and, for
   the first two, someone accountable for their legal meaning) produces the
   catalogues. This is a scope boundary, not an oversight.
3. **Workspaces** — account, teacher, admin, superadmin.
4. **Arabic and RTL** — `dir="rtl"`, logical CSS properties, mirrored icons and
   spacing. Arabic is the only RTL locale and the phase most likely to expose
   layout assumptions, so it follows the catalogue rather than the foundation.
5. **Formatting** — dates, numbers, and the `Decimal` grades paths, which
   currently format for `en`.

Deliberately out of scope until phase 5 planning: translating **stored content**
(question text, class names). That is data, not UI strings, and needs its own
decision.

**Switching:** per-account persistence, overridable per session, with French as
the default for a visitor with no preference — which answers the original
"per account or per session" question as *both, in that order of precedence*.

### 3. Grading policy — ratified, plus one new rule

Most of this was already fixed in code and in `business_rules.md`, so the decision
ratifies it rather than changing it:

| Item | Decision | Where it already lived |
|---|---|---|
| Result visibility | `resultsVisibility` snapshotted per version, default **MANUAL** | BR-7.1–7.8, `schema.prisma` |
| Partial credit | **Allowed** via Mode B (`TOKEN_GROUPS`); exact-only modes stay full-credit deliberately | BR-6 `:343`, `:372` |
| Appeal window | **7 days** by default (`appealWindowDays @default(7)`), enforced as `[publishedAt, publishedAt + N]` | BR-8.3, `appeals.service.js:403-406` |
| Reviewer | **The owning teacher** — `authorize('TEACHER')` plus ownership | `appeals.routes.js:35,67,76` |
| Appeal finality | **Final — no re-appeal.** ← the one new rule | previously unenforced |

Finality means a second appeal against the same result is refused once a decision
exists (`ACCEPTED` / `REJECTED` / `CLOSED`), and `CLOSED` is terminal.

### 4. Student enrollment — teacher/admin-managed only

Already true in code, now ratified: **public self-registration does not exist**
(`POST /register` was removed in Phase 3 —
`docs/architecture/registration_removal_phase3.md`). Accounts come into existence
only through invitation acceptance (`invitation.service.js`) or teacher/admin
provisioning of an imported roster (`student.service.js` → `createAccount`), and
`UserRoleAssignment.assignedById` records who granted the role. There is no
self-enroll path and none is planned.

### 5. Staging and test accounts — procedure approved and documented

Written up in `docs/deployment/DEPLOY.md` § *Staging and test accounts*: a
separate database and a separate `APP_URL`, demo accounts created only through
`ALLOW_DEMO_SEED=true`, `ENABLE_TEST_ROUTES` left `false` outside local
development, and **no real student personal data anywhere in staging** — fixtures
are generated, never copied from production.

## Source references

- `../../task.md` — live outstanding list and completion history.
- `implementation_roadmap.md` — approved academic implementation order and contracts.
- `software_requirements.md` — product-level requirements.
- `api_contracts.md` — request/response and error contracts.
- `business_rules.md` — approved user-visible and domain behavior.
- `database_schema.md` and `../../backend/prisma/schema.prisma` — data model and migration decisions.
- `../deployment/DEPLOY.md` and `../../README.md` — deployment and runtime requirements.
- `../../ARCHITECTURE.md` and `../../CODEBASE.md` — system topology and dependency boundaries.

