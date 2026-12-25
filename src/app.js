'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const config = require('./config');
const { errorHandler, notFoundHandler, bodyParserErrorHandler } = require('./middleware/error');

const auth = require('./middleware/auth');
const { wrap } = require('./middleware/error');
const authRoutes = require('./routes/auth');
const employeeRoutes = require('./routes/employees');
const shiftRoutes = require('./routes/shifts');
const holidayRoutes = require('./routes/holidays');
const deviceRoutes = require('./routes/devices');
const attendanceRoutes = require('./routes/attendance');
const reportRoutes = require('./routes/reports');
const settingsRoutes = require('./routes/settings');
const auditRoutes = require('./routes/audit');
const notificationRoutes = require('./routes/notifications');
const whatsappRoutes = require('./routes/whatsapp');
const backupRoutes = require('./routes/backup');
const meRoutes = require('./routes/me');
const masterRoutes = require('./routes/master');
const payrollRoutes = require('./routes/payroll');
const fingerspotCloudRoutes = require('./routes/fingerspotCloud');

/**
 * Aplikasi HTTP utama (port 3000).
 * Berisi UI statis + REST API.
 *
 * Server terpisah untuk protokol PUSH mesin ada di src/server.js
 * (port 3001) supaya mesin tidak perlu melewati proxy/rule yang sama.
 */
function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Machines and proxies sometimes send X-Forwarded-*; needed for correct client IP on PUSH.
  app.set('trust proxy', true);
  // API JSON jangan kena ETag/304: body kosong bikin dropdown kosong diam-diam.
  app.set('etag', false);
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Keamanan dasar. CSP sengaja longgar agar Chart.js dari CDN & font tetap jalan.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
    next();
  });

  app.use(express.json({ limit: config.server.bodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  app.use(bodyParserErrorHandler);

  // Health check - tidak butuh autentikasi agar bisa dipakai monitoring.
  app.get('/health', (req, res) => {
    res.json({
      ok: true,
      status: 'up',
      env: config.env,
      timezone: process.env.TZ,
      push_port: config.server.pushPort,
      uptime_seconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
  });

  // Proksi tile OSM: browser panggil server lokal, server teruskan ke
  // tile.openstreetmap.org dengan header policy benar. Tanpa key.
  app.get(
    '/api/geo/tiles/:z/:x/:y.png',
    auth.requireAuth,
    wrap(async (req, res) => {
      const z = Number(req.params.z);
      const x = Number(req.params.x);
      const y = Number(req.params.y);
      if (![z, x, y].every((n) => Number.isInteger(n) && n >= 0 && n < 1 << 20) || z > 19) {
        return res.status(400).json({ ok: false, error: { message: 'koordinat tile tidak valid.' } });
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'absensi-fingerprint/1.0 (dinas-checkin)',
            Referer: 'https://tile.openstreetmap.org/',
          },
        });
        if (!r.ok) return res.status(r.status).end();
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        const buf = Buffer.from(await r.arrayBuffer());
        res.send(buf);
      } catch {
        res.status(502).end();
      } finally {
        clearTimeout(timer);
      }
    })
  );

  // Proksi geocode: browser panggil server (tanpa key), server teruskan ke
  // Photon dengan User-Agent + Referer sesuai policy. Photon tanpa key.
  app.get(
    '/api/geo/search',
    auth.requireAuth,
    wrap(async (req, res) => {
      const q = String(req.query.q || '').trim().slice(0, 120);
      if (!q) return res.json({ ok: true, data: [] });
      const url = `https://photon.komoot.io/api/?limit=5&lang=en&q=${encodeURIComponent(q)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch(url, {
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'absensi-fingerprint/1.0 (dinas-checkin)',
            Referer: 'https://tile.openstreetmap.org/',
          },
        });
        if (!r.ok) throw new Error(`geocode ${r.status}`);
        const body = await r.json();
        const rows = (body && body.features ? body.features : [])
          .map((f) => {
            const c = f && f.geometry && f.geometry.coordinates;
            const p = f ? f.properties : {};
            if (!c || c.length < 2) return null;
            return {
              lat: Number(c[1]),
              lng: Number(c[0]),
              label: [p.name, p.city || p.county, p.state, p.country].filter(Boolean).join(', '),
            };
          })
          .filter(Boolean);
        res.json({ ok: true, data: rows });
      } catch (err) {
        res.json({ ok: true, data: [], warning: `pencarian gagal: ${err.message}` });
      } finally {
        clearTimeout(timer);
      }
    })
  );

  app.use('/api/auth', authRoutes);
  app.use('/api/employees', employeeRoutes);
  app.use('/api/shifts', shiftRoutes);
  app.use('/api/holidays', holidayRoutes);
  app.use('/api/devices', deviceRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/whatsapp', whatsappRoutes);
  app.use('/api/backup', backupRoutes);
  app.use('/api/me', meRoutes);
  app.use('/api/master', masterRoutes);
  app.use('/api/payroll', payrollRoutes);
  app.use('/api/fingerspot-cloud', fingerspotCloudRoutes);

  // Frontend
  const publicDir = path.isAbsolute(config.server.publicDir)
    ? config.server.publicDir
    : path.join(config.root, config.server.publicDir);

  function assetVersion(publicPath) {
    try {
      const rel = String(publicPath || '').replace(/^\/+/, '');
      const abs = path.join(publicDir, rel);
      if (!abs.startsWith(publicDir)) return '';
      const st = fs.statSync(abs);
      return String(Math.floor(st.mtimeMs));
    } catch (_err) {
      return String(Date.now());
    }
  }

  function renderIndexHtml() {
    const indexPath = path.join(publicDir, 'index.html');
    let html = fs.readFileSync(indexPath, 'utf8');
    // Tambahkan versi otomatis untuk aset lokal agar browser selalu ambil file terbaru.
    html = html.replace(/(<(?:script|link)\b[^>]+(?:src|href)=["'])(\/(?:css|js)\/[^"'?#]+)(["'])/g, (m, a, url, b) => {
      const v = assetVersion(url);
      return v ? `${a}${url}?v=${v}${b}` : m;
    });
    return html;
  }

  function sendIndex(req, res, next) {
    try {
      const html = renderIndexHtml();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      // No-store + no-cache untuk browser, proxy, dan CDN agar index.html (daftar
      // aset + versi ?v=mtime) selalu terbaru. Ini mencegah tampilan cache lama.
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.send(html);
    } catch (err) {
      next(err);
    }
  }

  // index.html selalu no-store agar daftar script + versi terbaru selalu terambil.
  app.get(['/', '/index.html'], sendIndex);

  app.use(express.static(publicDir, {
    extensions: ['html'],
    index: false,
    maxAge: config.isProduction ? '1h' : 0,
    etag: true,
    lastModified: true,
    setHeaders(res, filePath) {
      const p = String(filePath);
      if (p.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else if (/\.(js|css|png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|map)$/i.test(p)) {
        // Aset lokal di-version lewat query (?v=mtime) saat disajikan dari index.html.
        // maxAge tetap aman sebagai fallback; perubahan file menghasilkan URL baru.
        res.setHeader('Cache-Control', config.isProduction ? 'public, max-age=3600, must-revalidate' : 'no-cache');
      }
    },
  }));

  // Fallback: route non-API dilayani index.html (untuk SPA sederhana).
  app.get(/^\/(?!api|health|iclock).*/, sendIndex);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
