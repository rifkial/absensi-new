/* =============================================================================
 * Halaman DASHBOARD
 * ========================================================================== */

(function () {
  'use strict';

  var App = window.App;
  var api = App.api;
  var esc = App.esc;

  window.Pages = window.Pages || {};

  window.Pages.dashboard = function (root) {
    var rangeDays = 14;
    var data = null;

    function shell() {
      root.innerHTML =
        '<div class="toolbar">' +
          '<div class="field">' +
            '<label>Periode Ringkasan</label>' +
            '<select id="dashDays">' +
              '<option value="7">7 hari terakhir</option>' +
              '<option value="14" selected>14 hari terakhir</option>' +
              '<option value="30">30 hari terakhir</option>' +
              '<option value="90">90 hari terakhir</option>' +
            '</select>' +
          '</div>' +
          '<div class="grow"></div>' +
          '<div class="btn-group">' +
            (App.can('attendance:write')
              ? '<button class="btn" id="btnBackfill">Hitung Ulang Rekap (30 hari)</button>' +
                '<button class="btn primary" id="btnSyncAll">Sinkron Semua Mesin</button>'
              : '') +
            '<button class="btn" id="btnRefresh">&#8635; Muat Ulang</button>' +
          '</div>' +
        '</div>' +
        '<div id="dashBody">' + App.loading('Mengambil data...') + '</div>';

      var sel = document.getElementById('dashDays');
      sel.value = String(rangeDays);
      sel.addEventListener('change', function () {
        rangeDays = Number(sel.value) || 14;
        load();
      });

      document.getElementById('btnRefresh').addEventListener('click', load);

      var backfill = document.getElementById('btnBackfill');
      if (backfill) backfill.addEventListener('click', doBackfill);

      var syncAll = document.getElementById('btnSyncAll');
      if (syncAll) syncAll.addEventListener('click', doSyncAll);
    }

    var dashCtrl = null;

    function load() {
      var body = document.getElementById('dashBody');
      if (!body) return;
      if (dashCtrl) { try { dashCtrl.abort(); } catch (e) {} }
      dashCtrl = (typeof AbortController === 'function') ? new AbortController() : null;
      body.innerHTML = App.loading('Mengambil data...');
      api.get('/attendance/dashboard', { days: rangeDays }, dashCtrl ? { signal: dashCtrl.signal } : null)
        .then(function (res) {
          if (dashCtrl && dashCtrl.signal.aborted) return;
          data = res.data;
          paint();
        })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return;
          if (dashCtrl && dashCtrl.signal.aborted) return;
          var b = document.getElementById('dashBody');
          if (!b) return;
          b.innerHTML =
            '<div class="card"><div class="empty-state">' +
              '<div class="big">&#9888;</div>' +
              '<div><strong>Gagal memuat dashboard.</strong></div>' +
              '<div class="small muted mt">' + esc(err.message) + '</div>' +
            '</div></div>';
        });
    }

    function paint() {
      var summary = data.summary || {};
      var period = summary.by_status || {};
      var todayStatus = (data.today && data.today.by_status) || {};
      var emp = data.employees || {};
      var dev = data.devices || [];
      var range = (summary.range && summary.range.from) ? summary.range : data.range;

      var activeDevices = dev.filter(function (d) { return Number(d.is_active) === 1; });
      var onlineDevices = activeDevices.filter(function (d) { return d.last_sync_status === 'success'; });
      var staleDevices = activeDevices.filter(function (d) {
        if (!d.last_sync_at) return true;
        return (Date.now() - new Date(String(d.last_sync_at).replace(' ', 'T')).getTime()) > 2 * 3600 * 1000;
      });

      var dinasToday = (Number(todayStatus.dinas_luar) || 0) + (Number(todayStatus.dinas_dalam) || 0);
      var hadirBersih = Number(todayStatus.hadir) || 0;

      root.querySelector('#dashBody').innerHTML =
        '<div class="stat-grid">' +
          statCard('success', 'Hadir Hari Ini', App.formatNumber(hadirBersih), 'dari ' + App.formatNumber(emp.aktif || 0) + ' karyawan aktif') +
          statCard('warning', 'Telat Hari Ini', App.formatNumber(todayStatus.telat || 0), 'keterlambatan masuk kerja') +
          statCard('success', 'Dinas Hari Ini', App.formatNumber(dinasToday), 'luar ' + App.formatNumber(todayStatus.dinas_luar || 0) + ', dalam ' + App.formatNumber(todayStatus.dinas_dalam || 0)) +
          statCard('info', 'Izin / Sakit', App.formatNumber((todayStatus.izin || 0) + (todayStatus.sakit || 0)), 'izin ' + App.formatNumber(todayStatus.izin || 0) + ', sakit ' + App.formatNumber(todayStatus.sakit || 0)) +
          statCard('danger', 'Alpa Hari Ini', App.formatNumber(todayStatus.alpa || 0), 'tidak hadir tanpa keterangan') +
          statCard('', 'Belum Absen', App.formatNumber(todayStatus.belum || 0), 'scan belum tercatat hari ini') +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Tren Kehadiran</h2>' +
              '<p class="card-subtitle">' + esc(App.fmtDate(range.from)) + ' s.d. ' + esc(App.fmtDate(range.to)) + '</p></div>' +
            '</div>' +
            '<div class="card-body" id="dashChart">' + App.chart(data.trend || []) + '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Ringkasan Periode</h2>' +
              '<p class="card-subtitle">Akumulasi ' + rangeDays + ' hari terakhir</p></div>' +
            '</div>' +
            '<div class="card-body tight">' +
              App.table([
                { key: 'label', label: 'Status' },
                { key: 'total', label: 'Jumlah', align: 'right', render: function (r) { return App.formatNumber(r.total); } },
                { key: 'avg', label: 'Rata-rata/hari', align: 'right', render: function (r) { return (Number(r.avg) || 0).toFixed(1); } },
                { key: 'pct', label: 'Persentase', align: 'right', render: function (r) { return r.pct + '%'; } },
              ], buildPeriodRows(period), { empty: 'Belum ada rekap pada periode ini.' }) +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Kalender</h2>' +
              '<p class="card-subtitle" id="dashCalSub"></p></div>' +
              '<div class="btn-group">' +
                '<button class="btn sm" id="calPrev">&laquo;</button>' +
                '<button class="btn sm" id="calToday">Bulan ini</button>' +
                '<button class="btn sm" id="calNext">&raquo;</button>' +
              '</div>' +
            '</div>' +
            '<div class="card-body"><div id="dashCalGrid">' + App.loading('Memuat kalender...') + '</div></div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Hari Libur &amp; Event</h2>' +
              '<p class="card-subtitle">60 hari ke depan</p></div>' +
              (App.can('holidays:read') ? '<a class="btn sm" href="#/holidays">Kelola</a>' : '') +
            '</div>' +
            '<div class="card-body tight" id="dashUpcoming">' + App.loading('Memuat event...') + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Status Mesin Fingerprint</h2>' +
              '<p class="card-subtitle">' + activeDevices.length + ' perangkat aktif, ' + onlineDevices.length + ' sinkronisasi terakhir berhasil</p></div>' +
              '<a class="btn sm" href="#/devices">Kelola</a>' +
            '</div>' +
            '<div class="card-body tight">' +
              App.table([
                { key: 'name', label: 'Nama' },
                { key: 'protocol', label: 'Protokol' },
                { key: 'last_sync_at', label: 'Sync Terakhir', render: function (r) {
                  return '<span class="small">' + esc(App.fmtRelative(r.last_sync_at)) + '</span>';
                } },
                { key: 'last_sync_status', label: 'Status', render: function (r) {
                  if (!r.last_sync_status) return '<span class="badge idle">Belum Sync</span>';
                  if (r.last_sync_status === 'success') return '<span class="badge success">Berhasil</span>';
                  if (r.last_sync_status === 'running') return '<span class="badge running">Proses</span>';
                  return '<span class="badge failed" title="' + escAttr(r.last_sync_message || '') + '">Gagal</span>';
                } },
              ], dev, {
                empty: 'Belum ada mesin fingerprint. Tambahkan lewat menu Mesin Fingerprint.',
                emptyIcon: '&#128421;',
              }) +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-header">' +
              '<div><h2 class="card-title">Scan Terbaru</h2>' +
              '<p class="card-subtitle">12 pencatatan terakhir hari ini</p></div>' +
              '<a class="btn sm" href="#/attendance">Lihat Semua</a>' +
            '</div>' +
            '<div class="card-body tight">' +
              App.table([
                { key: 'log_time', label: 'Waktu', render: function (r) {
                  return '<span class="nowrap small">' + esc(App.fmtTime(r.log_time)) + '</span>';
                } },
                { key: 'employee_name', label: 'Karyawan', render: function (r) {
                  return r.employee_name
                    ? '<div>' + esc(r.employee_name) + '</div><div class="small faint">' + esc(r.employee_code || '') + '</div>'
                    : '<span class="faint">Tidak dikenal (' + esc(r.device_user_id || '-') + ')</span>';
                } },
                { key: 'log_state', label: 'Jenis', render: function (r) {
                  return '<span class="badge ' + (Number(r.log_state) === 1 ? 'warning' : 'success') + '">' +
                    esc(r.log_state_label || App.LOG_STATE_LABELS[r.log_state] || r.log_state) + '</span>';
                } },
                { key: 'verify_mode', label: 'Verifikasi', render: function (r) {
                  return '<span class="small muted">' + esc(r.verify_mode_label || '-') + '</span>';
                } },
              ], data.recent_logs || [], { empty: 'Belum ada scan masuk dari mesin.' }) +
            '</div>' +
          '</div>' +
        '</div>' +

        (staleDevices.length > 0
          ? '<div class="card"><div class="card-body">' +
              '<div class="callout warning"><strong>Perhatian: ' + staleDevices.length + ' mesin belum sinkron lebih dari 2 jam</strong>' +
              esc(staleDevices.map(function (d) { return d.name; }).join(', ')) +
              '. Periksa koneksi jaringan atau tombol Sinkron Sekarang pada menu Perangkat.' +
            '</div></div></div>'
          : '') +

        renderNotifyCard(data.notify);
        seedCalendar();
        bindCalendar();
        paintCalendar();

      // Notifikasi per karyawan
      var notifyBtn = document.getElementById('btnNotifyLate');
      if (notifyBtn) {
        notifyBtn.addEventListener('click', function () {
          notifyBtn.disabled = true;
          notifyBtn.innerHTML = '<span class="spinner"></span> Mengirim...';
          api.post('/attendance/notify/late', { date: App.today() })
            .then(function (res) {
              var r = res.data || {};
              App.toast('Notifikasi dikirim ke ' + App.formatNumber(r.sent || 0) + ' karyawan, gagal ' +
                App.formatNumber(r.failed || 0) + '.', r.sent > 0 ? 'success' : 'warning');
            })
            .catch(function (err) { App.toast(err.message, 'error'); })
            .then(function () {
              notifyBtn.disabled = false;
              notifyBtn.textContent = 'Kirim Notifikasi Telat';
            });
        });
      }
    }

    var calMonth = App.today().slice(0, 7);
    var calCache = {};
    var calSeeded = false;

    function seedCalendar() {
      if (calSeeded || !data || !data.calendar) return;
      calSeeded = true;
      if (data.calendar.month) calMonth = data.calendar.month;
      (data.calendar.holidays || []).forEach(function (h) {
        var d = String(h.holiday_date || '').slice(0, 10);
        if (!d) return;
        calCache[d.slice(0, 7)] = calCache[d.slice(0, 7)] || [];
        calCache[d.slice(0, 7)].push(h);
      });
    }

    function monthKey(offset) {
      var parts = calMonth.split('-');
      var d = new Date(Number(parts[0]), Number(parts[1]) - 1 + offset, 1);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    }

    function bindCalendar() {
      var prev = document.getElementById('calPrev');
      var next = document.getElementById('calNext');
      var todayBtn = document.getElementById('calToday');
      if (prev) prev.addEventListener('click', function () { calMonth = monthKey(-1); paintCalendar(); });
      if (next) next.addEventListener('click', function () { calMonth = monthKey(1); paintCalendar(); });
      if (todayBtn) todayBtn.addEventListener('click', function () { calMonth = App.today().slice(0, 7); paintCalendar(); });
    }

    function holidayMap() {
      var map = {};
      var list = calCache[calMonth] || [];
      list.forEach(function (h) {
        var d = String(h.holiday_date || '').slice(0, 10);
        if (d.slice(0, 7) !== calMonth) return;
        map[d] = map[d] || [];
        map[d].push(h);
      });
      return map;
    }

    function paintCalendar() {
      var grid = document.getElementById('dashCalGrid');
      if (!grid) return;
      if (!calCache[calMonth] && App.can('holidays:read')) {
        grid.innerHTML = App.loading('Memuat kalender...');
        var p = calMonth.split('-');
        var last = new Date(Number(p[0]), Number(p[1]), 0).getDate();
        api.get('/holidays', { from: calMonth + '-01', to: calMonth + '-' + String(last).padStart(2, '0') })
          .then(function (res) {
            calCache[calMonth] = res.data || [];
            paintCalendar();
          })
          .catch(function () {
            calCache[calMonth] = [];
            paintCalendar();
          });
        return;
      }
      var sub = document.getElementById('dashCalSub');
      var parts = calMonth.split('-');
      var label = App.monthLabel(calMonth);
      if (sub) sub.textContent = label + ' — merah = libur/perayaan';

      var map = holidayMap();
      var first = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
      var lead = (first.getDay() + 6) % 7;
      var daysInMonth = new Date(Number(parts[0]), Number(parts[1]), 0).getDate();
      var todayStr = App.today();

      var html = '<div class="cal-grid">' +
        ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map(function (d) {
          return '<div class="cal-dow">' + d + '</div>';
        }).join('');

      var i;
      for (i = 0; i < lead; i += 1) html += '<div class="cal-day blank"></div>';
      for (i = 1; i <= daysInMonth; i += 1) {
        var iso = calMonth + '-' + String(i).padStart(2, '0');
        var evs = map[iso] || [];
        var cls = 'cal-day' + (iso === todayStr ? ' today' : '') + (evs.length > 0 ? ' holiday' : '');
        html += '<div class="' + cls + '" title="' + esc(evs.map(function (e) { return e.name; }).join('; ') || App.fmtDate(iso)) + '">' +
          '<div class="num">' + i + '</div>' +
          evs.slice(0, 2).map(function (e) { return '<div class="ev">' + esc(e.name) + '</div>'; }).join('') +
          (evs.length > 2 ? '<div class="ev faint">+' + (evs.length - 2) + ' lagi</div>' : '') +
        '</div>';
      }
      html += '</div>';
      grid.innerHTML = html;
      paintUpcoming();
    }

    function paintUpcoming() {
      var box = document.getElementById('dashUpcoming');
      if (!box) return;
      var list = ((data.calendar && data.calendar.upcoming) || []).slice(0, 8);
      if (list.length === 0) {
        box.innerHTML = '<div class="empty-state"><div class="big">&#127796;</div>' +
          '<div>Belum ada hari libur/event 60 hari ke depan.</div></div>';
        return;
      }
      box.innerHTML = App.table([
        { key: 'holiday_date', label: 'Tanggal', render: function (r) {
          return '<strong>' + esc(App.fmtDate(r.holiday_date)) + '</strong>';
        } },
        { key: 'name', label: 'Perayaan / Event', render: function (r) { return esc(r.name); } },
        { key: 'kind', label: 'Jenis', render: function (r) {
          var map = { nasional: 'Libur Nasional', cuti_bersama: 'Cuti Bersama', custom: 'Libur Tambahan' };
          return '<span class="badge info">' + esc(map[r.kind] || r.kind) + '</span>';
        } },
      ], list, { empty: 'Belum ada event.' });
    }

    function escAttr(value) {
      return esc(value);
    }

    function statCard(kind, label, value, hint) {
      return '<div class="stat ' + kind + '">' +
        '<div class="stat-label">' + esc(label) + '</div>' +
        '<div class="stat-value">' + esc(value) + '</div>' +
        '<div class="stat-hint">' + esc(hint) + '</div>' +
      '</div>';
    }

    function buildPeriodRows(s) {
      var order = ['hadir', 'telat', 'dinas_luar', 'dinas_dalam', 'izin', 'sakit', 'cuti', 'alpa', 'belum', 'hari_libur'];
      var out = [];
      var totalAll = order.reduce(function (sum, k) { return sum + (Number(s[k]) || 0); }, 0);

      order.forEach(function (key) {
        var value = Number(s[key]) || 0;
        if (value === 0) return;
        out.push({
          label: App.STATUS_LABELS[key] || key,
          total: value,
          avg: (value / Math.max(1, rangeDays)).toFixed(1),
          pct: totalAll > 0 ? ((value / totalAll) * 100).toFixed(1) : '0.0',
        });
      });
      return out;
    }

    function renderNotifyCard(notify) {
      if (!notify || !notify.email && !notify.whatsapp) return '';
      var rows = [];
      if (notify.email) rows.push({ label: 'Email', info: notify.email });
      if (notify.whatsapp) rows.push({ label: 'WhatsApp', info: notify.whatsapp });

      return '<div class="card">' +
        '<div class="card-header">' +
          '<div><h2 class="card-title">Notifikasi</h2>' +
          '<p class="card-subtitle">Status kanal pesan hari ini</p></div>' +
          (App.can('notify:send') ? '<button class="btn sm" id="btnNotifyLate">Kirim Notifikasi Telat</button>' : '') +
        '</div>' +
        '<div class="card-body tight">' +
          App.table([
            { key: 'label', label: 'Kanal' },
            { key: 'status', label: 'Status', render: function (r) {
              if (!r.info.enabled) return '<span class="badge idle">Nonaktif</span>';
              return r.info.problem
                ? '<span class="badge warning">Belum lengkap</span>'
                : '<span class="badge success">Aktif</span>';
            } },
            { key: 'detail', label: 'Keterangan', render: function (r) {
              return esc(r.info.problem || (r.info.host ? r.info.host + ':' + r.info.port : r.info.gateway) || '-');
            } },
          ], rows, { empty: 'Kanal notifikasi tidak terbaca.' }) +
        '</div>' +
      '</div>';
    }

    function doBackfill() {
      if (!App.perm('attendance:write')) return;
      App.confirm({
        title: 'Hitung ulang rekap',
        heading: 'Proses 30 hari terakhir?',
        message: 'Seluruh rekap 30 hari terakhir akan dihitung ulang dari log mentah mesin. Koreksi manual tetap dipertahankan (tidak ditimpa).',
        confirmLabel: 'Proses Sekarang',
        onConfirm: function () {
          var btn = document.getElementById('btnBackfill');
          if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Proses...'; }

          api.post('/attendance/backfill', { days: 30 })
            .then(function (res) {
              App.toast('Rekap ' + App.formatNumber((res.data && res.data.updated) || 0) + ' baris berhasil diperbarui.', 'success');
              load();
            })
            .catch(function (err) { App.toast(err.message, 'error'); })
            .then(function () {
              if (btn) { btn.disabled = false; btn.textContent = 'Hitung Ulang Rekap (30 hari)'; }
            });
        },
      });
    }

    function doSyncAll() {
      if (!App.perm('devices:sync')) return;

      // Ikutkan Fingerspot Cloud hanya bila integrasinya aktif di pengaturan.
      api.get('/fingerspot-cloud/config')
        .then(function (res) { return !!(res && res.data && res.data.enabled); })
        .catch(function () { return false; })
        .then(showSyncConfirm);
    }

    function waitSyncDone(btn) {
      var started = false;
      var checks = 0;
      var maxChecks = 300; // ~10 menit

      function finish(st) {
        if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Mesin'; }
        var msg = 'Sinkronisasi selesai.';
        var lc = st && st.last_cycle;
        if (lc) {
          var parts = [];
          if (lc.inserted) parts.push(App.formatNumber(lc.inserted) + ' log baru');
          if (lc.failed) parts.push(App.formatNumber(lc.failed) + ' gagal');
          if (lc.cloud && lc.cloud.enabled) {
            parts.push(lc.cloud.ok
              ? ('cloud ' + App.formatNumber(lc.cloud.inserted || 0) + ' baru')
              : ('cloud gagal: ' + (lc.cloud.message || '')));
          }
          if (parts.length) msg = 'Sinkronisasi selesai: ' + parts.join(', ') + '.';
          if (lc.failed > 0 && !lc.inserted) App.toast(msg, 'warning');
          else App.toast(msg, 'success');
        } else {
          App.toast(msg, 'success');
        }
        load();
      }

      function poll() {
        checks += 1;
        api.get('/devices/status')
          .then(function (res) {
            var st = (res && res.data) || {};
            if (st.running) started = true;
            if (!st.running && (started || checks >= 3)) {
              finish(st);
              return;
            }
            if (checks >= maxChecks) {
              if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Mesin'; }
              App.toast('Sinkronisasi masih berjalan. Halaman dimuat ulang untuk cek status.', 'warning');
              load();
              return;
            }
            setTimeout(poll, 2000);
          })
          .catch(function () {
            if (checks >= maxChecks) {
              if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Mesin'; }
              load();
              return;
            }
            setTimeout(poll, 3000);
          });
      }

      setTimeout(poll, 1500);
    }

    function showSyncConfirm(cloudEnabled) {
      var cloudNote = cloudEnabled
        ? '<div class="callout success mt small"><strong>Fingerspot Cloud aktif.</strong> ' +
          'Log cloud juga akan ditarik lalu rekap absensi diperbarui.</div>'
        : '';

      App.confirm({
        title: 'Sinkronisasi semua mesin',
        heading: 'Tarik log dari semua mesin?',
        message: 'Semua perangkat aktif akan dibaca. Proses ini bisa memakan waktu beberapa detik per mesin.' +
          (cloudEnabled ? ' Log Fingerspot Cloud juga ikut disinkronkan.' : ''),
        extraHtml: cloudNote,
        confirmLabel: 'Mulai Sinkronisasi',
        onConfirm: function () {
          var btn = document.getElementById('btnSyncAll');
          if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Sinkronisasi...'; }

          api.post('/devices/sync-all', { regenerate_days: 2, include_cloud: cloudEnabled })
            .then(function (res) {
              App.toast(res.message || 'Sinkronisasi berjalan di background.', 'info');
              if (res && res.queued === false && !res.running) {
                // tidak ada yang dijalankan
                if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Mesin'; }
                load();
                return;
              }
              waitSyncDone(btn);
            })
            .catch(function (err) {
              App.toast(err.message, 'error');
              if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Mesin'; }
            });
        },
      });
    }

    shell();
    load();
  };
})();
