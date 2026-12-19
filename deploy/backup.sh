#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$SCRIPT_DIR/.env"
  set +a
fi

BACKUP_DIR="${BACKUP_DIR:-/opt/niuniu/backups}"
PG_CONTAINER="${PG_CONTAINER:-niuniu-postgres-1}"
PG_USER="${PG_USER:-niuniu}"
PG_DB="${PG_DB:-niuniu}"
MIN_FREE_MB="${MIN_FREE_MB:-2048}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
PREFIX="${1:-}"
STAMP="$(date +%Y%m%d-%H%M)"
if [ -n "$PREFIX" ]; then
  BASE="niuniu-${PREFIX}-${STAMP}"
else
  BASE="niuniu-${STAMP}"
fi
TMP_GZ="$BACKUP_DIR/.${BASE}.sql.gz.tmp"
OUT_GZ="$BACKUP_DIR/${BASE}.sql.gz"

mkdir -p "$BACKUP_DIR"

# 磁盘剩余空间保护：低于 MIN_FREE_MB（默认 2GB）直接中止，防止备份撑爆系统盘
FREE_MB="$(df -Pm "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
if [ -n "$FREE_MB" ] && [ "$FREE_MB" -lt "$MIN_FREE_MB" ]; then
  echo "[backup] $(date '+%F %T') ERROR: low disk space (${FREE_MB}MB free < ${MIN_FREE_MB}MB), aborting backup" >&2
  exit 1
fi

cleanup_tmp() {
  rm -f "$TMP_GZ"
}
trap cleanup_tmp EXIT

# 使用 pg_dump 在线逻辑热备 PostgreSQL 16，并通过 gzip -t 校验完整性
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-acl | gzip -6 > "$TMP_GZ"
gzip -t "$TMP_GZ"
mv "$TMP_GZ" "$OUT_GZ"

# 清理超期备份（兼容历史 .db/.db.gz 和新 .sql.gz）
find "$BACKUP_DIR" -maxdepth 1 \( -name 'niuniu-*.db' -o -name 'niuniu-*.db.gz' -o -name 'niuniu-*.sql.gz' \) -type f -mtime +"$KEEP_DAYS" -delete

SIZE_H="$(ls -lh "$OUT_GZ" | awk '{print $5}')"
echo "[backup] $(date '+%F %T') ok: $OUT_GZ ($SIZE_H, free=${FREE_MB}MB)"
