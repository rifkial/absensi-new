'use strict';

const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');

const auth = require('../middleware/auth');
const { wrap } = require('../middleware/error');
const { badRequest } = require('../utils/errors');
const db = require('../db/pool');
const shifts = require('../services/shifts');
const audit = require('../services/audit');
const { today, toDate, dateRange } = require('../utils/date');

const router = express.Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const DAY_TYPES = new Set(['kerja', 'libur', 'cuti', 'hapus']);

function cleanCell(v) {
  return String(v == null ? '' : v).trim();
}

function normHeader(v) {
  return cleanCell(v).toLowerCase().replace(/\s+/g, '_').replace(/[^\w]/g, '');
}

function parseDateCell(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel serial date (1900 system)
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(epoch.getTime() + value * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return toDate(`${y}-${m}-${d}`);
    }
  }
  const s = cleanCell(value);
  if (!s) return null;
  // accept YYYY-MM-DD or DD/MM/YYYY or DD-MM-YYYY
  const iso = toDate(s);
  if (iso) return iso;
  const m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (m) return toDate(`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`);
  return null;
}

async function buildSecurityTemplateWorkbook({ departmentId = null, from = null, to = null } = {}) {
  const start = toDate(from) || today();
  const end = toDate(to) || (() => {
    const d = new Date(Number(start.slice(0,4)), Number(start.slice(5,7)), 0);
    return `${start.slice(0,7)}-${String(d.getDate()).padStart(2,'0')}`;
  })();
  if (end < start) throw badRequest('Tanggal sampai tidak boleh lebih awal dari tanggal dari.');
  const dates = dateRange(start, end);
  if (dates.length > 120) throw badRequest('Maksimal 120 hari untuk template.');

  const where = ["e.status <> 'resign'"];
  const params = [];
  if (departmentId) { where.push('e.department_id = ?'); params.push(Number(departmentId)); }
  const employees = await db.queryAll(
    `SELECT e.id, e.employee_code, e.name, d.name AS department_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY e.name ASC`,
    params
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Aplikasi Absensi Fingerprint';
  wb.created = new Date();
  const ws = wb.addWorksheet('Jadwal Keamanan');
  ws.views = [{ state: 'frozen', ySplit: 4, xSplit: 4 }];

  ws.mergeCells(1, 1, 1, 6);
  ws.getCell(1,1).value = 'TEMPLATE JADWAL SHIFT KEAMANAN';
  ws.getCell(1,1).font = { bold: true, size: 13, color: { argb: 'FF1E3A5F' } };
  ws.mergeCells(2, 1, 2, 8);
  ws.getCell(2,1).value = `Periode: ${start} s/d ${end}. Isi kolom shift dengan KODE SHIFT (contoh: PAGI/SORE/MALAM), atau LIBUR/CUTI/KOSONG. Kosongkan shift untuk lewati/tidak ubah.`;
  ws.getCell(2,1).font = { italic: true, size: 9, color: { argb: 'FF555555' } };

  const headers = ['employee_id','kode_karyawan','nama','departemen','tanggal','shift','keterangan'];
  const hr = ws.getRow(4);
  headers.forEach((h, i) => {
    const cell = hr.getCell(i+1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.border = { top:{style:'thin'},left:{style:'thin'},bottom:{style:'thin'},right:{style:'thin'} };
  });
  [12,16,28,20,14,14,28].forEach((w,i)=>{ ws.getColumn(i+1).width = w; });
  hr.height = 20;

  let r = 5;
  for (const emp of employees) {
    for (const dt of dates) {
      ws.getRow(r).values = [emp.id, emp.employee_code, emp.name, emp.department_name || '', dt, '', ''];
      r += 1;
    }
  }
  // contoh bila tidak ada karyawan
  if (employees.length === 0) {
    ws.getRow(r).values = ['', 'EMP001', 'Contoh Nama', 'Keamanan', start, 'PAGI', ''];
  }

  const ref = wb.addWorksheet('Referensi Shift');
  ref.getRow(1).values = ['kode_shift','nama','jam_mulai','jam_selesai','aktif','catatan'];
  ref.getRow(1).font = { bold: true };
  ref.views = [{ state: 'frozen', ySplit: 1 }];
  const shiftRows = await db.queryAll(`SELECT code, name, start_time, end_time, is_active FROM shifts ORDER BY is_active DESC, start_time ASC, name ASC`);
  shiftRows.forEach((s, idx) => {
    ref.getRow(2+idx).values = [s.code, s.name, s.start_time, s.end_time, Number(s.is_active)===1 ? 'YA' : 'TIDAK', 'Gunakan nilai kolom kode_shift pada sheet Jadwal Keamanan'];
  });
  let nextRefRow = 2 + shiftRows.length;
  if (shiftRows.length === 0) {
    ref.getRow(nextRefRow).values = ['PAGI','Contoh Pagi','07:00','15:00','YA','contoh'];
    nextRefRow += 1;
  }
  // Opsi khusus yang dikenali importer.
  const specials = [
    ['LIBUR', 'Hari Libur', '', '', '', 'Set hari libur (tanpa shift)'],
    ['CUTI', 'Cuti', '', '', '', 'Set cuti (tanpa shift)'],
    ['KOSONG', 'Hapus Jadwal', '', '', '', 'Hapus jadwal pada tanggal tersebut'],
  ];
  for (const sp of specials) { ref.getRow(nextRefRow).values = sp; nextRefRow += 1; }
  [14,22,12,12,8,50].forEach((w,i)=>{ ref.getColumn(i+1).width = w; });
  ref.getRow(1).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  });

  // Dropdown kolom "shift" agar pengguna bisa memilih shift yang tersedia.
  const shiftCol = 6; // kolom F (shift)
  const lastDataRow = Math.max(r - 1, 5);
  const validationEndRow = lastDataRow + 300; // ruang ekstra untuk baris tambahan
  const refLastRow = nextRefRow - 1;
  for (let rowNum = 5; rowNum <= validationEndRow; rowNum++) {
    ws.getCell(rowNum, shiftCol).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`'Referensi Shift'!$A$2:$A$${refLastRow}`],
      showErrorMessage: true,
      errorStyle: 'warning',
      errorTitle: 'Shift tidak valid',
      error: 'Pilih kode shift dari daftar Referensi Shift, atau pilih LIBUR/CUTI/KOSONG.',
      showInputMessage: true,
      promptTitle: 'Pilih shift',
      prompt: 'Pilih kode shift dari daftar (sumber: sheet Referensi Shift).',
    };
  }

  const info = wb.addWorksheet('Petunjuk');
  info.getColumn(1).width = 100;
  [
    'PETUNJUK IMPORT JADWAL SHIFT KEAMANAN',
    '- Isi sheet "Jadwal Keamanan". Jangan ubah nama kolom header.',
    '- Kolom wajib: tanggal, dan salah satu dari employee_id atau kode_karyawan.',
    '- Kolom shift: pilih dari DROPDOWN (sumber: sheet Referensi Shift). Bisa juga isi manual kode shift, LIBUR, CUTI, atau KOSONG (hapus jadwal).',
    '- Kosongkan kolom shift jika baris ingin dilewati (tidak mengubah jadwal).',
    '- Tanggal format YYYY-MM-DD (contoh 2026-12-26).',
    '- Maksimal 2000 baris per import.',
  ].forEach((t,i)=>{ const c=info.getRow(i+1).getCell(1); c.value=t; if(i===0) c.font={bold:true,size:12}; });

  const filename = `template-jadwal-keamanan-${start}-sd-${end}.xlsx`;
  return { buffer: await wb.xlsx.writeBuffer(), filename };
}

