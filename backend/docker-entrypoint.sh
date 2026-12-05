#!/bin/sh
set -e

if [ "${MIGRATE_ON_STARTUP:-false}" = "true" ]; then
  echo "ERROR: the runtime image ships WITHOUT the Prisma CLI, so"
  echo "MIGRATE_ON_STARTUP=true cannot work here. Run migrations as a release"
  echo "job with the dedicated image instead (backend/Dockerfile.migrate):"
  echo "  docker build -f backend/Dockerfile.migrate -t app-migrate ./backend"
  echo "  docker run --rm -e DATABASE_URL=... app-migrate"
  echo "Refusing to start with a no-op migration setting enabled."
  exit 1
fi

echo "=== Starting application ==="
exec "$@"
