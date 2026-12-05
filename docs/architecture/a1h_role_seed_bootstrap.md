# A-1-h — Production-Safe Role Seed and Bootstrap (IMPLEMENTED)

**Status:** implemented 2026-11-02. Role **infrastructure** (A-1-g) and the production-safe **seed/bootstrap** (A-1-h) are both in place. The academic permission policy is **not** resolved.

> **Status update 2026-11-05 (D6).** The one-time **first-account creation** mode was added to `backend/scripts/assign-role.js`. It creates the account, assigns `SUPERADMIN` + `TEACHER` and writes the audit row inside a single transaction guarded by a PostgreSQL advisory lock and two application-level guards. The DB-free helper test suite was executed; the **database-backed tests were written but NOT executed** (see §10). §5 previously told the operator to register through `/auth/register` — that route does not exist and the instruction was wrong; it is replaced by §5 below.

---

## 1. The requirement, verbatim

From `phase_0_2_3_owner_decisions.md` § 4.10 (`A-1-h` — *first teacher bootstrap in production*):

> **Original sub-question.** "How is the first teacher bootstrapped in production?"
>
> **What would close it.** Authorise a production-safe role seed and a one-time account bootstrap (CLI or documented runbook). Specify the exact role(s) and the audit trail. Do not use `seed.js` in production.

And, from § 4.12 ("What is needed"):

> - A production-safe, idempotent role seed (no demo users, no `ALLOW_DEMO_SEED` dependency).
> - A one-time account bootstrap: create the operator account and assign the required role(s), or promote an existing account through a CLI/runbook.
> - An audit trail for the bootstrap.
> - A documented recovery path if the account is locked out.

Operational constraints recorded as **X-19**: the repository documentation promised a production role seed while `prisma/seed.js` throws in production and without `ALLOW_DEMO_SEED=true`. That gap is what this work closes.

## 2. What was added

| Piece | Path | Purpose |
| --- | --- | --- |
| Shared catalogue | `backend/prisma/role-catalogue.js` | Single source of truth for roles, permissions, grants; **create-only** seeding function. |
| Production seed CLI | `backend/prisma/seed-roles.js` (`npm run seed:roles`) | Applies the catalogue in any environment. No users, no credentials. Supports `--dry-run`. |
| Demo seed | `backend/prisma/seed.js` | Now reuses the catalogue; still refuses production and still requires `ALLOW_DEMO_SEED=true`. Its demo accounts are unchanged. |
| Owner bootstrap CLI | `backend/scripts/assign-role.js` (`npm run role:assign`) | Explicit, additive, idempotent role assignment with an audit row, **plus** the one-time account-creation mode described in §5. |
| CLI helper module | `backend/scripts/lib/bootstrap-cli.js` | Pure argument parsing and validation only: flag parsing, flag-combination rules, email validation/normalisation, password policy, fixed constants, `BootstrapCliError`. Imports no Prisma client, no application service, no filesystem or network API, no hashing library and no child process, so it loads without `DATABASE_URL` or `AUTH_PEPPER`. |

No schema change and **no new migration** were needed: A-1-g already stores membership in `user_role_assignments`.

## 3. Guarantees of the seed

- **Idempotent.** Every row is looked up by its natural key (`name`, `userId_roleId`) and only created when absent. A second run reports "Nothing to do".
- **Non-destructive.** Roles, permissions and `role_permissions` rows are never updated or deleted, so role IDs, `createdAt` values and all existing grants survive unchanged.
- **No account writes whatsoever.** `seed-roles.js` never touches `users`, `profiles`, `sessions`, `user_role_assignments` or credentials. It is therefore impossible for it to grant `SUPERADMIN` or `TEACHER` to an arbitrary account.
- **No `ALLOW_DEMO_SEED` dependency, no `NODE_ENV` exception**, so it is safe in production where `seed.js` refuses to run.
- **Fails closed.** Missing `DATABASE_URL`, an unknown flag, a missing role or a permission outside the catalogue exits non-zero before any grant rewrite; the seed only ever adds rows, so a partial run is a consistent prefix that a re-run completes.
- **`TEACHER` is created with the 12 owner-approved academic permissions** (updated 2026-11-02, `A-1-c`); it still holds no platform permission.

## 4. Commands and required environment

Production order (release job, after `prisma migrate deploy`):

```bash
cd backend
export DATABASE_URL='postgresql://...'   # same value the API uses
npm run seed:roles                      # apply; creates roles/permissions/grants only
npm run seed:roles -- --dry-run         # optional preview
```