router.use(auth.requireAuth);

router.get(
  '/',
  auth.requirePermission('shifts:read'),
  wrap(async (req, res) => {
    const includeInactive = req.query.include_inactive !== '0';
    res.json({ ok: true, data: await shifts.list({ includeInactive }) });
  })
);

router.get(
  '/options',
  auth.requirePermission('shifts:read'),
  wrap(async (req, res) => {
    res.json({ ok: true, data: await shifts.options() });
  })
);

/** Jadwal tersimpan pada rentang tanggal, opsional per unit kerja (untuk preview). */
router.get(
  '/security-schedule/template',
  auth.requirePermission('attendance:read'),
  wrap(async (req, res) => {
    const { buffer, filename } = await buildSecurityTemplateWorkbook({
      departmentId: req.query.department_id || null,
      from: req.query.from || null,
      to: req.query.to || null,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(buffer));
  })
);

router.post(
  '/security-schedule/import',
  auth.requirePermission('attendance:write'),
  upload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) throw badRequest('File Excel wajib diunggah (field: file).');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer);
    const ws = wb.getWorksheet('Jadwal Keamanan') || wb.worksheets[0];
    if (!ws) throw badRequest('Sheet Excel tidak ditemukan.');

    // map header
    const headerRow = ws.getRow(4);
    const headers = [];
    headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      headers[colNumber] = normHeader(cell.value);
    });
    // fallback: maybe header at row 1
    let headerMap = {};
    headers.forEach((h, i) => { if (h) headerMap[h] = i; });
    if (!headerMap.tanggal && !headerMap.employee_id && !headerMap.kode_karyawan) {
      const alt = {};
      ws.getRow(1).eachCell({ includeEmpty: true }, (cell, colNumber) => { alt[normHeader(cell.value)] = colNumber; });
      if (alt.tanggal || alt.employee_id || alt.kode_karyawan) headerMap = alt;
    }
    const col = (name) => headerMap[name] || headerMap[name.replace(/_/g,'')];
    const cEmpId = col('employee_id');
    const cCode = col('kode_karyawan') || col('nik') || col('employee_code');
    const cDate = col('tanggal') || col('work_date') || col('date');
    const cShift = col('shift') || col('kode_shift') || col('shift_code');
    const cType = col('day_type') || col('jenis_hari');
    const cNote = col('keterangan') || col('note') || col('catatan');
    if (!cDate || (!cEmpId && !cCode)) {
      throw badRequest('Template tidak valid. Kolom wajib: tanggal, dan employee_id atau kode_karyawan.');
    }

    // preload refs
    const [empRows, shiftRows] = await Promise.all([
      db.queryAll(`SELECT id, employee_code, name FROM employees WHERE status <> 'resign'`),
      db.queryAll(`SELECT id, code, name FROM shifts`),
    ]);
    const empById = new Map();
    const empByCode = new Map();
    for (const e of empRows) {
      empById.set(Number(e.id), e);
      if (e.employee_code) empByCode.set(String(e.employee_code).trim().toLowerCase(), e);
    }
    const shiftByCode = new Map();
    for (const s of shiftRows) {
      if (s.code) shiftByCode.set(String(s.code).trim().toLowerCase(), s);
      if (s.name) shiftByCode.set(String(s.name).trim().toLowerCase(), s);
    }

    const entries = [];
    const errors = [];
    let skipped = 0;
    const maxRows = 2000;
    let dataRows = 0;

    ws.eachRow((row, rowNumber) => {
      if (rowNumber <= 4) return; // header/notes
      // skip if looks like header row
      const vDate = cDate ? row.getCell(cDate).value : null;
      const vEmp = cEmpId ? row.getCell(cEmpId).value : null;
      const vCode = cCode ? row.getCell(cCode).value : null;
      const vShift = cShift ? row.getCell(cShift).value : null;
      const vType = cType ? row.getCell(cType).value : null;
      const vNote = cNote ? row.getCell(cNote).value : null;
      const hasAny = [vDate,vEmp,vCode,vShift,vType,vNote].some((v) => cleanCell(v) !== '');
      if (!hasAny) return;
      // skip a repeated header
      if (normHeader(vDate) === 'tanggal') return;

      dataRows += 1;
      if (dataRows > maxRows) return;

      const workDate = parseDateCell(vDate);
      if (!workDate) { errors.push(`Baris ${rowNumber}: tanggal tidak valid.`); return; }

      let emp = null;
      const empIdRaw = cleanCell(vEmp);
      const codeRaw = cleanCell(vCode);
      if (empIdRaw) emp = empById.get(Number(empIdRaw));
      if (!emp && codeRaw) emp = empByCode.get(codeRaw.toLowerCase());
      if (!emp) { errors.push(`Baris ${rowNumber}: karyawan tidak ditemukan (${codeRaw || empIdRaw || '-'}).`); return; }

      const shiftRaw = cleanCell(vShift);
      const typeRaw = cleanCell(vType).toLowerCase();
      let dayType = DAY_TYPES.has(typeRaw) ? typeRaw : null;
      let shiftId = null;

      if (!shiftRaw && !dayType) { skipped += 1; return; } // kosong = lewati

      const token = shiftRaw.toLowerCase();
      if (['libur', 'off', 'hari_libur'].includes(token)) {
        dayType = 'libur';
      } else if (['cuti'].includes(token)) {
        dayType = 'cuti';
      } else if (['kosong', 'hapus', 'delete', '-'].includes(token)) {
        dayType = 'hapus';
      } else if (shiftRaw) {
        const sh = shiftByCode.get(token);
        if (!sh) { errors.push(`Baris ${rowNumber}: kode shift "${shiftRaw}" tidak ditemukan.`); return; }
        shiftId = Number(sh.id);
        dayType = dayType || 'kerja';
      } else if (dayType && dayType !== 'kerja') {
        shiftId = null;
      } else {
        // day_type kerja tapi shift kosong
        errors.push(`Baris ${rowNumber}: shift kosong untuk hari kerja.`); return;
      }

      const note = cleanCell(vNote).slice(0, 255) || 'Import jadwal keamanan';
      entries.push({ employee_id: emp.id, work_date: workDate, shift_id: shiftId, day_type: dayType, note });
    });

    if (dataRows > maxRows) throw badRequest(`Maksimal ${maxRows} baris per import.`);
    if (errors.length > 0) {
      return res.status(400).json({ ok: false, error: { message: 'Import gagal. Perbaiki data lalu coba lagi.', details: errors.slice(0, 50), total_errors: errors.length } });
    }
    if (entries.length === 0) throw badRequest('Tidak ada baris jadwal yang bisa diimport. Isi kolom shift pada template.');

    // save
    let saved = 0;
    let deleted = 0;
    await db.transaction(async (conn) => {
      for (const row of entries) {
        if (row.day_type === 'hapus') {
          const r = await conn.execute('DELETE FROM schedules WHERE employee_id = ? AND work_date = ?', [row.employee_id, row.work_date]);
          deleted += Number(r.affectedRows || 0);
          continue;
        }
        await conn.execute(
          `INSERT INTO schedules (employee_id, work_date, shift_id, day_type, note)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE shift_id = VALUES(shift_id), day_type = VALUES(day_type), note = VALUES(note)`,
          [row.employee_id, row.work_date, row.shift_id, row.day_type, row.note]
        );
        saved += 1;
      }
    });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'shift.importSecuritySchedule',
      entity: 'schedules',
      detail: { saved, deleted, skipped, rows: entries.length, file: req.file.originalname },
    });

    res.json({ ok: true, data: { saved, deleted, skipped, rows: entries.length } });
  })
);

