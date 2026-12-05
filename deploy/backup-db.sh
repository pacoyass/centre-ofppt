#!/usr/bin/env bash
# Nightly logical backup: Postgres dump + uploaded files.
#
# This is the second layer. The provider's whole-VM backup restores the machine;
# this one restores the DATA, into any host, and is what you actually need when
# a migration or a bad delete has to be undone.
#
#   BACKUP_DIR=/mnt/backups ./deploy/backup-db.sh
#   crontab: 0 3 * * * /home/deploy/topos/deploy/backup-db.sh >> /var/log/topos-backup.log 2>&1
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE="docker compose -f docker-compose.prod.yml"
OUT="${BACKUP_DIR:-$HOME/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date +%F-%H%M)"

mkdir -p "$OUT"

# Custom format (-Fc): restores with pg_restore, compresses, and can be
# selective. A plain .sql has to be replayed in full.
$COMPOSE exec -T postgres pg_dump -U postgres -Fc app-starter > "$OUT/app-starter-$STAMP.dump"

# Uploads are the only persistent server-side state that is not in Postgres.
$COMPOSE exec -T backend tar -C /app/public/uploads -czf - . > "$OUT/uploads-$STAMP.tar.gz"

find "$OUT" -name 'app-starter-*.dump' -mtime +"$RETENTION" -delete
find "$OUT" -name 'uploads-*.tar.gz' -mtime +"$RETENTION" -delete

echo "backup ok: $OUT ($STAMP)"