#!/usr/bin/env bash
# Proves the one-shot migration image (backend/Dockerfile.migrate):
#   1. builds successfully,
#   2. contains the Prisma CLI and the migration files,
#   3. applies every migration to a disposable PostgreSQL database,
#   4. is idempotent (a second run reports no pending migrations).
#
# Local disposable docker infrastructure only; everything it creates is
# removed afterwards. Safe to run repeatedly. Never point it at a real
# database: it only ever talks to a throwaway container on 127.0.0.1:5498.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="app-migrate:verify"
PG_NAME="verify-migrate-pg"
PG_PORT=5498
export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/app-starter"

cleanup() {
  docker rm -f "$PG_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "== [1/5] Building migration image =="
docker build -f Dockerfile.migrate -t "$IMAGE" .

echo "== [2/5] Checking image contents (CLI + migrations present) =="
# Even `prisma --version` loads prisma.config.js, which resolves DATABASE_URL;
# a placeholder is enough for the version probe (no connection is attempted).
CLI_VERSION=$(docker run --rm --entrypoint npx \
  -e DATABASE_URL="postgresql://verify-placeholder.invalid/db" \
  "$IMAGE" prisma --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
test -n "$CLI_VERSION" || { echo "FAIL: prisma CLI not usable in image"; exit 1; }
echo "prisma CLI in image: $CLI_VERSION"
docker run --rm --entrypoint ls "$IMAGE" prisma/migrations >/dev/null

echo "== [3/5] Starting disposable PostgreSQL =="
docker run -d --rm --name "$PG_NAME" \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=app-starter \
  -p "127.0.0.1:${PG_PORT}:5432" postgres:16-alpine >/dev/null
for i in $(seq 1 30); do
  if docker exec "$PG_NAME" pg_isready -U postgres -d app-starter >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$PG_NAME" pg_isready -U postgres -d app-starter >/dev/null

echo "== [4/5] Running migrate deploy against the disposable database =="
docker run --rm --network host -e DATABASE_URL "$IMAGE"

echo "== [5/5] Re-running (idempotency: must be a no-op) =="
SECOND=$(docker run --rm --network host -e DATABASE_URL "$IMAGE")
echo "$SECOND"
echo "$SECOND" | grep -qi "No pending migrations" \
  || { echo "FAIL: second deploy was not a no-op"; exit 1; }

echo "PASS: migration image verified (build, CLI, migrations, deploy, idempotency)"