router.get(
  '/schedules',
  auth.requirePermission('attendance:read'),
  wrap(async (req, res) => {
    const from = toDate(req.query.from) || today();
    const to = toDate(req.query.to) || from;
    if (to < from) throw badRequest('to tidak boleh lebih awal dari from.');

    const params = [from, to];
    let deptClause = '';
    if (req.query.department_id) {
      deptClause = ' AND e.department_id = ?';
      params.push(Number(req.query.department_id));
    }

    const rows = await db.queryAll(
      `SELECT sc.employee_id, sc.work_date, sc.shift_id, sc.day_type, sc.note,
              s.code AS shift_code, s.name AS shift_name, s.start_time, s.end_time
         FROM schedules sc
         JOIN employees e ON e.id = sc.employee_id
         LEFT JOIN shifts s ON s.id = sc.shift_id
        WHERE sc.work_date BETWEEN ? AND ?${deptClause}
        ORDER BY sc.work_date, sc.employee_id`,
      params
    );

    res.json({ ok: true, data: rows });
  })
);

router.get(
  '/:id',
  auth.requirePermission('shifts:read'),
  wrap(async (req, res) => {
    const shift = await shifts.getOrFail(Number(req.params.id));

    const stats = await db.queryOne(
      `SELECT
         (SELECT COUNT(*) FROM employees WHERE shift_id = ?) AS employees,
         (SELECT COUNT(*) FROM schedules WHERE shift_id = ?) AS schedules`,
      [shift.id, shift.id]
    );

    res.json({ ok: true, data: { ...shift, usage: stats } });
  })
);

