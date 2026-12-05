# Phase 0 — Baseline Report

> **Date:** 2026-12-01 · **Checkout:** `centre-ofppt-reseaux-1` · **Scope:** Phase 0 of
> [`app-completion-and-redesign-roadmap.md`](./app-completion-and-redesign-roadmap.md).
>
> This report records **measured** state only. No secret, token, password or production personal data
> appears here. Where something was not executed it says so instead of implying a pass.

## 1. Commands executed and their result

| # | Command | Result |
| --- | --- | --- |
| 1 | `cd backend && npm test` (memory mode, no `REDIS_URL`) | ✅ **0 failed** — 1946 passed / 21 skipped |
| 2 | `docker run --rm -d -p 6399:6379 redis:7-alpine` then `cd backend && REDIS_URL=redis://127.0.0.1:6399 npm test` | ✅ **0 failed** — 1960 passed / 7 skipped |
| 3 | `cd frontend && npm test` | ✅ **0 failed** — 1382 passed / 0 skipped |
| 4 | `cd frontend && npm run lint` | ✅ 333 files, 0 error, 0 warning |
| 5 | `cd frontend && npm run build` | ✅ compiled successfully · 53 routes |
| 6 | `cd frontend && npm run bundle:check` | ❌ **FAILED** — see § 5 |
| 7 | `cd backend && npm run lint` | ✅ 221 files, 0 error |
| 8 | `node --import ./src/instrument.js src/index.js` + `GET /health/live`, `GET /health` | ✅ both `200` |
| 9 | `graphify update .` | ✅ rebuilt — see § 6 |
| 10 | `cd backend && npm run test:e2e` | ⛔ **NOT RUN** — see § 7 |

Both test suites are `vitest run`. Counts are the reporter's own summary line, quoted verbatim.

## 2. Backend suite — exact counts

```
memory mode : Test Files  91 passed | 1 skipped (92)
              Tests       1946 passed | 21 skipped (1967)
redis mode  : Test Files  91 passed | 1 skipped (92)
              Tests       1960 passed | 7 skipped (1967)
```

Both modes report the **same 1967 registered tests**, so no file fails to load in either mode. The only
difference is how many skip: **14 tests require Redis**.

> **Note on an earlier baseline.** Before the rate-limit test mocks were completed, the memory-mode run
> reported `4 failed` files. That was a test-harness defect, not a product defect: those suites fake
> `rate-limit.middleware.js` and the fake was missing `createStore` / `attemptStartLimiter`, so the
> attempts limiter exploded at import. It is fixed and the failure is gone.

### The 7 skips in Redis mode — all conditional, none a defect

| Count | File | Guard | Why it skips here |
| --- | --- | --- | --- |
| 3 | `src/__tests__/docker-entrypoint.test.js` | `describe.skipIf(!shAvailable)` | No POSIX shell on Windows |
| 3 | `src/__tests__/a1h-role-seed.test.js` | `it.skipIf(!mayCreateAccount)` | The dev database already contains a `SUPERADMIN` assignment, so the creation guard fires (fail-closed) |
| 1 | `src/__tests__/a1h-role-seed.test.js` | `it.skipIf(!mayCreateAccount \|\| !A1H_DISPOSABLE_DB)` | Needs `A1H_DISPOSABLE_DB=1` **and** an empty-roles database |

### The 14 extra skips in memory mode

Redis-dependent suites: `redis-recovery.test.js`, `redis-recovery-app.test.js`,
`password-reset-redis-multi-instance.test.js` and the Redis branches of the rate-limit suites. They
skip cleanly when Redis is absent — **absence of Redis is neither a pass nor a product failure**.

## 3. ⚠️ The suite is not database-free

`dbUp` is `await canConnect()`. On this machine it resolved **true**, so every `describe.skipIf(!dbUp)`
block **ran against the development database**:

- `a1c-academic-permissions.test.js`
- `c10-session-bound-auth.test.js`
- `multi-role-db.test.js`

This is the documented design (fail-closed creation guards), but it means:

1. `npm test` is **not** a safe command against a database you care about.
2. A disposable database plus `A1H_DISPOSABLE_DB=1` is required to exercise the skipped creation
   tests — and that is the only way to run them without risking real rows.

**Prerequisite to record for CI:** `DATABASE_URL` pointing at a *disposable* PostgreSQL, never the dev
or production database.

## 4. Frontend suite, lint, build

