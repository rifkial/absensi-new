'use strict';

const { getConfig, getDevice } = require('../../services/fingerspotCloud');

const fingerspotCloudAdapter = {
  protocol: 'fingerspot-cloud',
  label: 'Fingerspot Cloud (Developer API)',
  description:
    'Perangkat terdaftar via Fingerspot Cloud Developer API. Sinkron log absensi lokal tidak dilakukan lewat protokol ini (gunakan TCP/PUSH/FkWeb untuk sync log).',

  async test(device) {
    const cfg = await getConfig();
    if (!cfg.enabled) {
      return { ok: false, message: 'Fingerspot Cloud belum diaktifkan di Pengaturan.' };
    }
    if (!cfg.token) {
      return { ok: false, message: 'Token Fingerspot Cloud belum diisi di Pengaturan.' };
    }
    const cloudId = String(device.serial_number || '').trim();
    if (!cloudId) {
      return { ok: false, message: 'Cloud ID / Serial Number perangkat belum diisi.' };
    }

    // Tes koneksi nyata: POST /api/get_device. Balasan Fingerspot bersifat sinkron.
    const result = await getDevice({ cloudId });
    const raw = result && result.data ? result.data : {};
    if (raw.success === false || String(raw.success || '').toLowerCase() === 'false') {
      return {
        ok: false,
        message: raw.message || raw.error || raw.msg || raw.error_code || 'Fingerspot Cloud menolak permintaan.',
        info: { cloud_id: cloudId, mode: 'fingerspot-cloud', response: raw },
      };
    }

    const data = raw.data || raw.device || raw;
    const pick = (obj, keys) => {
      for (const key of keys) {
        if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
      }
      return null;
    };
    const pickNumber = (obj, keys) => {
      const value = pick(obj, keys);
      if (value === null || value === undefined || value === '') return null;
      const n = Number(value);
      return Number.isFinite(n) ? n : value;
    };

    const info = {
      cloud_id: String(pick(data, ['cloud_id', 'id', 'serial_number']) || cloudId),
      mode: 'fingerspot-cloud',
      trans_id: raw.trans_id || null,
    };

    const deviceName = pick(data, ['device_name', 'name', 'deviceName', 'cloud_device_name']);
    const webhookUrl = pick(data, ['webhook_url', 'webhookUrl', 'callback_url']);
    const createdAt = pick(data, ['created_at', 'createdAt', 'registered_at']);
    const lastActivity = pick(data, ['last_activity', 'lastActivity', 'last_seen']);
    const firmwareVersion = pick(data, ['firmwareVersion', 'firmware_version', 'firmware', 'version']);
    const users = pickNumber(data, ['users', 'user_count', 'total_user', 'total_users', 'user_total', 'jumlah_user']);
    const fingers = pickNumber(data, ['fingers', 'finger', 'finger_count', 'fingerprint_count', 'total_finger', 'jumlah_sidik_jari']);
    const records = pickNumber(data, ['records', 'records_count', 'log_count', 'total_log', 'total_records', 'log_stored', 'jumlah_log']);

    if (deviceName) info.device_name = String(deviceName);
    if (webhookUrl) info.webhook_url = String(webhookUrl);
    if (createdAt) info.created_at = String(createdAt);
    if (lastActivity) info.last_activity = String(lastActivity);
    if (firmwareVersion) info.firmwareVersion = String(firmwareVersion);
    if (users !== null) info.users = users;
    if (fingers !== null) info.fingers = fingers;
    if (records !== null) info.records = records;

    const namePart = info.device_name ? ` - ${info.device_name}` : '';
    return {
      ok: true,
      message: `Koneksi Fingerspot Cloud API OK. Cloud ID: ${info.cloud_id}${namePart}`,
      info,
    };
  },

  async sync() {
    return {
      ok: false,
      fetched: 0,
      inserted: 0,
      duplicated: 0,
      unmatched: 0,
      message:
        'Sync log otomatis tidak didukung untuk perangkat Fingerspot Cloud. Gunakan perangkat lokal (TCP/PUSH/FkWeb) untuk sinkron log absensi.',
    };
  },

  async clearLogsOnDevice() {
    return { ok: false, message: 'Hapus log di mesin tidak tersedia untuk tipe perangkat Fingerspot Cloud.' };
  },

  async listUsers() {
    return { ok: false, message: 'Ambil user langsung dari mesin tidak tersedia untuk tipe perangkat Fingerspot Cloud. Gunakan tombol Cloud API (get_all_pin/get_userinfo).' };
  },

  async deleteUserOnDevice() {
    return { ok: false, message: 'Hapus user di mesin tidak tersedia untuk tipe perangkat Fingerspot Cloud. Gunakan fitur Cloud API.' };
  },
};

module.exports = { fingerspotCloudAdapter };
