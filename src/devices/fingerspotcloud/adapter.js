'use strict';

const { getConfig } = require('../../services/fingerspotCloud');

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
    // Tes ringan: pastikan config ada. Tes koneksi API nyata tersedia via tombol Ambil Data Cloud.
    return {
      ok: true,
      message: `Konfigurasi cloud siap (Cloud ID: ${cloudId}). Gunakan tombol "Ambil Data Cloud" / menu User untuk operasi API.`,
      info: { cloud_id: cloudId, mode: 'fingerspot-cloud' },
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