```
tests  : Test Files  77 passed (77)   Tests  1382 passed (1382)
lint   : Checked 333 files. No fixes applied.
build  : ✓ Compiled successfully · 53 routes
```

## 5. ❌ Known failure — bundle budget

`npm run bundle:check` **fails** and this is not covered by lint or build, so it was previously
invisible:

```
shared floor (rootMainFiles): 248.4 KB gzip
  gsap+lenis        48.9 KB gzip · 1/53 routes
  framer-motion     43.5 KB gzip · 27/53 routes
BUNDLE BUDGET FAILED
  × shared floor grew to 254339 B gzip (budget 131817 B)
```

The shared floor is **~1.93×** its budget. This is a tracked defect, not a Phase 0 blocker, but it must
be resolved or explicitly accepted before Phase 7.

## 6. Graphify index — rebuilt

The checked-in graph was dated **2026-11-04** and the roadmap recorded it as stale.

```
before : 2752 nodes
after  : 4961 nodes · 12516 edges · 225 communities   (2026-12-01 19:06)
```

`graphify update .` (AST only, no LLM). Two warnings, both recorded rather than hidden:

- 3 `.sql` files contributed nothing — the `graphifyy[sql]` extra is not installed.
- 17 files yielded no symbols (test helpers, `prisma.config.js`) — expected for a symbol extractor.
- Community **labels are placeholders** (`Community N`); naming them needs an LLM backend
  (`graphify label`). Not run — no key configured. Graph topology is current; label text is not.

**No documented regeneration workflow exists in the repository** — no `package.json` script and no
`.md` procedure. The command above comes from the CLI's own `--help`. That gap is itself a Phase 0
finding; the next person should not have to rediscover it.

## 7. Backend boot, health and readiness

Booted with the repository's existing non-production `.env` (not modified).

| Endpoint | Result |
| --- | --- |
| `GET /health/live` | `200` → `{"status":"ok"}` |
| `GET /health` | `200` → `{"status":"ok","checks":{"database":"ok","redis":"disabled"}}` |

Boot log: 26 lines, **no warning, no error, no deprecation**. `[RBAC] Catalogue verified: 4 roles,
31 permissions`. `Server running on port 5000`. Notification worker and cleanup tasks started.

**Observed, by design, not a defect:** rate limiters logged `Using memory store … (Redis unavailable)`
at module load, then `[Redis] Ready` followed ~3 s later. `createStore()` decides **once**, at import.
With `config.redis.required === true` the app instead **fails fast**, so production is unaffected; the
late-binding window only exists in the non-production memory fallback.

## 8. Playwright journeys — EXECUTED and GREEN (Phase 1 step 1)

Six journeys exist in `backend/e2e/journeys/`. They run against a locally booted backend
(`ENABLE_TEST_ROUTES=true`, Redis on `:6399`) and the frontend dev server on `:3000`
(`playwright.config.js` sets `baseURL: http://localhost:3000` and declares **no** `webServer`).

The run **writes**: `/api/auth/test/cleanup` + `/api/auth/test/seed`, plus the fixture accounts the
journeys create. The seed is idempotent (`upsert` with `update: {}`, guarded profile/role creation)
and touches no account outside `e2e-*@test.com`.

### Result across three runs

| Run | Result | What changed |
| --- | --- | --- |
| 1 | 7 passed · **4 failed · 7 not run** (5.3 min) | first-ever browser evidence |
| 2 | 12 passed · **6 failed** (11.7 min) | journeys 1 and 4 repaired; journey 6's `beforeAll` unblocked, so its tests finally executed |
| 3 | **16 passed · 2 skipped · 0 failed** (2.4 min) | the four stale-UI assertions repaired; two tests marked honestly |

### Defects found and how each was resolved