router.post(
  '/',
  auth.requirePermission('shifts:write'),
  wrap(async (req, res) => {
    const shift = await shifts.create(req.body || {});

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'shift.create',
      entity: 'shifts',
      entityId: shift.id,
      detail: shift,
    });

    res.status(201).json({ ok: true, data: shift });
  })
);

router.put(
  '/:id',
  auth.requirePermission('shifts:write'),
  wrap(async (req, res) => {
    const before = await shifts.getOrFail(Number(req.params.id));
    const shift = await shifts.update(Number(req.params.id), req.body || {});

    await audit.recordChange({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'shift.update',
      entity: 'shifts',
      entityId: shift.id,
      before,
      after: shift,
    });

    res.json({ ok: true, data: shift });
  })
);

router.delete(
  '/:id',
  auth.requirePermission('shifts:write'),
  wrap(async (req, res) => {
    const result = await shifts.remove(Number(req.params.id));

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'shift.delete',
      entity: 'shifts',
      entityId: result.shift.id,
      detail: {
        shift: `${result.shift.code} - ${result.shift.name}`,
        jam: `${result.shift.start_time} s/d ${result.shift.end_time}`,
      },
    });

    res.json({ ok: true, ...result });
  })
);

/** Jadwal kerja massal untuk seluruh karyawan pada satu tanggal. */
router.post(
  '/bulk-schedule',
  auth.requirePermission('attendance:write'),
  wrap(async (req, res) => {
    const { date, shift_id: shiftId, department_id: departmentId, day_type: dayType } = req.body || {};

    const workDate = toDate(date);
    if (!workDate) throw badRequest('date tidak valid (format YYYY-MM-DD).');

    const where = ["status <> 'resign'"];
    const params = [];
    if (departmentId) {
      where.push('department_id = ?');
      params.push(Number(departmentId));
    }

    const employees = await db.queryAll(
      `SELECT id FROM employees WHERE ${where.join(' AND ')}`,
      params
    );

    let saved = 0;
    for (const employee of employees) {
      await db.execute(
        `INSERT INTO schedules (employee_id, work_date, shift_id, day_type, note)
         VALUES (?, ?, ?, ?, 'Jadwal massal')
         ON DUPLICATE KEY UPDATE shift_id = VALUES(shift_id), day_type = VALUES(day_type), note = VALUES(note)`,
        [employee.id, workDate, shiftId ? Number(shiftId) : null, dayType || 'kerja']
      );
      saved += 1;
    }

    res.json({ ok: true, data: { date: workDate, saved } });
  })
);

