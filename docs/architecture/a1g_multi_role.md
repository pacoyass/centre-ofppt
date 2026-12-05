# A-1-g — Multi-Role Account Support (IMPLEMENTED)

**Status:** implemented and tested 2026-11-02.
**Scope:** role **representation** only. This document records what exists in code; it does not approve any academic permission mapping.

---

## 1. What is implemented

| Area | Implemented |
| --- | --- |
| Schema | `User.roleId` **removed**. New join model `UserRoleAssignment` → table `user_role_assignments` (`id`, `userId`, `roleId`, `assignedAt`, `assignedById`), `UNIQUE (userId, roleId)`, FK `userId`/`roleId` `ON DELETE CASCADE`, FK `assignedById` `ON DELETE SET NULL`, indexes on all three. |
| Migration | `20261102090000_a1g_multi_role_assignments`. Creates the table, **backfills every `users.roleId` 1:1**, inserts the `TEACHER` role row (idempotent `ON CONFLICT`), then drops the `users.roleId` FK, index and column. Existing roles and `role_permissions` are untouched. |
| Authorization context | `authenticate` loads **all** assignments with their role permissions, re-derived from the database on every request. `req.user.roles` is the full set, `req.user.permissions` is the union, `req.user.role`/`roleId` are the highest-precedence role kept for legacy consumers. |
| `authorize(...roles)` | Passes when **any** assigned role is in the list. `authorize('TEACHER')` and `authorize('SUPERADMIN')` both succeed on one account. |
| `requirePermission(name)` | Bypass for `ADMIN`/`SUPERADMIN` unchanged; otherwise checks the union of all assigned roles. |
| Token claims | Access tokens carry `role`, `roles`, `roleId` for frontend routing only. Backend authorization never trusts them — a grant or revocation applies on the next request. |
| API | `PATCH /api/admin/users/:userId/role` keeps its replace-all contract. New `POST /api/admin/users/:userId/roles` (additive, idempotent) and `DELETE /api/admin/users/:userId/roles/:roleId` (removes one role, keeps the others). `SUPERADMIN` and `TEACHER` may only be granted/removed by a `SUPERADMIN` actor. |
| Frontend | `lib/roles.js` (`getUserRoles`, `hasRole`, `requireRole`, `getPostLoginUrl`, `getRoleSecurityUrl`) and `proxy.js` consume the role array; the profile DTO exposes `roles`. No UI or route was added. |

## 2. Effective permissions

```
permissions(user) = ⋃ { p | p ∈ permissions(role) for role ∈ roles(user) }
```

Duplicate permission names are de-duplicated. A user with `SUPERADMIN` + `TEACHER` keeps both capabilities in one session: no switching, no second login, no second account.

## 3. TEACHER role availability

`TEACHER` exists as a `user_roles` row (`isSystem: true`) created by the migration (and by `prisma/seed.js` for local development). **It carried zero permissions until 2026-11-02**, when the owner approved and the seed applied the 12 academic permissions (`academic_permission_policy_mvp_proposal.md`). No academic route exists yet, so those grants are not enforced.

## 4. Owner assignment procedure (no second approver)

```bash
cd backend
node scripts/assign-role.js --email <owner-email> --role TEACHER
# or
npm run role:assign -- --email <owner-email> --role TEACHER

# configuration alternative
ROLE_BOOTSTRAP_EMAIL=<owner-email> ROLE_BOOTSTRAP_ROLE=TEACHER node scripts/assign-role.js
```

- The email and the role both have **no default** and must be supplied explicitly; nothing is hardcoded. Conflicting flag/environment values abort, and `--dry-run` previews without writing (A-1-h).
- Runs directly against PostgreSQL with the deployment's `DATABASE_URL`; there is no HTTP endpoint and no second-approver step.
- Idempotent: an existing assignment is reported as `Already assigned` and no duplicate row can be created (`UNIQUE (userId, roleId)`).
- Existing roles (including `SUPERADMIN`) are never modified or removed.
- Each run writes an `AuditLog` row (`UPDATE_ROLE`, `context: owner_role_bootstrap`).
- On a database without the role catalogue, run the production-safe seed first: `npm run seed:roles` (A-1-h, `a1h_role_seed_bootstrap.md`).

## 5. Still unresolved (deliberately untouched)

- The 17-permission `TEACHER` set was **superseded**: the owner approved 12 academic permissions on 2026-11-02 and they are seeded (`academic_permission_policy_mvp_proposal.md`).
- `publish-results` → `assessments:write` (`A-1-d`, approved and applied).
- `appeals/decide` → `appeals:write` (B-3, approved and applied).
- No academic route, model, controller or UI was created.
- B-2 (self-assignment / last-`SUPERADMIN` guards for existing roles) was **not** changed.
- ~~`/teacher` routing and `/teacher/security` do not exist (`A-1-i`).~~ **Corrected 2026-11-05:** both now exist (`A-1-i`, 2026-11-02), and their behaviour was **partially verified live** in the 2026-11-05 Phase 1.8 controlled run (**`PARTIALLY VERIFIED — NOT ACCEPTED`**; see `task.md`). **Authorisation status: AUTHORIZED — 2026-11-05.** The owner adopted the **existing** `TEACHER` routing branches in `frontend/lib/roles.js`, the **existing** `TEACHER` routing branch in `frontend/proxy.js`, the **existing** `/teacher` shell, and the **live browser verification** of `A-1-i`. **Authorization is not acceptance:** the behaviour is verified only **partially**, so Phase 1.8 remains **`PARTIALLY VERIFIED — NOT ACCEPTED`** and this workshop page is **not** technically accepted.

## 6. Verification

- Migration applied to the local PostgreSQL 17 database: 14/14 pre-existing users kept their role, `users.roleId` dropped, 14 assignment rows, `TEACHER` role present with 0 permission rows.
- `backend/src/__tests__/multi-role-db.test.js`: 13 tests against the real database (persistence, uniqueness, aggregation, removal, refresh rotation, API self-escalation, bootstrap idempotency).
- Full backend and frontend suites, Biome and `next build` run as recorded in `task.md`.