| # | Symptom | Verdict | Resolution |
| --- | --- | --- | --- |
| 8.1 | Journey 1 waited 60 s for `input[name="name"]` at `/auth/signup` | **stale test** | The route was removed with public self-registration. The test now guards the removal instead. |
| 8.2 | Journey 4: `expected 200, received 403` on `POST /api/auth/test/oauth-login` | **stale test** | `/auth/test` is CSRF-token-exempt but still origin-checked (`index.js:150-170`); `page.request.post` sends no `Origin`. The suite now sends it. |
| 8.3 | Journey 6: `429` on `POST /api/auth/login` | **test isolation** | Twelve login attempts shared a ten-per-window per-IP budget. `authLimiter` now skips when `config.testRoutesEnabled` — unreachable in production (§ 8.3a). |
| 8.4 | `getByText('Admin Console')` on `/superadmin` | **stale test** | That string exists nowhere in the console. Now asserts the `Platform Overview` nav entry, which is real. |
| 8.5 | `SUPERADMIN` / `TEACHER` / `not available yet` on `/teacher` | **stale test** | `/teacher` renders no role badges, and that copy belongs to the public landing `RoleMap`. Now asserts the page's own `Teacher Area` identity. |
| 8.6 | `getByRole('link', { name: 'My Security' })` | **stale test** | `TEACHER_NAV` labels it `Security`. |
| 8.7 | `Active Sessions` heading expected absent after redirect | **wrong assertion** | The redirect target is `/account/security`, which legitimately renders that heading. Now asserts the teacher nav is absent. |
| 8.8 | `Teacher Area` link in the SUPERADMIN console | ⚠️ **GAP — open decision** | `app/superadmin/layout.jsx` `NAV` has no such entry, and the file's "deliberately absent" list does not mention it. Not papered over: the test is `test.fixme` and reported. |
| 8.9 | `ERR_CONNECTION_REFUSED` at `http://localhost:3100` | **missing prerequisite** | The degraded-API test needs a second frontend wired to `e2e/fixtures/degraded-api.mjs`. `test.skip` unless `E2E_DEGRADED_ORIGIN` is set. |

### 8.3a Why the limiter exemption is production-safe

`authLimiter` gained `skip: () => config.testRoutesEnabled === true`.
`config.testRoutesEnabled` is `NODE_ENV !== 'production' && ENABLE_TEST_ROUTES === true`, and
`core/config/index.js:110-111` **throws at boot** when `ENABLE_TEST_ROUTES` is set while
`NODE_ENV === 'production'`. The flag therefore cannot be true in production, and the production
limiter is behaviourally unchanged. Login throttling remains covered by the dedicated rate-limit
suites, which run with test routes disabled.

**Regression check:** the backend suite was re-run after this change and is byte-identical to the
Phase 0 baseline — `1960 passed / 7 skipped / 0 failed`, lint `0 error`.

### What the green run actually proves

Real browser evidence, for the first time in this project, of: email verification and login,
**MFA enrolment/challenge**, password reset, **OAuth login**, the SUPERADMIN console, and — for the
teacher area — the multi-role console, the `/teacher` dashboard, `/teacher/security` with counts read
back from the real API, navigation without a redirect loop, **a plain `USER` being redirected out of
`/teacher`**, and an unauthenticated visitor being sent to sign-in.

Coverage gaps remaining:

- no student journey at all (login → assessment list → attempt → result)
- no assessment authoring/publish/close journey
- no admin (non-superadmin) journey
- no grading or appeal journey (features do not exist yet)
- 2 journey-6 tests skipped by design (8.8 open decision, 8.9 missing prerequisite)

## 9. Role × feature × verification matrix

`B` = backend test coverage · `U` = frontend/jsdom test coverage · `E` = Playwright journey ·
`—` = none. **No cell in this table is backed by a browser run**, because none were executed.

