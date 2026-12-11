'use strict';

const crypto = require('node:crypto');

const settingsService = require('./settings');
const { badRequest } = require('../utils/errors');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

let cachedToken = null;
let cachedTokenKey = '';

function base64url(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function parseServiceAccount(jsonText) {
  const raw = String(jsonText || '').trim();
  if (!raw) throw badRequest('Service account JSON Google belum diisi di Pengaturan.');

  let data;
  try {
    data = JSON.parse(raw);
  } catch (_err) {
    throw badRequest('Service account JSON Google tidak valid. Pastikan isi file JSON service account utuh.');
  }

  const clientEmail = String(data.client_email || '').trim();
  let privateKey = String(data.private_key || '').trim();
  if (!clientEmail || !privateKey) {
    throw badRequest('Service account JSON harus berisi client_email dan private_key.');
  }

  // Private key dari JSON sering berisi literal \n.
  privateKey = privateKey.replace(/\\n/g, '\n');

  return { clientEmail, privateKey, projectId: data.project_id || '' };
}

async function getConfig() {
  const stored = await settingsService.getStoredMap();
  const all = await settingsService.getAll();

  const pick = (key) => (Object.prototype.hasOwnProperty.call(stored, key) ? stored[key] : all[key]);
  const enabled = ['1', 'true', 'yes', 'on', 'ya'].includes(String(pick('google_sheets_enabled') || '').trim().toLowerCase());
  const spreadsheetId = String(pick('google_sheets_spreadsheet_id') || '').trim();
  const sheetName = String(pick('google_sheets_sheet_name') || 'Rekap Absensi').trim() || 'Rekap Absensi';
  const serviceAccountJson = String(pick('google_sheets_service_account_json') || '').trim();

  return { enabled, spreadsheetId, sheetName, serviceAccountJson };
}

async function getAccessToken(serviceAccountJson) {
  const sa = parseServiceAccount(serviceAccountJson);
  const key = `${sa.clientEmail}|${sa.privateKey}`;
  const now = Math.floor(Date.now() / 1000);

  if (cachedToken && cachedTokenKey === key && cachedToken.expiresAt - 60 > now) {
    return cachedToken.accessToken;
  }

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: sa.clientEmail,
    scope: SHEETS_SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };

  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(sa.privateKey, 'base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const assertion = `${unsigned}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (_e) { data = { raw: text }; }

  if (!res.ok) {
    const msg = data.error_description || data.error || `HTTP ${res.status}`;
    throw badRequest(`Gagal autentikasi Google Service Account: ${msg}`);
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: now + Number(data.expires_in || 3600),
  };
  cachedTokenKey = key;
  return cachedToken.accessToken;
}

function encodeSheetRange(sheetName, a1Range) {
  // Bungkus nama sheet dengan kutip tunggal bila perlu.
  const safe = String(sheetName).replace(/'/g, "''");
  return `'${safe}'!${a1Range}`;
}

async function sheetsFetch(token, url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch (_e) { data = { raw: text }; }
  if (!res.ok) {
    const msg = (data.error && data.error.message) || data.error_description || data.error || `HTTP ${res.status}`;
    throw badRequest(`Google Sheets API error: ${msg}`);
  }
  return data;
}

function normalizeValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function buildValues(report) {
  const columns = Array.isArray(report.columns) ? report.columns : [];
  const rows = Array.isArray(report.rows) ? report.rows : [];

  const header = columns.map((c) => c.header || c.key || '');
  const values = [header];

  for (const row of rows) {
    values.push(columns.map((c) => normalizeValue(row[c.key])));
  }

  // Tambah baris info periode agar sheet mudah dipahami.
  const meta = [];
  meta.push(['Laporan', reportTitle(report.format)]);
  if (report.range) {
    if (report.range.month) meta.push(['Periode', report.range.month]);
    if (report.range.from) meta.push(['Dari', report.range.from]);
    if (report.range.to) meta.push(['Sampai', report.range.to]);
  }
  meta.push(['Disinkronkan', new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })]);
  meta.push([]);

  return meta.concat(values);
}

function reportTitle(format) {
  const map = {
    rekap_harian: 'Rekap Harian',
    rekap_bulanan: 'Rekap Bulanan',
    per_karyawan: 'Rekap per Karyawan',
    lembur: 'Lembur per Karyawan',
    rekap_kehadiran: 'Rekap Kehadiran per Karyawan',
    ringkasan: 'Ringkasan per Hari',
    log_mentah: 'Log Absensi Mentah',
  };
  return map[format] || format || 'Laporan Absensi';
}

/** Nama tab per jenis laporan untuk output multi-sheet. */
function reportSheetName(format) {
  return reportTitle(format);
}

