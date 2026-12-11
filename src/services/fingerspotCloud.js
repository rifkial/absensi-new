'use strict';

const crypto = require('node:crypto');
const db = require('../db/pool');
const settingsService = require('./settings');
const { badRequest } = require('../utils/errors');

const DEFAULT_BASE = 'https://developer.fingerspot.io/api';

function normalizeBase(url) {
  const v = String(url || '').trim().replace(/\/+$/, '');
  return v || DEFAULT_BASE;
}

async function getConfig() {
  const stored = await settingsService.getStoredMap();
  const enabled = ['1', 'true', 'yes', 'on', 'ya'].includes(String(stored.fingerspot_cloud_enabled || '').toLowerCase());
  return {
    enabled,
    baseUrl: normalizeBase(stored.fingerspot_cloud_api_url || DEFAULT_BASE),
    token: String(stored.fingerspot_cloud_token || '').trim(),
    webhookSecret: String(stored.fingerspot_cloud_webhook_secret || '').trim(),
  };
}

async function ensureConfigured() {
  const cfg = await getConfig();
  if (!cfg.token) throw badRequest('Fingerspot Cloud API token belum diisi. Buka Pengaturan > Fingerspot Cloud.');
  return cfg;
}

function makeTransId(prefix = 'trx') {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

async function callApi(path, payload) {
  const cfg = await ensureConfigured();
  const url = `${cfg.baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!res.ok) {
      const msg = (data && (data.message || data.error || data.msg || data.error_code)) || `HTTP ${res.status}`;
      const err = new Error(`Fingerspot Cloud API error: ${msg}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    // Fingerspot bisa menjawab HTTP 200 dengan success=false + error_code.
    if (data && String(data.success).toLowerCase() === 'false') {
      const msg = data.message || data.error || data.msg || data.error_code || 'Permintaan ditolak Fingerspot Cloud.';
      const err = new Error(`Fingerspot Cloud API error: ${msg}`);
      err.status = res.status;
      err.data = data;
      err.errorCode = data.error_code || null;
      throw err;
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('Fingerspot Cloud API timeout (30 detik).');
      e.status = 408;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function saveCommandLog({ cloudId, action, transId, request, response, ok, statusCode, message }) {
  try {
    await db.execute(
      `INSERT INTO fingerspot_cloud_command_logs
        (cloud_id, action, trans_id, request_json, response_json, ok, status_code, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        String(cloudId || '').slice(0, 100) || null,
        String(action || 'unknown').slice(0, 60),
        String(transId || '').slice(0, 100) || null,
        JSON.stringify(request || {}).slice(0, 60000),
        JSON.stringify(response || {}).slice(0, 60000),
        ok ? 1 : 0,
        statusCode == null ? null : Number(statusCode),
        String(message || '').slice(0, 500) || null,
      ]
    );
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) return;
    console.error('[fingerspot-cloud] gagal simpan command log:', err.message);
  }
}

async function logged(action, cloudId, transId, requestPayload, fn) {
  try {
    const result = await fn();
    await saveCommandLog({
      cloudId,
      action,
      transId,
      request: requestPayload,
      response: result && result.data,
      ok: true,
      statusCode: result && result.status,
      message: 'OK',
    });
    return result;
  } catch (err) {
    await saveCommandLog({
      cloudId,
      action,
      transId,
      request: requestPayload,
      response: err && err.data,
      ok: false,
      statusCode: err && err.status,
      message: err && err.message,
    });
    throw err;
  }
}

async function getDevice({ cloudId, transId }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id (serial number/Cloud ID mesin) wajib diisi.');
  const tx = transId || makeTransId('dev');
  const payload = { trans_id: tx, cloud_id };
  return logged('get_device', cloud_id, tx, payload, () => callApi('/get_device', payload));
}

async function setUserInfo({ cloudId, pin, name, privilege = 1, password = '', template = '', transId, extra = {} }) {
  const cloud_id = String(cloudId || '').trim();
  const pinStr = String(pin || '').trim();
  const nameStr = String(name || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  if (!pinStr) throw badRequest('pin (PIN/ID user di mesin) wajib diisi.');
  if (!nameStr) throw badRequest('name wajib diisi.');

  const payload = {
    trans_id: transId || makeTransId('setuser'),
    cloud_id,
    data: {
      pin: pinStr,
      name: nameStr,
      privilege: String(privilege ?? 1),
      password: String(password || ''),
      // Fingerspot menolak ERR_02 bila field template tidak ada; kosong berarti tanpa template.
      template: template ? String(template) : '',
      ...extra,
    },
  };
  payload.data.template = payload.data.template == null ? '' : String(payload.data.template);
  return logged('set_userinfo', cloud_id, payload.trans_id, payload, () => callApi('/set_userinfo', payload));
}

async function deleteUserInfo({ cloudId, pin, transId }) {
  const cloud_id = String(cloudId || '').trim();
  const pinStr = String(pin || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  if (!pinStr) throw badRequest('pin wajib diisi.');
  const payload = { trans_id: transId || makeTransId('deluser'), cloud_id, pin: pinStr };
  return logged('delete_userinfo', cloud_id, payload.trans_id, payload, () => callApi('/delete_userinfo', payload));
}

function normalizeVerification(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return '0';
  // Kompatibilitas nama UI lama → kode verification Fingerspot.
  if (raw === 'fingerprint') return '0';
  if (raw === 'face') return '12';
  if (raw === 'vein') return '13';
  if (raw === 'card') return '14';
  return raw;
}

async function registerOnline({ cloudId, pin, type, verification, transId }) {
  const cloud_id = String(cloudId || '').trim();
  const pinStr = String(pin || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  if (!pinStr) throw badRequest('pin wajib diisi.');
  const payload = {
    trans_id: transId || makeTransId('reg'),
    cloud_id,
    pin: pinStr,
    // Fingerspot reg_online membutuhkan `verification`, bukan `type`.
    verification: normalizeVerification(verification ?? type ?? '0'),
  };
  return logged('reg_online', cloud_id, payload.trans_id, payload, () => callApi('/reg_online', payload));
}

async function getUserInfo({ cloudId, pin, transId }) {
  const cloud_id = String(cloudId || '').trim();
  const pinStr = String(pin || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  if (!pinStr) throw badRequest('pin wajib diisi.');
  const payload = { trans_id: transId || makeTransId('getuser'), cloud_id, pin: pinStr };
  return logged('get_userinfo', cloud_id, payload.trans_id, payload, () => callApi('/get_userinfo', payload));
}

async function getAllPin({ cloudId, transId }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  const payload = { trans_id: transId || makeTransId('allpin'), cloud_id };
  return logged('get_all_pin', cloud_id, payload.trans_id, payload, () => callApi('/get_all_pin', payload));
}

async function setTime({ cloudId, timezone, transId, extra = {} }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');

  const timezoneName = String((extra && extra.timezone) || timezone || '').trim();
  if (!timezoneName) throw badRequest('timezone wajib diisi. Contoh: Asia/Jakarta.');

  const payload = {
    trans_id: transId || makeTransId('settime'),
    cloud_id,
    timezone: timezoneName,
  };

  return logged('set_time', cloud_id, payload.trans_id, payload, () => callApi('/set_time', payload));
}

async function restartDevice({ cloudId, transId, extra = {} }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  const payload = {
    trans_id: transId || makeTransId('restart'),
    cloud_id,
    ...extra,
  };
  return logged('restart_device', cloud_id, payload.trans_id, payload, () => callApi('/restart_device', payload));
}

async function getAttlog({ cloudId, startDate, endDate, transId, extra = {} }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');

  // Fingerspot API mewajibkan start_date + end_date (YYYY-MM-DD), rentang maksimal 2 hari.
  const today = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const start_date = String(startDate || endDate || todayStr).slice(0, 10);
  const end_date = String(endDate || startDate || todayStr).slice(0, 10);

  const payload = {
    trans_id: transId || makeTransId('attlog'),
    cloud_id,
    start_date,
    end_date,
    ...extra,
  };
  return logged('get_attlog', cloud_id, payload.trans_id, payload, () => callApi('/get_attlog', payload));
}

function normalizeAttlogRows(data) {
  const root = data && typeof data === 'object' ? data : {};
  const candidates = [
    root.data,
    root.data && root.data.data,
    root.data && root.data.rows,
    root.data && root.data.logs,
    root.data && root.data.attlog,
    root.rows,
    root.logs,
    root.attlog,
    root.result,
  ];
  let rows = [];
  for (const c of candidates) {
    if (Array.isArray(c)) { rows = c; break; }
  }
  // sometimes data is directly array
  if (!rows.length && Array.isArray(root)) rows = root;

  return rows.map((r) => {
    const row = r && typeof r === 'object' ? r : {};
    const pin = String(row.pin ?? row.PIN ?? row.user_id ?? row.userId ?? row.pin_user ?? row.badgenumber ?? '').trim();
    const scanRaw = row.scan_date ?? row.scanDate ?? row.datetime ?? row.date_time ?? row.time ?? row.att_time ?? row.check_time ?? row.waktu ?? null;
    const scanDate = scanRaw ? new Date(String(scanRaw).replace(' ', 'T')) : null;
    const verify = row.verify ?? row.verify_mode ?? row.verification ?? row.verifyMode ?? 0;
    const status = row.status_scan ?? row.status ?? row.inout_mode ?? row.log_state ?? row.statusScan ?? 0;
    return {
      pin,
      scan_date: scanDate && !Number.isNaN(scanDate.getTime()) ? scanDate : null,
      scan_date_raw: scanRaw,
      verify_mode: Number.isFinite(Number(verify)) ? Number(verify) : 0,
      status_scan: Number.isFinite(Number(status)) ? Number(status) : 0,
      raw: row,
    };
  }).filter((r) => r.pin && r.scan_date);
}

async function importAttlogs({ cloudId, startDate, endDate, deviceId = null }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  const result = await getAttlog({ cloudId: cloud_id, startDate, endDate });
  const rows = normalizeAttlogRows(result.data);

  // resolve device by explicit id or cloud serial
  let resolvedDeviceId = deviceId ? Number(deviceId) : null;
  if (!resolvedDeviceId) {
    const dev = await db.queryOne(
      `SELECT id FROM devices WHERE serial_number = ? ORDER BY id DESC LIMIT 1`,
      [cloud_id]
    );
    if (dev) resolvedDeviceId = dev.id;
  }
  if (!resolvedDeviceId) {
    const dev2 = await db.queryOne(
      `SELECT id FROM devices WHERE protocol='fingerspot-cloud' AND serial_number = ? ORDER BY id DESC LIMIT 1`,
      [cloud_id]
    );
    if (dev2) resolvedDeviceId = dev2.id;
  }

  // map pins to employees
  const pins = [...new Set(rows.map((r) => r.pin))];
  let empByPin = new Map();
  if (pins.length) {
    const placeholders = pins.map(() => '?').join(',');
    const emps = await db.queryAll(
      `SELECT id, device_user_id FROM employees WHERE device_user_id IN (${placeholders})`,
      pins
    );
    for (const e of emps) empByPin.set(String(e.device_user_id).trim(), e.id);
  }

  let inserted = 0;
  let duplicated = 0;
  let unmatched = 0;
  let affectedMin = null;
  let affectedMax = null;

  for (const r of rows) {
    const employeeId = empByPin.get(r.pin) || null;
    if (!employeeId) unmatched += 1;
    const dt = r.scan_date;
    const pad = (n) => String(n).padStart(2, '0');
    const logTime = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
    const logDate = logTime.slice(0, 10);
    if (!affectedMin || logDate < affectedMin) affectedMin = logDate;
    if (!affectedMax || logDate > affectedMax) affectedMax = logDate;

    const res = await db.execute(
      `INSERT INTO attendance_logs
        (device_id, employee_id, device_user_id, log_time, log_date, log_state, verify_mode, work_code, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'import')
       ON DUPLICATE KEY UPDATE
         employee_id = COALESCE(VALUES(employee_id), employee_id),
         device_id = COALESCE(VALUES(device_id), device_id)`,
      [
        resolvedDeviceId || null,
        employeeId,
        r.pin,
        logTime,
        logDate,
        Number(r.status_scan || 0),
        Number(r.verify_mode || 0),
        '',
      ]
    );
    // MariaDB melaporkan affectedRows=1 baik untuk insert baru maupun duplicate no-op.
    // insertId hanya diisi untuk baris baru; changedRows tidak menandakan insert.
    if (Number(res.insertId || 0) > 0) inserted += 1;
    else duplicated += 1;
  }

  return {
    ok: true,
    cloud_id,
    device_id: resolvedDeviceId,
    fetched: rows.length,
    inserted,
    duplicated,
    unmatched,
    affected_start: affectedMin,
    affected_end: affectedMax,
    raw_count_hint: rows.length,
    sample: rows.slice(0, 3).map((r) => ({ pin: r.pin, scan_date_raw: r.scan_date_raw, status_scan: r.status_scan })),
  };
}

function extractPinArr(payload) {
  const root = payload && typeof payload === 'object' ? payload : {};
  const data = root.data && typeof root.data === 'object' ? root.data : {};
  const candidates = [
    data.pin_arr,
    data.pin,
    data.pins,
    data.users,
    data.data,
    root.pin_arr,
    root.pin,
    root.pins,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) return c.map((x) => String(x || '').trim()).filter(Boolean);
  }
  return [];
}

async function findGetUserIdListWebhook({ cloudId, transId = null }) {
  let rows = [];
  try {
    rows = await db.queryAll(
      `SELECT event_type, trans_id, payload_json
         FROM fingerspot_cloud_webhooks
        WHERE cloud_id = ?
        ORDER BY id DESC
        LIMIT 50`,
      [String(cloudId)]
    );
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) return [];
    throw err;
  }

  const matchingTransId = [];
  const otherGetUserIdList = [];
  for (const row of rows) {
    let payload = null;
    try { payload = JSON.parse(row.payload_json || '{}'); } catch { payload = {}; }
    const eventType = row.event_type || payload.type || null;
    if (eventType !== 'get_userid_list') continue;
    const pins = extractPinArr(payload);
    if (!pins.length) continue;
    if (transId && (row.trans_id === transId || payload.trans_id === transId)) matchingTransId.push(pins);
    else otherGetUserIdList.push(pins);
  }
  return (matchingTransId[0] || otherGetUserIdList[0] || []);
}

async function listCloudUsersWithLocalStatus({ cloudId }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  const result = await getAllPin({ cloudId: cloud_id });
  const data = result && result.data;

  // extract pin list from various response shapes
  let pins = [];
  const candidates = [
    data && data.data,
    data && data.data && data.data.pin,
    data && data.data && data.data.pin_arr,
    data && data.pin,
    data && data.pin_arr,
    data && data.pins,
    data && data.users,
    data,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) {
      pins = c.map((x) => {
        if (x && typeof x === 'object') return String(x.pin ?? x.PIN ?? x.user_id ?? x.id ?? '').trim();
        return String(x || '').trim();
      }).filter(Boolean);
      if (pins.length) break;
    }
  }
  pins = [...new Set(pins)];

  // Fingerspot mengirim hasil get_all_pin lewat webhook type get_userid_list.
  if (!pins.length) {
    const transId = (data && data.trans_id) || null;
    pins = [...new Set(await findGetUserIdListWebhook({ cloudId: cloud_id, transId }))];
  }

  let employees = [];
  if (pins.length) {
    const placeholders = pins.map(() => '?').join(',');
    employees = await db.queryAll(
      `SELECT id, employee_code, name, device_user_id, status
         FROM employees WHERE device_user_id IN (${placeholders})
         ORDER BY name ASC`,
      pins
    );
  }
  const byPin = new Map();
  for (const e of employees) byPin.set(String(e.device_user_id).trim(), e);

  const rows = pins.map((pin) => {
    const emp = byPin.get(pin) || null;
    return {
      pin,
      registered_local: Boolean(emp),
      employee: emp ? { id: emp.id, employee_code: emp.employee_code, name: emp.name, is_active: emp.status === 'aktif' } : null,
    };
  });

  // also report local employees with PIN not in cloud
  const localWithPin = await db.queryAll(
    `SELECT id, employee_code, name, device_user_id
       FROM employees WHERE device_user_id IS NOT NULL AND TRIM(device_user_id) <> '' AND status = 'aktif'
       ORDER BY name ASC LIMIT 500`
  );
  const cloudPinSet = new Set(pins);
  const missingInCloud = localWithPin
    .filter((e) => !cloudPinSet.has(String(e.device_user_id).trim()))
    .map((e) => ({ id: e.id, employee_code: e.employee_code, name: e.name, device_user_id: e.device_user_id }));

  return {
    cloud_id,
    total_cloud_pins: pins.length,
    matched_local: rows.filter((r) => r.registered_local).length,
    not_registered_local: rows.filter((r) => !r.registered_local).length,
    pins: rows,
    missing_in_cloud: missingInCloud,
    raw: data,
  };
}

async function saveWebhookLog({ cloudId, type, transId, payload, headers }) {
  try {
    await db.execute(
      `INSERT INTO fingerspot_cloud_webhooks (cloud_id, event_type, trans_id, payload_json, headers_json, received_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [
        String(cloudId || '').slice(0, 100) || null,
        String(type || '').slice(0, 60) || null,
        String(transId || '').slice(0, 100) || null,
        JSON.stringify(payload || {}).slice(0, 60000),
        JSON.stringify(headers || {}).slice(0, 8000),
      ]
    );
  } catch (err) {
    // Tabel mungkin belum ada; jangan gagalkan webhook.
    console.error('[fingerspot-cloud] gagal simpan webhook log:', err.message);
  }
}

/** Normalisasi parameter halaman untuk log cloud. */
function pageParams({ page = 1, perPage = null, limit = null } = {}) {
  const currentPage = Math.max(1, Number.parseInt(page, 10) || 1);
  const rawPerPage = perPage ?? limit ?? 25;
  const per_page = Math.min(200, Math.max(1, Number.parseInt(rawPerPage, 10) || 25));
  return { page: currentPage, per_page, offset: (currentPage - 1) * per_page };
}

async function listWebhookLogs({ cloudId = null, limit = null, page = 1, perPage = null } = {}) {
  const { page: currentPage, per_page, offset } = pageParams({ page, perPage, limit });
  const params = [];
  let where = '';
  if (cloudId) {
    where = 'WHERE cloud_id = ?';
    params.push(String(cloudId));
  }
  try {
    const total = await db.queryScalar(
      `SELECT COUNT(*) FROM fingerspot_cloud_webhooks ${where}`,
      params
    );
    const rows = await db.queryAll(
      `SELECT * FROM fingerspot_cloud_webhooks ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, per_page, offset]
    );
    return {
      data: rows,
      meta: {
        total: Number(total || 0),
        page: currentPage,
        per_page,
        total_pages: per_page > 0 ? Math.ceil(Number(total || 0) / per_page) : 0,
      },
    };
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) {
      return { data: [], meta: { total: 0, page: currentPage, per_page, total_pages: 0 } };
    }
    throw err;
  }
}

async function listCommandLogs({ cloudId = null, limit = null, page = 1, perPage = null } = {}) {
  const { page: currentPage, per_page, offset } = pageParams({ page, perPage, limit });
  const params = [];
  let where = '';
  if (cloudId) {
    where = 'WHERE cloud_id = ?';
    params.push(String(cloudId));
  }
  try {
    const total = await db.queryScalar(
      `SELECT COUNT(*) FROM fingerspot_cloud_command_logs ${where}`,
      params
    );
    const rows = await db.queryAll(
      `SELECT * FROM fingerspot_cloud_command_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, per_page, offset]
    );
    return {
      data: rows,
      meta: {
        total: Number(total || 0),
        page: currentPage,
        per_page,
        total_pages: per_page > 0 ? Math.ceil(Number(total || 0) / per_page) : 0,
      },
    };
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) {
      return { data: [], meta: { total: 0, page: currentPage, per_page, total_pages: 0 } };
    }
    throw err;
  }
}

module.exports = {
  getConfig,
  ensureConfigured,
  makeTransId,
  callApi,
  getDevice,
  setUserInfo,
  deleteUserInfo,
  registerOnline,
  getUserInfo,
  getAllPin,
  getAttlog,
  importAttlogs,
  listCloudUsersWithLocalStatus,
  setTime,
  restartDevice,
  saveWebhookLog,
  listWebhookLogs,
  listCommandLogs,
};
