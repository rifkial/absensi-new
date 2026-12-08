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
      const msg = (data && (data.message || data.error || data.msg)) || `HTTP ${res.status}`;
      const err = new Error(`Fingerspot Cloud API error: ${msg}`);
      err.status = res.status;
      err.data = data;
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
      ...extra,
    },
  };
  if (template) payload.data.template = String(template);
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

async function registerOnline({ cloudId, pin, type, transId }) {
  const cloud_id = String(cloudId || '').trim();
  const pinStr = String(pin || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');
  if (!pinStr) throw badRequest('pin wajib diisi.');
  const payload = {
    trans_id: transId || makeTransId('reg'),
    cloud_id,
    pin: pinStr,
  };
  if (type !== undefined && type !== null && String(type).trim() !== '') payload.type = String(type).trim();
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

async function setTime({ cloudId, utc, daylightSavingTime, ntpServer, language, transId, extra = {} }) {
  const cloud_id = String(cloudId || '').trim();
  if (!cloud_id) throw badRequest('cloud_id wajib diisi.');

  const payload = {
    trans_id: transId || makeTransId('settime'),
    cloud_id,
    ...extra,
  };
  if (utc !== undefined && utc !== null && String(utc).trim() !== '') payload.utc = String(utc).trim();
  if (daylightSavingTime !== undefined && daylightSavingTime !== null && String(daylightSavingTime).trim() !== '') {
    payload.daylight_saving_time = String(daylightSavingTime).trim();
  }
  if (ntpServer !== undefined && ntpServer !== null && String(ntpServer).trim() !== '') payload.ntp_server = String(ntpServer).trim();
  if (language !== undefined && language !== null && String(language).trim() !== '') payload.language = String(language).trim();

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

async function listWebhookLogs({ cloudId = null, limit = 50 } = {}) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  try {
    if (cloudId) {
      return await db.queryAll(
        `SELECT * FROM fingerspot_cloud_webhooks WHERE cloud_id = ? ORDER BY id DESC LIMIT ${lim}`,
        [String(cloudId)]
      );
    }
    return await db.queryAll(`SELECT * FROM fingerspot_cloud_webhooks ORDER BY id DESC LIMIT ${lim}`);
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) return [];
    throw err;
  }
}

async function listCommandLogs({ cloudId = null, limit = 50 } = {}) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  try {
    if (cloudId) {
      return await db.queryAll(
        `SELECT * FROM fingerspot_cloud_command_logs WHERE cloud_id = ? ORDER BY id DESC LIMIT ${lim}`,
        [String(cloudId)]
      );
    }
    return await db.queryAll(`SELECT * FROM fingerspot_cloud_command_logs ORDER BY id DESC LIMIT ${lim}`);
  } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146)) return [];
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
  setTime,
  restartDevice,
  saveWebhookLog,
  listWebhookLogs,
  listCommandLogs,
};
