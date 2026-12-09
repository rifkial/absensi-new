'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const employees = require('../src/services/employees');
const db = require('../src/db/pool');

test('normalize menerima keempat status karyawan', () => {
  for (const sk of ['tetap', 'kontrak', 'harian_lepas', 'magang']) {
    const data = employees.normalize({ employee_code: 'T1', name: 'Tes', status_karyawan: sk }, { partial: true });
    assert.equal(data.status_karyawan, sk);
  }
});

test('normalize menolak status karyawan tak dikenal', () => {
  assert.throws(
    () => employees.normalize({ status_karyawan: 'honorer' }, { partial: true }),
    /status_karyawan/
  );
});

test('normalize tidak mengisi status_karyawan bila payload kosong (default "tetap" dipasang saat create)', () => {
  const data = employees.normalize({ employee_code: 'T1', name: 'Tes' });
  assert.ok(!('status_karyawan' in data));
});

test('list mengurutkan id karyawan asc atau desc', async (t) => {
  const originalQueryAll = db.queryAll;
  const originalQueryScalar = db.queryScalar;
  let listSql = '';

  db.queryScalar = async () => 0;
  db.queryAll = async (sql) => {
    listSql = sql;
    return [];
  };

  t.after(() => {
    db.queryAll = originalQueryAll;
    db.queryScalar = originalQueryScalar;
  });

  for (const sortDir of ['asc', 'desc']) {
    await employees.list({ sort_by: 'id', sort_dir: sortDir });
    const expectedDir = sortDir === 'desc' ? 'DESC' : 'ASC';
    assert.match(listSql, new RegExp(`ORDER BY e\\.id ${expectedDir}`));
    assert.doesNotMatch(listSql, new RegExp(`ORDER BY e\\.id ${expectedDir}, e\\.id ASC`));
  }
});

test('list memfilter berdasarkan id karyawan', async (t) => {
  const originalQueryAll = db.queryAll;
  const originalQueryScalar = db.queryScalar;
  let listSql = '';
  let countParams = [];
  let listParams = [];

  db.queryScalar = async (sql, params = []) => {
    countParams = params;
    return 0;
  };
  db.queryAll = async (sql, params = []) => {
    listSql = sql;
    listParams = params;
    return [];
  };

  t.after(() => {
    db.queryAll = originalQueryAll;
    db.queryScalar = originalQueryScalar;
  });

  await employees.list({ id: '2' });

  assert.match(listSql, /e\.id = \?/);
  assert.equal(countParams[0], 2);
  assert.equal(listParams[0], 2);
});

test('list mengurutkan PIN Mesin asc atau desc', async (t) => {
  const originalQueryAll = db.queryAll;
  const originalQueryScalar = db.queryScalar;
  let listSql = '';

  db.queryScalar = async () => 0;
  db.queryAll = async (sql) => {
    listSql = sql;
    return [];
  };

  t.after(() => {
    db.queryAll = originalQueryAll;
    db.queryScalar = originalQueryScalar;
  });

  for (const sortDir of ['asc', 'desc']) {
    await employees.list({ sort_by: 'device_user_id', sort_dir: sortDir });
    const expectedDir = sortDir === 'desc' ? 'DESC' : 'ASC';
    assert.match(listSql, new RegExp(`ORDER BY device_user_id ${expectedDir}, e\\.id ASC`));
  }
});

test('impor CSV mengosongkan penanda kosong 0 pada kolom opsional', async (t) => {
  const originalQueryAll = db.queryAll;
  const originalQueryOne = db.queryOne;
  const originalExecute = db.execute;

  let insertSql = '';
  let insertParams = [];

  db.queryAll = async () => [];
  db.queryOne = async (sql) => {
    if (sql === 'SELECT id FROM employees WHERE employee_code = ?') return null;
    return {};
  };
  db.execute = async (sql, params = []) => {
    if (String(sql).startsWith('INSERT INTO employees')) {
      insertSql = sql;
      insertParams = params;
    }
    return { insertId: 1 };
  };

  t.after(() => {
    db.queryAll = originalQueryAll;
    db.queryOne = originalQueryOne;
    db.execute = originalExecute;
  });

  const result = await employees.importFromRows([
    [
      'employee_code', 'device_user_id', 'name', 'gender', 'department_id', 'position_id',
      'shift_id', 'phone', 'email', 'hire_date', 'status', 'annual_leave_quota',
    ],
    ['KM001', '1', 'ALIMIN', 'L', '2', '2', '0', '0', '0', '0', 'aktif', '12'],
  ]);

  assert.equal(result.created, 1);
  assert.equal(result.failed, 0);

  const columns = insertSql
    .match(/INSERT INTO employees \(([^)]+)\)/)[1]
    .split(',')
    .map((column) => column.trim());

  for (const optionalColumn of ['shift_id', 'phone', 'email', 'hire_date']) {
    assert.ok(!columns.includes(optionalColumn), `${optionalColumn} seharusnya kosong`);
  }
  assert.ok(columns.includes('department_id'));
  assert.ok(columns.includes('position_id'));
  assert.ok(columns.includes('annual_leave_quota'));
  assert.ok(insertParams.includes(12));
});
