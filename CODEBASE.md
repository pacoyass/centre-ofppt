# CODEBASE.md — File Dependency Map

> Verified against this checkout on 2026-11-02. Read this before modifying a file that
> other files import; update every dependent file in the same change.

## 1. Frontend data flow (UI → Actions → DAL → DTO)

```
app/**/page.jsx ──► actions/*.js ──► data-access/<domain>/dal.js ──► dto.js ──► backend
      ▲                                   │
components/**  ◄──────────────────────────┘ (DTO objects only)
```

### Per-domain edges

| Domain | DAL | DTO | Action(s) | Consumers |
| --- | --- | --- | --- | --- |
| auth | `data-access/auth/dal.js` | `auth/dto.js` | `actions/auth.js`, `actions/auth-queries.js` | `app/account/**`, `app/teacher/**`, `lib/session.js`, `proxy.js`, route handlers |
| admin | `data-access/admin/dal.js` | `admin/dto.js` | `actions/admin.js` | `app/admin/page.jsx` → `components/admin/AdminDashboardClient.jsx` |
| notifications | `data-access/notifications/dal.js` | `notifications/dto.js` | `actions/notifications.js` | `components/notifications/*`, `app/api/notifications/**` |
| superadmin | `data-access/superadmin/dal.js` | `superadmin/dto.js` | `actions/superadmin.js` | `app/superadmin/**`, `components/superadmin/*` |

**Invariants**

1. Every DAL/DTO module starts with `import "server-only";`.
2. A DAL returns DTOs only — never a raw backend object.
3. DTO field sets are allow-lists derived from the consumer; adding a field means adding it
   to the mapper, not spreading the source object.
4. UI components import from `@/actions/*`, never from `@/data-access/*`.

**Sensitive fields that must never appear in a DTO**

No domain currently bridges a credential-bearing row. The `webhooks`, `webhook_logs` and
`api_keys` tables were removed with the commercial feature cleanup, and every surviving
`dto.js` is a pure allow-list that never names `password`, `mfaSecret`, a token hash or a
signing secret. There is consequently **no sanctioned DTO bypass** today — the former
one-time reveal (`actions/webhooks.js#regenerateWebhookSecret`) is gone with the feature.

## 2. Backend request path

```
src/index.js (helmet, cors, cookieParser, rate limits, CSRF)
   └─ routes/*.routes.js
        └─ authenticate  (core/middlewares/auth.middleware.js)
             └─ authorize / requirePermission
                  └─ controllers/*.controller.js
                       └─ services/*.service.js
                            └─ prisma (core/config/prisma.js) → PostgreSQL
```

| File | Depends on | Imported by |
| --- | --- | --- |
| `core/config/index.js` | `dotenv`, `zod` | almost everything |
| `core/errors/errors.js` | — | controllers, services, middleware |
| `core/middlewares/error.middleware.js` | `errors.js`, `config`, `logger` | `src/index.js` |
| `core/middlewares/auth.middleware.js` | `prisma`, `errors`, `security/roles`, `utils/auth`, `api-key.middleware` | every router |
| `core/middlewares/csrf.middleware.js` | `csrf-csrf`, `config` | `src/index.js` |
| `core/utils/auth.js` | `config`, `paseto`, `argon2` | auth service, middleware, tests |
| `modules/auth/routes/*.routes.js` | controllers, schemas, middlewares | `src/index.js` |
| `modules/auth/services/auth.service.js` | `utils/auth`, `prisma`, device/audit/activity services | auth controller |
| `prisma/schema.prisma` | — | Prisma client, services, tests |

## 3. Change-impact rules

| If you change… | Update together |
| --- | --- |
| `prisma/schema.prisma` | migration (append-only), affected services, DTOs, tests |
| `core/utils/auth.js` token claims/verifiers | `auth.service.js` issuance sites, `auth.middleware.js`, `token-claims.test.js` |
| `auth.middleware.js` auth semantics | its unit tests, every route integration suite, `middleware.test.js` |
| A DTO mapper | its DAL, the DAL's action, the consuming component, `__tests__/data-access-dto.test.js` |
| Backend response shape | the matching DAL + DTO, then the consumer (never pass the raw payload through) |
| `lib/roles.js` | `proxy.js`, layouts (`app/{admin,superadmin,teacher,account}/layout.jsx`), `teacher-security.test.jsx` |
| `prisma/role-catalogue.js` | `seed.js`, `seed-roles.js`, `a1c`/`a1h` tests |

## 4. Test locations by area

| Area | Suite |
| --- | --- |
| Auth middleware / C-10 | `backend/src/__tests__/middleware.test.js`, `c10-session-bound-auth.test.js` |
| Token claims / rotation | `token-claims.test.js`, `authn-audit-fixes.test.js` |
| Roles / seed | `multi-role-db.test.js`, `a1h-role-seed.test.js`, `a1c-academic-permissions.test.js` |
| Frontend DTO boundary | `frontend/__tests__/data-access-dto.test.js` |
| Teacher shell | `frontend/__tests__/teacher-security.test.jsx` |
| Dashboard | `frontend/components/__tests__/dashboard.test.jsx` |
