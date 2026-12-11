'use strict';

const config = require('../config');
const db = require('../db/pool');
const devices = require('../devices');
const { badRequest, notFound, conflict, str, boolParam } = require('../utils/errors');

const SELECT = `
  id, name, protocol, ip_address, port, location, serial_number,
  is_active, auto_sync, sync_interval_min,
  last_sync_at, last_sync_status, last_sync_message, last_device_info,
  created_at, updated_at
`;

function mapRow(row) {
  if (!row) return null;
  let deviceInfo = null;
  if (row.last_device_info) {
    try {
      deviceInfo = JSON.parse(row.last_device_info);
    } catch {
      deviceInfo = { raw: row.last_device_info };
    }
  }
  return { ...row, is_active: Boolean(row.is_active), auto_sync: Boolean(row.auto_sync), last_device_info: deviceInfo };
}

async function list({ activeOnly = false } = {}) {
  const where = activeOnly ? 'WHERE is_active = 1 AND auto_sync = 1' : '';
  const rows = await db.queryAll(`SELECT ${SELECT} FROM devices ${where} ORDER BY name ASC`);
  return rows.map(mapRow);
}

async function getById(id) {
  const row = await db.queryOne(`SELECT ${SELECT} FROM devices WHERE id = ?`, [id]);
  return mapRow(row);
}

async function getOrFail(id) {
  const device = await getById(id);
  if (!device) throw notFound(`Perangkat dengan id ${id} tidak ditemukan.`);
  return device;
}

async function getBySerial(serial) {
  const row = await db.queryOne(`SELECT ${SELECT} FROM devices WHERE serial_number = ?`, [String(serial).trim()]);
  return mapRow(row);
}

/** Validasi input perangkat. Aturan berbeda per protokol. */
function normalize(payload, { partial = false } = {}) {
  const data = {};

  if (!partial || payload.name !== undefined) {
    const name = str(payload.name, { maxLength: 100 });
    if (!name) throw badRequest('name (nama perangkat) wajib diisi.');
    data.name = name;
  }

  if (!partial || payload.protocol !== undefined) {
    const protocol = str(payload.protocol, { maxLength: 30 });
    if (!protocol) throw badRequest('protocol wajib diisi.');
    if (!devices.hasAdapter(protocol)) {
      throw badRequest(
        `protocol "${protocol}" tidak dikenali. Pilihan: ${devices.listProtocols().map((p) => p.protocol).join(', ')}.`
      );
    }
    data.protocol = protocol;
  }

  if (payload.ip_address !== undefined) {
    const ip = str(payload.ip_address, { maxLength: 45 });
    if (ip && !isValidHost(ip)) throw badRequest(`ip_address "${ip}" tidak valid.`);
    data.ip_address = ip || null;
  }

  if (payload.port !== undefined) {
    const port = Number(payload.port);
    if (Number.isInteger(port) && port === 0) {
      data.port = 0;
    } else {
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw badRequest('port harus angka bulat 1-65535.');
      }
      data.port = port;
    }
  }

  if (payload.location !== undefined) data.location = str(payload.location, { maxLength: 150 }) || null;
  if (payload.serial_number !== undefined) data.serial_number = str(payload.serial_number, { maxLength: 60 }) || null;

  if (payload.is_active !== undefined) {
    const value = boolParam(payload.is_active);
    if (value === null) throw badRequest('is_active harus boolean.');
    data.is_active = value ? 1 : 0;
  }

  if (payload.auto_sync !== undefined) {
    const value = boolParam(payload.auto_sync);
    if (value === null) throw badRequest('auto_sync harus boolean.');
    data.auto_sync = value ? 1 : 0;
  }

  if (payload.sync_interval_min !== undefined) {
    const value = Number(payload.sync_interval_min);
    if (!Number.isInteger(value) || value < 1 || value > 1440) {
      throw badRequest('sync_interval_min harus angka bulat 1-1440 (menit).');
    }
    data.sync_interval_min = value;
  }

  return data;
}

/** Host bisa berupa IP, hostname, atau IPv6. */
function isValidHost(value) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return value.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  if (value.includes(':')) return true; // IPv6
  return /^[A-Za-z0-9]([A-Za-z0-9-_.]{0,253}[A-Za-z0-9])?$/.test(value);
}

