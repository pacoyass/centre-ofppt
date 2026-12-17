# Backend — Express.js API

REST API with Prisma (PostgreSQL), PASETO v4 auth, MFA, WebAuthn, and email/push notifications.

## Quick Start

```bash
cp .env.example .env    # edit secrets
npm ci
npm run prisma:generate # generate the Prisma 7 client (reads DATABASE_URL from .env)
npm run prisma:migrate  # create/apply migrations in prisma/migrations
npm run dev             # :5000
```

For production, use `npm ci`, run `npx prisma migrate deploy --config ./prisma.config.js` in a dedicated release job, set `REDIS_REQUIRED=true`, and keep `ENABLE_TEST_ROUTES=false` and `ALLOW_DEMO_SEED=false`. The production container does not run migrations automatically.

Roles and permissions are applied with `npm run seed:roles` (`prisma/seed-roles.js`). That seed is production-safe: it requires only `DATABASE_URL`, creates no users or credentials, never updates or deletes existing roles/grants, and is idempotent. The operator account is then promoted with `npm run role:assign -- --email <account> --role <ROLE>` (additive and audited). Demo accounts come only from `npm run seed:demo` (`prisma/seed.js`), which refuses production. Runbook: `docs/architecture/a1h_role_seed_bootstrap.md`.

## Tests

The suite runs in two modes. Some suites (`mfa-challenge-store`, `redis-recovery`, `redis-recovery-app`) need a live Redis on `127.0.0.1:6399`; when it is absent they skip cleanly so `npm test` still passes on machines without Docker.

| Mode | Command | Requires |
|------|---------|----------|
| Memory mode (default) | `npm test` | Nothing — Redis-dependent suites skip |
| Redis mode (full suite) | start Redis on :6399, then `REDIS_URL=redis://127.0.0.1:6399 npm test` | Disposable Redis: `docker run --rm -d --name starter-redis-test -p 6399:6379 redis:7-alpine` |

In Redis mode **nothing may skip** — CI enforces this with `scripts/assert-redis-tests-ran.mjs` (fails if any test skips or fewer than 10 Redis-dependent tests run), which CI runs as its own step in the `backend-redis` job against `reports/vitest-redis.json`. Stop the disposable container afterwards: `docker rm -f starter-redis-test`.

**The destructive suite is split out (Slice 16).** `src/__tests__/a1h-role-seed.test.js` spawns the role-seed CLI and can **DELETE** users, audit rows and refresh tokens (`:204-206`, `:292-296`, `:409`, `:448`, `:555-556`), so it no longer runs inside the shared Redis-mode suite. `vitest.config.js` excludes it when `VITEST_EXCLUDE_A1H=1`, and CI sets that for the two jobs that must not run it:

| CI job | Database | Redis | `VITEST_EXCLUDE_A1H` | `A1H_DISPOSABLE_DB` |
|---|---|---|---|---|
| `backend` (memory mode) | its own service, `express-app` | none | set | never |
| `backend-redis` (full suite + zero-skip assertion) | its own service, `topos_ci_disposable` | `6399:6379` | set | never |
| `a1h-role-seed` (**only** runner of the destructive file) | its own service, `topos_ci_a1h` | none | not set | **set, this one step only** |

So the file executes in **exactly one job**, against a database created for that job alone, and `A1H_DISPOSABLE_DB` is assigned **once in the whole repository** — never in a `.env`, a shell profile, or a package script. The guard itself is unchanged: `a1h-role-seed.test.js:481` still skips without the flag, and the flag is still what makes the destructive case runnable.

**The two row-lock integration suites have their own job too (Slice 17).** `assessment-kind-race.integration.test.js` and `packet-tracer-lock.integration.test.js` need a PostgreSQL database of their own: they take real `SELECT … FOR UPDATE` locks and write fixtures, so they cannot share the Redis-mode job's database. Before this split they were gated only by `describe.skipIf(!dbUp)` — a "can I connect?" probe. On a developer machine `DATABASE_URL` comes from `.env`, the probe passed, and they ran **against the project's own database**; in CI the same probe left them **skipped**, which the runner reports as green.

`scripts/lib/race-database.js` is the gate the suites and the seed share. It accepts exactly one name shape, `topos_race_<8 hex>`, refuses `ofppt-issam` by name in both modes, and re-checks the connection's own `current_database()` before any fixture is written — a connection string is a claim, and the server is the authority. `TOPOS_RACE_DB_REQUIRED=1` turns "skip" into "fail at import", which is what makes the job below a gate rather than a formality:

| CI job | Database | Redis | `TOPOS_RACE_DB_REQUIRED` | `VITEST_EXCLUDE_RACE_DB` |
|---|---|---|---|---|
| `backend` (memory mode) | its own service, `express-app` | none | not set | set |
| `backend-redis` (full suite + zero-skip assertion) | its own service, `topos_ci_disposable` | `6399:6379` | not set | set |
| `race-integration` (**only** runner of the two suites) | its own service, `topos_race_c0de0001` | `6399:6379` | **set** | not set |

