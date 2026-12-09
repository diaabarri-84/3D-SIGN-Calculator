#!/usr/bin/env bash
# Consistent SQLite backup (safe while the app runs) + uploads archive. Run daily from cron.
set -euo pipefail
DEST="${BACKUP_DIR:-/srv/backups/portal}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DEST"
docker compose exec -T portal node -e "
const {DatabaseSync}=require('node:sqlite');
const fs=require('fs'); try{fs.unlinkSync('/app/data/backup.db')}catch{}
new DatabaseSync('/app/data/portal.db').exec(\"VACUUM INTO '/app/data/backup.db'\");
"
docker compose cp portal:/app/data/backup.db "$DEST/portal-$STAMP.db"
docker compose cp portal:/app/data/uploads "$DEST/uploads-$STAMP"
tar -czf "$DEST/uploads-$STAMP.tar.gz" -C "$DEST" "uploads-$STAMP" && rm -rf "$DEST/uploads-$STAMP"
find "$DEST" -type f -mtime +30 -delete   # keep 30 days; also copy $DEST off-site (S3/rclone)