async function create(payload) {
  const data = normalize(payload);
  const adapter = devices.getAdapter(data.protocol);

  if (adapter.protocol === 'zkteco-tcp' && !data.ip_address) {
    throw badRequest('ip_address wajib diisi untuk protokol zkteco-tcp.');
  }
  if (adapter.protocol === 'fingerspot-cloud' && !data.serial_number) {
    throw badRequest('serial_number (Cloud ID / Serial Number) wajib diisi untuk protokol Fingerspot Cloud.');
  }
  if (!data.port) {
    data.port = data.protocol === 'zkteco-tcp'
      ? 4370
      : data.protocol === 'push-http'
        ? 3001
        : data.protocol === 'fkweb-http'
          ? config.server.fkwebPort
          : 0;
  }
  data.is_active = data.is_active ?? 1;
  data.auto_sync = data.auto_sync ?? 1;
  data.sync_interval_min = data.sync_interval_min ?? 5;
  data.last_sync_status = 'idle';

  const columns = Object.keys(data);
  const result = await db.execute(
    `INSERT INTO devices (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    columns.map((c) => data[c])
  );

  return getById(result.insertId);
}

async function update(id, payload) {
  const current = await getOrFail(id);
  const data = normalize(payload, { partial: true });

  if (Object.keys(data).length === 0) throw badRequest('Tidak ada field yang diubah.');

  if (data.name) {
    const existing = await db.queryOne('SELECT id FROM devices WHERE name = ?', [data.name]);
    if (existing && existing.id !== Number(id)) throw conflict(`Nama perangkat "${data.name}" sudah dipakai.`);
  }

  const nextProtocol = data.protocol || current.protocol;
  if (nextProtocol === 'zkteco-tcp') {
    const ip = data.ip_address !== undefined ? data.ip_address : current.ip_address;
    if (!ip) throw badRequest('ip_address wajib diisi untuk protokol zkteco-tcp.');
  }
  if (nextProtocol === 'fingerspot-cloud') {
    const sn = data.serial_number !== undefined ? data.serial_number : current.serial_number;
    if (!sn) throw badRequest('serial_number (Cloud ID / Serial Number) wajib diisi untuk protokol Fingerspot Cloud.');
  }

  const columns = Object.keys(data);
  await db.execute(
    `UPDATE devices SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
    [...columns.map((c) => data[c]), id]
  );

  return getById(id);
}

async function remove(id) {
  const device = await getOrFail(id);
  const logCount = Number(await db.queryScalar('SELECT COUNT(*) FROM attendance_logs WHERE device_id = ?', [id])) || 0;

  // Lepaskan referensi yang bisa memblokir penghapusan (kompatibel dengan DB lama
  // yang mungkin belum punya ON DELETE SET NULL).
  await db.execute('UPDATE attendance_logs SET device_id = NULL WHERE device_id = ?', [id]).catch(() => {});
  await db.execute('UPDATE sync_logs SET device_id = NULL WHERE device_id = ?', [id]).catch(() => {});
  await db.execute('UPDATE fingerprint_templates SET device_id = NULL WHERE device_id = ?', [id]).catch(() => {});

  try {
    await db.execute('DELETE FROM devices WHERE id = ?', [id]);
  } catch (err) {
    // Fallback aman: bila masih terblokir FK, nonaktifkan saja agar tidak error.
    if (err && (err.code === 'ER_ROW_IS_REFERENCED_2' || err.code === 'ER_ROW_IS_REFERENCED')) {
      await db.execute('UPDATE devices SET is_active = 0, auto_sync = 0 WHERE id = ?', [id]);
      return {
        deleted: false,
        archived: true,
        device,
        message: `Perangkat tidak bisa dihapus karena masih direferensikan data lain, jadi dinonaktifkan.`,
      };
    }
    throw err;
  }

  return {
    deleted: true,
    archived: false,
    device,
    message: logCount > 0
      ? `Perangkat dihapus. ${logCount} log absensi tetap tersimpan (referensi perangkat dilepas).`
      : 'Perangkat dihapus.',
  };
}

