'use strict';

const express = require('express');
const auth = require('../middleware/auth');
const { wrap } = require('../middleware/error');
const { badRequest } = require('../utils/errors');
const cloud = require('../services/fingerspotCloud');
const audit = require('../services/audit');
const settingsService = require('../services/settings');

const router = express.Router();

// Webhook callback dari Fingerspot Cloud (tanpa auth app, pakai secret opsional)
router.post(
  '/webhook',
  wrap(async (req, res) => {
    const cfg = await cloud.getConfig();
    const secret = cfg.webhookSecret;
    if (secret) {
      const got = String(req.headers['x-fingerspot-secret'] || req.query.secret || '');
      if (got !== secret) {
        return res.status(401).json({ ok: false, message: 'Invalid webhook secret' });
      }
    }

    const body = req.body || {};
    await cloud.saveWebhookLog({
      cloudId: body.cloud_id || body.data?.cloud_id || null,
      type: body.type || null,
      transId: body.trans_id || null,
      payload: body,
      headers: {
        'content-type': req.headers['content-type'],
        'user-agent': req.headers['user-agent'],
        'x-forwarded-for': req.headers['x-forwarded-for'],
      },
    });

    // Log ke console untuk observasi awal.
    console.log('[fingerspot-cloud] webhook:', JSON.stringify({ type: body.type, cloud_id: body.cloud_id, trans_id: body.trans_id }));

    res.json({ ok: true });
  })
);

// Endpoint API terproteksi
router.use(auth.requireAuth);

router.get(
  '/config',
  auth.requirePermission('devices:read'),
  wrap(async (req, res) => {
    const cfg = await cloud.getConfig();
    const stored = await settingsService.getStoredMap();
    res.json({
      ok: true,
      data: {
        enabled: cfg.enabled,
        base_url: cfg.baseUrl,
        token_set: Boolean(cfg.token),
        webhook_secret_set: Boolean(cfg.webhookSecret),
        webhook_url_hint: '/api/fingerspot-cloud/webhook',
        cloud_id: String(stored.fingerspot_cloud_cloud_id || '').trim(),
      },
    });
  })
);

async function resolveCloudId(req) {
  const direct = String(req.body?.cloud_id || req.body?.serial_number || req.query?.cloud_id || '').trim();
  if (direct) return direct;
  const stored = await settingsService.getStoredMap();
  const fallback = String(stored.fingerspot_cloud_cloud_id || '').trim();
  if (fallback) return fallback;
  throw badRequest('cloud_id wajib diisi. Isi Cloud ID/Serial Number atau simpan default di Pengaturan > Fingerspot Cloud.');
}

router.post(
  '/test-connection',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const result = await cloud.getDevice({ cloudId });
    res.json({ ok: true, message: 'Koneksi Fingerspot Cloud API OK.', data: result.data });
  })
);

router.post(
  '/get-device',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const result = await cloud.getDevice({ cloudId });
    res.json({ ok: true, message: 'Data device berhasil diambil dari Fingerspot Cloud.', data: result.data });
  })
);

router.post(
  '/get-all-pin',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const result = await cloud.getAllPin({ cloudId });
    res.json({ ok: true, message: 'Daftar PIN berhasil diambil dari Fingerspot Cloud.', data: result.data });
  })
);

router.post(
  '/get-userinfo',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const pin = String(req.body?.pin || '').trim();
    if (!pin) throw badRequest('pin wajib diisi.');
    const result = await cloud.getUserInfo({ cloudId, pin });
    res.json({ ok: true, message: `User info PIN ${pin} berhasil diambil dari Fingerspot Cloud.`, data: result.data });
  })
);

router.post(
  '/get-attlog',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const { start_date, end_date } = req.body || {};
    const result = await cloud.getAttlog({ cloudId, startDate: start_date || null, endDate: end_date || null });
    res.json({ ok: true, message: 'Log absensi cloud berhasil diambil (get_attlog).', data: result.data });
  })
);

router.post(
  '/sync-attlog',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const { start_date, end_date, device_id } = req.body || {};
    const result = await cloud.importAttlogs({
      cloudId,
      startDate: start_date || null,
      endDate: end_date || null,
      deviceId: device_id || null,
    });

    // Regenerate rekap harian untuk rentang tanggal yang dipilih / log yang terpengaruh (best-effort).
    let regenerated = null;
    const requestedStart = start_date ? String(start_date).slice(0, 10) : null;
    const requestedEnd = end_date ? String(end_date).slice(0, 10) : null;
    const regenFrom = requestedStart || result.affected_start || requestedEnd;
    const regenTo = requestedEnd || result.affected_end || requestedStart;
    if (regenFrom && regenTo) {
      try {
        const attendance = require('../services/attendance');
        regenerated = await attendance.generate({
          from: regenFrom,
          to: regenTo,
        });
      } catch (e) {
        regenerated = { error: e.message };
      }
    }

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.sync_attlog',
      entity: 'attendance_logs',
      entityId: null,
      detail: { cloud_id: cloudId, start_date, end_date, ...result, regenerated },
    });

    const msg = `Sync cloud selesai: ${result.inserted} log baru, ${result.duplicated} duplikat, ${result.unmatched} PIN belum terdaftar lokal (fetched ${result.fetched}).`;
    res.json({ ok: true, message: msg, data: { ...result, regenerated } });
  })
);

