# task-ui-phase1 — Independent workspace layouts

**Status:** ✅ Done (2026-11-03)
**Reference:** `docs/architecture/ui_ux_phase1_discovery_and_design.md`
**Authorised scope:** Phase 1A (layout/navigation architecture), 1B (role/route integrity), 1C (shared low-level primitives).

## Hard constraints

1. **Dark mode is frozen.** `app/globals.css`, `components/theme-provider.jsx`,
   `components/theme-toggle.jsx`, `app/layout.js` and `components/layout/Navbar.jsx` must remain
   byte-identical (SHA-256 baseline in `docs/architecture/ui_ux_phase1_baseline.sha256`).
2. No new palette, no rebrand, no serif, no language change.
3. No Prisma/schema/migration/role/permission/API/auth changes.
4. No dependency changes, no commits, no deployment.

## Target architecture

| Workspace | Route prefix | Shell | Navigation |
| --- | --- | --- | --- |
| Superadmin console | `/superadmin/**` | `components/layout/AppShell.jsx` (console shell: header + rail) | grouped rail |
| Admin panel | `/admin/**` | same console shell, admin nav | grouped rail |
| Teacher | `/teacher/**` | **new** `WorkspaceShell` | horizontal bar, no sidebar |
| Student (today: USER trainee) | `/account/**` | **new** `WorkspaceShell` | horizontal bar, no sidebar |

`/admin` and `/superadmin` intentionally keep the same console shell (unchanged visuals, incl.
dark mode); they have separate layouts, separate nav and separate capabilities. Teacher and
student never import the console shell.

## Files

| # | File | Change |
| --- | --- | --- |
| 1 | `frontend/lib/workspaces.js` | **new** — `getAvailableWorkspaces(user)`, `getWorkspaceForPath(pathname)` |
| 2 | `frontend/components/layout/WorkspaceSwitcher.jsx` | **new** — explicit switcher (rail + menu variants), links only |
| 3 | `frontend/components/layout/WorkspaceShell.jsx` | **new** — horizontal shell: top bar, inline nav, account menu, mobile panel |
| 4 | `frontend/components/layout/AppShell.jsx` | add `workspaces`/`currentWorkspace` props + switcher in the rail footer |
| 5 | `frontend/app/admin/layout.jsx` | pass available workspaces |
| 6 | `frontend/app/superadmin/layout.jsx` | remove the embedded "Teaching" nav group; pass the switcher |
| 7 | `frontend/app/teacher/layout.jsx` | use `WorkspaceShell` (no sidebar) |
| 8 | `frontend/app/account/layout.jsx` | use `WorkspaceShell` (no sidebar) |
| 9 | `frontend/__tests__/teacher-security.test.jsx` | mock the new shell instead of `AppShell` |
| 10 | `frontend/__tests__/workspaces.test.js` | **new** — workspace computation per role |
| 11 | `frontend/__tests__/layout-shells.test.jsx` | **new** — console has rail; teacher/student do not; mobile nav; switcher |
| 12 | `frontend/__tests__/theme-persistence.test.jsx` | **new** — theme cookie/localStorage/class persistence |
| 13 | `frontend/__tests__/theme-tokens.test.js` | **new** — frozen dark token guard |

## Workspace switching rules

- Available workspaces are derived from the granted roles (`lib/roles.js`), never from a route.
- The switcher only renders links; it never mutates the session, a cookie role, or permissions.
- Each route remains guarded by `requireRole` exactly as before; a link is not a grant.
- Single-workspace accounts see no switcher (no visual change for them).

## Verification

- `npx biome check` on changed files (then whole app).
- `npm test` (frontend), plus the new files individually.
- `npm run build`.
- Re-hash the frozen files and compare with the baseline.

## Rollback

Revert the four layout files and delete the three new components; tests are additive.

## Verification results

| Gate | Command | Result |
| --- | --- | --- |
| New + updated frontend tests | `vitest run __tests__/workspaces / layout-shells / theme-persistence / theme-tokens / teacher-security` | 38/38 pass |
| Full frontend suite | `vitest run` | **11 files, 102 tests, 0 failed, exit 0** |
| Biome | `biome check .` | 171 files, exit 0 |
| Production build | `next build` | exit 0 (all layouts compiled) |
| Frozen-file hashes | SHA-256 vs `ui_ux_phase1_baseline.sha256` | identical for globals.css, theme-provider, theme-toggle, app/layout, Navbar |

**Limitation:** no browser/screenshot comparison was run (no dev server + authenticated session in
this phase). Dark-mode preservation is evidenced by byte-identical theme files, an unchanged
console shell for single-workspace accounts, and the token regression test — not by visual diff.