| Feature | Student | Teacher | Admin | SuperAdmin | Verified by |
| --- | --- | --- | --- | --- | --- |
| Sign in / sign out / refresh | ✅ | ✅ | ✅ | ✅ | B · U · **E(01)** exists, not run |
| Email verification | ✅ | ✅ | ✅ | ✅ | B · U · **E(01)** exists, not run |
| Password reset | ✅ | ✅ | ✅ | ✅ | B · U · **E(03)** exists, not run |
| MFA enrol / challenge / recovery | ✅ | ✅ | ✅ | ✅ | B · U · **E(02)** exists, not run |
| Passkeys | ✅ | ✅ | ✅ | ✅ | B · U · — |
| OAuth (Google) | ✅ | ✅ | ✅ | ✅ | B · U · **E(04)** exists, not run |
| Invitation acceptance | — | ✅ | ✅ | ✅ | B · U · — |
| Profile read/update | ✅ | ✅ | ✅ | ✅ | B · U · — |
| Account security / sessions | ✅ | ✅ | ✅ | ✅ | B · U · — |
| Preference & notification settings | ✅ | ✅ | ✅ | ✅ | B · U · — |
| Classes CRUD | — | ✅ | — | ✅ | B · U · **E(06)** exists, not run |
| Student roster / detail | — | ✅ | — | ✅ | B · U · — |
| Single student creation + one-time credential | — | ✅ | — | ✅ | B · U · — |
| Import (upload → confirm → handoff) | — | ✅ | — | ✅ | B · U · — |
| Enrollment | — | ✅ | — | — | B · U · — |
| Assessment authoring | — | ✅ (draft only) | — | — | B · U · — |
| Assessment publish / schedule / close | — | ✅ | — | — | B · U · — |
| Question editor (`TOKEN_GROUPS`, edit form) | — | ❌ missing | — | — | — |
| `AcceptedAnswer.normalizedValue` | — | ❌ not computed | — | — | — |
| Student assessment list | ✅ partial | — | — | — | B · U · — |
| Attempt start / resume / submit | ✅ API only | — | — | — | B (never executed against a real request) |
| Answer-taking UI | ✅ ❌ missing | — | — | — | — |
| Grading | — | ❌ not implemented | ❌ | ❌ | — |
| Appeals | ✅ ❌ not implemented | ❌ | ❌ | ❌ | — |
| User administration | — | — | ✅ | ✅ | B · U · **E(05)** exists, not run |
| Role administration | — | — | ✅ | ✅ | B · U · — |
| Audit log viewer | — | — | — | ✅ | B · U · — |
| Security screen (`/superadmin/security`) | — | ✅ | ✅ | ⚠️ open | B · U · — |
| Blacklist / platform invitations | — | — | — | ✅ | B · U · — |
| Public site (home, legal, threat model) | ✅ | ✅ | ✅ | ✅ | U · — |

Blank cells are **not** claims of absence — they mean "not applicable to that role".

## 10. Phase 0 acceptance — status

| Acceptance criterion | Status |
| --- | --- |
| A dated baseline report exists | ✅ this document |
| CI and local test commands have clear prerequisites | ✅ § 2, § 3, § 7, § 8 |
| Known test failures are tracked | ✅ § 5 (bundle budget) · § 3 (DB-touching suite) · § 8.1–8.3 (three e2e defects) |
| No secret or production data used | ✅ no credential, token or personal record reproduced |

**Phase 0 is complete as a measurement, and it deliberately does not close any later phase.** The
roadmap's own rule — a phase is not closed by mocked tests alone — is why the browser results in § 8
matter more than the green counts above.

## 11. Next steps this baseline dictates

1. ~~Decide 8.8~~ — **decided and implemented** (§ 13.4): the existing workspace switcher is the path.
2. **Provide the 8.9 prerequisite** — a second frontend on `:3100` wired to
   `e2e/fixtures/degraded-api.mjs`. Verified manually (§ 13.2); needs a script before CI can rely on it.
3. ~~Disposable database~~ — **done** (§ 13.1): `1964 passed / 3 skipped`.
4. **Fix or explicitly accept the bundle budget** (§ 5).
5. **Add the missing journeys** before Phase 3 closes: student attempt, assessment lifecycle, admin.
6. **Add a Graphify rebuild entry** to the repo (script + short doc) so the index stops going stale.
7. **Keep `e2e/playwright-report/` out of lint** — `npm run lint:e2e` scans the generated HTML report
   and produces bundle noise instead of a verdict.
8. **Free `C:`** (§ 13.6) — ~0.35 GB is not enough headroom for Docker.

---

## 12. Progress log

| When (local) | Action | Outcome |
| --- | --- | --- |
| 18:51 | Backend suite, memory mode | 1946 passed / 21 skipped / **0 failed** |
| ~18:55 | Backend suite, Redis mode on `:6399` | 1960 passed / 7 skipped / **0 failed** |
| ~19:00 | Frontend tests · lint · build | 1382 passed · 0 error · compiled, 53 routes |
| ~19:02 | Frontend `bundle:check` | ❌ **FAILED** — 254 339 B vs 131 817 B budget |
| ~19:03 | Backend lint | 221 files, 0 error |
| 19:05 | Backend boot + `/health/live` + `/health` | both `200`; 0 warning in 26 log lines |
| 19:06 | `graphify update .` | 2752 → **4961 nodes**, 12 516 edges, 225 communities |
| 19:58 | `npm run test:e2e` (run 1) | 7 passed · 4 failed · 7 not run → defects 8.1–8.3 |
| ~20:30 | Fixed 8.1 (removed-route guard), 8.2 (`Origin` header), 8.3 (`authLimiter` test-mode skip) | — |
| ~20:40 | `npm run test:e2e` (run 2) | 12 passed · 6 failed — journeys 1 & 4 green, journey 6 now executes |
| ~20:50 | Classified and fixed 8.4–8.7; marked 8.8 `fixme`, 8.9 `skip` | — |
| 20:54 | `npm run test:e2e` (run 3) | **16 passed · 2 skipped · 0 failed** (2.4 min) |
| 20:56 | Backend suite re-run after the limiter change | 1960 passed / 7 skipped / **0 failed** — identical to baseline |
| ~20:57 | Backend lint after the change | 221 files, 0 error |
| ~20:58 | Cleanup | backend `:5000` closed · Redis removed · **owner's frontend left running** |

