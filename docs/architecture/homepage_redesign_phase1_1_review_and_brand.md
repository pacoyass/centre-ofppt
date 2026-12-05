# Homepage Redesign — Phase 1.1: Visual Review & Product Brand Naming

> **Superseded (2026-11-03):** Apple OAuth was removed in Phase 4 and Google sign-in is now restricted to
> already-linked accounts. Wherever this document refers to "Google/Apple" sign-in, read
> "Google" only; its description of first-sign-in account provisioning is no longer accurate.
> See `docs/architecture/registration_removal_phase4.md`.

**Status:** Draft for owner review — **no implementation**
**Date:** 2026-11-03
**Scope:** visual review of the four existing Stitch screens, design-direction re-evaluation for a
professor + students product, and a naming proposal.
**Constraints honoured:** no application source changed, no theme file touched, no rename, no
external registration, no deployment.

---

## A. Visual inspection evidence

### A.1 How the screens were retrieved

The Stitch download endpoint requires credentials, and `read_mcp_resource` returned
`resources/read not found` for the project files. The working path was:

1. `stitch.download_file` with the screenshot file name from each generation →
   JSON containing the PNG as base64 (the response is large, so the harness spilled it to a file).
2. Decoded the base64 locally with Python/Pillow, sliced each tall render into 3–4 vertical crops
   and downscaled to 1400 px wide.
3. Opened each crop with the image reader and inspected it visually.

**This is genuine visual inspection of the rendered pixels**, not a summary of metadata.

Exported crops (outside the repo, in the DSH workspace):
`default-workspace/stitch_screens/{A_desktop_1..3,B_desktop_1..3,C_desktop_1..2,A_mobile_1}.png`.

### A.2 What was inspected, and what was not

| Screen | Inspected | Notes |
| --- | --- | --- |
| A — Editorial (desktop, 2560×5942) | ✅ all three slices | header/hero, capability index, how-it-works + security + footer |
| B — Institutional (desktop, 2560×6424) | ✅ all three slices | hero + role map, capability grid, security block + footer |
| C — Dossier (desktop, 2560×4224) | ✅ slices 1–2 | masthead/cover, coverage table, operating sequence |
| A — Editorial (mobile, 780×6522) | ✅ slice 1 | top bar, hero, CTAs, meta line, capability heading |
| C — Dossier (desktop) | ⚠️ slice 3 not individually reviewed | footer/colophon not inspected |
| A — Editorial (mobile) | ⚠️ slices 2–4 not individually reviewed | capability rows / how-it-works / footer on mobile not inspected |

### A.3 Screen-by-screen observations