/** Uji konektivitas ke mesin tanpa menyimpan data. */
async function test(id) {
  const device = await getOrFail(id);
  const adapter = devices.getAdapter(device.protocol);

  const startedAt = Date.now();
  try {
    const result = await adapter.test(device);
    const durationMs = Date.now() - startedAt;

    await db.execute(
      `UPDATE devices
          SET last_sync_at = NOW(), last_sync_status = ?, last_sync_message = ?, last_device_info = ?
        WHERE id = ?`,
      [
        result.ok ? 'success' : 'failed',
        (result.message || '').slice(0, 500),
        result.info ? JSON.stringify(result.info).slice(0, 60000) : null,
        id,
      ]
    );

    return { ...result, duration_ms: durationMs };
  } catch (err) {
    await db.execute(
      'UPDATE devices SET last_sync_at = NOW(), last_sync_status = ?, last_sync_message = ? WHERE id = ?',
      ['failed', err.message.slice(0, 500), id]
    );
    return { ok: false, message: err.message, duration_ms: Date.now() - startedAt };
  }
}

async function startSyncLog(deviceId) {
  const result = await db.execute(
    'INSERT INTO sync_logs (device_id, status) VALUES (?, ?)',
    [deviceId, 'running']
  );
  return result.insertId;
}

async function finishSyncLog(syncLogId, { status, message = null, fetched = 0, inserted = 0, duplicated = 0, unmatched = 0 }) {
  await db.execute(
    `UPDATE sync_logs
        SET finished_at = NOW(),
            duration_ms = TIMESTAMPDIFF(MICROSECOND, started_at, NOW()) DIV 1000,
            status = ?, fetched = ?, inserted = ?, duplicated = ?, unmatched = ?, message = ?
      WHERE id = ?`,
    [status, fetched, inserted, duplicated, unmatched, (message || '').slice(0, 500), syncLogId]
  );
}

/** Jalankan sinkronisasi satu perangkat. */
async function syncOne(id) {
  const device = await getOrFail(id);
  const adapter = devices.getAdapter(device.protocol);

  await db.execute("UPDATE devices SET last_sync_status = 'running' WHERE id = ?", [id]);

  // Adapter ZKTeco mencatat sync_logs sendiri; adapter lain (FkWeb/push/csv) dicatat di sini.
  const managesOwnLog = adapter.protocol === 'zkteco-tcp';
  const syncLogId = managesOwnLog ? null : await startSyncLog(device.id);

  let result;
  try {
    result = await adapter.sync(device);
  } catch (err) {
    if (syncLogId) {
      await finishSyncLog(syncLogId, { status: 'failed', message: err.message }).catch(() => {});
    }
    throw err;
  }

  if (syncLogId) {
    await finishSyncLog(syncLogId, {
      status: result && result.ok ? 'success' : 'failed',
      message: result?.message || (result?.ok ? 'OK' : 'Gagal'),
      fetched: Number(result?.fetched || 0),
      inserted: Number(result?.inserted || 0),
      duplicated: Number(result?.duplicated || 0),
      unmatched: Number(result?.unmatched || 0),
    }).catch(() => {});
  }

  await db.execute(
    `UPDATE devices
        SET last_sync_at = NOW(),
            last_sync_status = ?,
            last_sync_message = ?,
            last_device_info = COALESCE(?, last_device_info)
      WHERE id = ?`,
    [result.ok ? 'success' : 'failed', (result.message || '').slice(0, 500), null, id]
  );

  return { device: device.name, ...result };
}

/** Riwayat sinkronisasi terakhir. */
async function syncHistory({ deviceId = null, limit = null, page = 1, perPage = null } = {}) {
  const params = [];
  let where = '';
  if (deviceId) {
    where = 'WHERE s.device_id = ?';
    params.push(Number(deviceId));
  }

  const currentPage = Math.max(1, Number.parseInt(page, 10) || 1);
  const rawPerPage = perPage ?? limit ?? 20;
  const per_page = Math.min(500, Math.max(1, Number.parseInt(rawPerPage, 10) || 20));
  const offset = (currentPage - 1) * per_page;

  const total = await db.queryScalar(
    `SELECT COUNT(*)
       FROM sync_logs s
     ${where}`,
    params
  );

  const rows = await db.queryAll(
    `SELECT s.*, d.name AS device_name, d.protocol
       FROM sync_logs s
       LEFT JOIN devices d ON d.id = s.device_id
     ${where}
      ORDER BY s.started_at DESC
      LIMIT ? OFFSET ?`,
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
}

/** Daftar protokol yang didukung, untuk form perangkat. */
function protocolOptions() {
  return devices.listProtocols();
}

module.exports = {
  list,
  getById,
  getOrFail,
  getBySerial,
  create,
  update,
  remove,
  test,
  syncOne,
  syncHistory,
  protocolOptions,
  normalize,
};