`backend-redis` **excludes** the two files rather than tolerating their skip, because `scripts/assert-redis-tests-ran.mjs` fails on any skip at all. Weakening that assertion to accommodate them would have traded a real gate for a green tick; excluding a file the other job runs is the trade that keeps both. `backend` excludes them as well, though nothing asserts skips in memory mode.

The job seeds exactly one `users` row — `scripts/seed-race-fixture.mjs`, idempotent through `ON CONFLICT (email) DO NOTHING` — because the lock suite takes `FOR UPDATE` on an existing row and fails outright on an empty table. **Nothing is torn down:** the database is the unit of cleanup and CI drops the whole service with the runner, so a fixture the seed created cannot outlive the job, and no deletion predicate exists to get wrong.

**Owner decision — 2026-12-05: the destructive suite runs on every CI run, and only inside that dedicated job.** The owner approved `A1H_DISPOSABLE_DB=1` for every CI execution of `a1h-role-seed`, which provisions its own PostgreSQL service (`topos_ci_a1h`) per run. The practical consequences, as committed:

- The `a1h-role-seed` job carries **no `if:` condition**, so it runs on the workflow's ordinary triggers — `push` and `pull_request` targeting `main` — alongside the other jobs, not only on a manual dispatch.
- `backend` and `backend-redis` keep `VITEST_EXCLUDE_A1H=1` **and** stay free of the flag, so the destructive case cannot be armed next to the shared suites.
- What the approval does **not** cover: the flag in a `.env`, a shell profile, a package script, or any other job; and any run against a database that is not that job's own per-run service. A local destructive run remains a separate, explicitly approved act each time.

**Where the zero-skip policy stands — measured, not assumed:**

| Environment | Skips | Which ones |
|---|---|---|
| Linux CI, `backend-redis` | **0 expected** | `docker-entrypoint.test.js` runs (`sh` present), the flag-gated test is excluded with the file, and the two `topos_race_` suites are excluded the same way |
| Linux CI, `a1h-role-seed` | **0 expected** | fresh database makes `mayCreateAccount` true; the flag is set |
| Linux CI, `race-integration` | **0 expected** | `TOPOS_RACE_DB_REQUIRED=1` with a matching database, so the suites run rather than skip |
| Windows local, Redis mode | **4** | 3 × `docker-entrypoint.test.js` — `describe.skipIf(!shAvailable)` probes `spawnSync('sh', ['-c','true'])` and there is no POSIX `sh` on Windows; 1 × `a1h-role-seed.test.js:481` — needs `A1H_DISPOSABLE_DB=1` |
| Windows local + disposable DB (+ the flag, on a throwaway instance only) | **3** (the `sh` ones only) | documented in `docs/architecture/phase_0_baseline_2026-12-01.md` §13.1 |

ⓘ **What changed and why it is now consistent:** before the split, `backend-redis` could never satisfy its own assertion — the flag it needed was set nowhere, and setting it there would have pointed a destructive test at the database the rest of the suite shares. Excluding the file from that suite removes the last unavoidable skip on Linux (the three `docker-entrypoint` tests already run there), so the assertion can pass **without** ever arming a destructive test next to other suites. The two `topos_race_` suites follow the same rule for the same reason: they skip without a race database, so `backend-redis` excludes them and `race-integration` runs them. **This is CI reasoning, not CI evidence:** GitHub Actions has never been executed from this checkout, so the zero-skip result is an expectation to be confirmed by a real run, not a measured result. Windows-local evidence is the earlier `2279 tests, 2275 passed, 0 failed, 4 pending` with 30 redis-named tests passing.

ⓘ **`race-integration` is new and has never run.** Everything below it — the job definition, the database name, the seed, the two suites under `TOPOS_RACE_DB_REQUIRED=1` — is verified only by static assertions (`src/__tests__/ci-race-provisioning.test.js`, `src/__tests__/seed-race-fixture.test.js`) and by reproducing the gate's decision locally. Whether GitHub Actions executes the job successfully is **unmeasured**, and the honest status is "expected to work", not "works".

ⓘ **Two hazards this split does not remove, worth knowing:** `a1h-role-seed.test.js` does `import 'dotenv/config'`, so running it with `DATABASE_URL` unset would let `backend/.env` supply the **development** database — the `DISPOSABLE_DB` guard is what keeps its destructive case from firing there, and that guard must never be relaxed. And `fileParallelism: false` in `vitest.config.js` means suites already run one file at a time; the isolation here is about a destructive test not sharing database state with unrelated suites, not about removing a race.

