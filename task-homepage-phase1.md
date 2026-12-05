# task-homepage-phase1 — Homepage discovery & Stitch exploration

**Status:** ✅ Done — Phase 1 discovery, Phase 1.1 visual review & naming (2026-11-03). No implementation.
**Deliverable:** `docs/architecture/homepage_redesign_phase1.md`

## Done in this phase

- Read `AGENTS.md` in full and followed its preflight/task-file rules; repo is not a git repository.
- Loaded `frontend-design`, `stitch-generate-design`, `stitch-design-taste`; applied
  `frontend-specialist` rules.
- Audited `app/page.js`, `HeroSection`, `FeatureSection`, `SmoothScroll`, `CursorWrapper`,
  `MagneticCursor`, the root layout and the frozen token file.
- Stitch: project `910378236360934066`; 3 design directions; 4 screens (A desktop + A mobile,
  B, C); 1 generation timeout retried.
- Documented content that must be removed (invented statistics, SAML/Microsoft, edge latency,
  "View Demo", company name) and the accessibility defect in the hero heading.

## Not done (by design)

No source code, component, style, theme, token, route, dependency, backend, schema, role or
permission was changed. No commit, no deployment.

## Next

Owner review of the report; Phase 2 (implementation) awaits explicit approval.

## Phase 1.1 addendum

- The four Stitch screens were retrieved (`stitch.download_file` → base64 → local decode) and
  inspected as images: A desktop (3 slices), B desktop (3), C desktop (2), A mobile (1).
- The A direction was re-evaluated for a professor/student audience; it remains the recommendation
  with the B role map and C table density, and with the fabricated compliance copy removed.
- Ten product names were proposed; **Cursus** recommended (shortlist: Cursus, Studia, Sanad).
- Nothing in the repository was renamed. No theme file changed.

## Phase 1.2 addendum

- Naming: 15 candidates in two directions, 8-criterion matrix, shortlist of five, top three (Topos,
  Nodus, Studia) with positioning, taglines, hero copy and brand description.
- Visual identity: Stitch project `5697813007060002662`, two inspected boards (TOPOS topology sheet,
  LIAISON link-states sheet).
- Availability: preliminary public search for Topos, Nodus, Arête, Studia, Cursus (findings recorded;
  no legal clearance performed).
- No rename, no source or theme change, no registration.

## Phase 2 — implementation (done)

- Homepage rebuilt: editorial hero, role map, capability index, how-it-works, security, closing band, footer.
- TOPOS mark + wordmark implemented as SVG components; no raster assets.
- Branding migrated across metadata, legal pages, auth pages, appeal page and backend display strings.
- Verified: 111/111 frontend tests, biome clean, build exit 0, backend 405 passed / 0 failed
  (process exit 1 from the skipped Redis suite), homepage inspected in Chromium (light/dark desktop,
  light mobile, mobile menu).
- Themes untouched except `app/layout.js` metadata (recorded in `theme_baseline_phase2.sha256`).

## Phase 2.1 — public signup removed (done)

- Header (desktop + mobile), hero, closing band and footer now expose a single **Sign in** to
  `/auth/login`; the login page's "Create one" link became an invitation note.
- New `__tests__/signup-removal.test.js` guard (11 tests) + inverted homepage assertions.
- Verified: 122/122 frontend tests, biome 180 files exit 0, `next build` exit 0, rendered homepage
  with 0 signup links, light/dark computed styles checked, theme hashes unchanged.
- Backend, schema, auth logic and themes untouched. Registration is unlinked, **not** blocked.
- Future requirement documented in `docs/architecture/future_teacher_managed_student_accounts.md`.

