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
DATA_DIR="${DATA_DIR:-/opt/niuniu/data}"
DB="$DATA_DIR/niuniu.db"
MIN_FREE_MB="${MIN_FREE_MB:-2048}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
PREFIX="${1:-}"
STAMP="$(date +%Y%m%d-%H%M)"
if [ -n "$PREFIX" ]; then
  BASE="niuniu-${PREFIX}-${STAMP}"
else
  BASE="niuniu-${STAMP}"
fi
TMP_DB="$BACKUP_DIR/.${BASE}.db.tmp"
TMP_GZ="${TMP_DB}.gz"
OUT_GZ="$BACKUP_DIR/${BASE}.db.gz"

mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB" ]; then
  echo "[backup] $(date '+%F %T') ERROR: database not found: $DB" >&2
  exit 1
fi

# 磁盘剩余空间保护：低于 MIN_FREE_MB（默认 2GB）直接中止，防止备份撑爆系统盘
FREE_MB="$(df -Pm "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
if [ -n "$FREE_MB" ] && [ "$FREE_MB" -lt "$MIN_FREE_MB" ]; then
  echo "[backup] $(date '+%F %T') ERROR: low disk space (${FREE_MB}MB free < ${MIN_FREE_MB}MB), aborting backup" >&2
  exit 1
fi

cleanup_tmp() {
  rm -f "$TMP_DB" "$TMP_GZ"
}
trap cleanup_tmp EXIT

# 必须用 SQLite 在线备份 API（sqlite3.Connection.backup），不能裸 cp 运行中的 db
python3 - "$DB" "$TMP_DB" <<'PY'
import sqlite3
import sys

src_path, dst_path = sys.argv[1], sys.argv[2]
src = sqlite3.connect(src_path, timeout=30)
dst = sqlite3.connect(dst_path)
try:
    src.backup(dst)
finally:
    dst.close()
    src.close()
PY

gzip -f -6 "$TMP_DB"
gzip -t "$TMP_GZ"
mv "$TMP_GZ" "$OUT_GZ"

# 清理超期备份（同时兼容历史未压缩 .db 和新压缩 .db.gz）
find "$BACKUP_DIR" -maxdepth 1 \( -name 'niuniu-*.db' -o -name 'niuniu-*.db.gz' \) -type f -mtime +"$KEEP_DAYS" -delete

SIZE_H="$(ls -lh "$OUT_GZ" | awk '{print $5}')"
echo "[backup] $(date '+%F %T') ok: $OUT_GZ ($SIZE_H, free=${FREE_MB}MB)"