Required environment: **`DATABASE_URL`** only. No `ALLOW_DEMO_SEED`, no `NODE_ENV` special case, no credential variable.

Then either create the first account (§5) or grant roles to an account that already exists (the legacy additive mode):

```bash
# requires an existing account
npm run role:assign -- --email operator@example.com --role SUPERADMIN
npm run role:assign -- --email operator@example.com --role TEACHER

# configuration form
ROLE_BOOTSTRAP_EMAIL=operator@example.com ROLE_BOOTSTRAP_ROLE=TEACHER npm run role:assign

# preview
npm run role:assign -- --email operator@example.com --role TEACHER --dry-run
```

Both roles are required by the owner's requirement (one account, both capabilities). Running the command twice is safe and prints `Already assigned`.

**Audit trail (legacy mode).** Each change writes an `AuditLog` row with `action: UPDATE_ROLE`, `details.context: 'owner_role_bootstrap'`, the target email, the role and `created: true|false`.

## 5. One-time first-account creation

The creation mode creates the account **and** its two roles in one atomic operation. It exists because the previously documented sequence — "the operator registers through `/auth/register`, then `npm run role:assign`" — was **wrong**: there is no `/auth/register` route in `backend/src/modules/auth/routes/auth.routes.js`, and self-registration was removed.

### 5.1 Exact invocation

Every one of the four flags is mandatory; omitting any of them aborts before any database write.

```bash
cd backend
export DATABASE_URL='postgresql://...'
export AUTH_PEPPER='...'                 # the same pepper the API boots with

printf %s "$BOOTSTRAP_PASSWORD" | npm run role:assign -- \
  --create-account \
  --confirm-bootstrap \
  --password-stdin \
  --email operator@example.com
```

Direct invocation without npm:

```bash
printf %s "$BOOTSTRAP_PASSWORD" | node scripts/assign-role.js \
  --create-account --confirm-bootstrap --password-stdin --email operator@example.com
```

On success, and only after the transaction commits:

```
Created account operator@example.com (<uuid>) with roles SUPERADMIN, TEACHER.
Audit context: owner_bootstrap_create · bootstrapId: <uuid>
Sign in and change the password immediately.
```

### 5.2 Password handling

- `--password-stdin` is the **only** accepted channel. A password is never read from an argument, and `--password` / `--password-hash` are rejected as unknown arguments — the flag name is reported, the value is never echoed.
- The whole of stdin is read and **exactly one** trailing line terminator is removed: LF, or the Windows CRLF (so a CRLF pipe cannot leave a stray `\r` inside the password). A lone trailing CR is kept, and nothing else is trimmed — a password that legitimately ends with a space keeps it.
- The password is validated against the same five rules the HTTP boundary enforces (`modules/auth/schemas/auth.schemas.js`): minimum 12 characters, at least one uppercase, one lowercase, one digit and one special character.
- It is hashed with the application's own `hashPassword` (Unicode normalisation + `AUTH_PEPPER` + Argon2), **before** the transaction opens, so the advisory lock is not held across a deliberately slow hash.
- The plaintext value is never written to stdout, stderr, the database or the audit details. Validation messages describe the rule that failed, never the submitted value.
- If stdin is a terminal the CLI **refuses to read it** and exits non-zero without hashing or touching the database. Reading a terminal would echo the value and block until end-of-input, so the operator would see an apparent hang with the password on screen. There is deliberately no interactive prompt; pipe the value instead.

> **Drift risk (documented, not hidden).** `auth.schemas.js` does not export its `passwordSchema`, and that file is out of scope for this change, so the five rules are duplicated in `scripts/lib/bootstrap-cli.js`. If the HTTP policy changes, this constant block must change with it.

### 5.3 What is created

| Field | Value |
| --- | --- |
| `users.email` | the validated, lowercased, trimmed `--email` value |
| `users.password` | Argon2 hash of the peppered password |
| `users.isActive` | `true` — required for login |
| `users.emailVerified` | left at the schema default (`null`) |
| `user_role_assignments` | exactly two rows: `SUPERADMIN` and `TEACHER` |
| `assignedById` (both rows) | `null` — no authenticated application actor exists during bootstrap |

`emailVerified` is deliberately **not** set. Password login does not require it: `auth.service.js` checks `lockUntil`, then `isActive`, then `password`, and `emailVerified` only selects which of two inactive-account error messages is returned. An active account with a valid password therefore signs in with `emailVerified: null`. The one visible consequence is that the admin signup statistics (`admin.service.js`, which filters on `emailVerified: { not: null }`) do not count the bootstrapped account.