router.get(
  '/users-status',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloudId = await resolveCloudId(req);
    const result = await cloud.listCloudUsersWithLocalStatus({ cloudId });
    res.json({ ok: true, message: 'Status user cloud vs lokal berhasil dimuat.', data: result });
  })
);

router.post(
  '/set-user',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloud_id = await resolveCloudId(req);
    const { pin, name, privilege, password, template, extra } = req.body || {};
    const result = await cloud.setUserInfo({ cloudId: cloud_id, pin, name, privilege, password, template, extra: extra || {} });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.set_user',
      entity: 'device_user',
      entityId: null,
      detail: { cloud_id, pin, name, response: result.data },
    });

    res.json({ ok: true, message: 'Perintah set_userinfo dikirim ke Fingerspot Cloud (async). Hasil akhir dikirim ke webhook.', data: result.data });
  })
);

router.post(
  '/delete-user',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloud_id = await resolveCloudId(req);
    const { pin } = req.body || {};
    const result = await cloud.deleteUserInfo({ cloudId: cloud_id, pin });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.delete_user',
      entity: 'device_user',
      entityId: null,
      detail: { cloud_id, pin, response: result.data },
    });

    res.json({ ok: true, message: 'Perintah delete_userinfo dikirim ke Fingerspot Cloud (async).', data: result.data });
  })
);

router.post(
  '/register-online',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloud_id = await resolveCloudId(req);
    const { pin, type, verification } = req.body || {};
    const result = await cloud.registerOnline({ cloudId: cloud_id, pin, type, verification });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.register_online',
      entity: 'device_user',
      entityId: null,
      detail: { cloud_id, pin, type, verification, response: result.data },
    });

    res.json({ ok: true, message: 'Perintah reg_online dikirim (async). Hasilnya akan masuk ke webhook.', data: result.data });
  })
);

router.post(
  '/set-time',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloud_id = await resolveCloudId(req);
    const { timezone, extra } = req.body || {};
    const result = await cloud.setTime({
      cloudId: cloud_id,
      timezone,
      extra: extra || {},
    });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.set_time',
      entity: 'device',
      entityId: null,
      detail: { cloud_id, timezone, response: result.data },
    });

    res.json({ ok: true, message: 'Perintah set_time dikirim ke Fingerspot Cloud (async). Hasil akhir masuk ke webhook.', data: result.data });
  })
);

router.post(
  '/restart-device',
  auth.requirePermission('devices:sync'),
  wrap(async (req, res) => {
    const cloud_id = await resolveCloudId(req);
    const { extra } = req.body || {};
    const result = await cloud.restartDevice({ cloudId: cloud_id, extra: extra || {} });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'fingerspot_cloud.restart_device',
      entity: 'device',
      entityId: null,
      detail: { cloud_id, response: result.data },
    });

    res.json({ ok: true, message: 'Perintah restart_device dikirim ke Fingerspot Cloud (async). Hasil akhir masuk ke webhook.', data: result.data });
  })
);

router.get(
  '/webhooks',
  auth.requirePermission('devices:read'),
  wrap(async (req, res) => {
    const result = await cloud.listWebhookLogs({
      cloudId: req.query.cloud_id || null,
      limit: req.query.limit,
      page: req.query.page,
      perPage: req.query.per_page || req.query.perPage,
    });
    res.json({ ok: true, data: result.data, meta: result.meta });
  })
);

router.get(
  '/command-logs',
  auth.requirePermission('devices:read'),
  wrap(async (req, res) => {
    const result = await cloud.listCommandLogs({
      cloudId: req.query.cloud_id || null,
      limit: req.query.limit,
      page: req.query.page,
      perPage: req.query.per_page || req.query.perPage,
    });
    res.json({ ok: true, data: result.data, meta: result.meta });
  })
);

router.get(
  '/history',
  auth.requirePermission('devices:read'),
  wrap(async (req, res) => {
    const cloudId = req.query.cloud_id || null;
    const [commands, webhooks] = await Promise.all([
      cloud.listCommandLogs({
        cloudId,
        limit: req.query.limit,
        page: req.query.page,
        perPage: req.query.per_page || req.query.perPage,
      }),
      cloud.listWebhookLogs({
        cloudId,
        limit: req.query.limit,
        page: req.query.webhook_page || req.query.page,
        perPage: req.query.webhook_per_page || req.query.per_page || req.query.perPage,
      }),
    ]);
    res.json({
      ok: true,
      data: { commands: commands.data, webhooks: webhooks.data },
      meta: { commands: commands.meta, webhooks: webhooks.meta },
    });
  })
);

module.exports = router;
