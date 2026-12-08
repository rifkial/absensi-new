#!/usr/bin/env bash
# Cronjob OS untuk Fingerspot Cloud API - ambil/sync log cloud (sync-attlog).
#
# Contoh crontab (tiap 5 menit):
#   */5 * * * * /path/to/absensi/scripts/cron-fingerspot-cloud-sync.sh
#
# Opsional env:
#   FINGERSPOT_CLOUD_ID=XXXXX
#   FINGERSPOT_CLOUD_DAYS=1
#   FINGERSPOT_CLOUD_START_DATE=YYYY-MM-DD
#   FINGERSPOT_CLOUD_END_DATE=YYYY-MM-DD
#   FINGERSPOT_CLOUD_DATE=YYYY-MM-DD
#   FINGERSPOT_CLOUD_DEVICE_ID=7

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$APP_DIR"

export PATH="$APP_DIR/node_modules/.bin:/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin:${PATH:-}"

# Cron punya PATH minimal; muat profile hanya bila node belum ketemu.
if ! command -v node >/dev/null 2>&1 && [ -f "$HOME/.profile" ]; then
  . "$HOME/.profile" >/dev/null 2>&1 || true
fi

mkdir -p storage/logs
LOG_FILE="$APP_DIR/storage/logs/cron-fingerspot-cloud-sync.log"
LOCK_DIR="$APP_DIR/storage/locks"
mkdir -p "$LOCK_DIR"
LOCK_FILE="$LOCK_DIR/cron-fingerspot-cloud-sync.lock"

if ! mkdir "$LOCK_FILE" 2>/dev/null; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] SKIP: cron-fingerspot-cloud-sync masih berjalan (lock ada)" >> "$LOG_FILE"
  exit 0
fi
cleanup() { rmdir "$LOCK_FILE" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

echo "[$(date '+%Y-%m-%d %H:%M:%S')] START cron-fingerspot-cloud-sync cloud=${FINGERSPOT_CLOUD_ID:-auto} days=${FINGERSPOT_CLOUD_DAYS:-1} device=${FINGERSPOT_CLOUD_DEVICE_ID:-auto}" >> "$LOG_FILE"

if command -v node >/dev/null 2>&1; then
  if node tools/fingerspot-cloud-sync-once.js >> "$LOG_FILE" 2>&1; then
    RC=0
  else
    RC=$?
  fi
else
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: node tidak ditemukan di PATH" >> "$LOG_FILE"
  RC=127
fi

echo "[$(date '+%Y-%m-%d %H:%M:%S')] END cron-fingerspot-cloud-sync rc=$RC" >> "$LOG_FILE"
exit $RC