### 5.4 Rejections

The creation mode refuses, with a non-zero exit and no write, when:

- `--create-account` is given without `--confirm-bootstrap`, without `--password-stdin`, or without `--email`;
- `--password-stdin` is given without `--create-account`;
- `--role` is given (the bootstrap always assigns exactly `SUPERADMIN` + `TEACHER`);
- `--dry-run` is given (deliberately not supported in creation mode);
- an unknown argument, a missing flag value, a positional token or an invalid email is present;
- the password fails any policy rule;
- an account already exists for that email — it is never reused, promoted or modified;
- a `SUPERADMIN` role assignment already exists;
- a previous bootstrap marker exists (§6.2);
- the `SUPERADMIN`/`TEACHER` role rows are absent from the catalogue.

## 6. Transaction, advisory lock and the two guards

### 6.1 One interactive transaction

`validateBootstrapFlags` and `validatePasswordPolicy` run entirely **before** the database is touched. The eligibility checks and every write then happen inside a single Prisma **interactive** transaction (`prisma.$transaction(async (tx) => …)`) against the same connection:

1. `SELECT pg_try_advisory_xact_lock(773311001) AS locked`
2. reject if an account already exists for the email
3. reject if any `SUPERADMIN` role assignment exists
4. reject if the historical marker exists (§6.2)
5. load the `SUPERADMIN` and `TEACHER` role rows
6. create the user, create the two assignments, create the audit row
7. commit

A throw at any step rolls the whole transaction back, so a partial bootstrap (account without roles, or roles without an audit row) cannot be committed.

**The advisory lock.** `pg_try_advisory_xact_lock` is called as the first statement of the transaction, with the fixed key `773311001`:

- it is the transaction-scoped variant, so PostgreSQL releases it automatically on `COMMIT`, on `ROLLBACK` and when the connection dies — a killed process cannot leave a stale lock;
- it is the non-blocking (`try`) variant, so a second bootstrap fails immediately instead of queueing behind the first and then finding the guards satisfied;
- **the key must never change.** PostgreSQL excludes only sessions contending for the *same* key; two builds using different keys could bootstrap concurrently.

The lock key and the marker string are exported as `BOOTSTRAP_LOCK_KEY` and `BOOTSTRAP_CONTEXT` from `scripts/lib/bootstrap-cli.js`, which is the single place they are defined.

### 6.2 The two guards, and the honest limit of their guarantee

**Guard 1 — no `SUPERADMIN` assignment may exist.** If any user already holds `SUPERADMIN`, the system is initialised and the bootstrap refuses.

**Guard 2 — no historical bootstrap marker may exist.** The CLI refuses if any `audit_logs` row has `action = 'UPDATE_ROLE'` and `details->>'context' = 'owner_bootstrap_create'`.

Guard 2 is required because guard 1 is **not monotonic**. The application provides `removeUserRole`, `updateUserRole` (replace-all) and `removeMember` (downgrade to `USER`), any of which can strip the last `SUPERADMIN`. Without the marker, removing `SUPERADMIN` would silently re-authorise a fresh bootstrap create.

> **This protection is application-level, not database-enforced.** `audit_logs` has no unique constraint, no exclusion constraint and no database trigger on the marker. Nothing in the schema can prevent a second `owner_bootstrap_create` row. The guarantee is therefore **at most once**, and it holds only as long as the marker row survives and the lock key is unchanged.
>
> **A direct database operator bypasses every safeguard here.** Anyone with `DELETE`/`UPDATE` on `audit_logs`, or the ability to run the create statements themselves, can defeat the marker and the lock entirely. This CLI protects against concurrent or repeated *application-level* bootstrap runs, not against an operator with write access to the database.

Removing `SUPERADMIN` — through the admin API, through the legacy `npm run role:assign` only ever *adding*, or through SQL — does **not** re-authorise account creation. While the marker exists, the create mode keeps refusing. Re-enabling it would require deliberately deleting or altering the marker row, which is an out-of-band operator action that leaves no record of itself.

## 7. Audit event

Exactly one `audit_logs` row is written, by a direct `tx.auditLog.create()` call inside the transaction. It deliberately does **not** use `AuditService.log()`, which catches and swallows its own errors and would therefore let the transaction commit an unaudited bootstrap.