async function ensureSheetExists(token, spreadsheetId, sheetName) {
  const meta = await sheetsFetch(token, `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties`);
  const sheets = ((meta.sheets || []).map((s) => s.properties || {}));
  const found = sheets.find((s) => s.title === sheetName);
  if (found) return found;

  // Buat sheet baru bila belum ada.
  await sheetsFetch(token, `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      requests: [{ addSheet: { properties: { title: sheetName } } }],
    }),
  });
  return { title: sheetName };
}

async function syncReport(report, options = {}) {
  const cfg = await getConfig();
  const spreadsheetId = String(options.spreadsheetId || cfg.spreadsheetId || '').trim();
  const sheetName = String(options.sheetName || cfg.sheetName || 'Rekap Absensi').trim() || 'Rekap Absensi';
  const serviceAccountJson = String(options.serviceAccountJson || cfg.serviceAccountJson || '').trim();

  if (!spreadsheetId) {
    throw badRequest('Spreadsheet ID Google Sheets belum diisi. Isi di Pengaturan > Google Sheet.');
  }
  if (!serviceAccountJson) {
    throw badRequest('Service account JSON belum diisi. Isi di Pengaturan > Google Sheet.');
  }

  const token = await getAccessToken(serviceAccountJson);
  await ensureSheetExists(token, spreadsheetId, sheetName);

  const values = buildValues(report);
  // Clear area luas dulu agar data lama tidak tersisa.
  const clearRange = encodeSheetRange(sheetName, 'A1:ZZ10000');
  await sheetsFetch(token, `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`, {
    method: 'POST',
    body: JSON.stringify({}),
  });

  const putRange = encodeSheetRange(sheetName, 'A1');
  const result = await sheetsFetch(token, `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(putRange)}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    body: JSON.stringify({
      range: putRange,
      majorDimension: 'ROWS',
      values,
    }),
  });

  const summary = {
    ok: true,
    spreadsheetId,
    sheetName,
    updatedRange: result.updatedRange || putRange,
    updatedRows: result.updatedRows || values.length,
    updatedColumns: result.updatedColumns || (values[0] ? values[0].length : 0),
    reportFormat: report.format,
    reportRows: Array.isArray(report.rows) ? report.rows.length : 0,
    syncedAt: new Date().toISOString(),
  };

  // Simpan status terakhir (best effort).
  try {
    await settingsService.updateMany({
      google_sheets_last_sync_at: summary.syncedAt,
      google_sheets_last_status: `OK: ${summary.reportRows} baris ke ${sheetName} (${summary.updatedRange})`,
    });
  } catch (_e) {
    // Jangan gagalkan sync hanya karena status gagal disimpan.
  }

  return summary;
}

/**
 * Sync multi-sheet: satu tab per jenis laporan, satu spreadsheet.
 * `reportList` = [{ report, sheetName }]. Opsi spreadsheet/service account
 * sama seperti syncReport; `sheetName` per laporan diisi caller.
 */
async function syncReports(reportList, options = {}) {
  if (!Array.isArray(reportList) || reportList.length === 0) {
    throw badRequest('Tidak ada jenis laporan untuk disinkronkan.');
  }

  const results = [];
  for (const item of reportList) {
    const report = item && item.report;
    const sheetName = String((item && item.sheetName) || reportSheetName(report && report.format) || 'Laporan Absensi').trim();
    const result = await syncReport(report || { format: '', rows: [], columns: [] }, {
      ...options,
      sheetName,
    });
    results.push(result);
  }

  const cfg = await getConfig();
  const spreadsheetId = String(options.spreadsheetId || cfg.spreadsheetId || '').trim();
  const totalReportRows = results.reduce((sum, r) => sum + Number(r.reportRows || 0), 0);
  const totalUpdatedRows = results.reduce((sum, r) => sum + Number(r.updatedRows || 0), 0);
  const sheetNames = results.map((r) => r.sheetName).filter(Boolean);
  const reportFormats = results.map((r) => r.reportFormat).filter(Boolean);
  const syncedAt = new Date().toISOString();

  // Status akhir menimpa status per-sheet yang disimpan syncReport.
  try {
    await settingsService.updateMany({
      google_sheets_last_sync_at: syncedAt,
      google_sheets_last_status: `OK: ${sheetNames.length} sheet, ${totalReportRows} baris dari ${reportFormats.length} jenis laporan`,
    });
  } catch (_e) {
    // Jangan gagalkan sync hanya karena status gagal disimpan.
  }

  return {
    ok: true,
    spreadsheetId,
    sheetNames,
    sheets: results,
    reportFormats,
    reportRows: totalReportRows,
    updatedRows: totalUpdatedRows,
    reportCount: results.length,
    syncedAt,
  };
}

async function testConnection(options = {}) {
  const cfg = await getConfig();
  const spreadsheetId = String(options.spreadsheetId || cfg.spreadsheetId || '').trim();
  const sheetName = String(options.sheetName || cfg.sheetName || 'Rekap Absensi').trim() || 'Rekap Absensi';
  const serviceAccountJson = String(options.serviceAccountJson || cfg.serviceAccountJson || '').trim();

  if (!spreadsheetId) throw badRequest('Spreadsheet ID Google Sheets belum diisi.');
  if (!serviceAccountJson) throw badRequest('Service account JSON belum diisi.');

  const token = await getAccessToken(serviceAccountJson);
  const meta = await sheetsFetch(token, `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties.title`);
  const titles = (meta.sheets || []).map((s) => s.properties && s.properties.title).filter(Boolean);
  const sheetExists = titles.includes(sheetName);

  // Coba pastikan sheet ada (ini juga memvalidasi akses tulis).
  await ensureSheetExists(token, spreadsheetId, sheetName);

  return {
    ok: true,
    spreadsheetId,
    spreadsheetTitle: (meta.properties && meta.properties.title) || '',
    sheetName,
    sheetExists,
    availableSheets: titles,
  };
}

function maskConfig(cfg) {
  const json = String(cfg.serviceAccountJson || '').trim();
  let clientEmail = '';
  if (json) {
    try { clientEmail = String(JSON.parse(json).client_email || ''); } catch (_e) { clientEmail = ''; }
  }
  return {
    enabled: Boolean(cfg.enabled),
    spreadsheetId: cfg.spreadsheetId || '',
    sheetName: cfg.sheetName || 'Rekap Absensi',
    hasServiceAccountJson: Boolean(json),
    clientEmail,
  };
}

module.exports = {
  getConfig,
  syncReport,
  syncReports,
  testConnection,
  maskConfig,
  reportSheetName,
};