### Where this stands

- **Phase 0: done.** Baseline measured and reported; no secret reproduced.
- **Phase 1, step 1: done.** Six journeys run and green; eight defects found, seven resolved and one
  left as an explicit open decision (8.8).
- **Still open, in priority order:** 8.8 (product decision) · 8.9 (degraded-instance prerequisite) ·
  the disposable-database prerequisite for `npm test` · the failing bundle budget · the missing
  student/assessment/admin journeys · a documented Graphify rebuild · `lint:e2e` vs generated reports.
- **Not verified at all yet:** the student attempt journey, assessment authoring lifecycle, grading,
  appeals, the redesigned visual system (Phase 6).

---

## 13. Phase 1 step 2–3 — disposable database and degraded API

### 13.1 Disposable database — DONE (VERIFIED)

The suite had been running against the developer database because `dbUp = await canConnect()`
resolved true there. It now runs against a throwaway container.

```
docker run --rm -d --name topos-test-pg \
  -e POSTGRES_USER=topos_test -e POSTGRES_PASSWORD=… -e POSTGRES_DB=topos_test \
  -p 127.0.0.1:55432:5432 postgres:16-alpine      # no volume: data dies with the container
DATABASE_URL=postgresql://topos_test:…@127.0.0.1:55432/topos_test?schema=public
npx prisma migrate deploy                          # 3 migrations applied
A1H_DISPOSABLE_DB=1 REDIS_URL=redis://127.0.0.1:6399 npm test
```

| Environment | Files | Tests |
| --- | --- | --- |
| Developer database (`:5432`, native install) | 91 passed / 1 skipped | 1960 passed / **7 skipped** / 0 failed |
| Disposable database (`:55432`, container) | 91 passed / 1 skipped | **1964 passed / 3 skipped / 0 failed** |

**+4 tests execute**, and `a1h-role-seed.test.js` now runs all **20** of its tests instead of 16. The
remaining 3 skips are `docker-entrypoint.test.js`, which needs a POSIX shell — unavailable on Windows.

The developer database on `:5432` is a **native install, not a container**, and was not touched.

**Recorded prerequisite:** `npm test` is not database-free. It must be given a disposable PostgreSQL
plus `A1H_DISPOSABLE_DB=1`; running it against a database you care about will write to it.

### 13.2 Degraded API — DONE for the journey (VERIFIED)

`e2e/fixtures/degraded-api.mjs` runs on `:5100`: it proxies everything to `:5000` but answers `503`
for `/api/auth/devices`, `/api/auth/passkeys` and `/api/auth/activity`. The journey needs a **second
frontend** whose `NEXT_PUBLIC_API_URL` points at that proxy.

Two practical obstacles, both solved:

1. `NEXT_PUBLIC_*` is inlined at build time, so the second instance cannot share the first one's build.
2. Turbopack rejects a `node_modules` **junction** pointing outside the project root
   (*"Symlink [project]/node_modules is invalid, it points out of the filesystem root"*).

The working arrangement places the copy **inside** `frontend/` so Node resolves `node_modules` from
the parent directory — no symlink at all:

```
frontend/._degraded-instance/           # 2.8 MB source copy, node_modules resolved from ../node_modules
npx next dev -p 3100  with NEXT_PUBLIC_API_URL=http://127.0.0.1:5100/api
E2E_DEGRADED_ORIGIN=http://localhost:3100
```

Result: `npx playwright test -g "honest unavailable"` → **1 passed (1.4 min)**.

⚠️ This arrangement is **manual**. It should become a documented script before it is expected to run in
CI, otherwise 8.9 stays skipped.

### 13.3 Rate limiters never use Redis in development (new observation)

With Redis healthy on `:6399` and `REDIS_URL` set, the boot log showed:

```
[RateLimit] Using memory store …        × 14
[Redis] Ready (rate limiting, MFA challenges, health)   ← ~3 s later
```

