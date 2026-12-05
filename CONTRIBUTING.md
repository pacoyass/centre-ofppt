# Contributing

## Getting Started

1. Fork the repository
2. Run `docker compose up -d` for Postgres + Redis
3. Follow setup in the root `README.md`

## Code Style

- **Backend**: Biome (lint + format). Run `npm run lint` and `npm run format` in `backend/`
- **Frontend**: Biome (lint + format). Run `npm run lint` and `npm run format` in `frontend/`
- **All mutations** must use `useActionState` with Server Actions (frontend)
- **No `any` types** — use proper validation (Zod on backend, schema checks on frontend)

## Testing

```bash
# Backend — memory mode (Redis-dependent suites skip without a live Redis)
cd backend && npm test

# Backend — Redis mode (full suite; start disposable Redis first)
docker run --rm -d --name starter-redis-test -p 6399:6379 redis:7-alpine
cd backend && REDIS_URL=redis://127.0.0.1:6399 npm test

# Frontend
cd frontend && npm test
```

See `backend/README.md` for details. CI runs both modes; in Redis mode no test may skip (enforced by `backend/scripts/assert-redis-tests-ran.mjs`).

## Maintainership

`CODEOWNERS` is intentionally not committed: there is no team/owner information in the repository to derive it from, and inventing usernames would be wrong. This is a manual configuration item — add a `CODEOWNERS` file when real maintainer identities are known.

## Pull Requests

- Keep PRs focused on a single concern
- Update tests for any logic changes
- Run `npm test` before submitting

## Security

See `SECURITY.md` for reporting vulnerabilities. Do not open public issues for security bugs.
