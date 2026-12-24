'use strict';

const express = require('express');

const auth = require('../middleware/auth');
const { wrap } = require('../middleware/error');
const { badRequest } = require('../utils/errors');
const db = require('../db/pool');
const shifts = require('../services/shifts');
const audit = require('../services/audit');
const { today, toDate, dateRange } = require('../utils/date');

const router = express.Router();

const DAY_TYPES = new Set(['kerja', 'libur', 'cuti', 'hapus']);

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