`createStore()` decides **once**, at module load, and `isRedisAvailable()` is still false then, so
every limiter keeps the in-process memory store for the life of the process.

No production exposure: `config.redis.required` is `true` in production, which makes `createStore`
either return a Redis store or **throw at boot**. The consequence that does matter is that in
development and staging, rate limiting is per-process — any check that assumes Redis-backed limiting
outside production is measuring the wrong thing.

### 13.4 Defect 8.8 — RESOLVED, and my earlier diagnosis was wrong

The first report said the link *"does not exist, and the string appears nowhere in the frontend as a
link"*. **That was wrong.** The infrastructure exists and always did:

- `lib/workspaces/workspaces.js` — `getAvailableWorkspaces(user)` returns a `Teacher area` entry for
  any account holding `TEACHER`.
- `components/layout/WorkspaceSwitcher.jsx` — renders those entries as navigations.
- `app/superadmin/layout.jsx:134,142` — already passes them to `ConsoleShell`.

The real reason the test could not pass is that the console uses `variant="rail"`, and that variant
mounts its menu **only after the disclosure button is pressed**:

```jsx
<button aria-expanded={open}>Switch workspace</button>
{open && <div role="menu"> … {workspaces.map(w => <Link role="menuitem" …>)} … </div>}
```

Two consequences, both now pinned by tests:

1. The destination is deliberately absent from the DOM until the button is clicked, so a test that
   looks for it immediately finds nothing.
2. The entries carry an explicit **`role="menuitem"`, which overrides the implicit link role** — so
   `getByRole('link', …)` can never match them, in either the unit test or the browser. My first
   attempt at the fix used `link` and failed for exactly this reason.

**Owner decision (2026-12-01):** *yes* — a `SUPERADMIN + TEACHER` account must reach `/teacher` from
the console through a clear link, with **no automatic redirect**, and authorisation stays on the
server; showing or hiding a link is not security. The existing workspace switcher satisfies this, so
no new navigation item was added and nothing was renamed — a second path to the same destination
would have been the duplicate the earlier brief forbade.

**Changes:**

| File | Change |
| --- | --- |
| `backend/e2e/journeys/06-teacher-area.spec.js` | `test.fixme` → a real test: open the disclosure, assert the `menuitem` with `href="/teacher"`, click it, land on `/teacher` |
| `frontend/__tests__/components/layout-shells.test.jsx` | new unit test for the **rail** variant: closed ⇒ nothing offered; opened ⇒ the destination appears with the real href, and the current workspace is never offered |

**Verified:** the journey passes in the browser — **1 passed (48.1 s)** — and the unit test passes
(**19 passed** in that file).

### 13.5 Full suite — re-run and green

With Redis restored (see 13.6) and the journeys' routes warmed:

```
npm run test:e2e  →  17 passed · 1 skipped · 0 failed   (2.6 min)
```

That is the best result recorded: **16 passed · 2 skipped** before, and the extra pass is 8.8. The
single remaining skip is 8.9, which is verified separately (13.2) and needs `E2E_DEGRADED_ORIGIN`.

`02-mfa-lifecycle` is **green again**, so the run-4 failure is confirmed as the Redis outage and not a
product defect.

**Frontend suite after these changes:** `77 files · 1383 passed` (was 1382; +1 is the new rail test).
**Frontend lint:** 333 files, 0 error. **Frontend build:** compiled successfully.

### 13.6 ⛔ Machine state — the `C:` drive is still nearly full

| | |
| --- | --- |
| `C:` free at the worst point | **0 GB** |
| After deleting my artifacts | 0.3 GB |
| Now, after this round's cleanup | **0.35 GB** |

Artifacts deleted this round: `backend/test-results`, `backend/e2e/playwright-report`, 11 log files.

Docker Desktop **did** come back (daemon `29.9.3`) once space was freed, which is how the Redis
container and the 13.5 run were possible — but the margin is ~0.35 GB, so Docker can drop out again at
any moment and take Redis with it. **Freeing `C:` is a prerequisite for any further e2e work**, and it
is not something this task should do unilaterally.

**Operational note discovered the hard way:** running `npm run build` while the dev server is serving
`:3000` invalidates that server's dev cache, so the next page load recompiles and can blow the 60 s
`beforeAll` budget. Warm `/auth/login`, `/superadmin`, `/teacher` and `/account` before an e2e run, or
run the build when the dev server is not needed.