| Column / key | Value |
| --- | --- |
| `userId` | `null` — no authenticated actor exists during bootstrap |
| `action` | `UPDATE_ROLE` |
| `details.context` | `owner_bootstrap_create` (the historical marker) |
| `details.bootstrapId` | a fresh `randomUUID()`, the correlation id for this run |
| `details.targetUserId` | the id of the account that was created |
| `details.targetUserEmail` | the created account's email |
| `details.roles` | `["SUPERADMIN", "TEACHER"]` |
| `details.accountCreated` | `true` |
| `details.actor` | `"cli"` |
| `ipAddress`, `userAgent` | not set — there is no HTTP request |

`bootstrapId` is printed on success and is the value to search for when auditing or repairing a run.

Note the two contexts are distinct and must not be conflated: `owner_role_bootstrap` is written by the **legacy additive** mode and is not a bootstrap marker; `owner_bootstrap_create` is written only by the account-creation mode.

## 8. Failure, retry and recovery

- Any failure exits non-zero. Nothing is printed as success unless the transaction committed.
- A crash, a lost connection or a failed audit insert leaves **no** partial state: the transaction rolls back, so no account, no assignments and no marker remain. Re-running is safe.
- A *successful* run leaves the marker, so a second run refuses with "A previous bootstrap is recorded". That is the intended terminal state, not an error to work around.
- `npm run seed:roles` is idempotent and never reads credentials, so it can be re-run at any time.

| Situation | Action |
| --- | --- |
| Password lost | Use the existing `/auth/forgot-password` email flow. The CLI has no password-reset option. |
| MFA device lost | Use the existing MFA recovery codes / `ADMIN`-assisted reset endpoints already in the product; no new route was added. |
| The bootstrapped account still exists but roles are wrong | `npm run role:assign` to add the missing role, or `DELETE /api/admin/users/:userId/roles/:roleId` (SUPERADMIN actor) to remove one. Do **not** re-run the creation mode — the account already exists and it will be refused. |
| The account was deleted but the marker remains | The create mode refuses. Recreate the account first, then use `npm run role:assign`; the marker is not a reason to delete audit history. |
| No account anywhere has `SUPERADMIN`, no marker exists | Run the creation mode (§5) for a fresh account, or `npm run role:assign -- --email <existing-account> --role SUPERADMIN` from a host with `DATABASE_URL`. Neither requires a session. |
| Role catalogue missing after a restore | Re-run `npm run seed:roles`; it recreates only what is absent. |
| A bootstrap was run by mistake and must be undone | Delete the created account's `user_role_assignments` rows and the account itself, then decide explicitly about the marker row. Deleting the marker re-authorises another creation run — record that decision outside this CLI. |

## 9. Verification performed

Against the project's PostgreSQL 17 database, with the 14 pre-existing accounts untouched:

- Two consecutive `prisma/seed-roles.js` runs: 0 roles, 0 permissions and 0 grants created on the second pass; role count unchanged.
- Role IDs, `role_permissions` pairs and all `user_role_assignments` rows identical before and after both runs.
- No user row created; the demo accounts (`superadmin@`/`admin@`/`user@example.com`) were not touched.
- `DATABASE_URL` unset, unknown flag, conflicting `--email`/`ROLE_BOOTSTRAP_EMAIL`, and missing `--role` all exit non-zero with no writes.
- Promoting a `SUPERADMIN` account to `TEACHER` leaves `SUPERADMIN` in place; re-running reports `Already assigned` and keeps exactly one row.

Test counts and the full-suite result are recorded in `task.md`.

### 9.1 Verification of the creation mode (2026-11-05, D6)

- **Executed:** `npx vitest run src/__tests__/bootstrap-cli-helpers.test.js` — the pure helper contract (flag parsing, flag combinations, email validation and normalisation, password policy, absence of the password in messages, and the fixed role/marker/lock constants), plus static assertions that the helper source imports no Prisma client, no `DATABASE_URL`, no `AUTH_PEPPER`, no filesystem/network module, no hashing library and no child process.
- **Executed:** `npx vitest run src/__tests__/middleware.test.js` — unrelated permission middleware, re-run to confirm the change did not disturb an existing DB-free suite.
- **Written but NOT executed:** every database-backed creation-mode test in `src/__tests__/a1h-role-seed.test.js` (§10). Executing them requires a PostgreSQL server and is a separate authorisation.
- **Not executed, by design:** the production bootstrap itself.

### 9.2 Runtime-safety review (2026-11-05, D6.1)