/** Membuat jadwal hari kerja berulang untuk seluruh karyawan selama N hari. */
router.post(
  '/generate-schedule',
  auth.requirePermission('attendance:write'),
  wrap(async (req, res) => {
    const { from, to, department_id: departmentId } = req.body || {};

    const startDate = toDate(from);
    const endDate = toDate(to);
    if (!startDate || !endDate) throw badRequest('from / to tidak valid.');
    if (endDate < startDate) throw badRequest('to tidak boleh lebih awal dari from.');

    const dates = dateRange(startDate, endDate);
    if (dates.length > 120) throw badRequest('Maksimal 120 hari sekaligus.');

    const where = ["status <> 'resign'"];
    const params = [];
    if (departmentId) {
      where.push('department_id = ?');
      params.push(Number(departmentId));
    }

    const employees = await db.queryAll(
      `SELECT id, shift_id FROM employees WHERE ${where.join(' AND ')}`,
      params
    );

    let created = 0;
    let skipped = 0;

    for (const employee of employees) {
      if (!employee.shift_id) {
        skipped += 1;
        continue;
      }
      const shift = await shifts.getById(employee.shift_id);
      if (!shift) {
        skipped += 1;
        continue;
      }

      for (const workDate of dates) {
        const working = shifts.isWorkingDay(shift, workDate);
        await db.execute(
          `INSERT INTO schedules (employee_id, work_date, shift_id, day_type)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE shift_id = VALUES(shift_id), day_type = VALUES(day_type)`,
          [employee.id, workDate, employee.shift_id, working ? 'kerja' : 'libur']
        );
        created += 1;
      }
    }

    res.json({
      ok: true,
      data: {
        from: startDate,
        to: endDate,
        days: dates.length,
        employees: employees.length,
        created,
        skipped,
      },
    });
  })
);