**A — Editorial Dispatch (desktop).**
Paper canvas, serif display, hairline rules. The hero is a genuine 7/5 split: a very large serif
headline on the left ("Identity infrastructure for learning institutions.") and a short paragraph,
primary/secondary CTA and a vertical rule on the right. Below it a quiet fact line
("PASETO v4 tokens · WebAuthn passkeys · OAuth with Google and Apple") and, on the far right,
"RFC 6749 / FIDO2 compliant".
The capability index is the strongest part of the whole exploration: six full-width rows with mono
index numbers, serif titles, one-sentence descriptions and right-aligned category tags — scannable,
credible, zero decoration. "How it works" reads as three numbered clauses; the security section is
a two-column serif statement plus a link index.
Weaknesses visible in the render: the hero leaves a large dead zone under the left column; the
accent barely appears (the primary button is near-black, crimson shows only in the kicker and a tiny
rule); the right column carries a paragraph that is pure invention ("Zero telemetry bloat…
verified university domains… multi-campus school districts"); and the footer advertises
"Documentation", a page that does not exist.

**A — Editorial Dispatch (mobile).** The same language collapses cleanly: logo + hamburger, kicker,
four-line serif headline, paragraph, two full-width buttons (solid then outline), then a two-line
meta block. Hierarchy survives at 390 px and the tap targets are comfortable. The meta block again
carries the unverifiable "RFC 6749 / FIDO2 compliant" claim.

**B — Institutional Campus (desktop).** Ivory canvas, deep green accent, one grotesque family. The
hero pairs a headline ("Identity and access for your institution.") with a bordered **role map**
panel: Superadmin → Console, Admin → Admin panel, Teacher → Teacher area, User → Account area, each
with a tier chip. That panel is the single most informative element produced in the whole
exploration — it explains the product's real access model at a glance.
Weaknesses: the panel is dressed with invented instrumentation ("SYS:0x04", "ACCESS MATRIX 2025.1",
"RBAC SCOPE: INSTITUTION-WIDE", "MANDATORY_MFA_ACTIVE", "Tier 0…3"), and the capability grid repeats
the same pattern ("RFC_5424_COMPLIANT", "TTL 72H", "SIGNAATURE_BOUND", "HMAC_SHA256 VERSION_4").
The page reads like a compliance datasheet; nothing on it speaks to a professor or a student.

**C — Dossier (desktop).** The most distinctive of the three: a four-cell masthead
(`AUTHSYS // SPEC-804`, "Specification sheet", "Verification & policy", a "Verify cert" button),
a left margin of standard annotations, a three-column cover, and a real three-column coverage table
(Index · Capability · What it does · Area) that is the clearest capability presentation of the four
screens. The operating sequence reads as numbered clauses with phase labels.
Weaknesses: the whole frame is fabricated authority — "REPO REF: DEPT-ED-804", "DOC_REF:
SPEC-2025 // REV 4", "SEC-ID: ED-AUTH-804", "STAMP_VALIDATION … REV_STATUS: PASS",
"UNCLASSIFIED", "Verify cert", "Download dossier" — none of which exists. It is the least
welcoming of the three for a professor or a student; it reads as a document for auditors.

### A.4 Common finding across all four screens

Every render is **structurally good and semantically untrustworthy**. The layouts hold up; the copy
does not. All four repeat the same invented claims (immutable/tamper-evident audit, domain
validation, hardware enclaves, per-tenant sharding, RFC compliance), and none of them speaks to the
actual audience: a professor managing their academic work and students completing it.

---

## B. Design comparison

| Criterion | A — Editorial | B — Institutional | C — Dossier |
| --- | --- | --- | --- |
| First impression for a professor | **Warm, credible, readable** | Formal but corporate | Impressive, cold |
| First impression for a student | **Approachable** | Institutional distance | Unfamiliar |
| Explains the product | Strong (capability index) | **Strongest (role map)** | Strong (coverage table) |
| Distinctiveness | High | Medium | **Highest** |
| Academic credibility | **High** | High | Medium (audit-document) |
| Density / whitespace | Balanced | Dense | Dense |
| Implementation cost | **Low** | Medium (role map component) | Medium-high (tables + margins) |
| Risk of fake-authority tone | Low | Medium | **High** |

**Does A remain the recommendation? Yes — with three changes.** It is the only direction whose
voice suits *both* a professor and a student, and its capability index is the best vehicle for
honest content. But the render also shows two real problems that must be fixed, not inherited:

1. **The hero speaks to an infrastructure buyer, not a teacher.** "Identity infrastructure for
   learning institutions" is a CTO sentence. For this product the hero should address the professor
   and the student directly, in plain language, while staying strictly truthful.
2. **The accent is invisible.** The A render's primary action is near-black; crimson survives only
   as a hairline. Direction A needs an explicit accent decision (the existing brand crimson, or a
   different single accent) before implementation.

**Refinements to adopt:**

| From | Refinement |
| --- | --- |
| A | capability index rows (keep exactly), serif display, hairline rules, generous margins |
| B | the **four-row role map**, stripped of tiers/SYS codes — inserted as a section, not in the hero |
| C | the three-column capability table density and the numbered-clause rhythm for "how it works" |
| none | remove every fabricated compliance/verification element from all three directions |

---

## C. Product naming

The product is an academic workspace used by one professor and their students. The current name
"AuthSystem" is inherited from the starter and must be replaced.

### C.1 Candidates

| # | Name | Meaning / rationale | Fit for professor + students | Pronunciation & language | Drawbacks |
| --- | --- | --- | --- | --- | --- |
| 1 | **Cursus** | Latin/French for "course of study"; a word students and professors already know | Names the academic journey, not the software; neutral for both sides | KUR-sus (FR/EN identical); familiar in Moroccan higher education | Common in education; possible existing uses (unverified); slightly generic |
| 2 | **Studia** | Latin plural of *studium*, "studies" | Serious, scholarly, short | STOO-dee-ah / stu-DYA; easy in FR, EN, AR-accented speech | Reads close to "studio"; plural may confuse; some edtech uses (unverified) |
| 3 | **Praxis** | Greek "practice, application" | Speaks to applied vocational training | PRAK-sis; identical FR/EN | Widely used in consulting and edtech; implies practice rather than records |
| 4 | **Sanad** | Arabic "support, backing" | Warm, local, communicates support for the learner | sah-NAD; natural for Moroccan speakers; short in EN | Common word/name; may read as an NGO or a support service |
| 5 | **Qalam** | Arabic "pen" | Academic, distinctive, culturally grounded | kah-LAM; easy in FR/EN | Also a publishing-house name (unverified); implies writing, not access |
| 6 | **Athar** | Arabic "trace, impact" | Evokes the record a course leaves behind | AH-thar; short, pronounceable | Meaning needs explanation; weaker in French |
| 7 | **Nota** | Latin "mark, note" | Compact and academic | NOH-tah | Implies grading and marks, which the product does not yet do |
| 8 | **Folio** | A sheet/page of a record | Editorial, orderly | FOH-lee-oh | Implies a document product; frequently used in software |
| 9 | **Vellum** | Parchment | Premium, archival | VEL-um | Suggests a document tool; existing products with this name |
| 10 | **Midad** | Arabic "ink" | Poetic, distinctive, academic | mee-DAD | Obscure outside Arabic speakers; hard to spell in Latin script |

### C.2 Shortlist

1. **Cursus** — instantly understood in Morocco's French academic context, neutral between
   professor and student, no AI/Cloud/LMS cliché, no capability it cannot back.
2. **Studia** — the more distinctive option; same Latin root, less generic, still pronounceable.
3. **Sanad** — the local-rooted option; warm and human, signals support rather than surveillance.

### C.3 Recommendation: **Cursus**

It is the only candidate that a professor, a student, and an institution's administration all
understand without explanation; it describes the academic path rather than the technology; it works
in French, English and Moroccan-accented speech without transliteration; and it makes no promise the
product cannot keep. Its weakness is distinctiveness — mitigated by the visual identity (editorial
serif, paper, hairline rules) rather than by the name itself.

> Trademark, domain and social-handle availability have **not** been checked. No registration was
> performed. A clearance check is required before any public use.

### C.4 Proposed copy

**Positioning statement.**
> Cursus is the academic workspace where a professor and their students get their own accounts,
> roles, secure sign-in and a record of every sensitive action.

**Tagline (primary).**
> Teaching and learning, on the record.

Alternates: "One workspace for a professor and their students." · "Accounts, access and a record."

**Homepage hero description (2 sentences, truthful).**
> Cursus gives a professor and their students one secure place to sign in: role-based accounts,
> passkey or authenticator sign-in, and sessions you can see and revoke. Every sensitive action is
> recorded in an audit trail, and sign-in works with Google or Apple too.

(Every clause maps to an existing capability: roles, WebAuthn/TOTP, session listing and revocation,
audit log, OAuth. Nothing about classes, assessments or grades — those do not exist yet.)

---

## D. Homepage content direction

### D.1 Audience and value proposition

- **Primary:** the professor — needs to know the workspace is private, under their control, and
  accountable (who signed in, what changed, how to revoke access).
- **Secondary:** the student — needs to know it is simple and safe to sign in.
- **What the page must not do:** sell enterprise infrastructure, imply an institution endorses the
  product, or promise academic features that are not built.

### D.2 Proposed hero

- Kicker: "Academic workspace" (not "identity infrastructure").
- Headline: **"Your course. One secure workspace."** or "A secure workspace for a professor and
  their students."
- Sub: the two-sentence description above.
- Primary CTA: "Create account"; secondary: "Sign in" (real routes only).
- Meta line: "PASETO v4 tokens · WebAuthn passkeys · Google and Apple sign-in" — facts only, no
  "RFC/FIDO2 compliant" badges.

### D.3 Section order

1. Header — wordmark, Platform · Security · How it works, Sign in, Create account.
2. Hero — as above.
3. **Who signs in** (from B, de-fabricated) — Superadmin / Admin / Teacher / User and the surface
   each opens.
4. **What the platform does** (from A/C) — six hairline rows or a three-column table.
5. **How it works** — invite → sign in with passkey or second factor → review sessions and audit.
6. **Security** — PASETO v4, hashed refresh tokens, revocable sessions, recorded sensitive actions,
   with links to Security audit / Privacy / Terms.
7. Closing action — one line + Create account.
8. Footer — wordmark, one-line description, Product/Legal links, approved copyright line.

### D.4 Content that repository evidence supports

Accounts and roles (Superadmin, Admin, Teacher, User) · TOTP multi-factor and WebAuthn passkeys ·
Google and Apple sign-in · session/device visibility and revocation · audit log and activity log ·
email invitations · webhooks and API keys · PASETO v4 tokens · hashed refresh tokens · data export
and account deletion · notification preferences.

### D.5 Invented or misleading content that must be removed (seen in the renders)

| Claim seen | Where | Why it must go |
| --- | --- | --- |
| "Immutable / tamper-evident audit" | A, B, C | The audit log is a normal database table; it can be modified by an operator |
| "Institutional domain validation" | A, B, C | No domain-allow-list feature exists |
| "Hardware enclaves", "per-tenant sharded storage" | A, B | No such infrastructure |
| "RFC 6749 / FIDO2 compliant", "RFC_5424_COMPLIANT" | A, B | A compliance claim nobody verified |
| "TTL 72H", "HMAC_SHA256 VERSION_4", "PARSER: STRICT", "HASH: ARGON2ID_T3_M64" | B, C | Invented parameter values |
| "Verify cert", "Download dossier", "REPO REF", "SEC-ID", "REV_STATUS: PASS" | C | Fabricated authority and non-existent features |
| "SYS:0x04", "ACCESS MATRIX 2025.1", "MANDATORY_MFA_ACTIVE", "Tier 0–3" | B | Not product concepts; MFA is optional today |
| "Zero telemetry bloat… multi-campus school districts" | A | Invented positioning |
| "Built to replace fragmented identity services" | C | Marketing claim with no evidence |
| "Documentation" link | A | No documentation route exists |
| "© 2025/2026 AuthSystem Inc." | all | No legal entity exists in the repository |

---

## E. Open decisions requiring approval

1. **Name** — confirm **Cursus** (or choose Studia / Sanad / another candidate). No clearance has
   been performed.
2. **Positioning** — approve the professor-and-students framing (rather than "learning
   institutions") and the two-sentence hero description.
3. **Tagline** — approve "Teaching and learning, on the record." or an alternative.
4. **Direction** — approve Direction A with the B role map and C table density, as described in §B.
5. **Accent** — the A render uses near-black for primary actions and crimson only as a hairline.
   Confirm the accent to use with the existing theme tokens (the current brand crimson, or
   another single accent), without changing the theme files.
6. **Academic wording boundary** — may the page mention "course", "assessment" and "grades" as
   *intent* (with no UI behind it), or must copy stay strictly on shipped capabilities until the
   academic domain exists? This is the single biggest copy risk.
7. **Language** — English, French, or bilingual. The current UI is English; the audience is
   French-speaking; Stitch produced French labels on one attempt.
8. **Role map** — include the four-role table publicly? It is honest, but it exposes the internal
   role model.
9. **Legal footer** — what should the copyright line say, given there is no legal entity?
10. **Screenshot artefacts** — should the inspected crops be copied into `docs/design/homepage/`
    for the record, or remain outside the repository?

---

## F. Integrity statement

- **No application source code changed.** Only this document and the task-tracking files were
  written.
- **No theme file changed.** `globals.css`, `theme-provider.jsx`, `theme-toggle.jsx` and
  `app/layout.js` remain byte-identical to the recorded baseline.
- **No project identifier or package metadata changed.** `AuthSystem` still appears everywhere it
  did; no rename was performed.
- **No external registration, purchase, publication or deployment occurred.** No domain, trademark
  or handle was checked or reserved.
- Stitch was used read-only for this phase: no new screens or design systems were generated.