- **Defect found and fixed.** `readPasswordFromStdin()` used to print a warning when stdin was a terminal and then read it anyway. Reading a terminal blocks until end-of-input while echoing every character, so the operator saw an apparent hang with the password on screen — and the value could also have been captured by terminal scrollback. The CLI now **refuses a terminal outright** and exits non-zero before hashing or any database work. No interactive prompt was introduced.
- **Terminator handling made testable.** The LF / CRLF logic was extracted to the pure, exported `stripSingleLineTerminator()` and is covered by focused unit tests (LF, CRLF, a lone CR, a run of terminators, a legitimate trailing space, empty input, and the case where a terminator must not inflate a too-short password past the minimum).
- **Re-verified statically:** the advisory lock is the first SQL statement inside the transaction; the key is still `773311001n`; the `SUPERADMIN` guard and the historical-marker guard both run after the lock; the account, both assignments and the audit row are written through the same `tx`; the audit row uses `tx.auditLog.create()` directly; the success output happens only after the transaction resolves; and there is no retry path that could skip either guard.
- **Still requires a separately authorized database-backed run:** everything listed in §10, plus proof that PostgreSQL actually refuses the second concurrent bootstrap.

## 10. Database-backed tests (implemented, not executed)

`backend/src/__tests__/a1h-role-seed.test.js` now also covers, against a real PostgreSQL database:

1. a successful bootstrap — one active account, `emailVerified: null`, an Argon2 hash rather than the submitted value, exactly `SUPERADMIN` + `TEACHER`, both `assignedById: null`, and exactly one audit row with `userId: null` and a UUID `bootstrapId`;
2. malformed creation invocations rejected before any write, including a password passed as an argument (asserting it never reaches stderr);
3. rejection when a `SUPERADMIN` assignment already exists;
4. rejection on the historical marker **alone**, with no `SUPERADMIN` remaining — the case that pins down the non-monotonic guard;
5. full rollback when the audit insert fails, using a **temporary PostgreSQL trigger** on `audit_logs`;
6. two concurrent bootstrap processes, exactly one of which succeeds;
7. the legacy additive mode unchanged.

Three safety properties are built into that file and must be preserved:

- The creation-mode tests declare themselves with `it.skipIf(...)` after probing the host database once, before the tests are declared. A database that already holds a `SUPERADMIN` assignment or a marker row **skips** them rather than asserting against unrelated state. A probe failure also skips (fails closed).
- The audit-failure trigger is a schema change, so it is gated behind `A1H_DISPOSABLE_DB=1`. Without that variable the test is skipped, and the trigger is dropped in a `finally` block.
- Every creation test removes the account and the marker row it created, so the rest of the suite is unaffected.

**CI isolation (Slice 16).** Because this file spawns the role-seed CLI and can delete users, audit rows and refresh tokens, it is excluded from the shared Redis-mode suite and from the memory-mode suite — both set `VITEST_EXCLUDE_A1H=1` (see `backend/vitest.config.js`) — and runs in its own `a1h-role-seed` job against a PostgreSQL service created for that job alone (`topos_ci_a1h`, no volume), where `A1H_DISPOSABLE_DB=1` is scoped to that single step. It is the only place in the repository where that flag is assigned. The job deliberately has no Redis: the file talks to PostgreSQL through a raw `pg` Client and the seed CLIs require only `DATABASE_URL`. The guard above is unchanged — the flag is still what makes the destructive case runnable, and the flag is still set nowhere a real database could be reached.

The bootstrap audit row carries `userId: null`, so the suite's existing cleanup (which deletes audit rows by `userId`) cannot see it; the file deletes those rows by `details->>'targetUserId'` instead.

## 11. Still unresolved (unchanged by A-1-h)

- Resolved 2026-11-02: the 12-permission `TEACHER` set (`A-1-c`), `publish-results` (`A-1-d`), `appeals/decide` (B-3).
- Any academic route, model, controller or UI (Phase 1), and `/teacher` routing (`A-1-i`).
- B-2 self-assignment / last-`SUPERADMIN` guards.
- Whether the operator's account has actually been created in production: **not executed**. The command is ready; running it against production is an owner action.
- Database-backed verification of the creation mode: **implemented, not executed** (§10).
- The marker's durability: nothing in the application or the schema prevents an operator from deleting or editing `audit_logs` rows, and no audit-retention policy exists. The at-most-once guarantee inherits that weakness and is documented rather than mitigated.