ⓘ **Redis-mode prerequisite, worth repeating:** `npm test` is **not** database-free. `describe.skipIf(!dbUp)` blocks (`a1c-academic-permissions`, `c10-session-bound-auth`, `multi-role-db`, `a1h-role-seed`) become active as soon as `DATABASE_URL` is reachable and will write to it — so point them at a **disposable** PostgreSQL, never the development or production database. The same applies to the E2E suite below. The two `topos_race_` suites are the exception in the other direction: they refuse any database that is not named `topos_race_<8 hex>`, so they cannot be pointed at a development database by accident.

### E2E (Playwright)

`e2e/journeys/` contains **8** journeys (`01-signup-verify-login` … `08-role-consoles`), plus helpers that fetch fixture tokens from the dev-only test routes (`/api/auth/test/*`, which need `NODE_ENV` non-production **and** `ENABLE_TEST_ROUTES=true`). Run them with `npm run test:e2e`.

**They are still not wired into CI.** `.github/workflows/ci.yml` has `backend`, `backend-redis`, `a1h-role-seed`, `race-integration`, `migration-image` and `frontend` jobs and **no Playwright job**, so the journeys remain a manual harness rather than a release gate.

**Target the isolated stack, not the dev stack.** Origins come from two variables and deliberately default to the disposable loopback ports:

| Variable | Default | Notes |
|---|---|---|
| `E2E_FRONTEND_ORIGIN` | `http://127.0.0.1:3401` | also `playwright.config.js`'s `baseURL` |
| `E2E_BACKEND_ORIGIN` | `http://127.0.0.1:5401` | read by `helpers/api.js` and `fixtures/degraded-api.mjs` |

The defaults are the isolated ports on purpose: these journeys write real rows (accounts, classes, assessments, submissions, appeals, blacklist entries, role grants), so a default aimed at `:5000`/`:3000` would write to development data.

**A production build is required.** Build with `NEXT_DIST_DIR=.next-e2e` and serve with `next start`. `next dev` on this machine does not hydrate — its HMR websocket handshake fails, so React handlers never attach and typing/autosave never reach `onChange` — which makes a browser journey report a working product as broken.

**Each journey is self-sufficient and order-independent.** Every spec seeds its own fixtures in its own `beforeAll` and grants its own roles through the supported `scripts/assign-role.js`; entries seed with *restore* semantics (credentials, MFA state and the base role set are reset), so no spec inherits another's state and no manual shell grant is needed. Verified: **19 passed / 3 skipped** in both default and reversed file order on a fresh database.

**Two gates are intentional — they are expected skips, not failures:**

- **Journey 04 (OAuth), 2 tests** skip unless `E2E_ENABLE_OAUTH_ROUTE=true`. A real Google round trip cannot be automated, so the spec mints a session through the test-only `/api/auth/test/oauth-login` route and injects `accessToken`/`refreshToken` cookies — a deliberate exception to this suite's no-injected-token rule, which is why it is opt-in. A pass there covers the frontend's handling of an OAuth-issued session, **not** a real OAuth sign-in.
- **Journey 06 (degraded API), 1 test** skips unless `E2E_DEGRADED_ORIGIN` is set. It needs a **second** frontend instance pointed at `e2e/fixtures/degraded-api.mjs`, which proxies to the API but answers `503` for the security collections.

**The HTML report is written to `backend/playwright-report`**, because the config sets `outputFolder: '../playwright-report'` — relative to `e2e/`. It must stay outside `e2e/`: a report inside the linted tree makes `npm run lint:e2e` lint ~565 KB of generated, minified vendor JavaScript.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Dev server (nodemon) |
| `npm test` | Run tests (vitest) |
| `npm run lint` | Biome lint |
| `npm run format` | Biome format |
| `npm run prisma:studio` | DB GUI |
| `npm run prisma:seed` | Seed local demo data only with `ALLOW_DEMO_SEED=true` |
| `npm run seed:roles` | Production-safe role/permission seed (no users, no credentials; `-- --dry-run` to preview) |
| `npm run role:assign -- --email <account> --role <ROLE>` | Add one role to one account (additive, audited, idempotent; `--dry-run` supported) |
| `npm run test:e2e` | Playwright journeys (see limitations below) |

## Stack

- **Express 5** — async error handling, route groups
- **Prisma 7** — PostgreSQL ORM (40 models)
- **PASETO v4** — token auth with rotation
- **Argon2id** — password hashing + pepper
- **BullMQ** — background email/push jobs
- **Helmet + csrf-csrf** — security headers
- **Sentry** — error tracking
- **Winston** — structured logging

## Project Structure

```
src/
  core/        config, middlewares, utils, errors
  modules/     feature modules (auth, billing, etc.)
  queues/      BullMQ queues and workers
  utils/       shared utilities
```
