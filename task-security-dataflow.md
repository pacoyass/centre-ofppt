# task-security-dataflow — DAL/DTO hardening + agent-kit repairs

**Status:** Phase 1 ✅ Done · Phase 2 ✅ Done · Phase 3 ✅ Done (2026-11-03)
**Owner authorization:** limited scope — DAL/DTO hardening and agent-kit repairs only.
**Related:** `AGENTS.md` §"Data Flow & Form Mutation Rule", §"Data Security Rules (Next.js 16)" rules 1–2.

## Goal

Make the three remaining data-access modules comply with the new `AGENTS.md`:

1. every DAL/DTO module carries `import "server-only"`;
2. every DAL response is explicitly mapped to a DTO before it reaches a component;
3. no webhook signing secret, API-key hash, webhook payload/response body or other
   internal field can reach a page or client component through an ordinary
   list/read response.

## Authorized changes

| # | File | Change |
| --- | --- | --- |
| 1 | `frontend/data-access/admin/dal.js` | add `import "server-only"`; map the backend stats payload through the new DTO |
| 2 | `frontend/data-access/admin/dto.js` | **new** — whitelist mapper for stats, recent users and recent activity |
| 3 | `frontend/data-access/api-keys/dal.js` | map the backend key list through the new DTO |
| 4 | `frontend/data-access/api-keys/dto.js` | **new** — whitelist mapper; never emits `keyHash`, `key`, `scopes`, `createdBy` |
| 5 | `frontend/data-access/webhooks/dal.js` | map webhooks and webhook logs through the new DTO |
| 6 | `frontend/data-access/webhooks/dto.js` | **new** — whitelist mappers; **never** emits `secret`, `userId`, `payload`, `responseBody` |
| 7 | `frontend/__tests__/data-access-dto.test.js` | **new** — focused leak tests (DTO + DAL level) |
| 8 | `ARCHITECTURE.md`, `CODEBASE.md` | **new** — verified repository maps required by `AGENTS.md` |
| 9 | `AGENTS.md` | correct the script inventory (2 of the 12 referenced scripts are absent) |

## DTO field sets (derived from the actual consumers, not invented)

### `admin` — consumed by `actions/admin.js` → `app/admin/page.jsx` → `AdminDashboardClient`

| Backend field | DTO field | Consumer evidence |
| --- | --- | --- |
| `totalUsers`, `activeUsers`, `inactiveUsers`, `lockedUsers`, `emailVerified`, `mfaEnabled`, `mfaAdoptionRate`, `newUsers24h`, `newUsers7d`, `newUsers30d`, `failedLogins24h`, `activeSessions` | same names | `AdminDashboardClient` stat cards |
| `recentUsers[{id,name,email,role,mfaEnabled,createdAt}]` | mapped subset | recent-users table (`u.*`) |
| `signupsByDay[{date,count}]` | mapped subset | area chart |
| `recentActivity[{id,action,createdAt,ipAddress,user.name}]` | mapped subset (`user` → `{ name }`) | activity feed (`log.*`) |

Everything else is dropped by whitelisting (the mapping is allow-list, not spread).

### `api-keys` — consumed by `actions/api-keys.js` → admin/superadmin pages → `ApiKeyList`

`id, name, keyPrefix, isActive, expiresAt, lastUsedAt, createdAt` only.
**Never** `keyHash`, `key`, `scopes`, `createdBy`, `updatedAt`.

### `webhooks` — consumed by `actions/webhooks.js` → `WebhookList` / `WebhookLogViewer`

Webhook: `id, url, events, isActive, createdAt`.
**Never** `secret`, `userId`, `user`, `lastDeliveryError`.

Log: `id, eventType, responseStatus, duration, error, createdAt`.
**Never** `payload`, `responseBody`, `webhookId`, `attempt`.

Pagination envelope for logs: `{ logs, total, page, limit, totalPages }` with `logs` mapped.

## One-time webhook secret flow — preserved, not routed through a DTO

`regenerateWebhookSecret` (action) returns `{ success, message, secret }` directly from the
backend response; `WebhookList` renders it once behind a Show/Hide toggle. This flow is
**untouched**. The new DTO is only used by `getWebhooksDAL` / `getWebhookLogsDAL`, so a
secret can never appear in a list/read response.

