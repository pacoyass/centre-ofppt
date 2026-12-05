# Local Development Seed — Runbook

**Status:** PREPARED 2026-11-07. The files below exist and are verified statically
and by syntax/lint checks only. **No database was started, connected to, seeded,
migrated or modified** while preparing them. Execution is the owner's decision.

Purpose: populate a local development database so the **currently implemented**
features (Phase 1 auth + Phase 3.2–3.5 academic services) can be exercised
manually. This is not production data and is not a demo dataset for a release.

---

## 1. The three files

| File | Responsibility | Imports |
| --- | --- | --- |
| `backend/prisma/role-catalogue.js` | Pure data + the `seedRoleCatalogue()` function: the 4 roles, the 31 permissions (`resource:action`), the role→permission grants, the A-1-g academic-domain predicate, and the create-only writer. No Prisma import, no side effects. | — |
| `backend/prisma/seed-roles.js` | CLI wrapper around `seedRoleCatalogue()`: `--dry-run`, `--help`, fail-closed argument and `DATABASE_URL` checks, non-zero exit on failure, always disconnects. Creates **no** users or credentials. This is the **production-safe** path and the target of `prisma db seed`. | `prisma/config/prisma.js`, `role-catalogue.js` |
| `backend/prisma/seed.js` | Local demo entry point: (1) applies the catalogue, (2) creates the three demo staff accounts, (3) optionally creates one development `TEACHER`, (4) optionally creates one class and three enrolled students. Refuses `NODE_ENV=production`, requires `ALLOW_DEMO_SEED=true`. | all of the above + `student.service.js`, `class.service.js`, `auth.js` |

`role-catalogue.js` is also imported by the application itself
(`src/core/middlewares/auth.middleware.js` and `src/core/security/rbac-assertion.js`
use `isAcademicPermission`), so it is the live authorization source and not a
seed-only copy.

---

## 2. Prerequisites

1. PostgreSQL running and reachable — **you** start it; the seed never does.
2. Migrations applied to that database (`npm run prisma:migrate`, or
   `npx prisma migrate deploy` for an existing one).
3. `backend/.env` containing `DATABASE_URL` (and a valid PASETO key pair; the
   config layer validates the whole environment on load).

The role/permission step needs no credential of its own: it only writes
`user_roles`, `permissions` and `role_permissions`.

---

## 3. Exact commands

### 3.1 Roles and permissions only (production-safe, no accounts)

```powershell
cd backend
npm run seed:roles              # apply
npm run seed:roles -- --dry-run # report only, write nothing
```

```bash
cd backend && npm run seed:roles
```

Equivalent: `npx prisma db seed` (registered in `prisma.config.js` →
`node ./prisma/seed-roles.js`). Both are idempotent; a second run creates nothing.

### 3.2 Demo accounts + academic fixtures (the manual-testing seed)

PowerShell:

```powershell
cd backend
$env:ALLOW_DEMO_SEED='true'
$env:DEMO_TEACHER_EMAIL='prof.dev@example.com'
$env:DEMO_TEACHER_PASSWORD='<pick-a-password>'
node prisma/seed.js
```

bash:

```bash
cd backend && \
  ALLOW_DEMO_SEED=true \
  DEMO_TEACHER_EMAIL=prof.dev@example.com \
  DEMO_TEACHER_PASSWORD='<pick-a-password>' \
  node prisma/seed.js
```

Omit the two `DEMO_TEACHER_*` variables to seed roles + demo staff accounts only.
Setting one without the other aborts before writing anything.

---

## 4. Environment variables

| Variable | Required | Effect |
| --- | --- | --- |
| `ALLOW_DEMO_SEED=true` | yes for `seed.js` | Second guard besides `NODE_ENV`. Without it the demo seed refuses to run. |
| `DEMO_PASSWORD` | optional | Overrides the published demo password of the three demo accounts. The default is a well-known string; set this to avoid it. |
| `DEMO_TEACHER_EMAIL` | optional pair | Email of the development teacher. Normalized to lower case. |
| `DEMO_TEACHER_PASSWORD` | optional pair | Password used **only when that account is created**. There is no default. |

`NODE_ENV` must not be `production`.

---

## 5. What is created

**Always (step 1):**

- Roles: `SUPERADMIN`, `ADMIN`, `USER`, `TEACHER` (`isSystem: true`). No `STUDENT`
  role — students use `USER` (owner decision `A-12`).
