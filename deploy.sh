#!/usr/bin/env bash
# Update a running deployment: pull, rebuild, migrate, restart.
# Run from the repository root: ./deploy.sh
#
# Migrations are append-only, so a failing migrate leaves the previous schema
# intact and the old containers keep serving: nothing is restarted on failure.
set -euo pipefail

cd "$(dirname "$0")"
COMPOSE="docker compose -f docker-compose.prod.yml"

echo "==> pulling"
git pull --ff-only

echo "==> building"
$COMPOSE build

echo "==> migrating"
$COMPOSE run --rm migrate

echo "==> restarting"
$COMPOSE up -d

echo "==> pruning old images"
docker image prune -f

echo "==> status"
$COMPOSE ps