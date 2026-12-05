# Enterprise-Grade Auth Starter (Next.js + Express)

A robust, feature-based boilerplate for building scalable web applications with high-security authentication.

## 🚀 Key Features

- **Architecture**: Clean, modular structure with `core` and `feature` layers.
- **Frontend**: Next.js (App Router) with Server Actions and Client Components.
- **Backend**: Express.js with **Pure JavaScript (ESM)** and Prisma (PostgreSQL).
- **Advanced Security**:
    - **Argon2id** hashing with **Unicode Normalization** and **Secret Peppering**.
    - **PASETO v4** tokens with Refresh Token Rotation & Reuse Detection.
    - **Double-CSRF Protection** (synchronized across Server Actions).
    - **Audit Logging**: Comprehensive security event tracking (IP/User-Agent).
    - **Rate Limiting**: Session-scoped limits with adaptive account lockout.

## 🛠️ Getting Started

### 1. Prerequisites
- Node.js (v20+; see `.nvmrc`)
- PostgreSQL database
- `npm` or `bun`

### 2. Backend Setup
```bash
cd backend
npm ci
cp .env.example .env
# Update .env with your DATABASE_URL and secrets
npx prisma migrate dev
npm run dev
```

### 3. Frontend Setup
```bash
cd frontend
npm ci
cp .env.example .env.local
# Update .env.local with your backend URL
npm run dev
```

### Production release requirements

- Use PostgreSQL and Redis instances with TLS/authentication; set `REDIS_URL` and `REDIS_REQUIRED=true`.
- Use HTTPS `APP_URL`, `CORS_ORIGIN`, and `NEXT_PUBLIC_*` URLs. Public Next.js URLs are embedded at image build time.
- Set the public frontend origin in three places, and make them name the **same origin**: backend `APP_URL`, frontend `NEXT_PUBLIC_APP_URL`, and `CORS_ORIGIN`. Accepted format is an origin only — scheme, host, optional port, no trailing slash, no path, no query, no credentials (e.g. `https://app.example.com`).
  - The backend builds every e-mailed link from `APP_URL` (invitation `/auth/invite/accept`, password reset `/auth/reset-password`, e-mail verification, MFA recovery, appeals). In production it refuses to boot when `APP_URL` is missing, is not `https:`, or names a loopback host.
  - The frontend refuses to serve requests when `NEXT_PUBLIC_APP_URL` is missing or is not a public `https:` origin. Development keeps `http://localhost:3000` as an explicit default; production has no localhost fallback.
  - There is no repository-supplied production domain: whoever deploys supplies these values.
- Set `TRUST_PROXY` to the exact reverse-proxy hop count (commonly `1`) when the API runs behind a load balancer or ingress; leave it `false` when directly exposed. It governs address-keyed rate limiting and audit logging only — the invitation-completion limiter is keyed on the invitation, not the caller address.
- For self-hosted rolling or multi-instance frontend deployments, set one stable `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` at build time across all instances; otherwise old clients or mixed versions can produce “Failed to find Server Action”. With Docker BuildKit, pass it as a secret: `docker build --secret id=next_server_actions_key,env=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY ...`.
- Run migrations as a one-shot release job built from `backend/Dockerfile.migrate` (contains the Prisma CLI, schema and migrations; runs only `prisma migrate deploy`): `docker build -f backend/Dockerfile.migrate -t app-migrate ./backend && docker run --rm -e DATABASE_URL=... app-migrate`. Locally with compose: `docker compose run --rm migrate`. The runtime backend image contains no Prisma CLI and setting `MIGRATE_ON_STARTUP=true` there is refused with an error by the entrypoint. Verify the migration image with `bash backend/scripts/verify-migration-image.sh` (disposable local Postgres only).
- Ensure Redis is reachable BEFORE backend instances start: the shared client retries forever with capped backoff and readiness (`/health`) returns 503 `degraded` until it is `ok`, but a boot that never reaches Redis must be restarted by the orchestrator.
- Keep `ENABLE_TEST_ROUTES=false` and `ALLOW_DEMO_SEED=false` in every production environment.
- Configure encrypted backups, rollback images, monitoring, and provider credentials in the deployment platform; this repository does not select a hosting provider.

## 📖 Documentation
Check the following documents in the root (if generated) or backend for deeper insights:
- `threat_model.md`: Detailed security analysis.
- `auth_diagrams.md`: Mermaid visualizations of auth flows.
- `backend/prisma/schema.prisma`: Database models.

## 🏗️ Structure
- **Root**: Workspace management.
- **backend/src/core**: Reusable utilities, middlewares, and config.
- **backend/src/modules**: Domain-driven feature sets (e.g., Auth).
- **frontend/src/features**: Domain-specific frontend logic (Actions, Components).
- **frontend/src/components/ui**: Reusable atomic UI components.
