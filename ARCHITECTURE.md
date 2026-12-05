# ARCHITECTURE.md — System Map

> Verified against this checkout on 2026-11-02. This file exists because `AGENTS.md`
> requires reading it at session start; it lists only what is actually present.

## 1. Agent kit

| Location | Contents | Count |
| --- | --- | --- |
| `.agent/agents/` | Specialist agent definitions (`backend-specialist`, `frontend-specialist`, `security-auditor`, `orchestrator`, …) | 25 |
| `.agent/skills/` | Reusable skills; each has a `SKILL.md` index and optional `scripts/` | 93 |
| `.agent/scripts/` | Cross-cutting runtime scripts (`checklist.py`, `verify_all.py`, `auto_preview.py`, `session_manager.py`) | 4 |
| `.agent/workflows/` | Prompt workflows (`plan.md`, `debug.md`, `security.md`, …) | — |

**Skill scripts.** The 12 audit scripts referenced by `AGENTS.md` live under
`.agent/skills/<skill>/scripts/`. **10 are present**; `dependency_analyzer.py` and
`seo_checker.py` are **not present** in this checkout.

Examples:

- `.agent/skills/vulnerability-scanner/scripts/security_scan.py`
- `.agent/skills/lint-and-validate/scripts/lint_runner.py`
- `.agent/skills/testing-patterns/scripts/test_runner.py`
- `.agent/skills/webapp-testing/scripts/playwright_runner.py`

## 2. Repository layout

```
backend/            Express 5 · ESM · "type": "module" · Prisma/PostgreSQL
  src/core/         config, errors, middlewares, security, utils
  src/modules/auth/ routes → controllers → services → schemas
  src/queues/       Redis-backed notification workers
  src/__tests__/    Vitest suites
  prisma/           schema.prisma, migrations/, seeds, role-catalogue.js
frontend/           Next.js 16 App Router · React 19 · JavaScript (no TypeScript)
  app/              routes, layouts, route handlers (app/api/**)
  actions/          server actions ("use server")
  data-access/      DAL + DTO per domain (server-only)
  components/       UI (client + server components)
  lib/              config, session, roles, helpers
  __tests__/        Vitest + Testing Library
docs/architecture/  canonical decisions, requirement docs, phase reports
```

## 3. Runtime topology

```
browser ──► Next.js (3000)  ──server fetch──► Express API (5000)
              │                                   │
              ├─ proxy.js (middleware)            ├─ authenticate / authorize
              ├─ server actions                   ├─ controllers → services
              └─ data-access DALs                 └─ Prisma → PostgreSQL
```

- The browser only talks to the Next origin; `next.config.mjs` defines **no rewrites**.
- All backend calls are server-side (`data-access/**/dal.js`, `lib/session.js`,
  `actions/auth.js` for credential flows, `app/api/**` route handlers).
- Redis is optional in development (`REDIS_URL` disables/enables queue mode); Redis-only
  test suites probe `127.0.0.1:6399`.

## 4. Authentication and authorization

- Tokens: **PASETO v4** (no JWT anywhere). Access token carries `userId`, roles and
  `sessionId`; refresh token is stored as a hash in `refresh_tokens`.
- `authenticate` (`backend/src/core/middlewares/auth.middleware.js`) — C-10 behaviour:
  requires a valid access token **and** a live, unexpired session row; emits
  `AUTH_MISSING`, `AUTH_INVALID`, `AUTH_NO_SESSION`, `SESSION_REVOKED`, `SESSION_EXPIRED`.
- `authorize(...roles)` and `requirePermission(...)` produce `403`; `ADMIN`/`SUPERADMIN`
  bypass permission checks, `SUPERADMIN` cannot be blocked by `authorize`.
- CSRF: `csrf-csrf` double-submit, bound to `sha256(refreshToken)` or `ps-anon-id`;
  `/auth/refresh`, `/auth/logout`, `/auth/test*` use Origin/Referer instead.
- Roles are many-to-many (`user_role_assignments`); effective permissions are the union.

## 5. Frontend data flow (binding)

```
UI component ──► server action (actions/*) ──► DAL (data-access/*/dal.js) ──► DTO ──► backend
```

- UI never imports `@/data-access/` directly.
- Every DAL/DTO module starts with `import "server-only"`.
- Every DAL response is mapped through `mapTo*DTO` before it leaves the module.

## 6. Tooling and verification

| Task | Command | Notes |
| --- | --- | --- |
| Backend tests | `cd backend && npm test` | Redis-only suites skip without `redis://127.0.0.1:6399` |
| Backend lint | `cd backend && npm run lint` | Biome (`biome check src prisma`) |
| Frontend tests | `cd frontend && npm test` | Vitest + jsdom |
| Frontend lint | `cd frontend && npm run lint` | Biome |
| Frontend build | `cd frontend && npm run build` | Next production build |
| Windows Vitest | add `--hookTimeout 120000 --testTimeout 60000` | Required on this host |

## 7. Documentation map

| File | Role |
| --- | --- |
| `AGENTS.md` | Operating rules for agents in this repo |
| `ARCHITECTURE.md` | This system map |
| `CODEBASE.md` | File dependency map and edit-impact rules |
| `task.md` | Current phase, status history |
| `task-security-dataflow.md` | Scoped plan for the DAL/DTO hardening |
| `docs/architecture/phase_0_2_3_owner_decisions.md` | Canonical owner decision record (latest revision wins) |
| `docs/architecture/dec_6_persistent_login_owner_decision_pack.md` | DEC-6 decision pack and analysis |
| `docs/architecture/{system_architecture,software_requirements,api_contracts,business_rules,database_schema,database_relationships,implementation_roadmap}.md` | Canonical architecture set |

## 8. Known gaps

- `dependency_analyzer.py` and `seo_checker.py` are referenced by `AGENTS.md` but absent.
- No multi-tenancy: there is no `Organization` model and no `x-org-id` plumbing; the tenant
  middleware is a no-op.
- The owner's production account has not been provisioned with `TEACHER` in this checkout;
  role seeding/assignment is an owner action.