**Reported, not fixed (out of scope):** `createWebhook` and `updateWebhook` actions return
the raw backend object as `webhook` (`actions/webhooks.js:44`, `:84`), which carries
`secret`. Fixing that requires the deferred actions refactor; recorded as a follow-up.

## Explicitly out of scope (recorded, no permanent exceptions created)

- `lib/session.js` transport, `proxy.js` session transport.
- Client-side route-handler fetching (`NotificationBell`, `NotificationsPage`,
  `ReactivationBanner`, `use-check-session`) and notification polling/badges.
- `actions/api-keys.js`, `actions/notifications.js`, `actions/webhooks.js`,
  `actions/auth-queries.js`, `actions/auth.js`.
- Moving CSRF/session verification into DAL transports.
- Authentication, authorization, cookies, sessions, backend APIs, webhook-secret
  semantics, schema/migrations, multi-tenancy.

## Tests

`frontend/__tests__/data-access-dto.test.js`:

1. `mapToWebhookDTO` drops `secret`, `userId`, `lastDeliveryError`; keeps the UI fields.
2. `getWebhooksDAL` (mocked fetch returning a secret-bearing payload) returns no `secret`
   anywhere in the serialized result.
3. `mapToWebhookLogDTO` drops `payload` and `responseBody`.
4. `getWebhookLogsDAL` returns the mapped page envelope and no `payload`/`responseBody`.
5. `mapToApiKeyDTO` drops `keyHash`, `key`, `scopes`, `createdBy`.
6. `getApiKeysDAL` returns no `keyHash` for either role path.
7. `mapToAdminStatsDTO` keeps the dashboard fields and drops unknown/raw extras;
   `recentActivity.user` is reduced to `{ name }`.

## Verification

```
cd frontend && npm test
cd frontend && npm run lint
cd frontend && npm run build
```

(Windows/Vitest timeouts: `--hookTimeout 120000 --testTimeout 60000`.)

## Risks and rollback

- Risk: a consumer relied on a field the DTO drops. Mitigated by the consumer inventory
  above — each of the three modules has exactly one consumer chain.
- Risk: `server-only` breaks a client import. No client component imports these modules
  (verified by grep); the build check confirms it.
- Rollback: revert the three DAL files to their previous bodies; the DTO modules are new
  files and can be deleted; no data or schema is touched.

---

## Phase 2 — webhook secret policy (In Progress)

**Authorized policy:** one-time secret on create, no secret in update or list responses, one-time secret on
regeneration with an audit record, and no client-supplied secret in the create schema.

| # | File | Change |
| --- | --- | --- |
| 1 | `backend/src/modules/auth/services/webhook.service.js` | `toPublicWebhook()` helper; create returns `{ webhook, secret }`; list and update use an explicit metadata `select`; regeneration writes audit + activity (webhook id only) |
| 2 | `backend/src/modules/auth/controllers/webhook.controller.js` | create returns `{ data: { webhook, secret } }`; update returns `{ data: webhook }` |
| 3 | `backend/src/core/utils/audit.service.js` | add `REGENERATE_WEBHOOK_SECRET` audit action constant |
| 4 | `backend/src/modules/auth/schemas/webhook.schemas.js` | remove the ignored client-supplied `secret` |
| 5 | `frontend/actions/webhooks.js` | create returns `{ success, message, webhook, secret }`; update returns `{ success, message }` only |
| 6 | `frontend/components/webhooks/SecretReveal.jsx` | **new** — shared masked reveal with copy + warning |
| 7 | `frontend/components/webhooks/WebhookForm.jsx` | display the one-time secret after create; refresh the route once |
| 8 | `frontend/components/webhooks/WebhookList.jsx` | sync list state from server props (new webhook appears without reload); reuse `SecretReveal` for regeneration |
| 9 | `backend/src/__tests__/webhook-secret-contract.test.js` | **new** — API contract + audit tests against real PostgreSQL |
| 10 | `frontend/__tests__/webhook-secret-ui.test.jsx` | **new** — create reveal, copy, list refresh, update, regenerate, remount |

**Excluded:** delivery/signing/queue behaviour, auth/session/CSRF, unrelated actions, schema/migrations, new dependencies,
production deployment.