/** Simpan/perbarui jadwal shift untuk banyak karyawan & tanggal sekaligus. */
router.post(
  '/schedules',
  auth.requirePermission('attendance:write'),
  wrap(async (req, res) => {
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    if (entries.length === 0) throw badRequest('entries wajib berisi minimal satu jadwal.');
    if (entries.length > 2000) throw badRequest('Maksimal 2000 entri jadwal sekaligus.');

    const employeeIds = [...new Set(entries.map((e) => Number(e.employee_id)))];
    if (employeeIds.some((id) => !Number.isInteger(id) || id < 1)) {
      throw badRequest('employee_id tidak valid.');
    }
    const shiftIds = [...new Set(entries.map((e) => (e.shift_id ? Number(e.shift_id) : null)).filter(Boolean))];
    if (shiftIds.some((id) => !Number.isInteger(id) || id < 1)) {
      throw badRequest('shift_id tidak valid.');
    }

    const [employeeRows, shiftRows] = await Promise.all([
      db.queryAll(
        `SELECT id FROM employees WHERE status <> 'resign' AND id IN (${employeeIds.map(() => '?').join(',')})`,
        employeeIds
      ),
      shiftIds.length
        ? db.queryAll(
            `SELECT id FROM shifts WHERE id IN (${shiftIds.map(() => '?').join(',')})`,
            shiftIds
          )
        : Promise.resolve([]),
    ]);
    const validEmployees = new Set(employeeRows.map((r) => Number(r.id)));
    const validShifts = new Set(shiftRows.map((r) => Number(r.id)));

    const upserts = [];
    const deletes = [];
    for (const entry of entries) {
      const employeeId = Number(entry.employee_id);
      const workDate = toDate(entry.work_date);
      if (!validEmployees.has(employeeId)) {
        throw badRequest(`Karyawan id ${employeeId} tidak ditemukan atau sudah resign.`);
      }
      if (!workDate) throw badRequest(`Tanggal "${entry.work_date}" tidak valid (YYYY-MM-DD).`);

      const dayType = DAY_TYPES.has(entry.day_type) ? entry.day_type : 'kerja';
      if (dayType === 'hapus') {
        deletes.push([employeeId, workDate]);
        continue;
      }

      const shiftId = entry.shift_id ? Number(entry.shift_id) : null;
      if (shiftId && !validShifts.has(shiftId)) {
        throw badRequest(`Shift id ${shiftId} tidak ditemukan.`);
      }
      const note = entry.note ? String(entry.note).slice(0, 255) : null;
      upserts.push([employeeId, workDate, shiftId, dayType, note]);
    }

    await db.transaction(async (conn) => {
      for (const row of upserts) {
        await conn.execute(
          `INSERT INTO schedules (employee_id, work_date, shift_id, day_type, note)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE shift_id = VALUES(shift_id), day_type = VALUES(day_type), note = VALUES(note)`,
          row
        );
      }
      for (const row of deletes) {
        await conn.execute('DELETE FROM schedules WHERE employee_id = ? AND work_date = ?', row);
      }
    });

    await audit.record({
      userId: req.user.id,
      ip: audit.ipOf(req),
      action: 'shift.assignSchedule',
      entity: 'schedules',
      detail: { saved: upserts.length, deleted: deletes.length, employees: employeeIds.length },
    });

    res.json({ ok: true, data: { saved: upserts.length, deleted: deletes.length, employees: employeeIds.length } });
  })
);

module.exports = router;
