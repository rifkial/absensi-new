/* =============================================================================
 * Halaman SHIFT & JADWAL
 * ========================================================================== */

(function () {
  'use strict';

  var App = window.App;
  var api = App.api;
  var esc = App.esc;

  window.Pages = window.Pages || {};

  var shifts = [];
  var tab = 'shifts';

  /* 1..7 = Senin..Minggu, sama dengan kolom shifts.work_days dan
     services/settings.js (isoWeekday). */
  var WORK_DAY_NAMES = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

  window.Pages.shifts = function (root) {
    root.innerHTML =
      '<div class="card">' +
        '<div class="card-header">' +
          '<div class="btn-group">' +
            '<button class="btn ' + (tab === 'shifts' ? 'primary' : '') + '" data-tab="shifts">Daftar Shift</button>' +
            '<button class="btn ' + (tab === 'bulk' ? 'primary' : '') + '" data-tab="bulk">Buat Jadwal Massal</button>' +
            '<button class="btn ' + (tab === 'security' ? 'primary' : '') + '" data-tab="security">Jadwal Shift Keamanan</button>' +
          '</div>' +
          '<div class="btn-group">' +
            (App.can('shifts:write') ? '<button class="btn primary" id="shiftAdd">+ Tambah Shift</button>' : '') +
            '<button class="btn" id="shiftReload">&#8635; Muat Ulang</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="shiftBody"></div>';

    document.querySelectorAll('#pageContent [data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.getAttribute('data-tab');
        window.Pages.shifts(root);
      });
    });

    document.getElementById('shiftReload').addEventListener('click', load);
    var add = document.getElementById('shiftAdd');
    if (add) add.addEventListener('click', function () { openForm(null); });

    load();
  };

  function load() {
    var box = document.getElementById('shiftBody');
    box.innerHTML = App.loading('Memuat shift...');

    api.get('/shifts')
      .then(function (res) {
        shifts = res.data || [];
        if (tab === 'shifts') paintList();
        else if (tab === 'bulk') paintBulk();
        else secInit();
      })
      .catch(function (err) {
        box.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div>';
      });
  }

  function paintList() {
    var box = document.getElementById('shiftBody');

    var columns = [
      { key: 'code', label: 'Kode', mono: true },
      { key: 'name', label: 'Nama Shift' },
      { key: 'start_time', label: 'Mulai', render: function (r) { return esc(App.fmtTime(r.start_time)); } },
      { key: 'end_time', label: 'Selesai', render: function (r) { return esc(App.fmtTime(r.end_time)); } },
      { key: 'break_time', label: 'Istirahat', render: function (r) {
        return r.break_start ? esc(App.fmtTime(r.break_start)) + ' - ' + esc(App.fmtTime(r.break_end)) : '<span class="faint">-</span>';
      } },
      { key: 'duration', label: 'Durasi', align: 'right', render: function (r) { return App.fmtMinutes(r.duration_minutes); } },
      { key: 'late_tolerance_min', label: 'Toleransi Telat', align: 'right', render: function (r) {
        return r.late_tolerance_min + ' menit';
      } },
      { key: 'work_days', label: 'Hari Kerja', render: function (r) {
        var html = esc(workDaysLabel(r.work_days));
        var dt = parseDayTimes(r.day_times);
        var keys = Object.keys(dt);
        if (keys.length > 0) {
          var parts = keys.map(function (k) {
            var e = dt[k];
            var name = WORK_DAY_NAMES[Number(k) - 1] || k;
            return name.slice(0, 3) + ' ' + (e.start || '') + (e.end ? '-' + e.end : '');
          });
          html += '<div class="small faint">khusus: ' + esc(parts.join(', ')) + '</div>';
        }
        return html;
      } },
      { key: 'is_active', label: 'Status', render: function (r) {
        return Number(r.is_active) === 1
          ? '<span class="badge success">Aktif</span>'
          : '<span class="badge idle">Nonaktif</span>';
      } },
      { key: 'aksi', label: 'Aksi', width: '150px', render: function (r) {
        if (!App.can('shifts:write')) return '';
        return '<div class="btn-group">' +
          '<button class="btn sm" data-act="edit" data-id="' + r.id + '">Ubah</button>' +
          '<button class="btn sm danger" data-act="delete" data-id="' + r.id + '">Hapus</button>' +
        '</div>';
      } },
    ];

    box.innerHTML = '<div class="card"><div class="card-body tight">' + App.table(columns, shifts, {
      empty: 'Belum ada shift. Tambahkan shift minimal satu untuk dapat menghitung rekap.',
      emptyIcon: '&#9200;',
    }) + '</div></div>';

    box.querySelectorAll('button[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-id'));
        var act = b.getAttribute('data-act');
        var row = shifts.find(function (s) { return s.id === id; });
        if (act === 'edit') openForm(row);
        else if (act === 'delete') doDelete(row);
      });
    });
  }

  function workDaysLabel(value) {
    var days = String(value || '').split(',').map(function (d) { return Number(d.trim()); });    var names = [];
    var invalid = [];
    for (var i = 0; i < days.length; i += 1) {
      if (days[i] >= 1 && days[i] <= 7) names.push(WORK_DAY_NAMES[days[i] - 1].slice(0, 3));
      else invalid.push(days[i]);
    }
    if (invalid.length > 0) {
      return names.join(', ') + ' <span class="badge danger">data tidak valid: ' + invalid.join(',') + '</span>';
    }
    return names.length > 0 ? names.join(', ') : '-';
  }

  function paintBulk() {
    var meta_ = App.state.meta || { shifts: [], departments: [] };
    var box = document.getElementById('shiftBody');

    if (!App.can('attendance:write')) {
      box.innerHTML = '<div class="card"><div class="empty-state"><div class="big">&#128683;</div>' +
        '<div>Anda tidak punya hak akses membuat jadwal.</div></div></div>';
      return;
    }

    box.innerHTML =
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Jadwal Satu Tanggal</h2>' +
          '<p class="card-subtitle">Terapkan shift yang sama ke semua karyawan pada tanggal tertentu.</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field"><label>Tanggal <span class="req">*</span></label>' +
                '<div style="display:flex;gap:6px;align-items:center;">' +
                  '<input type="date" id="bkDate" value="' + esc(App.today()) + '" style="min-width:150px;">' +
                  '<button type="button" class="btn" data-open-picker="bkDate" title="Buka kalender" aria-label="Buka kalender">&#128197;</button>' +
                '</div>' +
              '</div>' +
              '<div class="field"><label>Shift</label><select id="bkShift"><option value="">- (kosong) -</option>' +
                (meta_.shifts || []).map(function (s) { return '<option value="' + s.id + '">' + esc(s.code + ' - ' + s.name) + '</option>'; }).join('') +
              '</select></div>' +
          '<div class="field"><label>Jenis Hari</label><select id="bkType">' +
              '<option value="kerja">Hari Kerja</option><option value="libur">Hari Libur</option><option value="cuti">Cuti</option></select>' +
              '<span class="help">Pilih "Hari Kerja" bila tanggal ini libur nasional tapi perusahaan tetap buka.</span></div>' +
              '<div class="field"><label>Unit Kerja</label><select id="bkDept"><option value="">Semua Unit Kerja</option>' +
                (meta_.departments || []).map(function (d) { return '<option value="' + d.id + '">' + esc(d.name) + '</option>'; }).join('') +
              '</select></div>' +
            '</div>' +
            '<button class="btn primary mt" id="bkRun">Buat Jadwal Tanggal Ini</button>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Jadwal Berulang</h2>' +
          '<p class="card-subtitle">Buat jadwal periode panjang mengikuti hari kerja shift masing-masing karyawan.</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field"><label>Dari <span class="req">*</span></label>' +
                '<div style="display:flex;gap:6px;align-items:center;">' +
                  '<input type="date" id="gsFrom" value="' + esc(App.today()) + '" style="min-width:150px;">' +
                  '<button type="button" class="btn" data-open-picker="gsFrom" title="Buka kalender" aria-label="Buka kalender">&#128197;</button>' +
                '</div>' +
              '</div>' +
              '<div class="field"><label>Sampai <span class="req">*</span></label>' +
                '<div style="display:flex;gap:6px;align-items:center;">' +
                  '<input type="date" id="gsTo" value="' + esc(App.addDays(App.today(), 29)) + '" style="min-width:150px;">' +
                  '<button type="button" class="btn" data-open-picker="gsTo" title="Buka kalender" aria-label="Buka kalender">&#128197;</button>' +
                '</div>' +
              '</div>' +
              '<div class="field"><label>Unit Kerja</label><select id="gsDept"><option value="">Semua Unit Kerja</option>' +
                (meta_.departments || []).map(function (d) { return '<option value="' + d.id + '">' + esc(d.name) + '</option>'; }).join('') +
              '</select></div>' +
            '</div>' +
            '<div class="callout mt">Karyawan memakai shift default masing-masing. Tanggal yang bukan hari kerja shift akan ditandai sebagai Hari Libur. Maksimal 120 hari.</div>' +
            '<button class="btn primary mt" id="gsRun">Buat Jadwal Berulang</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.getElementById('bkRun').addEventListener('click', function () {
      var btn = this;
      var payload = {
        date: document.getElementById('bkDate').value,
        shift_id: document.getElementById('bkShift').value || null,
        day_type: document.getElementById('bkType').value,
        department_id: document.getElementById('bkDept').value || null,
      };
      if (!payload.date) { App.toast('Tanggal wajib diisi.', 'error'); return; }

      App.confirm({
        title: 'Buat jadwal massal',
        heading: 'Terapkan jadwal ke semua karyawan?',
        message: 'Jadwal untuk tanggal ' + App.fmtDate(payload.date) + ' akan diganti pada seluruh karyawan yang terpilih.',
        confirmLabel: 'Buat Jadwal',
        onConfirm: function () {
          btn.disabled = true;
          api.post('/shifts/bulk-schedule', payload)
            .then(function (res) {
              App.toast(res.data.saved + ' jadwal karyawan disimpan.', 'success');
              return api.post('/attendance/generate', { from: payload.date, to: payload.date, department_id: payload.department_id });
            })
            .then(function () { App.toast('Rekap untuk tanggal tersebut dihitung ulang.', 'success'); })
            .catch(function (err) { App.toast(err.message, 'error'); });
        },
      });
    });

    box.querySelectorAll('[data-open-picker]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-open-picker');
        var inp = document.getElementById(id);
        if (!inp) return;
        try {
          if (typeof inp.showPicker === 'function') inp.showPicker();
          else { inp.focus(); inp.click(); }
        } catch (e) { try { inp.focus(); } catch (e2) {} }
      });
    });

    document.getElementById('gsRun').addEventListener('click', function () {
      var btn = this;
      var payload = {
        from: document.getElementById('gsFrom').value,
        to: document.getElementById('gsTo').value,
        department_id: document.getElementById('gsDept').value || null,
      };
      if (!payload.from || !payload.to) { App.toast('Tanggal wajib diisi.', 'error'); return; }

      App.confirm({
        title: 'Buat jadwal berulang',
        heading: 'Buat jadwal ' + App.fmtDate(payload.from) + ' s.d. ' + App.fmtDate(payload.to) + '?',
        message: 'Jadwal yang sudah ada pada rentang tersebut akan ditimpa mengikuti hari kerja shift masing-masing karyawan.',
        confirmLabel: 'Buat Jadwal',
        onConfirm: function () {
          btn.disabled = true;
          btn.innerHTML = '<span class="spinner"></span> Proses...';
          api.post('/shifts/generate-schedule', payload)
            .then(function (res) {
              var d = res.data;
              App.toast(d.created + ' entri jadwal dibuat untuk ' + d.employees + ' karyawan (' + d.days + ' hari). ' + d.skipped + ' karyawan dilewati.', 'success');
              if (d.created > 0) {
                api.post('/attendance/generate', { from: payload.from, to: payload.to, department_id: payload.department_id })
                  .catch(function () {});
              }
            })
            .catch(function (err) { App.toast(err.message, 'error'); })
            .then(function () { btn.disabled = false; btn.textContent = 'Buat Jadwal Berulang'; });
        },
      });
    });
  }

  // ---------------------------------------------------------------- Form shift

  function parseDayTimes(raw) {
    if (!raw) return {};
    var obj = raw;
    if (typeof raw === 'string') {
      try { obj = JSON.parse(raw); } catch (e) { return {}; }
    }
    return (obj && typeof obj === 'object') ? obj : {};
  }

  function openForm(shift) {
    var isEdit = Boolean(shift);
    var days = shift ? String(shift.work_days || '').split(',').map(Number) : [1, 2, 3, 4, 5];
    var checkedDays = {};
    days.forEach(function (d) { checkedDays[d] = true; });
    var dayTimes = parseDayTimes(shift && shift.day_times);

    App.modal({
      title: isEdit ? 'Ubah Shift: ' + shift.name : 'Tambah Shift',
      size: 'wide',
      bodyHtml:
        '<div class="form-grid">' +
          '<div class="field"><label>Kode <span class="req">*</span></label>' +
            '<input type="text" id="sfCode" value="' + esc(isEdit ? shift.code : '') + '" placeholder="PAGI" ' + (isEdit ? 'disabled' : '') + '>' +
            (isEdit ? '<span class="help">Kode shift tidak dapat diubah setelah dibuat.</span>' : '') +
          '</div>' +
          '<div class="field"><label>Nama Shift <span class="req">*</span></label>' +
            '<input type="text" id="sfName" value="' + esc(isEdit ? shift.name : '') + '" placeholder="Shift Pagi"></div>' +
          '<div class="field"><label>Jam Mulai <span class="req">*</span></label>' +
            '<input type="time" id="sfStart" value="' + esc(isEdit ? String(shift.start_time).slice(0, 5) : '08:00') + '"></div>' +
          '<div class="field"><label>Jam Selesai <span class="req">*</span></label>' +
            '<input type="time" id="sfEnd" value="' + esc(isEdit ? String(shift.end_time).slice(0, 5) : '17:00') + '">' +
            '<span class="help">Bila jam selesai lebih kecil dari jam mulai, shift dihitung lintas tengah malam (mis. 22:00 - 06:00).</span></div>' +
          '<div class="field"><label>Istirahat Mulai</label>' +
            '<input type="time" id="sfBreakStart" value="' + esc(isEdit && shift.break_start ? String(shift.break_start).slice(0, 5) : '12:00') + '"></div>' +
          '<div class="field"><label>Istirahat Selesai</label>' +
            '<input type="time" id="sfBreakEnd" value="' + esc(isEdit && shift.break_end ? String(shift.break_end).slice(0, 5) : '13:00') + '"></div>' +
          '<div class="field"><label>Toleransi Telat (menit)</label>' +
            '<input type="number" id="sfLate" value="' + esc(isEdit ? shift.late_tolerance_min : 10) + '" min="0" max="240"></div>' +
          '<div class="field"><label>Maksimum Jam Kerja (menit)</label>' +
            '<input type="number" id="sfMaxWork" value="' + esc(isEdit ? (shift.max_work_minutes || 600) : 600) + '" min="60" max="1440"></div>' +
        '</div>' +

        '<div class="divider"></div>' +
        '<div class="field"><label>Hari Kerja <span class="req">*</span></label>' +
          '<div class="row" id="sfDays">' +
            WORK_DAY_NAMES.map(function (name, i) {
              var day = i + 1;
              var id = 'day' + day;
              return '<div class="field checkbox"><input type="checkbox" id="' + id + '" value="' + day + '"' +
                (checkedDays[day] ? ' checked' : '') + '><label for="' + id + '">' + esc(name) + '</label></div>';
            }).join('') +
          '</div>' +
        '</div>' +
        '<div class="field checkbox">' +
          '<input type="checkbox" id="sfActive"' + (!isEdit || Number(shift.is_active) === 1 ? ' checked' : '') + '>' +
          '<label for="sfActive">Shift aktif</label>' +
        '</div>' +
        '<div class="divider"></div>' +
        '<h4 style="margin:0 0 8px">Jam Khusus Sabtu <span class="small faint">(opsional)</span></h4>' +
        '<div class="row" style="align-items:flex-end;gap:12px;flex-wrap:wrap">' +
          '<div class="field checkbox">' +
            '<input type="checkbox" id="sfSatUse"' + (dayTimes[6] ? ' checked' : '') + '>' +
            '<label for="sfSatUse">Sabtu pulang lebih awal</label>' +
          '</div>' +
          '<div class="field"><label>Masuk Sabtu</label>' +
            '<input type="time" id="sfSatStart" value="' + esc(dayTimes[6] && dayTimes[6].start ? dayTimes[6].start : '08:00') + '"></div>' +
          '<div class="field"><label>Pulang Sabtu</label>' +
            '<input type="time" id="sfSatEnd" value="' + esc(dayTimes[6] && dayTimes[6].end ? dayTimes[6].end : '15:30') + '"></div>' +
        '</div>' +
        '<span class="help">Contoh: shift kantor Sabtu 08:00 - 15:30. Kosongkan (uncheck) bila Sabtu ikut jam utama. Shift satpam yang terpisah tidak terpengaruh.</span>',

      actions: [
        { label: 'Batal' },
        {
          label: isEdit ? 'Simpan Perubahan' : 'Simpan Shift',
          className: 'primary',
          onClick: function (el) {
            var code = el.querySelector('#sfCode').value.trim() || (isEdit ? shift.code : '');
            var name = el.querySelector('#sfName').value.trim();
            var start = el.querySelector('#sfStart').value;
            var end = el.querySelector('#sfEnd').value;

            if (!code) { App.toast('Kode shift wajib diisi.', 'error'); return false; }
            if (!name) { App.toast('Nama shift wajib diisi.', 'error'); return false; }
            if (!start || !end) { App.toast('Jam mulai dan selesai wajib diisi.', 'error'); return false; }

            var breakStart = el.querySelector('#sfBreakStart').value;
            var breakEnd = el.querySelector('#sfBreakEnd').value;
            if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) {
              App.toast('Jam istirahat mulai dan selesai harus diisi berdua atau kosong berdua.', 'error');
              return false;
            }

            var workDays = el.querySelectorAll('#sfDays input:checked');
            if (workDays.length === 0) { App.toast('Pilih minimal satu hari kerja.', 'error'); return false; }

            var daysValue = [];
            workDays.forEach(function (cb) { daysValue.push(Number(cb.value)); });

            var dayTimes = {};
            if (el.querySelector('#sfSatUse').checked) {
              var satStart = el.querySelector('#sfSatStart').value;
              var satEnd = el.querySelector('#sfSatEnd').value;
              if (!satStart || !satEnd) { App.toast('Jam khusus Sabtu harus diisi bila diaktifkan.', 'error'); return false; }
              dayTimes[6] = { start: satStart, end: satEnd };
            }

            var payload = {
              code: code,
              name: name,
              start_time: start,
              end_time: end,
              break_start: breakStart || null,
              break_end: breakEnd || null,
              late_tolerance_min: Number(el.querySelector('#sfLate').value) || 0,
              max_work_minutes: Number(el.querySelector('#sfMaxWork').value) || 600,
              work_days: daysValue.slice().sort(function (a, b) { return a - b; }).join(','),
              day_times: dayTimes,
              is_active: el.querySelector('#sfActive').checked ? 1 : 0,
            };

            var request = isEdit ? api.put('/shifts/' + shift.id, payload) : api.post('/shifts', payload);
            request
              .then(function () {
                App.toast(isEdit ? 'Shift diperbarui.' : 'Shift ditambahkan.', 'success');
                el.closeModal();
                load();
                api.get('/auth/meta').then(function (res) { App.state.meta = res.data; }).catch(function () {});
              })
              .catch(function (err) {
                App.toast(err.message, 'error');
                return false;
              });
            return false;
          },
        },
      ],
    });
  }

  function doDelete(shift) {
    App.confirm({
      title: 'Hapus shift',
      heading: 'Hapus shift ' + shift.name + '?',
      message: 'Karyawan yang memakai shift ini akan kehilangan shift default. Jadwal yang sudah dibuat tidak berubah.',
      danger: true,
      confirmLabel: 'Ya, Hapus',
      onConfirm: function () {
        api.del('/shifts/' + shift.id)
          .then(function (res) {
            App.toast(res.message || 'Shift dihapus.', 'success');
            load();
          })
          .catch(function (err) { App.toast(err.message, 'error'); });
      },
    });
  }

  // ---------------------------------------------------- Jadwal Shift Keamanan

  /* Pola rotasi per hari. Indeks hari dihitung dari epoch supaya rotasi
     berkesinambungan lintas bulan; stagger menggeser pola antar karyawan
     agar setiap hari selalu ada yang bertugas di tiap shift. */
  var SEC_PRESETS = {
    '3libur': { label: '3 Shift + Libur (bergilir)', slots: ['PAGI', 'SORE', 'MALAM', 'LIBUR'] },
    '3':      { label: '3 Shift tanpa libur', slots: ['PAGI', 'SORE', 'MALAM'] },
    '2':      { label: '2 Shift (Pagi / Malam)', slots: ['PAGI', 'MALAM'] },
    'manual': { label: 'Manual (pilih shift sendiri, tanpa bergilir)', slots: [] },
  };

  var sec = {
    ready: false,
    deptId: null,
    employees: [],
    selected: {},
    preset: '3libur',
    slotShift: {},
    manualShift: '',
    stagger: true,
    regen: true,
    month: App.today().slice(0, 7),
    dates: {},
    overrides: {},
    saved: {},
    loadSeq: 0,
  };

  function secShiftTone(shift) {
    var text = String((shift.code || '') + ' ' + (shift.name || '')).toUpperCase();
    if (/PAGI|MORNING/.test(text)) return 'pagi';
    if (/SORE|SIANG|DAY/.test(text)) return 'sore';
    if (/MALAM|NIGHT/.test(text)) return 'malam';
    var hour = Number(String(shift.start_time || '07:00').slice(0, 2));
    return hour < 11 ? 'pagi' : (hour < 19 ? 'sore' : 'malam');
  }

  function secGuessSlotShifts() {
    var out = { PAGI: '', SORE: '', MALAM: '' };
    var active = shifts.filter(function (s) { return Number(s.is_active) === 1; });
    ['PAGI', 'SORE', 'MALAM'].forEach(function (slot) {
      var match = active.find(function (s) { return secShiftTone(s) === slot.toLowerCase(); });
      if (match) out[slot] = String(match.id);
    });
    return out;
  }

  function secDateList() {
    return Object.keys(sec.dates).filter(function (d) { return sec.dates[d]; }).sort();
  }

  function secSelectedEmployees() {
    return sec.employees.filter(function (e) { return sec.selected[e.id]; });
  }

  function secMonthDates(ym) {
    var p = ym.split('-');
    var n = new Date(Number(p[0]), Number(p[1]), 0).getDate();
    var out = [];
    for (var i = 1; i <= n; i += 1) out.push(ym + '-' + App.pad(i));
    return out;
  }

  function secMonthKey(offset) {
    var p = sec.month.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1 + offset, 1);
    return d.getFullYear() + '-' + App.pad(d.getMonth() + 1);
  }

  function secDayIndex(dateStr) {
    return Math.floor(Date.UTC(
      Number(dateStr.slice(0, 4)), Number(dateStr.slice(5, 7)) - 1, Number(dateStr.slice(8, 10))
    ) / 86400000);
  }

  function secPlanned(emp, dateStr) {
    var key = String(emp.id) + '|' + dateStr;
    if (sec.overrides[key]) return sec.overrides[key];
    var empIndex = sec.employees.indexOf(emp);
    var slots = SEC_PRESETS[sec.preset].slots;
    if (slots.length === 0) {
      // Mode manual: pakai shift yang dipilih admin (sama untuk semua karyawan
      // yang dipilih, TANPA rotasi/bergilir), kecuali sel yang diubah manual.
      if (sec.manualShift) {
        if (sec.manualShift === 'libur' || sec.manualShift === 'cuti') {
          return { shift_id: null, day_type: sec.manualShift };
        }
        return { shift_id: Number(sec.manualShift), day_type: 'kerja' };
      }
      // Belum pilih shift manual: tampilkan jadwal tersimpan (kalau ada) agar
      // bisa dilihat/diubah per sel tanpa rotasi.
      var sv = sec.saved[key];
      return sv
        ? { shift_id: sv.shift_id ? Number(sv.shift_id) : null, day_type: sv.day_type }
        : { shift_id: null, day_type: 'kosong' };
    }
    var len = slots.length;
    var idx = ((secDayIndex(dateStr) + (sec.stagger ? empIndex : 0)) % len + len) % len;
    var slot = slots[idx];
    if (slot === 'LIBUR') return { shift_id: null, day_type: 'libur' };
    var shiftId = Number(sec.slotShift[slot]) || null;
    return { shift_id: shiftId, day_type: shiftId ? 'kerja' : 'libur', slot: slot };
  }

  function secChip(plan) {
    if (!plan.shift_id || plan.day_type !== 'kerja') {
      if (plan.day_type === 'libur') return '<span class="shift-chip libur">LIBUR</span>';
      if (plan.day_type === 'cuti') return '<span class="shift-chip libur">CUTI</span>';
      return '<span class="shift-chip kosong">-</span>';
    }
    var sh = shifts.find(function (s) { return Number(s.id) === Number(plan.shift_id); });
    if (!sh) return '<span class="shift-chip kosong">?</span>';
    return '<span class="shift-chip ' + secShiftTone(sh) + '" title="' +
      esc(sh.name + ' ' + App.fmtTime(sh.start_time) + ' - ' + App.fmtTime(sh.end_time)) + '">' +
      esc(sh.code) + '</span>';
  }

  function secSavedMark(empId, dateStr, plan) {
    var sv = sec.saved[String(empId) + '|' + dateStr];
    if (!sv) return '';
    var same = Number(sv.shift_id || 0) === Number(plan.shift_id || 0) && sv.day_type === plan.day_type;
    var txt = same ? '✓ tersimpan' : 'DB: ' + (sv.shift_code || sv.day_type);
    return '<span class="saved-dot" title="Tersimpan di database: ' +
      esc((sv.shift_code || '-') + ' / ' + sv.day_type) + '">' + esc(txt) + '</span>';
  }

  function secInit() {
    if (sec.ready) { paintSecurity(); secLoadSaved(); return; }
    var meta_ = App.state.meta || {};
    shifts = shifts.length ? shifts : (meta_.shifts || []);
    var depts = meta_.departments || [];
    var chosen = depts.find(function (d) {
      return /keamanan|security|satpam/i.test(String(d.name || '') + ' ' + String(d.code || ''));
    }) || depts[0];
    sec.deptId = chosen ? Number(chosen.id) : null;
    sec.slotShift = secGuessSlotShifts();
    sec.month = App.today().slice(0, 7);
    sec.dates = {};
    secMonthDates(sec.month).forEach(function (d) { sec.dates[d] = true; });
    sec.ready = true;
    paintSecurity();
    secLoadEmployees();
  }

  function secLoadEmployees() {
    if (!sec.deptId) {
      sec.employees = [];
      sec.selected = {};
      paintSecurity();
      return Promise.resolve();
    }
    return api.get('/employees', { department_id: sec.deptId, status: 'aktif', per_page: 500 })
      .then(function (res) {
        sec.employees = res.data || [];
        sec.selected = {};
        sec.employees.forEach(function (e) { sec.selected[e.id] = true; });
        sec.overrides = {};
        paintSecurity();
        return secLoadSaved();
      })
      .catch(function (err) { App.toast(err.message, 'error'); });
  }

  function secLoadSaved() {
    var dates = secDateList();
    if (!dates.length || !sec.deptId) {
      sec.saved = {};
      paintSecurity();
      return Promise.resolve();
    }
    var seq = ++sec.loadSeq;
    return api.get('/shifts/schedules', {
      from: dates[0],
      to: dates[dates.length - 1],
      department_id: sec.deptId,
    })
      .then(function (res) {
        if (seq !== sec.loadSeq) return;
        sec.saved = {};
        (res.data || []).forEach(function (r) {
          sec.saved[String(r.employee_id) + '|' + String(r.work_date).slice(0, 10)] = r;
        });
        paintSecurity();
      })
      .catch(function () {
        if (seq === sec.loadSeq) { sec.saved = {}; paintSecurity(); }
      });
  }

  function paintSecurity() {
    var box = document.getElementById('shiftBody');
    if (!box || tab !== 'security') return;

    var depts = (App.state.meta || {}).departments || [];
    var canWrite = App.can('attendance:write');
    var dates = secDateList();
    var emps = secSelectedEmployees();
    var activeShifts = shifts.filter(function (s) { return Number(s.is_active) === 1; });
    var todayStr = App.today();

    var isManual = sec.preset === 'manual';
    var slotSelects = ['PAGI', 'SORE', 'MALAM'].map(function (slot) {
      return '<div class="field"><label>' + slot + '</label><select data-slot="' + slot + '"' + (isManual ? ' disabled' : '') + '>' +
        activeShifts.map(function (s) {
          return '<option value="' + s.id + '"' + (String(sec.slotShift[slot] || '') === String(s.id) ? ' selected' : '') + '>' +
            esc(s.code + ' - ' + s.name + ' (' + App.fmtTime(s.start_time) + '-' + App.fmtTime(s.end_time) + ')') + '</option>';
        }).join('') +
        '</select></div>';
    }).join('');

    var manualShiftSelect =
      '<div class="field" style="min-width:260px"><label>Shift Manual (tanpa bergilir)</label>' +
        '<select id="secManualShift"' + (!isManual ? ' disabled' : '') + '>' +
          '<option value="">' + (isManual ? '- Pilih shift / status -' : '- Aktifkan mode Manual -') + '</option>' +
          '<option value="libur"' + (sec.manualShift === 'libur' ? ' selected' : '') + '>Hari Libur</option>' +
          '<option value="cuti"' + (sec.manualShift === 'cuti' ? ' selected' : '') + '>Cuti</option>' +
          activeShifts.map(function (s) {
            return '<option value="' + s.id + '"' + (String(sec.manualShift || '') === String(s.id) ? ' selected' : '') + '>' +
              esc(s.code + ' - ' + s.name + ' (' + App.fmtTime(s.start_time) + '-' + App.fmtTime(s.end_time) + ')') + '</option>';
          }).join('') +
        '</select>' +
        '<span class="help">Pilih shift lalu terapkan ke karyawan & tanggal yang dipilih (semua sama, tidak diacak/bergilir). Bisa tetap diubah per sel di preview.</span>' +
      '</div>';

    var p = sec.month.split('-');
    var lead = (new Date(Number(p[0]), Number(p[1]) - 1, 1).getDay() + 6) % 7;
    var daysInMonth = new Date(Number(p[0]), Number(p[1]), 0).getDate();
    var calHtml = '<div class="cal-grid">' +
      ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map(function (d) {
        return '<div class="cal-dow">' + d + '</div>';
      }).join('');
    for (var b = 0; b < lead; b += 1) calHtml += '<div class="cal-day blank"></div>';
    for (var i = 1; i <= daysInMonth; i += 1) {
      var iso = sec.month + '-' + App.pad(i);
      calHtml += '<div class="cal-day pick' + (sec.dates[iso] ? ' picked' : '') +
        (iso === todayStr ? ' today' : '') + '" data-pick="' + iso + '" title="' + esc(App.fmtDateFull(iso)) + '">' +
        '<div class="num">' + i + '</div></div>';
    }
    calHtml += '</div>';

    var previewHtml = '<div class="empty-state"><div class="big">&#128197;</div>' +
      '<div>Pilih karyawan dan tanggal kalender untuk melihat preview jadwal.</div></div>';
    if (emps.length > 0 && dates.length > 0) {
      var head = '<thead><tr><th>Karyawan</th>' + dates.map(function (d) {
        var dt = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
        return '<th' + (d === todayStr ? ' style="color:var(--primary)"' : '') + '>' +
          esc(App.DAY_NAMES[dt.getDay()].slice(0, 3)) + '<br>' + esc(d.slice(5).replace('-', '/')) + '</th>';
      }).join('') + '</tr></thead>';

      var body = '<tbody>' + emps.map(function (emp) {
        return '<tr><th>' + esc(emp.name) + '<div class="small faint mono">' + esc(emp.employee_code) + '</div></th>' +
          dates.map(function (d) {
            var plan = secPlanned(emp, d);
            return '<td class="sec-cell" data-emp="' + emp.id + '" data-date="' + d + '" title="' +
              esc(emp.name + ' · ' + App.fmtDateFull(d) + ' · klik untuk ubah') + '">' +
              secChip(plan) + secSavedMark(emp.id, d, plan) + '</td>';
          }).join('') + '</tr>';
      }).join('') + '</tbody>';

      previewHtml = '<div class="sec-preview-wrap"><table class="sec-preview">' + head + body + '</table></div>';
    }

    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Pengaturan Shift Unit Kerja Keamanan</h2>' +
        '<p class="card-subtitle">Sistem shift bergilir, pilih karyawan & tanggal kalender, lalu cek preview sebelum simpan.</p></div></div>' +
        '<div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field"><label>Unit Kerja</label><select id="secDept">' +
              depts.map(function (d) {
                return '<option value="' + d.id + '"' + (Number(sec.deptId) === Number(d.id) ? ' selected' : '') + '>' + esc(d.name) + '</option>';
              }).join('') +
            '</select></div>' +
            '<div class="field"><label>Sistem Shift</label><select id="secPreset">' +
              Object.keys(SEC_PRESETS).map(function (k) {
                return '<option value="' + k + '"' + (sec.preset === k ? ' selected' : '') + '>' + esc(SEC_PRESETS[k].label) + '</option>';
              }).join('') +
            '</select></div>' +
            '<div class="field checkbox" style="align-self:end;padding-bottom:8px">' +
              '<input type="checkbox" id="secStagger"' + (sec.stagger ? ' checked' : '') + '>' +
              '<label for="secStagger">Geser pola antar karyawan</label>' +
            '</div>' +
          '</div>' +
          '<div class="divider"></div>' +
          '<div class="field"><label>Penempatan Shift per Slot</label><div class="row" style="align-items:flex-end">' + slotSelects + manualShiftSelect + '</div>' +
            '<span class="help">' + (isManual
              ? 'Mode manual: pilih shift di atas untuk semua karyawan & tanggal terpilih (tanpa bergilir). Klik sel preview untuk beda shift per orang/tanggal.'
              : 'Pola harian: ' + esc(SEC_PRESETS[sec.preset].slots.join(' → ')) + '. Slot LIBUR disimpan sebagai Hari Libur pada jadwal karyawan.') +
            '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="grid-2 mt">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Pilih Karyawan <span class="small faint">(' + emps.length + '/' + sec.employees.length + ')</span></h2>' +
          '<p class="card-subtitle">Karyawan aktif di unit kerja terpilih.</p></div>' +
          '<div class="btn-group">' +
            '<button class="btn sm" id="secAllEmp">Semua</button>' +
            '<button class="btn sm" id="secNoneEmp">Kosongkan</button>' +
          '</div></div>' +
          '<div class="card-body">' +
            (sec.employees.length
              ? '<div class="sec-emp-grid">' + sec.employees.map(function (e) {
                  return '<label class="sec-emp-item"><input type="checkbox" data-emp="' + e.id + '"' +
                    (sec.selected[e.id] ? ' checked' : '') + '><span><strong>' + esc(e.name) + '</strong><br>' +
                    '<span class="code mono">' + esc(e.employee_code) + '</span></span></label>';
                }).join('') + '</div>'
              : '<div class="empty-state"><div class="big">&#128101;</div><div>Tidak ada karyawan aktif di unit kerja ini.</div></div>') +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Pilih Tanggal <span class="small faint">(' + dates.length + ' hari)</span></h2>' +
          '<p class="card-subtitle">Klik tanggal untuk memilih / membatalkan.</p></div>' +
          '<div class="btn-group">' +
            '<button class="btn sm" id="secCalPrev" aria-label="Bulan sebelumnya">&#8249;</button>' +
            '<button class="btn sm" id="secCalToday">' + esc(App.monthLabel(sec.month)) + '</button>' +
            '<button class="btn sm" id="secCalNext" aria-label="Bulan berikutnya">&#8250;</button>' +
          '</div></div>' +
          '<div class="card-body">' +
            calHtml +
            '<div class="row mt" style="gap:8px;align-items:center;flex-wrap:wrap;">' +
              '<div style="display:flex;gap:6px;align-items:center;">' +
                '<input type="date" id="secRangeFrom" value="' + esc(dates[0] || App.today()) + '" style="width:auto">' +
                '<button type="button" class="btn sm" data-open-picker="secRangeFrom" title="Buka kalender" aria-label="Buka kalender">&#128197;</button>' +
              '</div>' +
              '<span class="faint">s.d.</span>' +
              '<div style="display:flex;gap:6px;align-items:center;">' +
                '<input type="date" id="secRangeTo" value="' + esc(dates[dates.length - 1] || App.today()) + '" style="width:auto">' +
                '<button type="button" class="btn sm" data-open-picker="secRangeTo" title="Buka kalender" aria-label="Buka kalender">&#128197;</button>' +
              '</div>' +
              '<button class="btn sm primary" id="secFillRange">Isi Rentang</button>' +
              '<button class="btn sm" id="secMonthAll">Bulan Ini</button>' +
              '<button class="btn sm danger" id="secClearDates">Kosongkan</button>' +
            '</div>' +
            '<span class="help">Maksimal 120 hari per rentang.</span>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="card mt">' +
        '<div class="card-header"><div><h2 class="card-title">Preview Jadwal</h2>' +
        '<p class="card-subtitle">' + emps.length + ' karyawan × ' + dates.length + ' tanggal = ' + (emps.length * dates.length) +
        ' jadwal. ' + (isManual ? 'Mode manual (tanpa bergilir): pilih shift di atas lalu klik sel bila ingin beda per orang/tanggal.' : 'Klik sel untuk menyesuaikan manual.') + '</p></div>' +
        '<div class="btn-group">' +
          '<button class="btn sm" id="secTemplate">&#11015; Template Excel</button>' +
          (canWrite ? '<button class="btn sm" id="secImport">&#11014; Import Excel</button><input type="file" id="secImportFile" accept=".xlsx,.xls" style="display:none">' : '') +
          '<button class="btn sm" id="secPrint"' + (!emps.length || !dates.length ? ' disabled' : '') + '>&#128424; Cetak</button>' +
          '<button class="btn sm" id="secResetOverrides">Reset Manual</button>' +
          '<button class="btn sm" id="secReloadSaved">&#8635; Muat Tersimpan</button>' +
          (canWrite ? '<button class="btn primary" id="secSave"' + (!emps.length || !dates.length ? ' disabled' : '') + '>Simpan Jadwal</button>' : '') +
        '</div></div>' +
        '<div class="card-body">' +
          '<div class="sec-legend">' +
            '<span><i class="shift-chip pagi">PAGI</i></span>' +
            '<span><i class="shift-chip sore">SORE</i></span>' +
            '<span><i class="shift-chip malam">MALAM</i></span>' +
            '<span><i class="shift-chip libur">LIBUR</i></span>' +
            '<span class="faint">✓ tersimpan = sudah sesuai database · DB: ... = berbeda dengan database</span>' +
          '</div>' +
          '<div class="mt">' + previewHtml + '</div>' +
          (canWrite ? '<div class="field checkbox mt"><input type="checkbox" id="secRegen"' +
            (sec.regen ? ' checked' : '') + '><label for="secRegen">Hitung ulang rekap absensi setelah simpan</label></div>' : '') +
        '</div>' +
      '</div>';

    bindSecurityEvents(box);
  }

  function bindSecurityEvents(box) {
    var el = function (id) { return box.querySelector('#' + id); };

    el('secDept').addEventListener('change', function () {
      sec.deptId = Number(this.value);
      sec.overrides = {};
      secLoadEmployees();
    });

    el('secPreset').addEventListener('change', function () {
      sec.preset = this.value;
      sec.overrides = {};
      paintSecurity();
    });

    el('secStagger').addEventListener('change', function () {
      sec.stagger = this.checked;
      paintSecurity();
    });

    box.querySelectorAll('[data-slot]').forEach(function (s) {
      s.addEventListener('change', function () {
        sec.slotShift[this.getAttribute('data-slot')] = this.value;
        paintSecurity();
      });
    });

    var manualShift = el('secManualShift');
    if (manualShift) {
      manualShift.addEventListener('change', function () {
        sec.manualShift = this.value;
        paintSecurity();
      });
    }

    box.querySelectorAll('input[data-emp]').forEach(function (c) {
      c.addEventListener('change', function () {
        sec.selected[Number(this.getAttribute('data-emp'))] = this.checked;
        paintSecurity();
      });
    });

    el('secAllEmp').addEventListener('click', function () {
      sec.employees.forEach(function (e) { sec.selected[e.id] = true; });
      paintSecurity();
    });
    el('secNoneEmp').addEventListener('click', function () {
      sec.selected = {};
      paintSecurity();
    });

    el('secCalPrev').addEventListener('click', function () { sec.month = secMonthKey(-1); paintSecurity(); });
    el('secCalNext').addEventListener('click', function () { sec.month = secMonthKey(1); paintSecurity(); });
    el('secCalToday').addEventListener('click', function () { sec.month = App.today().slice(0, 7); paintSecurity(); });

    box.querySelectorAll('[data-pick]').forEach(function (d) {
      d.addEventListener('click', function () {
        var iso = this.getAttribute('data-pick');
        sec.dates[iso] = !sec.dates[iso];
        sec.overrides = {};
        paintSecurity();
        secLoadSaved();
      });
    });

    box.querySelectorAll('[data-open-picker]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-open-picker');
        var inp = document.getElementById(id);
        if (!inp) return;
        try {
          if (typeof inp.showPicker === 'function') inp.showPicker();
          else { inp.focus(); inp.click(); }
        } catch (e) { try { inp.focus(); } catch (e2) {} }
      });
    });

    el('secFillRange').addEventListener('click', function () {
      var from = el('secRangeFrom').value;
      var to = el('secRangeTo').value;
      if (!from || !to) { App.toast('Rentang tanggal wajib diisi.', 'error'); return; }
      if (to < from) { App.toast('Tanggal akhir tidak boleh lebih awal dari tanggal mulai.', 'error'); return; }
      var added = 0;
      for (var d = from; d <= to && added < 120; d = App.addDays(d, 1)) {
        sec.dates[d] = true;
        added += 1;
      }
      sec.overrides = {};
      paintSecurity();
      secLoadSaved();
    });

    el('secMonthAll').addEventListener('click', function () {
      secMonthDates(sec.month).forEach(function (d) { sec.dates[d] = true; });
      paintSecurity();
      secLoadSaved();
    });

    el('secClearDates').addEventListener('click', function () {
      sec.dates = {};
      sec.saved = {};
      sec.overrides = {};
      paintSecurity();
    });

    el('secReloadSaved').addEventListener('click', function () {
      secLoadSaved().then(function () { App.toast('Jadwal tersimpan dimuat.', 'success'); });
    });

    el('secPrint').addEventListener('click', secPrint);

    var tplBtn = el('secTemplate');
    if (tplBtn) tplBtn.addEventListener('click', secDownloadTemplate);
    var impBtn = el('secImport');
    var impFile = el('secImportFile');
    if (impBtn && impFile) {
      impBtn.addEventListener('click', function () { impFile.value = ''; impFile.click(); });
      impFile.addEventListener('change', function () {
        if (impFile.files && impFile.files[0]) secImportFile(impFile.files[0], impFile);
      });
    }

    el('secResetOverrides').addEventListener('click', function () {
      sec.overrides = {};
      paintSecurity();
    });

    box.querySelectorAll('td.sec-cell').forEach(function (c) {
      c.addEventListener('click', function () {
        openSecCell(Number(this.getAttribute('data-emp')), this.getAttribute('data-date'));
      });
    });

    var regen = el('secRegen');
    if (regen) regen.addEventListener('change', function () { sec.regen = this.checked; });
    var save = el('secSave');
    if (save) save.addEventListener('click', secSave);
  }

  function openSecCell(empId, dateStr) {
    var emp = sec.employees.find(function (e) { return Number(e.id) === Number(empId); });
    if (!emp) return;
    var key = String(emp.id) + '|' + dateStr;
    var plan = secPlanned(emp, dateStr);
    var val = sec.overrides[key]
      ? (plan.day_type === 'kosong' ? 'hapus' : plan.day_type === 'kerja' ? 's' + plan.shift_id : plan.day_type)
      : 'auto';

    App.modal({
      title: App.fmtDateFull(dateStr) + ' · ' + emp.name,
      bodyHtml: '<div class="field"><label>Jadwal</label><select id="secCellVal">' +
        '<option value="auto"' + (val === 'auto' ? ' selected' : '') + '>Otomatis (pola sistem)</option>' +
        '<option value="hapus"' + (val === 'hapus' ? ' selected' : '') + '>- Kosongkan (hapus jadwal)</option>' +
        '<option value="libur"' + (val === 'libur' ? ' selected' : '') + '>Hari Libur</option>' +
        '<option value="cuti"' + (val === 'cuti' ? ' selected' : '') + '>Cuti</option>' +
        shifts.filter(function (s) { return Number(s.is_active) === 1; }).map(function (s) {
          return '<option value="s' + s.id + '"' + (val === 's' + s.id ? ' selected' : '') + '>' +
            esc(s.code + ' - ' + s.name + ' (' + App.fmtTime(s.start_time) + '-' + App.fmtTime(s.end_time) + ')') + '</option>';
        }).join('') +
        '</select></div>',
      actions: [
        { label: 'Batal' },
        {
          label: 'Terapkan',
          className: 'primary',
          onClick: function (el) {
            var v = el.querySelector('#secCellVal').value;
            if (v === 'auto') delete sec.overrides[key];
            else if (v === 'hapus') sec.overrides[key] = { shift_id: null, day_type: 'kosong' };
            else if (v === 'libur' || v === 'cuti') sec.overrides[key] = { shift_id: null, day_type: v };
            else sec.overrides[key] = { shift_id: Number(v.slice(1)), day_type: 'kerja' };
            paintSecurity();
          },
        },
      ],
    });
  }

  function secSave() {
    var emps = secSelectedEmployees();
    var dates = secDateList();
    if (!emps.length || !dates.length) { App.toast('Pilih minimal satu karyawan dan satu tanggal.', 'error'); return; }

    var dept = (App.state.meta || {}).departments || [];
    var deptName = dept.find(function (d) { return Number(d.id) === Number(sec.deptId); });
    var note = 'Jadwal ' + (deptName ? deptName.name : 'Shift');
    var entries = [];
    emps.forEach(function (emp) {
      dates.forEach(function (d) {
        var plan = secPlanned(emp, d);
        entries.push({
          employee_id: emp.id,
          work_date: d,
          shift_id: plan.day_type === 'kerja' ? plan.shift_id : null,
          day_type: plan.day_type === 'kosong' ? 'hapus' : plan.day_type,
          note: note,
        });
      });
    });

    App.confirm({
      title: 'Simpan jadwal shift',
      heading: 'Simpan ' + entries.length + ' jadwal ' + (deptName ? deptName.name : '') + '?',
      message: 'Tanggal ' + App.fmtDate(dates[0]) + ' s.d. ' + App.fmtDate(dates[dates.length - 1]) +
        ' akan ditimpa sesuai preview, termasuk ' + Object.keys(sec.overrides).length + ' penyesuaian manual.',
      confirmLabel: 'Simpan Jadwal',
      onConfirm: function () {
        api.post('/shifts/schedules', { entries: entries })
          .then(function (res) {
            App.toast(res.data.saved + ' jadwal tersimpan' +
              (res.data.deleted ? ', ' + res.data.deleted + ' dihapus' : '') + '.', 'success');
            if (!sec.regen) return;
            return api.post('/attendance/generate', {
              from: dates[0],
              to: dates[dates.length - 1],
              department_id: sec.deptId,
            }).then(function () { App.toast('Rekap absensi dihitung ulang.', 'success'); });
          })
          .then(function () {
            sec.overrides = {};
            return secLoadSaved();
          })
          .catch(function (err) { App.toast(err.message, 'error'); });
      },
    });
  }

  function secDownloadTemplate() {
    var from = (document.getElementById('secRangeFrom') && document.getElementById('secRangeFrom').value) || secDateList()[0] || App.today();
    var to = (document.getElementById('secRangeTo') && document.getElementById('secRangeTo').value) || secDateList()[secDateList().length - 1] || from;
    var btn = document.getElementById('secTemplate');
    if (btn) { btn.disabled = true; btn.textContent = 'Mengunduh...'; }
    api.download('/shifts/security-schedule/template', { from: from, to: to, department_id: sec.deptId || '' })
      .then(function (res) {
        var url = URL.createObjectURL(res.blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = res.filename || 'template-jadwal-keamanan.xlsx';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        App.toast('Template jadwal keamanan diunduh.', 'success');
      })
      .catch(function (err) { App.toast('Gagal mengunduh template: ' + err.message, 'error'); })
      .then(function () { if (btn) { btn.disabled = false; btn.innerHTML = '&#11015; Template Excel'; } });
  }

  function secImportFile(file, inputEl) {
    var fd = new FormData();
    fd.append('file', file);
    var btn = document.getElementById('secImport');
    if (btn) { btn.disabled = true; btn.textContent = 'Mengimpor...'; }
    api.upload('/shifts/security-schedule/import', fd)
      .then(function (res) {
        var d = res.data || {};
        App.toast('Import selesai: ' + (d.saved || 0) + ' jadwal disimpan' + (d.deleted ? ', ' + d.deleted + ' dihapus' : '') + (d.skipped ? ', ' + d.skipped + ' dilewati' : '') + '.', 'success');
        return secLoadSaved();
      })
      .catch(function (err) {
        var msg = err.message || 'Gagal import.';
        if (err.details && err.details.total_errors) msg += ' (' + err.details.total_errors + ' error)';
        App.toast(msg, 'error');
        console.error('Import jadwal keamanan error:', err);
      })
      .then(function () {
        if (btn) { btn.disabled = false; btn.innerHTML = '&#11014; Import Excel'; }
        if (inputEl) inputEl.value = '';
      });
  }

  function secPrint() {
    var emps = secSelectedEmployees();
    var dates = secDateList();
    if (!emps.length || !dates.length) {
      App.toast('Pilih karyawan dan tanggal dulu sebelum mencetak.', 'error');
      return;
    }
    var w = window.open('', '_blank', 'width=1200,height=800');
    if (!w) { App.toast('Popup diblokir browser. Izinkan popup untuk mencetak.', 'error'); return; }

    var dept = (App.state.meta || {}).departments || [];
    var deptName = (dept.find(function (d) { return Number(d.id) === Number(sec.deptId); }) || {}).name || '-';
    var preset = SEC_PRESETS[sec.preset];
    var slotText = preset.slots.length
      ? preset.slots.map(function (slot) {
          var sh = shifts.find(function (s) { return String(s.id) === String(sec.slotShift[slot]); });
          return slot + (slot === 'LIBUR' ? '' : '=' + (sh ? sh.code : '-'));
        }).join(', ')
      : 'Manual per sel';
    var todayStr = App.today();

    var head = '<th class="emp">Karyawan</th>' + dates.map(function (d) {
      var dt = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
      return '<th' + (d === todayStr ? ' class="today"' : '') + '>' +
        esc(App.DAY_NAMES[dt.getDay()].slice(0, 3)) + '<br>' + esc(d.slice(5).replace('-', '/')) + '</th>';
    }).join('');
    var body = emps.map(function (emp) {
      return '<tr><td class="emp"><strong>' + esc(emp.name) + '</strong><div class="code">' + esc(emp.employee_code) + '</div></td>' +
        dates.map(function (d) {
          var plan = secPlanned(emp, d);
          var sh = plan.day_type === 'kerja'
            ? shifts.find(function (s) { return Number(s.id) === Number(plan.shift_id); })
            : null;
          var cls = plan.day_type === 'kosong' || !plan.shift_id
            ? (plan.day_type === 'libur' || plan.day_type === 'cuti' ? 'libur' : 'kosong')
            : secShiftTone(sh);
          var label = sh
            ? '<strong>' + esc(sh.code) + '</strong>' +
              (dates.length <= 20 ? '<div class="time">' + esc(App.fmtTime(sh.start_time) + '-' + App.fmtTime(sh.end_time)) + '</div>' : '')
            : (plan.day_type === 'libur' || plan.day_type === 'cuti' ? 'LIBUR' : '-');
          return '<td class="' + cls + '">' + label + '</td>';
        }).join('') + '</tr>';
    }).join('');

    w.document.write(
      '<!DOCTYPE html><html lang="id"><head><meta charset="utf-8">' +
      '<title>Jadwal Shift ' + esc(deptName) + '</title>' +
      '<style>' +
      '@page{size:A4 landscape;margin:10mm}' +
      'body{font-family:Arial,sans-serif;margin:12px;color:#111;font-size:8px}' +
      'h2{margin:0;font-size:15px;text-align:center}' +
      '.sub{text-align:center;color:#555;margin:4px 0 8px;font-size:9px}' +
      '.legend{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-bottom:8px;font-size:8px}' +
      '.legend span{border:1px solid #999;padding:1px 6px}' +
      'table{width:100%;border-collapse:collapse;table-layout:fixed}' +
      'th,td{border:1px solid #999;padding:2px 1px;text-align:center;vertical-align:middle;white-space:nowrap}' +
      'thead th{background:#eee;font-size:7.5px}' +
      'th.emp,td.emp{text-align:left;width:95px;padding:2px 4px;white-space:normal}' +
      '.code,.time{font-size:7px;color:#555}' +
      '.pagi{background:#fef3c7}.sore{background:#e0f2fe}.malam{background:#ede9fe}.libur{background:#fee2e2}.kosong{background:#fff}' +
      'thead th.today{background:#fee2e2}' +
      'thead{display:table-header-group}tr{page-break-inside:avoid}' +
      '@media print{.noprint{display:none}body{margin:0}}' +
      '</style></head><body>' +
      '<h2>Jadwal Shift Unit Kerja ' + esc(deptName) + '</h2>' +
      '<div class="sub">' + esc(preset.label) + ' · ' + esc(slotText) +
      ' · ' + emps.length + ' karyawan × ' + dates.length + ' hari (' + esc(App.fmtDate(dates[0])) + ' s.d. ' + esc(App.fmtDate(dates[dates.length - 1])) + ')' +
      ' · Dicetak: ' + esc(new Date().toLocaleString('id-ID')) + '</div>' +
      '<div class="legend">' +
        '<span class="pagi">Pagi</span><span class="sore">Sore</span>' +
        '<span class="malam">Malam</span><span class="libur">Libur</span>' +
        shifts.filter(function (s) { return Object.keys(sec.slotShift).some(function (k) { return String(sec.slotShift[k]) === String(s.id); }); })
          .map(function (s) {
            return '<span>' + esc(s.code + ': ' + App.fmtTime(s.start_time) + '-' + App.fmtTime(s.end_time)) + '</span>';
          }).join('') +
        '<span>Tanggal merah muda = hari ini (' + esc(App.fmtDate(todayStr)) + ')</span>' +
      '</div>' +
      '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>' +
      '<div class="noprint" style="margin-top:16px;text-align:center">' +
      '<button onclick="window.print()">Cetak / Simpan PDF</button></div>' +
      '</body></html>'
    );
    w.document.close();
    w.focus();
  }
})();