**Compatibility finding:** no repository consumer reads `secret` from create/update/list responses. The frontend actions were
the only consumers and they ignored the field. `api_contracts.md` does not document webhook response shapes. Repository
inspection cannot prove that no undocumented external client exists.

### Phase 2 — verification results

| Gate | Command | Result |
| --- | --- | --- |
| New backend contract tests | `vitest run src/__tests__/webhook-secret-contract.test.js` | 6/6 pass (real PostgreSQL) |
| New frontend UI tests | `vitest run __tests__/webhook-secret-ui.test.jsx` | 7/7 pass |
| New frontend action tests | `vitest run __tests__/webhook-actions-contract.test.js` | 5/5 pass |
| Full backend suite | `vitest run` | 32 files passed, 2 skipped; 400 passed, 13 skipped, 0 failed |
| Backend suite without env-dependent suites | `vitest run --exclude redis-* --exclude docker-entrypoint` | 31 files, 395 passed, 6 skipped, **exit 0** |
| Full frontend suite | `vitest run` | 7 files, 80/80 pass, exit 0 |
| Biome (frontend) | `biome check .` | 164 files, exit 0 |
| Biome (backend, changed files) | `biome check <5 files>` | exit 0 |
| Frontend build | `next build` | exit 0 |
| Backend build | `node -e "..."` | documented no-op, exit 0 |

The full backend run exits 1 only because the skipped Redis suites log an unhandled `ioredis`
`ECONNREFUSED 127.0.0.1:6399` (Redis is not running on this host); with those environment-only
suites excluded the run exits 0.

---

## Phase 3 — atomic rotation audit, Option D (Done, 2026-11-03)

**Approved policy:** the primary security audit is atomic with the secret rotation; the secondary activity
log remains best-effort and runs only after commit. Applies to `regenerateSecret` only.

| # | File | Change |
| --- | --- | --- |
| 1 | `backend/src/modules/auth/services/webhook.service.js` | `regenerateSecret`: `prisma.$transaction([webhook.update, auditLog.create])`; sanitised 500 on failure; activity after commit; no `AuditService.log` inside the transaction |
| 2 | `backend/src/__tests__/webhook-secret-rotation.test.js` | **new** — rollback, activity-failure, secret-absence, concurrency (real PostgreSQL + targeted spies) |

**Transaction shape:** array form, matching the existing convention at `auth.controller.js:743`,
`auth.service.js:1406` and `invitation.service.js:189`. The audit row is inserted with the transaction
client semantics of the array; `AuditService.log` is deliberately not used because it swallows failures.

**Tests:** rollback on audit failure (real DB), activity failure non-fatal, no secret in either record,
activity not written after rollback, concurrency limitation documented.

**Excluded:** every other `AuditService.log` caller, create/update/list, delivery/signing/retry, schema,
migrations, dependencies, auth/session/CSRF/RBAC, deployment.

### Phase 3 — verification results

| Gate | Command | Result |
| --- | --- | --- |
| New rotation tests | `vitest run src/__tests__/webhook-secret-rotation.test.js` | **5/5 pass**, exit 0 (real PostgreSQL) |
| Webhook security suites | rotation + contract + a1f + ssrf + queue + dedup | **73/73 pass**, exit 0 |
| Full backend suite | `vitest run` | **33 files passed, 2 skipped; 405 passed, 13 skipped, 0 failed; exit 0** |
| Biome (changed files) | `biome check webhook.service.js webhook-secret-rotation.test.js` | exit 0 |

The two skipped files are environment-dependent (`docker-entrypoint.test.js` needs Docker,
`redis-recovery-app.test.js` needs Redis on `127.0.0.1:6399`). They are skipped, not failing, and
the full run exited 0.

**Rollback evidence (real database):** `webhook-secret-rotation.test.js` forces the audit insert to
fail inside the transaction (`select 1/0` as a PrismaPromise) and then asserts: HTTP 500 with the
generic message, no `secret` anywhere in the body, the database row still holds the previous secret,
and neither an audit nor an activity row was written.

**Non-fatal activity evidence (real database):** the activity insert is forced to fail after commit;
the response is 200 with the new secret, the row holds the new secret, the audit row exists, and the
activity row is absent.
