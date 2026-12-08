'use strict';

/**
 * Sync log Fingerspot Cloud API satu kali lalu keluar.
 *
 * Contoh:
 *   FINGERSPOT_CLOUD_ID=XXXXX FINGERSPOT_CLOUD_DAYS=1 node tools/fingerspot-cloud-sync-once.js
 *   FINGERSPOT_CLOUD_START_DATE=2026-12-01 FINGERSPOT_CLOUD_END_DATE=2026-12-02 node tools/fingerspot-cloud-sync-once.js
 *
 * Env opsional:
 *   FINGERSPOT_CLOUD_ID / FINGERSPOT_CLOUD_CLOUD_ID / FINGERSPOT_CLOUD_SERIAL_NUMBER
 *   FINGERSPOT_CLOUD_DEVICE_ID
 *   FINGERSPOT_CLOUD_DAYS=1             rentang hari terakhir bila start/end kosong (default 1)
 *   FINGERSPOT_CLOUD_START_DATE=YYYY-MM-DD
 *   FINGERSPOT_CLOUD_END_DATE=YYYY-MM-DD
 *   FINGERSPOT_CLOUD_DATE=YYYY-MM-DD    alias start=end satu tanggal
 */

const db = require('../src/db/pool');
const cloud = require('../src/services/fingerspotCloud');
const attendance = require('../src/services/attendance');
const settingsService = require('../src/services/settings');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function pad(n) {
  return String(n).padStart(2, '0');
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function assertDateOnly(value, name) {
  const s = String(value || '').trim();
  if (!DATE_RE.test(s)) throw new Error(`${name} harus format YYYY-MM-DD.`);
  const [y, m, day] = s.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== day) {
    throw new Error(`${name} tidak valid: ${s}`);
  }
  return s;
}

function addDays(dateStr, n) {
  const [y, m, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day));
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function resolveDateRange() {
  const today = localToday();
  const oneDate = String(process.env.FINGERSPOT_CLOUD_DATE || '').trim();
  let startDate = String(process.env.FINGERSPOT_CLOUD_START_DATE || oneDate || '').trim();
  let endDate = String(process.env.FINGERSPOT_CLOUD_END_DATE || oneDate || '').trim();

  if (!startDate && !endDate) {
    const rawDays = Number(process.env.FINGERSPOT_CLOUD_DAYS || 1);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(60, Math.floor(rawDays))) : 1;
    endDate = today;
    startDate = addDays(today, -(days - 1));
  } else if (!endDate) {
    endDate = startDate;
  } else if (!startDate) {
    startDate = endDate;
  }

  startDate = assertDateOnly(startDate, 'FINGERSPOT_CLOUD_START_DATE');
  endDate = assertDateOnly(endDate, 'FINGERSPOT_CLOUD_END_DATE');
  if (startDate > endDate) throw new Error('FINGERSPOT_CLOUD_START_DATE tidak boleh setelah FINGERSPOT_CLOUD_END_DATE.');
  return { startDate, endDate };
}

/** Pecah rentang inklusif menjadi request maksimal 2 hari Fingerspot. */
function dateWindows(startDate, endDate, maxDays = 2) {
  const windows = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    const last = addDays(cursor, maxDays - 1);
    const chunkEnd = last < endDate ? last : endDate;
    windows.push({ startDate: cursor, endDate: chunkEnd });
    cursor = addDays(chunkEnd, 1);
  }
  return windows;
}

async function resolveCloudId() {
  let cloudId = String(
    process.env.FINGERSPOT_CLOUD_ID ||
    process.env.FINGERSPOT_CLOUD_CLOUD_ID ||
    process.env.FINGERSPOT_CLOUD_SERIAL_NUMBER ||
    ''
  ).trim();

  if (!cloudId) {
    const stored = await settingsService.getStoredMap();
    cloudId = String(stored.fingerspot_cloud_cloud_id || '').trim();
  }

  if (!cloudId) {
    const device = await db.queryOne(
      `SELECT serial_number
         FROM devices
        WHERE protocol = 'fingerspot-cloud'
          AND serial_number IS NOT NULL
          AND TRIM(serial_number) <> ''
        ORDER BY id ASC
        LIMIT 1`
    );
    cloudId = String((device && device.serial_number) || '').trim();
  }

  if (!cloudId) throw new Error('Cloud ID / Serial Number Fingerspot Cloud wajib diisi (FINGERSPOT_CLOUD_ID atau Pengaturan).');
  return cloudId;
}

function addNumber(a, b) {
  return Number(a || 0) + Number(b || 0);
}

async function main() {
  const cloudId = await resolveCloudId();
  const { startDate, endDate } = resolveDateRange();
  const deviceId = process.env.FINGERSPOT_CLOUD_DEVICE_ID ? Number(process.env.FINGERSPOT_CLOUD_DEVICE_ID) || null : null;
  const windows = dateWindows(startDate, endDate, 2);

  let fetched = 0;
  let inserted = 0;
  let duplicated = 0;
  let unmatched = 0;
  let affectedStart = null;
  let affectedEnd = null;
  let resolvedDeviceId = deviceId;
  const samples = [];

  console.log(JSON.stringify({ start: true, cloud_id: cloudId, start_date: startDate, end_date: endDate, windows: windows.length }));

  for (const window of windows) {
    const result = await cloud.importAttlogs({
      cloudId,
      startDate: window.startDate,
      endDate: window.endDate,
      deviceId,
    });
    fetched = addNumber(fetched, result.fetched);
    inserted = addNumber(inserted, result.inserted);
    duplicated = addNumber(duplicated, result.duplicated);
    unmatched = addNumber(unmatched, result.unmatched);
    resolvedDeviceId = result.device_id || resolvedDeviceId;
    if (result.affected_start && (!affectedStart || result.affected_start < affectedStart)) affectedStart = result.affected_start;
    if (result.affected_end && (!affectedEnd || result.affected_end > affectedEnd)) affectedEnd = result.affected_end;
    for (const row of result.sample || []) {
      if (samples.length < 3) samples.push(row);
    }
  }

  let regenerated = null;
  if (startDate && endDate) {
    regenerated = await attendance.generate({ from: startDate, to: endDate });
  }

  const output = {
    ok: true,
    cloud_id: cloudId,
    device_id: resolvedDeviceId,
    start_date: startDate,
    end_date: endDate,
    fetched,
    inserted,
    duplicated,
    unmatched,
    affected_start: affectedStart,
    affected_end: affectedEnd,
    sample: samples,
    regenerated,
  };
  console.log(JSON.stringify(output, null, 2));
}

main()
  .catch((err) => {
    console.error(`[fingerspot-cloud-sync-once] GAGAL: ${err.message}`);
    if (err.stack) console.error(err.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.closePool().catch(() => {});
  });
