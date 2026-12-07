#!/usr/bin/env bash
# Cronjob sinkronisasi mesin absensi (aman untuk Task Scheduler/cron OS).
# Menjalankan 1 siklus sync lalu keluar (tools/sync-once.js).
#
# Contoh crontab (tiap 5 menit):
#   */5 * * * * /path/to/absensi/scripts/cron-sync.sh
#
# Opsional env:
#   SYNC_DAYS=2      jumlah hari rekap yang dihitung ulang (default: 2)
#   SYNC_FORCE=1     paksa sync walau interval perangkat belum jatuh tempo (default: 1)
#   SYNC_DEVICE_ID=3 hanya sync perangkat tertentu (opsional)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$APP_DIR"

# Cron punya PATH minimal; tambahkan lokasi node umum (Linux/macOS/NVM).
export PATH="$APP_DIR/node_modules/.bin:/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin:${PATH:-}"
if [ -f "$HOME/.profile" ]; then . "$HOME/.profile" >/dev/null 2>&1 || true; fi

mkdir -p storage/logs
LOG_FILE="$APP_DIR/storage/logs/cron-sync.log"
LOCK_DIR="$APP_DIR/storage/locks"
mkdir -p "$LOCK_DIR"
LOCK_FILE="$LOCK_DIR/cron-sync.lock"

# Hindari overlap antar proses cron.
if ! mkdir "$LOCK_FILE" 2>/dev/null; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] SKIP: cron-sync masih berjalan (lock ada)" >> "$LOG_FILE"
  exit 0
fi
cleanup() { rmdir "$LOCK_FILE" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

DAYS="${SYNC_DAYS:-2}"
FORCE="${SYNC_FORCE:-1}"
DEVICE_ID="${SYNC_DEVICE_ID:-}"

ARGS=(--days "$DAYS")
if [ "$FORCE" = "1" ] || [ "$FORCE" = "true" ]; then
  ARGS+=(--force)
fi
if [ -n "$DEVICE_ID" ]; then
  ARGS+=(--device "$DEVICE_ID")
fi

echo "[$(date '+%Y-%m-%d %H:%M:%S')] START cron-sync days=$DAYS force=$FORCE device=${DEVICE_ID:-all}" >> "$LOG_FILE"
if command -v node >/dev/null 2>&1; then
  node tools/sync-once.js "${ARGS[@]}" >> "$LOG_FILE" 2>&1
  RC=$?
else
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: node tidak ditemukan di PATH" >> "$LOG_FILE"
  RC=127
fi
echo "[$(date '+%Y-%m-%d %H:%M:%S')] END cron-sync rc=$RC" >> "$LOG_FILE"
exit $RC