- Permissions: 31 rows, `resource:action` naming.
- Grants: `SUPERADMIN` → all permissions present in the database; `TEACHER` → the
  12 academic permissions plus `invitations:read/write`; `ADMIN` → users,
  `roles:read`, `audit-logs:read`, invitations, own profile, `settings:read`;
  `USER` → own profile and `settings:read`.

**Always (step 2):** `superadmin@example.com`, `admin@example.com`,
`user@example.com`, active and verified, with a `Profile` and one role each.

**Only with `DEMO_TEACHER_*` (steps 3–4):**

| Fixture | Unique key that makes it idempotent |
| --- | --- |
| Teacher account + `TEACHER` assignment | `users.email`; assignment by `(userId, roleId)` |
| Class `[DEV] Réseaux — Groupe 1`, code `DEV-RES-1`, `ACTIVE` | `class_groups(teacherId, nameNormalized)` — BR-1.2 |
| Students `etudiant1..3@example.com` with `StudentProfile` and `ACTIVE` enrollment in that class | `users.email`; the profile/enrollment are written by `provisionStudent()` in one transaction (BR-2.14) |

Student numbers are drawn by the application's own `generateStudentNumber()`
(BR-2.10), so they are random per creation and are not stable identifiers across
a re-seed. The printed one-time passwords are the only copy: only Argon2id hashes
are stored.

---

## 6. Idempotency and preservation

- Roles, permissions and grants are **create-only**: an existing row is never
  updated or deleted. The single exception is a description refresh on
  `TEACHER`, which carries no authorization meaning.
- Demo accounts are upserted by email; their password **is** rewritten on every
  run (that is the point of the demo accounts — do not reuse those addresses).
- The development teacher is **never** rewritten: if the account exists, only a
  missing `TEACHER` assignment is added and the password is left alone.
- The class is looked up by `(teacherId, nameNormalized)` and skipped if present.
- Students are looked up by email and skipped if present, which also skips their
  enrollment (they are created together).
- Nothing is ever deleted.

---

## 7. Safety boundaries honoured by the seed

- Refuses `NODE_ENV=production`.
- Never creates a `SUPERADMIN + TEACHER` combination. If `DEMO_TEACHER_EMAIL`
  already holds `SUPERADMIN`, the run warns and skips the teacher and the
  academic fixtures: that combination is the owner-bootstrap account and is
  granted only by the audited `npm run role:assign`.
- Never creates a teacher with a default password.
- Never assigns any role other than `TEACHER` to the development account.
- Never writes to an existing student record.
- Prints credential material only for the accounts it just created.

---

## 8. Manual testing after seeding

Sign in through the API to obtain a session:

```bash
curl -X POST http://localhost:5000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"prof.dev@example.com","password":"<pick-a-password>"}'
```

Then, with the returned access token:

| Route | Guard |
| --- | --- |
| `GET /api/classes` | `classes:read` |
| `POST /api/classes` | `classes:write` |
| `GET /api/classes/:classId` | `classes:read` |
| `PATCH /api/classes/:classId` | `classes:write` |
| `POST /api/classes/:classId/archive` · `/restore` | `classes:write` |
| `GET /api/classes/:classId/students` | `students:read` |
| `POST /api/classes/:classId/enrollments` | `enrollments:write` |
| `GET /api/students/:studentProfileId` | `students:read` |
| `POST /api/students` | `students:write` |
| `PATCH /api/enrollments/:enrollmentId` | `enrollments:write` |

Every academic route additionally requires ownership of the class or student; a
foreign identifier answers `404`, not `403`.

To exercise the `SUPERADMIN + TEACHER` academic-check path deliberately, promote
the demo superadmin through the audited CLI rather than through the seed:

```bash
npm run role:assign -- --email superadmin@example.com --role TEACHER
```

---

## 9. Known gaps at this state

- **No import routes exist yet** (`/api/imports` is roadmap item 3.7), so
  `import.service.js` cannot be exercised over HTTP. Its behaviour is covered by
  the DB-free suite instead.
- The catalogue has **no `imports:read` / `imports:write` permission**. When 3.7
  adds the routes, that is an owner decision plus a catalogue addition; the seed
  will not invent it.
- Seeded students must complete first-login password setup before they can use a
  normal session; only the teacher account is directly usable.