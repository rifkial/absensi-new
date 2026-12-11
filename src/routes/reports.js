'use strict';

const express = require('express');

const auth = require('../middleware/auth');
const { wrap } = require('../middleware/error');
const { badRequest } = require('../utils/errors');
const reports = require('../services/reports');
const googleSheets = require('../services/googleSheets');
const settingsService = require('../services/settings');
const { today, startOfMonth, toDate } = require('../utils/date');

const router = express.Router();

router.use(auth.requireAuth);

/** Format & kolom yang tersedia untuk laporan. */
router.get(
  '/formats',
  auth.requirePermission('reports:read'),
  wrap(async (req, res) => {
    res.json({ ok: true, data: { formats: reports.FORMAT_LIST } });
  })
);

/** Pratinjau laporan (JSON) untuk ditampilkan di UI. */
router.get(
  '/preview',
  auth.requirePermission('reports:read'),
  wrap(async (req, res) => {
    const format = String(req.query.format || 'rekap_harian');
    assertFormat(format);

    const report = await reports.build(format, {
      from: toDate(req.query.from) || startOfMonth(),
      to: toDate(req.query.to) || today(),
      month: req.query.month,
      department_id: req.query.department_id,
      employee_id: req.query.employee_id,
      device_id: req.query.device_id,
      status: req.query.status,
      limit: Math.min(50000, Number(req.query.limit) || 2000),
    });

    // Pagination pratinjau. Ekspor Excel/CSV tetap memakai seluruh baris.
    const perPage = Math.min(2000, Math.max(1, Number(req.query.per_page) || 50));
    const total = report.rows.length;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const page = Math.min(Math.max(1, Number(req.query.page) || 1), totalPages);
    const paged = report.rows.slice((page - 1) * perPage, page * perPage);
    res.json({
      ok: true,
      data: {
        ...report,
        rows: paged,
        meta: { ...report.meta, total, page, per_page: perPage, total_pages: totalPages, returned: paged.length },
      },
    });
  })
);

function assertFormat(format) {
  if (!reports.FORMATS.includes(format)) {
    throw badRequest(`format "${format}" tidak dikenal. Pilihan: ${reports.FORMATS.join(', ')}.`);
  }
}

/** Unduh laporan sebagai Excel. */
router.get(
  '/export/excel',
  auth.requirePermission('reports:export'),
  wrap(async (req, res) => {
    const format = String(req.query.format || 'rekap_harian');
    assertFormat(format);

    const result = await reports.exportExcel(format, {
      from: toDate(req.query.from) || startOfMonth(),
      to: toDate(req.query.to) || today(),
      month: req.query.month,
      department_id: req.query.department_id,
      employee_id: req.query.employee_id,
      device_id: req.query.device_id,
      status: req.query.status,
    });

    const buffer = Buffer.from(result.buffer);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  })
);

/** Unduh laporan sebagai CSV. */
router.get(
  '/export/csv',
  auth.requirePermission('reports:export'),
  wrap(async (req, res) => {
    const format = String(req.query.format || 'rekap_harian');
    assertFormat(format);

    const result = await reports.exportCsv(format, {
      from: toDate(req.query.from) || startOfMonth(),
      to: toDate(req.query.to) || today(),
      month: req.query.month,
      department_id: req.query.department_id,
      employee_id: req.query.employee_id,
      device_id: req.query.device_id,
      status: req.query.status,
    });

    const buffer = Buffer.from(result.buffer);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  })
);


function buildReportOptions(req, formatOverride) {
  const format = String(formatOverride || req.body?.format || req.query?.format || 'rekap_harian');
  assertFormat(format);
  return {
    format,
    options: {
      from: toDate(req.body?.from || req.query?.from) || startOfMonth(),
      to: toDate(req.body?.to || req.query?.to) || today(),
      month: req.body?.month || req.query?.month,
      department_id: req.body?.department_id || req.query?.department_id,
      employee_id: req.body?.employee_id || req.query?.employee_id,
      device_id: req.body?.device_id || req.query?.device_id,
      status: req.body?.status || req.query?.status,
      limit: Math.min(50000, Number(req.body?.limit || req.query?.limit) || 50000),
    },
  };
}

/** Sync laporan ke Google Sheets (Service Account). */
router.post(
  '/sync/google-sheets',
  auth.requirePermission('reports:export'),
  wrap(async (req, res) => {
    const { format, options } = buildReportOptions(req);
    const report = await reports.build(format, options);
    const result = await googleSheets.syncReport(report, {
      spreadsheetId: req.body?.spreadsheet_id,
      sheetName: req.body?.sheet_name,
      serviceAccountJson: req.body?.service_account_json,
    });
    res.json({ ok: true, message: `Laporan berhasil disinkronkan ke Google Sheets (${result.reportRows} baris).`, data: result });
  })
);

/**
 * Sync multi-sheet: satu tab per jenis laporan di halaman Reports.
 * Semua format memakai filter periode/unit kerja yang sama; format bulanan
 * memakai `month`, format rentang memakai `from`/`to`.
 */
router.post(
  '/sync/google-sheets/all',
  auth.requirePermission('reports:export'),
  wrap(async (req, res) => {
    const reportList = [];
    for (const format of reports.FORMATS) {
      const { options } = buildReportOptions(req, format);
      const report = await reports.build(format, options);
      reportList.push({ report, sheetName: googleSheets.reportSheetName(format) });
    }

    const result = await googleSheets.syncReports(reportList, {
      spreadsheetId: req.body?.spreadsheet_id,
      serviceAccountJson: req.body?.service_account_json,
      // Jangan pakai sheet_name tunggal; nama tab mengikuti jenis laporan.
    });
    res.json({
      ok: true,
      message: `Semua jenis laporan disinkronkan ke ${result.sheetNames.length} sheet (${result.reportRows} baris).`,
      data: result,
    });
  })
);

/** Tes koneksi Google Sheets (tanpa menulis data laporan). */
router.post(
  '/sync/google-sheets/test',
  auth.requirePermission('reports:export'),
  wrap(async (req, res) => {
    const result = await googleSheets.testConnection({
      spreadsheetId: req.body?.spreadsheet_id,
      sheetName: req.body?.sheet_name,
      serviceAccountJson: req.body?.service_account_json,
    });
    res.json({ ok: true, message: 'Koneksi Google Sheets berhasil.', data: result });
  })
);

/** Status konfigurasi Google Sheets (tanpa membocorkan private key). */
router.get(
  '/sync/google-sheets/config',
  auth.requirePermission('reports:read'),
  wrap(async (req, res) => {
    const cfg = await googleSheets.getConfig();
    const stored = await settingsService.getStoredMap();
    res.json({
      ok: true,
      data: {
        ...googleSheets.maskConfig(cfg),
        lastSyncAt: stored.google_sheets_last_sync_at || '',
        lastStatus: stored.google_sheets_last_status || '',
      },
    });
  })
);

module.exports = router;
