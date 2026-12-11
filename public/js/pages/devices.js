/* =============================================================================
 * Halaman PERANGKAT (mesin fingerprint)
 * ========================================================================== */

(function () {
  'use strict';

  var App = window.App;
  var api = App.api;
  var esc = App.esc;

  window.Pages = window.Pages || {};

  var devices = [];
  var protocols = null;
  var syncStatus = null;
  var cloudCfg = null;
  var syncPollTimer = null;

  var LOCAL_HISTORY_PER_PAGE = 20;
  var CLOUD_HISTORY_PER_PAGE = 10;
  var localHistoryPage = 1;
  var cloudCommandPage = 1;
  var cloudWebhookPage = 1;

  function stopSyncPoll() {
    if (syncPollTimer) { clearInterval(syncPollTimer); syncPollTimer = null; }
  }

  window.Pages.devices = function (root) {
    stopSyncPoll();
    localHistoryPage = 1;
    cloudCommandPage = 1;
    cloudWebhookPage = 1;
    root.innerHTML =
      '<div id="devAlert"></div>' +
      '<div class="card"><div class="card-body" id="schedBar">' + App.loading('Memuat status auto-sync...') + '</div></div>' +

      '<div class="card">' +
        '<div class="card-header">' +
          '<div><h2 class="card-title">Perangkat Lokal (Mesin Fingerprint)</h2>' +
          '<p class="card-subtitle" id="devSubLocal">Memuat...</p></div>' +
          '<div class="btn-group">' +
            (App.can('devices:write') ? '<button class="btn primary" id="devAddLocal">+ Tambah Perangkat Lokal</button>' : '') +
            '<button class="btn" id="devSyncAll">Sinkron Semua Lokal</button>' +
            '<button class="btn" id="devScan">Pindai Jaringan</button>' +
            '<button class="btn" id="devReload">&#8635; Muat Ulang</button>' +
          '</div>' +
        '</div>' +
        '<div class="card-body tight" id="devTableLocal">' + App.loading('Memuat perangkat lokal...') + '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-header">' +
          '<div><h2 class="card-title">Perangkat Fingerspot Cloud</h2>' +
          '<p class="card-subtitle" id="devSubCloud">Memuat...</p></div>' +
          '<div class="btn-group">' +
            (App.can('devices:sync') ? '<button class="btn primary" id="devCloudFetch">Ambil / Simpan Data Cloud</button>' : '') +
            (App.can('devices:write') ? '<button class="btn" id="devAddCloud">+ Tambah Manual Cloud</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="card-body tight" id="devTableCloud">' + App.loading('Memuat perangkat cloud...') + '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-header">' +
          '<div><h2 class="card-title">Riwayat Fingerspot Cloud</h2>' +
          '<p class="card-subtitle">Log perintah API cloud & webhook callback</p></div>' +
          '<div class="btn-group"><button class="btn sm" id="cloudHistReload">&#8635; Muat Ulang</button></div>' +
        '</div>' +
        '<div class="card-body tight" id="cloudHistory">' + App.loading('Memuat riwayat cloud...') + '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-header">' +
          '<div><h2 class="card-title">Riwayat Sinkronisasi Lokal</h2>' +
          '<p class="card-subtitle">Riwayat proses sinkronisasi perangkat lokal</p></div>' +
        '</div>' +
        '<div class="card-body tight" id="devHistory">' + App.loading('Memuat riwayat...') + '</div>' +
      '</div>';

    document.getElementById('devReload').addEventListener('click', loadAll);
    document.getElementById('devSyncAll').addEventListener('click', doSyncAll);
    document.getElementById('devScan').addEventListener('click', openScan);
    var cloudBtn = document.getElementById('devCloudFetch');
    if (cloudBtn) cloudBtn.addEventListener('click', openCloudFetchModal);
    var cloudHistReload = document.getElementById('cloudHistReload');
    if (cloudHistReload) cloudHistReload.addEventListener('click', loadCloudHistory);
    paintSchedBar();

    var addLocal = document.getElementById('devAddLocal');
    if (addLocal) addLocal.addEventListener('click', function () { openForm(null, 'local'); });
    var addCloud = document.getElementById('devAddCloud');
    if (addCloud) addCloud.addEventListener('click', function () { openForm(null, 'cloud'); });

    function bindTableClicks(boxId) {
      var box = document.getElementById(boxId);
      if (!box) return;
      box.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button[data-act]');
        if (!btn) return;
        var id = Number(btn.getAttribute('data-id'));
        var act = btn.getAttribute('data-act');
        var device = devices.find(function (d) { return d.id === id; });
        if (!device) return;

        if (act === 'test') doTest(device, btn);
        else if (act === 'sync') doSync(device, btn);
        else if (act === 'users') {
          if (device.protocol === 'fingerspot-cloud') openCloudFetchModal(device.serial_number || '');
          else openUsers(device);
        }
        else if (act === 'cloud') openCloudFetchModal(device.serial_number || '');
        else if (act === 'cloud-send') openCloudSetUser(device);
        else if (act === 'cloud-reg') openCloudRegOnline(device);
        else if (act === 'cloud-set-time') openCloudSetTime(device);
        else if (act === 'cloud-restart') openCloudRestartDevice(device);
        else if (act === 'cloud-deluser') openCloudDeleteUser(device);
        else if (act === 'edit') openForm(device, device.protocol === 'fingerspot-cloud' ? 'cloud' : 'local');
        else if (act === 'history') openHistory(device);
        else if (act === 'delete') doDelete(device);
        else if (act === 'clear') doClearLogs(device);
      });
    }
    bindTableClicks('devTableLocal');
    bindTableClicks('devTableCloud');

    loadAll();
  };

  function loadAll() {
    if (!document.getElementById('devTableLocal')) { stopSyncPoll(); return; }
    var subL = document.getElementById('devSubLocal');
    var subC = document.getElementById('devSubCloud');
    if (subL) subL.textContent = 'Memuat...';
    if (subC) subC.textContent = 'Memuat...';

    api.get('/devices/protocols')
      .then(function (res) { protocols = res.data; })
      .catch(function () { protocols = null; });

    api.get('/devices')
      .then(function (res) {
        if (!document.getElementById('devTableLocal')) return null;
        devices = res.data || [];
        return api.get('/fingerspot-cloud/config').then(function (cfgRes) {
          cloudCfg = (cfgRes && cfgRes.data) || null;
        }).catch(function () { cloudCfg = null; });
      })
      .then(function () {
        if (!document.getElementById('devTableLocal')) return null;
        paint();
        loadCloudHistory();
        return loadLocalHistory();
      })
      .then(function () {
        if (!document.getElementById('devHistory')) return;
        resumeSyncPoll();
      })
      .catch(function (err) {
        var box = document.getElementById('devTableLocal');
        if (box) box.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div>';
        var box2 = document.getElementById('devTableCloud');
        if (box2) box2.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div>';
      });
  }

  /** Setelah refresh, lanjutkan polling bila sync masih berjalan di server. */
  function resumeSyncPoll() {
    if (syncPollTimer) return;
    api.get('/devices/status')
      .then(function (res) {
        if (res.data && res.data.running) pollSyncDone();
      })
      .catch(function () {});
  }

  /** Bar status auto-sync + tombol hidup/mati tanpa restart. */
  function paintSchedBar() {
    var bar = document.getElementById('schedBar');
    if (!bar) return;
    api.get('/devices/status')
      .then(function (res) {
        var st = res.data || {};
        var on = Boolean(st.enabled);
        bar.innerHTML =
          '<div class="row" style="align-items:center;gap:10px;flex-wrap:wrap">' +
            '<span class="badge ' + (on ? 'success' : 'idle') + '">Auto-sync ' + (on ? 'NYALA' : 'MATI') + '</span>' +
            '<span class="small faint">Sinkron manual selalu bisa via tombol Sync. Auto-sync MATI = UI tidak berebut pool DB.</span>' +
            '<div class="grow"></div>' +
            (App.can('devices:write')
              ? '<button class="btn sm' + (on ? '' : ' primary') + '" id="schedToggle">' + (on ? 'Matikan Auto-sync' : 'Nyalakan Auto-sync') + '</button>'
              : '') +
          '</div>';
        var btn = document.getElementById('schedToggle');
        if (btn) {
          btn.addEventListener('click', function () {
            btn.disabled = true;
            api.post('/devices/scheduler', { enabled: !on })
              .then(function (r) {
                App.toast(r.message || 'Status auto-sync diubah.', 'success');
                paintSchedBar();
              })
              .catch(function (err) { App.toast(err.message, 'error'); })
              .then(function () { btn.disabled = false; });
          });
        }
      })
      .catch(function () {
        bar.innerHTML = '<span class="small faint">Status auto-sync tidak bisa dimuat.</span>';
      });
  }

  function paint() {
    var boxLocal = document.getElementById('devTableLocal');
    var boxCloud = document.getElementById('devTableCloud');
    var subLocal = document.getElementById('devSubLocal');
    var subCloud = document.getElementById('devSubCloud');
    if (!boxLocal || !boxCloud) return;

    var localDevices = (devices || []).filter(function (d) { return d.protocol !== 'fingerspot-cloud'; });
    var cloudDevices = (devices || []).filter(function (d) { return d.protocol === 'fingerspot-cloud'; });

    var localActive = localDevices.filter(function (d) { return Number(d.is_active) === 1; }).length;
    var cloudActive = cloudDevices.filter(function (d) { return Number(d.is_active) === 1; }).length;
    if (subLocal) subLocal.textContent = localDevices.length + ' perangkat lokal, ' + localActive + ' aktif';
    if (subCloud) subCloud.textContent = cloudDevices.length + ' perangkat cloud terdaftar, ' + cloudActive + ' aktif';

    if (protocols && protocols.push) {
      var alert = document.getElementById('devAlert');
      alert.innerHTML = pushHint(protocols.push);
      if (protocols.fkweb) alert.innerHTML += fkwebHint(protocols.fkweb);
    }

    var cloudBtn = document.getElementById('devCloudFetch');
    if (cloudBtn) {
      var cloudOn = !!(cloudCfg && cloudCfg.enabled);
      cloudBtn.title = cloudOn ? 'Ambil data dari Fingerspot Cloud API' : 'Fingerspot Cloud belum diaktifkan di Pengaturan';
      cloudBtn.style.opacity = cloudOn ? '1' : '0.7';
    }

    var localColumns = [
      { key: 'name', label: 'Nama', render: function (r) {
        return '<div style="font-weight:500">' + esc(r.name) + '</div>' +
          '<div class="small faint mono">' + esc(r.ip_address || '-') + ':' + esc(r.port) + '</div>';
      } },
      { key: 'protocol', label: 'Protokol', render: function (r) {
        return '<span class="badge info">' + esc(protocolLabel(r.protocol)) + '</span>';
      } },
      { key: 'location', label: 'Lokasi', render: function (r) { return esc(r.location || '-'); } },
      { key: 'is_active', label: 'Status', render: function (r) {
        return Number(r.is_active) === 1 ? '<span class="badge success">Aktif</span>' : '<span class="badge idle">Nonaktif</span>';
      } },
      { key: 'last_sync_at', label: 'Sync Terakhir', render: function (r) {
        if (!r.last_sync_at) return '<span class="faint">belum pernah</span>';
        return '<div class="small nowrap">' + esc(App.fmtRelative(r.last_sync_at)) + '</div>' +
          '<div class="small faint nowrap">' + esc(App.fmtDateTime(r.last_sync_at)) + '</div>';
      } },
      { key: 'last_sync_status', label: 'Hasil', render: function (r) {
        if (!r.last_sync_status) return '<span class="badge idle">-</span>';
        if (r.last_sync_status === 'success') return '<span class="badge success">Berhasil</span>';
        if (r.last_sync_status === 'running') return '<span class="badge running">Proses</span>';
        if (r.last_sync_status === 'disabled') return '<span class="badge idle">Nonaktif</span>';
        return '<span class="badge failed" title="' + escAttr(r.last_sync_message || '') + '">Gagal</span>';
      } },
      { key: 'last_log_count', label: 'Log', align: 'right', render: function (r) {
        var v = r.last_log_count;
        return v === null || v === undefined ? '<span class="faint">-</span>' : App.formatNumber(v);
      } },
      { key: 'aksi', label: 'Aksi', width: '280px', render: function (r) {
        return '<div class="btn-group">' +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="test" data-id="' + r.id + '">Uji</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm primary" data-act="sync" data-id="' + r.id + '">Sync</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="users" data-id="' + r.id + '">User</button>' : '') +
          (App.can('devices:write') ? '<button class="btn sm" data-act="edit" data-id="' + r.id + '">Ubah</button>' : '') +
          (App.can('devices:write') ? '<button class="btn sm" data-act="history" data-id="' + r.id + '">Riwayat</button>' : '') +
          (App.can('devices:write') ? '<button class="btn sm danger" data-act="delete" data-id="' + r.id + '">Hapus</button>' : '') +
        '</div>';
      } },
    ];

    boxLocal.innerHTML = App.table(localColumns, localDevices, {
      empty: 'Belum ada perangkat lokal terdaftar. Tambahkan perangkat atau pindai jaringan terlebih dahulu.',
      emptyIcon: '&#128421;',
    });

    // Tombol hapus log mesin (hanya lokal/non-csv).
    boxLocal.querySelectorAll('tr').forEach(function (tr, i) {
      var device = localDevices[i];
      if (!device || device.protocol === 'csv') return;
      if (!App.can('devices:write')) return;
      var cell = tr.querySelector('td:last-child .btn-group');
      if (!cell) return;
      var extra = document.createElement('button');
      extra.className = 'btn sm danger';
      extra.setAttribute('data-act', 'clear');
      extra.setAttribute('data-id', String(device.id));
      extra.textContent = 'Hapus Log Mesin';
      extra.title = 'Menghapus semua log di dalam mesin (berbahaya)';
      cell.appendChild(extra);
    });

    var cloudColumns = [
      { key: 'name', label: 'Nama', render: function (r) {
        return '<div style="font-weight:500">' + esc(r.name) + '</div>' +
          '<div class="small faint mono">Cloud ID: ' + esc(r.serial_number || '-') + '</div>';
      } },
      { key: 'protocol', label: 'Tipe', render: function (r) {
        return '<span class="badge info">' + esc(protocolLabel(r.protocol)) + '</span>';
      } },
      { key: 'location', label: 'Lokasi', render: function (r) { return esc(r.location || '-'); } },
      { key: 'is_active', label: 'Status', render: function (r) {
        return Number(r.is_active) === 1 ? '<span class="badge success">Aktif</span>' : '<span class="badge idle">Nonaktif</span>';
      } },
      { key: 'last_sync_message', label: 'Info', render: function (r) {
        return r.last_sync_message ? '<span class="small muted">' + esc(String(r.last_sync_message).slice(0, 80)) + '</span>' : '<span class="small faint">Gunakan tombol Ambil Data Cloud / User untuk operasi API</span>';
      } },
      { key: 'aksi', label: 'Aksi', width: '560px', render: function (r) {
        return '<div class="btn-group">' +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="test" data-id="' + r.id + '">Tes Config</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="cloud" data-id="' + r.id + '">Ambil Data</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm primary" data-act="cloud-send" data-id="' + r.id + '">Kirim Karyawan</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="cloud-reg" data-id="' + r.id + '">Reg Online</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm" data-act="cloud-set-time" data-id="' + r.id + '">Set Zona Waktu</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm danger" data-act="cloud-restart" data-id="' + r.id + '">Restart</button>' : '') +
          (App.can('devices:sync') ? '<button class="btn sm danger" data-act="cloud-deluser" data-id="' + r.id + '">Hapus User Cloud</button>' : '') +
          (App.can('devices:write') ? '<button class="btn sm" data-act="edit" data-id="' + r.id + '">Ubah</button>' : '') +
          (App.can('devices:write') ? '<button class="btn sm danger" data-act="delete" data-id="' + r.id + '">Hapus Perangkat</button>' : '') +
        '</div>';
      } },
    ];

    var cloudEmpty = 'Belum ada perangkat cloud terdaftar.';
    if (cloudCfg && cloudCfg.enabled) {
      cloudEmpty = 'Belum ada perangkat cloud terdaftar. Klik "Ambil / Simpan Data Cloud" lalu simpan Cloud ID ke database.';
    } else {
      cloudEmpty = 'Fingerspot Cloud belum diaktifkan. Aktifkan di Pengaturan > Fingerspot Cloud untuk memakai fitur cloud.';
    }

    boxCloud.innerHTML = App.table(cloudColumns, cloudDevices, {
      empty: cloudEmpty,
      emptyIcon: '&#9729;',
    });
  }

  function escAttr(v) {
    return esc(v);
  }

  function loadLocalHistory() {
    var box = document.getElementById('devHistory');
    if (!box) return Promise.resolve();
    box.innerHTML = App.loading('Memuat riwayat...');
    return api.get('/devices/history', { page: localHistoryPage, per_page: LOCAL_HISTORY_PER_PAGE })
      .then(function (res) {
        paintHistory((res && res.data) || [], (res && res.meta) || {});
      })
      .catch(function (err) {
        box.innerHTML = '<div class="callout danger">Gagal memuat riwayat sinkronisasi: ' + esc(err.message) + '</div>';
      });
  }

  /** Render kontrol pagination ke elemen target. */
  function paintPager(id, meta, onChange) {
    var el = document.getElementById(id);
    if (!el) return;
    var m = meta || {};
    var totalPages = Number(m.total_pages) || 0;
    var page = Number(m.page) || 1;
    if (totalPages <= 1) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = '<div class="pagination">' +
      '<span>' + App.formatNumber(m.total || 0) + ' baris | Halaman ' + page + ' dari ' + totalPages + '</span>' +
      '<button class="btn sm" data-pg="prev"' + (page <= 1 ? ' disabled' : '') + '>&laquo; Sebelumnya</button>' +
      '<button class="btn sm" data-pg="next"' + (page >= totalPages ? ' disabled' : '') + '>Berikutnya &raquo;</button>' +
    '</div>';
    el.querySelectorAll('button[data-pg]').forEach(function (b) {
      b.addEventListener('click', function () {
        onChange(page + (b.getAttribute('data-pg') === 'next' ? 1 : -1));
      });
    });
  }

  function paintHistory(rows, meta) {
    var box = document.getElementById('devHistory');
    var columns = [
      { key: 'started_at', label: 'Waktu', render: function (r) {
        return '<div class="nowrap small">' + esc(App.fmtDateTime(r.started_at)) + '</div>';
      } },
      { key: 'device_name', label: 'Mesin' },
      { key: 'source', label: 'Sumber', render: function (r) {
        var map = { auto: 'Otomatis', manual: 'Manual', push: 'PUSH' };
        return '<span class="small faint">' + esc(map[r.source] || r.source) + '</span>';
      } },
      { key: 'status', label: 'Status', render: function (r) {
        var s = r.status || 'running';
        var cls = s === 'success' ? 'success' : (s === 'running' ? 'running' : 'failed');
        return '<span class="badge ' + cls + '">' + esc(s) + '</span>';
      } },
      { key: 'fetched', label: 'Log Dibaca', align: 'right', render: function (r) { return App.formatNumber(r.fetched != null ? r.fetched : r.record_count); } },
      { key: 'inserted', label: 'Baru', align: 'right', render: function (r) { return App.formatNumber(r.inserted != null ? r.inserted : r.inserted_count); } },
      { key: 'duplicated', label: 'Duplikat', align: 'right', render: function (r) { return App.formatNumber(r.duplicated != null ? r.duplicated : r.duplicated_count); } },
      { key: 'unmatched', label: 'PIN Tak Cocok', align: 'right', render: function (r) { return App.formatNumber(r.unmatched != null ? r.unmatched : r.unmatched_count); } },
      { key: 'message', label: 'Pesan', render: function (r) {
        return r.message ? '<span class="small muted">' + esc(String(r.message).slice(0, 60)) + '</span>' : '<span class="faint">-</span>';
      } },
    ];

    box.innerHTML =
      App.table(columns, rows, { empty: 'Belum ada riwayat sinkronisasi.', emptyIcon: '&#128340;' }) +
      '<div id="devHistoryPager"></div>';

    paintPager('devHistoryPager', meta, function (nextPage) {
      localHistoryPage = nextPage;
      loadLocalHistory();
    });
  }

  function loadCloudHistory() {
    var box = document.getElementById('cloudHistory');
    if (!box) return;
    box.innerHTML = App.loading('Memuat riwayat Fingerspot Cloud...');
    api.get('/fingerspot-cloud/history', {
      page: cloudCommandPage,
      per_page: CLOUD_HISTORY_PER_PAGE,
      webhook_page: cloudWebhookPage,
      webhook_per_page: CLOUD_HISTORY_PER_PAGE,
    }).then(function (res) {
      var data = (res && res.data) || {};
      var meta = (res && res.meta) || {};
      paintCloudHistory(data.commands || [], data.webhooks || [], meta);
    }).catch(function (err) {
      box.innerHTML = '<div class="callout danger">Gagal memuat riwayat cloud: ' + esc(err.message) + '</div>';
    });
  }

  function paintCloudHistory(commands, webhooks, meta) {
    var box = document.getElementById('cloudHistory');
    if (!box) return;
    var m = meta || {};

    var cmdCols = [
      { key: 'created_at', label: 'Waktu', render: function (r) { return '<div class="nowrap small">' + esc(App.fmtDateTime(r.created_at)) + '</div>'; } },
      { key: 'cloud_id', label: 'Cloud ID', render: function (r) { return '<span class="mono small">' + esc(r.cloud_id || '-') + '</span>'; } },
      { key: 'action', label: 'Aksi', render: function (r) { return '<span class="badge info">' + esc(r.action || '-') + '</span>'; } },
      { key: 'ok', label: 'Status', render: function (r) { return Number(r.ok) === 1 ? '<span class="badge success">OK</span>' : '<span class="badge failed">Gagal</span>'; } },
      { key: 'status_code', label: 'HTTP', align: 'right', render: function (r) { return r.status_code == null ? '<span class="faint">-</span>' : esc(String(r.status_code)); } },
      { key: 'trans_id', label: 'Trans ID', render: function (r) { return '<span class="mono small">' + esc(r.trans_id || '-') + '</span>'; } },
      { key: 'message', label: 'Pesan', render: function (r) { return r.message ? '<span class="small muted">' + esc(String(r.message).slice(0, 80)) + '</span>' : '<span class="faint">-</span>'; } },
    ];

    var whCols = [
      { key: 'received_at', label: 'Waktu', render: function (r) { return '<div class="nowrap small">' + esc(App.fmtDateTime(r.received_at)) + '</div>'; } },
      { key: 'cloud_id', label: 'Cloud ID', render: function (r) { return '<span class="mono small">' + esc(r.cloud_id || '-') + '</span>'; } },
      { key: 'event_type', label: 'Event', render: function (r) { return '<span class="badge info">' + esc(r.event_type || '-') + '</span>'; } },
      { key: 'trans_id', label: 'Trans ID', render: function (r) { return '<span class="mono small">' + esc(r.trans_id || '-') + '</span>'; } },
      { key: 'payload_json', label: 'Payload', render: function (r) {
        var txt = String(r.payload_json || '');
        return txt ? '<span class="small muted" title="' + escAttr(txt) + '">' + esc(txt.slice(0, 100)) + (txt.length > 100 ? '...' : '') + '</span>' : '<span class="faint">-</span>';
      } },
    ];

    box.innerHTML =
      '<h4 style="margin:0 0 8px">Perintah API (Request dari Aplikasi)</h4>' +
      App.table(cmdCols, commands, { empty: 'Belum ada riwayat perintah cloud.', emptyIcon: '&#9729;' }) +
      '<div id="cloudCmdPager"></div>' +
      '<div class="divider" style="margin:14px 0"></div>' +
      '<h4 style="margin:0 0 8px">Webhook Callback (Respon/Event dari Fingerspot)</h4>' +
      App.table(whCols, webhooks, { empty: 'Belum ada webhook callback tersimpan.', emptyIcon: '&#128225;' }) +
      '<div id="cloudWhPager"></div>';

    paintPager('cloudCmdPager', m.commands, function (nextPage) {
      cloudCommandPage = nextPage;
      loadCloudHistory();
    });
    paintPager('cloudWhPager', m.webhooks, function (nextPage) {
      cloudWebhookPage = nextPage;
      loadCloudHistory();
    });
  }

  function protocolLabel(key) {
    var map = {
      'zkteco-tcp': 'ZKTeco TCP (4370)',
      'push-http': 'PUSH HTTP (ADMS)',
      'fkweb-http': 'Fingerspot FkWeb (Internet)',
      'fingerspot-cloud': 'Fingerspot Cloud (Developer API)',
      'csv': 'Impor File',
    };
    return map[key] || key;
  }

  function protocolMeta(key) {
    var list = (protocols && protocols.protocols) || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].protocol === key) return list[i];
    }
    return null;
  }

  function deviceModels() {
    var fallbacks = {
      'fingerspot-all-series': fingerspotSetupGuide(),
      'solution-all-series': solutionSetupGuide(),
    };
    if (protocols && protocols.models && protocols.models.length > 0) {
      return protocols.models.map(function (m) {
        if (!m.setup && fallbacks[m.id]) m.setup = fallbacks[m.id];
        return m;
      });
    }
    return [
      { id: 'generic-zkteco', brand: 'Umum', model: 'ZKTeco-compatible', protocol: 'zkteco-tcp', port: 4370, notes: '' },
      { id: 'fingerspot-all-series', brand: 'Fingerspot', model: 'All Series', protocol: 'zkteco-tcp', port: 4370, notes: '', setup: fallbacks['fingerspot-all-series'] },
      { id: 'fingerspot-revo-wfv-208bnc', brand: 'Fingerspot', model: 'Revo WFV-208BNC+', protocol: 'fkweb-http', port: 8013, notes: 'Mode Internet / FkWeb.' },
      { id: 'solution-all-series', brand: 'Solution', model: 'All Series', protocol: 'zkteco-tcp', port: 4370, notes: '', setup: fallbacks['solution-all-series'] },
    ];
  }

  function solutionSetupGuide() {
    return [
      { title: 'Cara 1 - TCP/IP (direkomendasikan: server menarik data dari mesin)', steps: [
        'Di mesin: Menu > Setting / Pengaturan > Jaringan / Network / Comm.',
        'IP Address: satu subnet dengan server (mis. 192.168.1.202), Subnet Mask: 255.255.255.0, Gateway: 192.168.1.1.',
        'Port / Comm Port: 4370 (biarkan default). Device ID: 1.',
        'Simpan, lalu restart mesin. Di aplikasi ini pilih protokol "ZKTeco TCP (port 4370)".',
      ] },
      { title: 'Cara 2 - PUSH / ADMS (mesin yang mengirim log ke server)', steps: [
        'Di mesin: Menu > Setting > Cloud Server / ADMS / Server Setting (bila tersedia di seri ini).',
        'Server Address: IP komputer server ini, Server Port: 3001, Enable Domain Name: Off.',
        'Simpan, lalu restart mesin. Di aplikasi ini pilih protokol "PUSH HTTP (ADMS)" - SN terisi otomatis.',
      ] },
      { title: 'Catatan', steps: [
        'Pilih salah satu mode saja (TCP atau PUSH), jangan dua-duanya sekaligus.',
        'Untuk mode PUSH, pastikan firewall server mengizinkan port 3001.',
        'PIN karyawan di mesin harus sama dengan kolom "PIN Mesin" di data karyawan.',
        'Bila seri lama tanpa menu ADMS / Cloud, pakai Cara 1 (TCP) atau unduh log via USB lalu impor menu Impor File.',
      ] },
    ];
  }

  function fingerspotSetupGuide() {
    return [
      { title: 'Cara 1 - TCP/IP (direkomendasikan: server menarik data dari mesin)', steps: [
        'Di mesin: Menu > Komunikasi (Comm) / Network > Ethernet / Pengaturan Jaringan.',
        'IP Address: satu subnet dengan server (mis. 192.168.1.201), Subnet Mask: 255.255.255.0, Gateway: 192.168.1.1.',
        'Port / Comm Port: 4370 (biarkan default). Device ID: 1.',
        'Simpan, lalu restart mesin. Di aplikasi ini pilih protokol "ZKTeco TCP (port 4370)".',
      ] },
      { title: 'Cara 2 - PUSH / ADMS (mesin yang mengirim log ke server)', steps: [
        'Di mesin: Menu > Cloud Server / ADMS / Server Setting (bila tersedia di seri ini).',
        'Server Address: IP komputer server ini, Server Port: 3001, Enable Domain Name: Off.',
        'Simpan, lalu restart mesin. Di aplikasi ini pilih protokol "PUSH HTTP (ADMS)" - SN terisi otomatis.',
      ] },
      { title: 'Koneksi WiFi', steps: [
        'Di mesin: Menu > Network > WiFi, pilih SSID lalu masukkan password.',
        'Jarak mesin ke router disarankan maksimal 5 meter; lebih dari itu pakai kabel LAN atau WiFi repeater.',
      ] },
      { title: 'Catatan', steps: [
        'Berlaku untuk semua seri Fingerspot (Revo, Solution, X-Series, Neos, dsb).',
        'Pilih salah satu mode saja (TCP atau PUSH), jangan dua-duanya sekaligus.',
        'Untuk mode PUSH, pastikan firewall server mengizinkan port 3001.',
        'PIN karyawan di mesin harus sama dengan kolom "PIN Mesin" di data karyawan.',
        'Bila seri lama tanpa menu ADMS / Cloud, pakai Cara 1 (TCP) atau unduh log via USB lalu impor menu Impor File.',
      ] },
    ];
  }

  function paintModelSetup(el, model) {
    var box = el.querySelector('#dModelSetup');
    if (!box) return;
    if (!model || !model.setup || model.setup.length === 0) { box.innerHTML = ''; return; }
    var html = '<div class="callout mt"><strong>Panduan setting ' + esc(model.brand + ' ' + model.model) + ' (di mesin)</strong>';
    for (var i = 0; i < model.setup.length; i += 1) {
      var section = model.setup[i];
      html += '<div style="margin-top:8px"><strong>' + esc(section.title) + '</strong><ol class="small" style="padding-left:20px;line-height:1.8;margin:4px 0 0">';
      for (var j = 0; j < section.steps.length; j += 1) {
        html += '<li>' + esc(section.steps[j]) + '</li>';
      }
      html += '</ol></div>';
    }
    html += '</div>';
    box.innerHTML = html;
  }

  function fkwebHint(fkweb) {
    return '<div class="card"><div class="card-body">' +
      '<div class="callout"><strong>Setup Fingerspot Revo mode Internet (FkWeb)</strong>' +
      'Di mesin: Menu > Jaringan, pilih Mode <strong>Internet</strong>, lalu isi:<br>' +
      'Server IP: <code>' + esc(fkweb.server_address_hint) + '</code> &nbsp; ' +
      'Server Port: <code>' + esc(fkweb.port) + '</code> &nbsp; Server Req: <code>Ya</code><br>' +
      'PIN mesin harus sama dengan PIN Mesin karyawan. FkWeb tanpa autentikasi - batasi port ' +
      esc(fkweb.port) + ' lewat firewall/LAN.' +
      '</div>' +
    '</div></div>';
  }

  function pushHint(push) {
    return '<div class="card"><div class="card-body">' +
      '<div class="callout"><strong>Setup mesin mode PUSH / ADMS</strong>' +
      'Pada menu mesin (Comm / ADMS / Cloud Server), isi:<br>' +
      'Server Address: <code>' + esc(push.server_address_hint) + '</code> &nbsp; ' +
      'Server Port: <code>' + esc(push.port) + '</code><br>' +
      'Pastikan mesin berada di jaringan yang sama dengan server, dan firewall mengizinkan port ' + esc(push.port) + '.' +
      (push.auth_token_required ? ' Token autentikasi aktif.' : ' Tanpa autentikasi - Batasi akses jaringan.') +
      '</div>' +
    '</div></div>';
  }

  // ---------------------------------------------------------------- Form

  function openForm(device, mode) {
    var isEdit = Boolean(device);
    var list = (protocols && protocols.protocols) || [];
    var models = deviceModels();
    var isCloudMode = mode === 'cloud' || (device && device.protocol === 'fingerspot-cloud');
    var currentProto = isEdit ? device.protocol : (isCloudMode ? 'fingerspot-cloud' : 'zkteco-tcp');

    var protoOptions = list
      .filter(function (p) {
        if (isEdit) return true; // saat edit, izinkan lihat protokol saat ini (termasuk migrasi record lama)
        return isCloudMode ? p.protocol === 'fingerspot-cloud' : p.protocol !== 'fingerspot-cloud';
      })
      .map(function (p) {
        return { key: p.protocol, label: p.label, hint: p.description };
      });
    if (!protoOptions.length && isCloudMode) {
      protoOptions = [{ key: 'fingerspot-cloud', label: 'Fingerspot Cloud (Developer API)', hint: 'Perangkat cloud Fingerspot (API).' }];
    }
    var selected = null;
    for (var si = 0; si < protoOptions.length; si += 1) {
      if (protoOptions[si].key === currentProto) selected = protoOptions[si];
    }
    if (!selected) selected = protoOptions[0] || { key: currentProto, label: currentProto, hint: '' };
    var defaultPorts = { 'zkteco-tcp': 4370, 'push-http': 3001, 'fkweb-http': 8013, 'fingerspot-cloud': 0, 'csv': 0 };
    if (protocols && protocols.fkweb && protocols.fkweb.port) defaultPorts['fkweb-http'] = protocols.fkweb.port;
    if (protocols && protocols.push && protocols.push.port) defaultPorts['push-http'] = protocols.push.port;

    App.modal({
      title: isEdit
        ? 'Ubah Perangkat: ' + device.name
        : (isCloudMode ? 'Tambah Perangkat Fingerspot Cloud' : 'Tambah Perangkat Fingerprint Lokal'),
      size: 'wide',
      bodyHtml:
        (isCloudMode ? '' :
        '<div class="field">' +
          '<label>Model Mesin</label>' +
          '<select id="dModel">' +
            models.map(function (m) {
              return '<option value="' + escAttr(m.id) + '">' + esc(m.brand + ' ' + m.model) + '</option>';
            }).join('') +
          '</select>' +
          '<span class="help" id="dModelHint"></span>' +
        '</div>' +
        '<div id="dModelSetup"></div>') +
        '<div class="form-grid">' +
          '<div class="field">' +
            '<label>Nama Perangkat <span class="req">*</span></label>' +
            '<input type="text" id="dName" value="' + esc(isEdit ? device.name : '') + '" placeholder="mis. Fingerprint Kantor Pusat">' +
          '</div>' +
          '<div class="field">' +
            '<label>Protokol <span class="req">*</span></label>' +
            '<select id="dProto">' +
              protoOptions.map(function (p) {
                return '<option value="' + escAttr(p.key) + '"' + (p.key === currentProto ? ' selected' : '') + '>' + esc(p.label) + '</option>';
              }).join('') +
            '</select>' +
            '<span class="help" id="dProtoHint">' + esc(selected.hint || '') + '</span>' +
          '</div>' +
          '<div class="field">' +
            '<label>Alamat IP / Host <span class="req">*</span></label>' +
            '<input type="text" id="dHost" value="' + esc(isEdit ? device.ip_address || '' : '') + '" placeholder="192.168.1.201">' +
            '<span class="help">Boleh juga hostname, mis. fingerprint.kantor.local</span>' +
          '</div>' +
          '<div class="field">' +
            '<label>Port</label>' +
            '<input type="number" id="dPort" value="' + esc(isEdit ? device.port : (defaultPorts[currentProto] || 4370)) + '">' +
          '</div>' +
          '<div class="field">' +
            '<label>Lokasi</label>' +
            '<input type="text" id="dLocation" value="' + esc(isEdit ? device.location || '' : '') + '" placeholder="mis. Lantai 1, dekat pintu depan">' +
          '</div>' +
          '<div class="field">' +
            '<label>' + (isCloudMode ? 'Cloud ID / Serial Number <span class="req">*</span>' : 'Serial Number (opsional)') + '</label>' +
            '<input type="text" id="dSerial" value="' + esc(isEdit ? device.serial_number || '' : '') + '" placeholder="' + (isCloudMode ? 'contoh: C26030513500523' : 'SN / Cloud ID (opsional)') + '">' +
            '<span class="help">' + (isCloudMode ? 'Wajib untuk perangkat Fingerspot Cloud (dipakai untuk API cloud).' : 'Untuk PUSH / FkWeb, terisi otomatis dari SN / Cloud ID mesin.') + '</span>' +
          '</div>' +
        '</div>' +

        '<div class="divider"></div>' +
        '<h4 style="margin:0 0 8px">Opsi Lanjutan</h4>' +
        '<div class="form-grid">' +
          '<div class="field checkbox">' +
            '<input type="checkbox" id="dActive"' + (!isEdit || Number(device.is_active) === 1 ? ' checked' : '') + '>' +
            '<label for="dActive">Perangkat aktif</label>' +
          '</div>' +
          '<div class="field checkbox">' +
            '<input type="checkbox" id="dAuto"' + (!isEdit || Number(device.auto_sync) === 1 ? ' checked' : '') + '>' +
            '<label for="dAuto">Ikut sinkronisasi otomatis</label>' +
          '</div>' +
          '<div class="field">' +
            '<label>Interval Sync (menit)</label>' +
            '<input type="number" id="dInterval" value="' + esc(isEdit ? device.sync_interval_min : 5) + '" min="1" max="1440">' +
            '<span class="help">Jeda minimum antar penarikan otomatis untuk perangkat ini.</span>' +
          '</div>' +
        '</div>' +
        '<div class="callout ' + (isCloudMode ? 'info' : 'warning') + ' mt" id="dProtoNote">' +
          (isCloudMode
            ? '<strong>Perangkat Fingerspot Cloud</strong>Record ini untuk manajemen/API Cloud (ambil data, set user, hapus user, dsb). Sync log absensi otomatis tidak memakai tipe ini.'
            : '<strong>Catatan mode PUSH</strong>Untuk mode PUSH HTTP, perangkat tidak perlu diisi IP mesin. Mesin akan mengirim log ke server. Isi IP mesin hanya bila ingin tetap bisa melakukan sinkronisasi manual / fallback TCP.') +
        '</div>',

      actions: [
        { label: 'Batal' },
        {
          label: isEdit ? 'Simpan Perubahan' : 'Tambah Perangkat',
          className: 'primary',
          onClick: function (el) {
            var name = el.querySelector('#dName').value.trim();
            var proto = el.querySelector('#dProto').value;
            var host = el.querySelector('#dHost').value.trim();
            var port = Number(el.querySelector('#dPort').value) || 0;

            if (!name) { App.toast('Nama perangkat wajib diisi.', 'error'); return false; }
            if (proto === 'zkteco-tcp' && !host) { App.toast('Alamat IP / host wajib diisi.', 'error'); return false; }
            if (proto === 'fingerspot-cloud' && !el.querySelector('#dSerial').value.trim()) { App.toast('Cloud ID / Serial Number wajib diisi untuk perangkat cloud.', 'error'); return false; }
            if (port < 0 || port > 65535) { App.toast('Port tidak valid.', 'error'); return false; }

            var serialVal = el.querySelector('#dSerial').value.trim();

            var payload = {
              name: name,
              protocol: proto,
              ip_address: host || null,
              port: port,
              location: el.querySelector('#dLocation').value.trim() || null,
              serial_number: serialVal || null,
              is_active: el.querySelector('#dActive').checked ? 1 : 0,
              auto_sync: el.querySelector('#dAuto').checked ? 1 : 0,
              sync_interval_min: Number(el.querySelector('#dInterval').value) || 5,
            };

            var request = isEdit ? api.put('/devices/' + device.id, payload) : api.post('/devices', payload);
            request
              .then(function () {
                App.toast(isEdit ? 'Perangkat diperbarui.' : 'Perangkat ditambahkan.', 'success');
                el.closeModal();
                loadAll();
              })
              .catch(function (err) {
                App.toast(err.message, 'error');
                return false;
              });
            return false;
          },
        },
      ],

      onMount: function (el) {
        function applyProtocolUI(proto) {
          var p = null;
          for (var i = 0; i < protoOptions.length; i += 1) {
            if (protoOptions[i].key === proto) p = protoOptions[i];
          }
          if (!p) p = { key: proto, label: proto, hint: '' };
          el.querySelector('#dProtoHint').textContent = p.hint || '';
          var portInput = el.querySelector('#dPort');
          if (portInput && defaultPorts[proto] !== undefined) portInput.value = String(defaultPorts[proto]);
          var isCloud = proto === 'fingerspot-cloud';
          var hostField = el.querySelector('#dHost') ? el.querySelector('#dHost').closest('.field') : null;
          var portField = el.querySelector('#dPort') ? el.querySelector('#dPort').closest('.field') : null;
          var autoField = el.querySelector('#dAuto') ? el.querySelector('#dAuto').closest('.field') : null;
          var intervalField = el.querySelector('#dInterval') ? el.querySelector('#dInterval').closest('.field') : null;
          var note = el.querySelector('#dProtoNote');
          if (hostField) hostField.style.display = isCloud ? 'none' : '';
          if (portField) portField.style.display = isCloud ? 'none' : '';
          if (autoField) autoField.style.display = isCloud ? 'none' : '';
          if (intervalField) intervalField.style.display = isCloud ? 'none' : '';
          if (note) {
            note.innerHTML = isCloud
              ? '<strong>Perangkat Fingerspot Cloud</strong>Record ini untuk manajemen/API Cloud (ambil data, set user, dsb). Sync log absensi otomatis tidak memakai tipe ini; gunakan perangkat lokal TCP/PUSH/FkWeb untuk tarik log.'
              : '<strong>Catatan mode PUSH</strong>Untuk mode PUSH HTTP, perangkat tidak perlu diisi IP mesin. Mesin akan mengirim log ke server. Isi IP mesin hanya bila ingin tetap bisa melakukan sinkronisasi manual / fallback TCP.';
            note.className = 'callout ' + (isCloud ? 'info mt' : 'warning mt');
          }
          if (isCloud) {
            var auto = el.querySelector('#dAuto'); if (auto) auto.checked = false;
            var loc = el.querySelector('#dLocation'); if (loc && !loc.value.trim()) loc.value = 'Fingerspot Cloud';
          }
        }

        var protoSelect = el.querySelector('#dProto');
        protoSelect.addEventListener('change', function () {
          var p = null;
          for (var i = 0; i < protoOptions.length; i += 1) {
            if (protoOptions[i].key === this.value) p = protoOptions[i];
          }
          el.querySelector('#dProtoHint').textContent = p ? (p.hint || '') : '';
          if (defaultPorts[this.value] !== undefined) el.querySelector('#dPort').value = defaultPorts[this.value];
          applyProtocolUI(this.value);
        });

        var modelSelect = el.querySelector('#dModel');
        if (modelSelect) modelSelect.addEventListener('change', function () {
          var m = null;
          for (var i = 0; i < models.length; i += 1) {
            if (models[i].id === this.value) m = models[i];
          }
          if (!m) { el.querySelector('#dModelHint').textContent = ''; return; }

          protoSelect.value = m.protocol;
          el.querySelector('#dPort').value = m.port;
          el.querySelector('#dProtoHint').textContent = (protocolMeta(m.protocol) || {}).description || '';
          el.querySelector('#dModelHint').textContent = m.notes || '';
          paintModelSetup(el, m);
          if (!el.querySelector('#dName').value.trim()) el.querySelector('#dName').value = m.brand + ' ' + m.model;
          if (typeof applyProtocolUI === 'function') applyProtocolUI(m.protocol);
        });
        if (modelSelect) {
          var initial = null;
          for (var mi = 0; mi < models.length; mi += 1) {
            if (models[mi].id === modelSelect.value) initial = models[mi];
          }
          if (initial) {
            el.querySelector('#dModelHint').textContent = initial.notes || '';
            paintModelSetup(el, initial);
          }
        }
        if (typeof applyProtocolUI === 'function') applyProtocolUI(protoSelect.value);
      },
    });
  }

  // ---------------------------------------------------------------- Aksi

  function doTest(device, btn) {
    if (!App.perm('devices:sync')) return;

    btn.disabled = true;
    var old = btn.textContent;
    btn.innerHTML = '<span class="spinner"></span>';

    api.post('/devices/' + device.id + '/test')
      .then(function (res) {
        if (res.ok === false) throw new Error(res.message || 'Koneksi gagal.');

        var info = res.info || res.data || {};
        var rows;
        if (device.protocol === 'fingerspot-cloud') {
          rows = [
            { label: 'Cloud ID', value: info.cloud_id || device.serial_number || '-' },
            { label: 'Protokol', value: protocolLabel(device.protocol) },
            { label: 'Nama Perangkat Cloud', value: info.device_name || info.cloud_device_name || '-' },
            { label: 'Webhook URL', value: info.webhook_url || '-' },
            { label: 'Dibuat', value: info.created_at || '-' },
            { label: 'Aktivitas Terakhir', value: info.last_activity || '-' },
            {
              label: 'Versi Firmware',
              value: info.firmwareVersion || info.firmware_version || 'Tidak disertakan Fingerspot Cloud',
            },
            {
              label: 'Jumlah User',
              value: info.users !== undefined && info.users !== null ? App.formatNumber(info.users) : 'Tidak disertakan API cloud; gunakan Cek User Cloud vs Lokal',
            },
            {
              label: 'Jumlah Sidik Jari',
              value: info.fingers !== undefined && info.fingers !== null ? App.formatNumber(info.fingers) : 'Tidak disertakan Fingerspot Cloud',
            },
            {
              label: 'Log Tersimpan',
              value: info.records !== undefined && info.records !== null ? App.formatNumber(info.records) : 'Tidak disertakan API cloud; gunakan Sync Log Cloud',
            },
          ];
        } else {
          rows = [
            { label: 'Alamat', value: (device.ip_address || '-') + ':' + device.port },
            { label: 'Protokol', value: protocolLabel(device.protocol) },
            { label: 'Versi Firmware', value: info.firmwareVersion || '-' },
            { label: 'Jumlah User', value: info.users !== undefined ? App.formatNumber(info.users) : '-' },
            { label: 'Jumlah Sidik Jari', value: info.fingers !== undefined ? App.formatNumber(info.fingers) : '-' },
            { label: 'Log Tersimpan', value: info.records !== undefined ? App.formatNumber(info.records) : '-' },
          ];
        }

        App.modal({
          title: 'Hasil Uji Koneksi: ' + device.name,
          bodyHtml:
            '<div class="callout success"><strong>Koneksi berhasil</strong>' +
            'Mesin merespons dalam ' + App.formatNumber(res.duration_ms || 0) + ' ms.</div>' +
            App.table([
              { key: 'label', label: 'Informasi' },
              { key: 'value', label: 'Nilai' },
            ], rows, { empty: 'Mesin tidak memberikan informasi tambahan.' }),
          actions: [{ label: 'Tutup' }],
        });
      })
      .catch(function (err) {
        var troubleshooting;
        if (device.protocol === 'fingerspot-cloud') {
          troubleshooting =
            '<ol class="small" style="padding-left:20px;line-height:1.9">' +
              '<li>Pastikan <strong>Fingerspot Cloud API</strong> aktif di Pengaturan.</li>' +
              '<li>Pastikan Bearer Token API benar dan belum kedaluwarsa.</li>' +
              '<li>Pastikan <strong>Cloud ID / Serial Number</strong> sesuai perangkat di portal Fingerspot.</li>' +
              '<li>Periksa Base URL API, biasanya <code>https://developer.fingerspot.io/api</code>.</li>' +
              '<li>Pastikan mesin pernah online / terdaftar di Fingerspot Cloud.</li>' +
            '</ol>';
        } else {
          troubleshooting =
            '<ol class="small" style="padding-left:20px;line-height:1.9">' +
              '<li>Pastikan komputer dan mesin berada di jaringan yang sama. Coba <code>ping ' + esc(device.ip_address || '') + '</code>.</li>' +
              '<li>Buka menu <strong>Comm / Network</strong> pada mesin, pastikan mode <strong>Ethernet</strong> dan IP benar.</li>' +
              '<li>Pastikan port yang diisi sesuai dengan port protokol pada mesin. ZKTeco umumnya 4370.</li>' +
              '<li>Matikan software vendor (mis. ZKTeco Software) yang mungkin sedang memegang koneksi mesin.</li>' +
              '<li>Periksa firewall Windows: izinkan Node.js untuk jaringan privat.</li>' +
              '<li>Jika mesin memakai password, isi password perangkat dengan benar.</li>' +
              '<li>Coba gunakan tool <code>npm run probe -- ' + esc(device.ip_address || '') + '</code> dari terminal.</li>' +
            '</ol>';
        }
        App.modal({
          title: 'Hasil Uji Koneksi: ' + device.name,
          bodyHtml:
            '<div class="callout danger"><strong>Koneksi gagal</strong>' + esc(err.message) + '</div>' +
            '<h4 style="margin:14px 0 8px">Langkah Troubleshooting</h4>' + troubleshooting,
          actions: [{ label: 'Tutup' }],
        });
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = old;
      });
  }

  /** Polling status sync sampai selesai, lalu refresh daftar. */
  function pollSyncDone(done) {
    stopSyncPoll();
    var tries = 0;
    syncPollTimer = setInterval(function () {
      if (!document.getElementById('devTable')) { stopSyncPoll(); return; }
      tries += 1;
      api.get('/devices/status')
        .then(function (res) {
          var running = res.data && res.data.running;
          if (!running || tries >= 40) {
            stopSyncPoll();
            loadAll();
            if (done) done();
          }
        })
        .catch(function () {
          if (tries >= 40) {
            stopSyncPoll();
            loadAll();
            if (done) done();
          }
        });
    }, 3000);
  }

  function doSync(device, btn) {
    if (!App.perm('devices:sync')) return;

    btn.disabled = true;
    var old = btn.textContent;
    btn.innerHTML = '<span class="spinner"></span> Sync';

    api.post('/devices/' + device.id + '/sync', { regenerate_days: 2 })
      .then(function (res) {
        App.toast(res.message || 'Sinkronisasi berjalan di background.', 'info');
        pollSyncDone(function () {
          btn.disabled = false;
          btn.textContent = old;
        });
      })
      .catch(function (err) {
        App.toast('Sinkronisasi gagal: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = old;
        loadAll();
      });
  }

  function doSyncAll() {
    if (!App.perm('devices:sync')) return;

    var localCount = (devices || []).filter(function (d) { return d.protocol !== 'fingerspot-cloud' && Number(d.is_active) === 1; }).length;
    App.confirm({
      title: 'Sinkronisasi semua mesin lokal',
      heading: 'Tarik log dari ' + localCount + ' perangkat lokal aktif?',
      message: 'Perangkat Fingerspot Cloud tidak ikut sinkron log otomatis. Tunggu proses hingga selesai.',
      confirmLabel: 'Mulai Sinkronisasi',
      onConfirm: function () {
        var btn = document.getElementById('devSyncAll');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Sync...'; }

        api.post('/devices/sync-all', { regenerate_days: 2 })
          .then(function (res) {
            App.toast(res.message || 'Sinkronisasi berjalan di background.', 'info');
            pollSyncDone(function () {
              if (btn) { btn.disabled = false; btn.textContent = 'Sinkron Semua Lokal'; }
            });
          })
          .catch(function (err) { App.toast(err.message, 'error'); })
          .then(function () {
            // tombol dibuka oleh pollSyncDone setelah sync selesai
          });
      },
    });
  }

  function doDelete(device) {
    App.confirm({
      title: 'Hapus perangkat',
      heading: 'Hapus ' + device.name + '?',
      message: 'Riwayat log yang sudah tersimpan di database tetap aman. Hanya konfigurasi perangkat yang dihapus.',
      danger: true,
      confirmLabel: 'Ya, Hapus',
      onConfirm: function () {
        api.del('/devices/' + device.id)
          .then(function (res) {
            App.toast(res.message || 'Perangkat dihapus.', 'success');
            loadAll();
          })
          .catch(function (err) { App.toast(err.message, 'error'); });
      },
    });
  }

  function doClearLogs(device) {
    App.confirm({
      title: 'Hapus log di mesin',
      heading: 'Hapus SEMUA log di ' + device.name + '?',
      message: 'Data di dalam mesin akan dih permanen. Log yang sudah tersinkron ke database tetap aman. Tindakan ini tidak bisa dibatalkan.',
      danger: true,
      confirmLabel: 'Hapus Log Mesin',
      onConfirm: function () {
        api.post('/devices/' + device.id + '/clear-logs', { confirm: 'HAPUS LOG MESIN' })
          .then(function (res) {
            App.toast(res.message || 'Log mesin dihapus.', 'success');
          })
          .catch(function (err) { App.toast(err.message, 'error'); });
      },
    });
  }

  // ---------------------------------------------------------------- Daftar user mesin

  function openUsers(device) {
    if (!App.perm('devices:sync')) return;

    App.modal({
      title: 'Daftar User Mesin: ' + device.name,
      size: 'wide',
      bodyHtml:
        '<div class="callout small">Untuk FkWeb lokal, pengiriman user ke mesin bersifat <strong>best effort</strong> (tergantung firmware). Enroll sidik jari tetap dilakukan di mesin. Untuk Fingerspot Cloud API, gunakan tombol Cloud (butuh token di Pengaturan &gt; Fingerspot Cloud).</div>' +
        '<div class="row" style="margin:10px 0;gap:8px;flex-wrap:wrap">' +
          '<button class="btn sm" id="btnPushEmployee">Kirim Karyawan ke Mesin (FkWeb)</button>' +
          '<button class="btn sm" id="btnCloudSetUser">Kirim User via Cloud API</button>' +
          '<button class="btn sm" id="btnCloudRegOnline">Reg Online via Cloud API</button>' +
          '<button class="btn sm" id="btnCloudSetTime">Set Zona Waktu (Cloud)</button>' +
          '<button class="btn sm danger" id="btnCloudRestart">Restart Mesin (Cloud)</button>' +
        '</div>' +
        '<div id="cloudFetchBox" class="callout" style="margin:10px 0;display:none">' +
          '<div style="font-weight:600;margin-bottom:6px">Ambil Data dari Fingerspot Cloud API</div>' +
          '<div class="small muted" style="margin-bottom:8px">Aktif saat Pengaturan &gt; Fingerspot Cloud diaktifkan. Cloud ID default diambil dari pengaturan (bisa diubah).</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:end">' +
            '<div class="field" style="min-width:220px;flex:1"><label>Cloud ID / Serial Number</label><input id="cloudFetchId" placeholder="Cloud ID / SN"></div>' +
            '<div class="field" style="min-width:140px;flex:1"><label>PIN (untuk get_userinfo)</label><input id="cloudFetchPin" placeholder="PIN user"></div>' +
          '</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">' +
            '<button class="btn sm" id="btnCloudGetDevice" type="button">Ambil Info Device</button>' +
            '<button class="btn sm" id="btnCloudGetAllPin" type="button">Ambil Semua PIN</button>' +
            '<button class="btn sm" id="btnCloudGetUserInfo" type="button">Ambil User Info (PIN)</button>' +
            '<button class="btn sm primary" id="btnCloudSaveDeviceLocal" type="button">Simpan ke Perangkat (DB)</button>' +
          '</div>' +
          '<div id="cloudFetchResult" class="small mt"></div>' +
        '</div>' +
        '<div id="usersBox">' + App.loading('Membaca daftar user dari mesin...') + '</div>',
      actions: [{ label: 'Tutup' }],
      onMount: function (el) {
        var target = el.querySelector('#usersBox');
        var state = { all: [], q: '', match: 'all', page: 1, perPage: 20, selected: {} };

        function getFiltered() {
          var q = String(state.q || '').toLowerCase().trim();
          return state.all.filter(function (u) {
            if (state.match === 'matched' && !u.matched) return false;
            if (state.match === 'unmatched' && u.matched) return false;
            if (!q) return true;
            var hay = [
              u.device_user_id,
              u.name_on_device,
              u.card_no,
              u.matched && u.employee ? u.employee.employee_code : '',
              u.matched && u.employee ? u.employee.name : ''
            ].join(' ').toLowerCase();
            return hay.indexOf(q) !== -1;
          });
        }

        function render() {
          target.innerHTML = App.loading('Membaca daftar user dari mesin...');
          api.get('/devices/' + device.id + '/users')
            .then(function (res) {
              var d = res.data || {};
              state.all = d.users || [];
              var keep = {};
              state.all.forEach(function (u) { if (state.selected[u.device_user_id]) keep[u.device_user_id] = true; });
              state.selected = keep;
              renderTable(d);
            })
            .catch(function (err) {
              target.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div>';
            });
        }

        function renderTable(meta) {
          var filtered = getFiltered();
          var totalPages = Math.max(1, Math.ceil(filtered.length / state.perPage));
          if (state.page > totalPages) state.page = totalPages;
          if (state.page < 1) state.page = 1;
          var start = (state.page - 1) * state.perPage;
          var pageRows = filtered.slice(start, start + state.perPage);
          var selectedCount = Object.keys(state.selected).length;
          var allPageChecked = pageRows.length > 0 && pageRows.every(function (u) { return !!state.selected[u.device_user_id]; });

          var summary =
            '<div class="callout' + ((meta && meta.unmatched > 0) ? ' warning' : ' success') + '">' +
              '<strong>' + App.formatNumber((meta && meta.total) || state.all.length) + ' user di mesin</strong> ' +
              'Tercocok: ' + App.formatNumber((meta && meta.matched) || 0) +
              ' | Belum tercocok: ' + App.formatNumber((meta && meta.unmatched) || 0) +
              ((meta && meta.unmatched > 0) ? '<br>PIN yang belum tercocok tidak akan dihitung sebagai absensi.' : '') +
            '</div>';

          var controls =
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0;align-items:end">' +
              '<div class="field" style="min-width:220px;flex:1"><label>Cari (PIN/Nama/Kode/Nama Karyawan)</label><input id="fuQ" value="' + esc(state.q) + '" placeholder="Ketik filter..."></div>' +
              '<div class="field" style="min-width:170px"><label>Status Cocok</label><select id="fuMatch">' +
                '<option value="all"' + (state.match==='all'?' selected':'') + '>Semua</option>' +
                '<option value="matched"' + (state.match==='matched'?' selected':'') + '>Tercocok</option>' +
                '<option value="unmatched"' + (state.match==='unmatched'?' selected':'') + '>Belum Tercocok</option>' +
              '</select></div>' +
              '<div class="field" style="width:120px"><label>Per halaman</label><select id="fuPer">' +
                [10,20,50,100].map(function(n){ return '<option value="'+n+'"' + (state.perPage===n?' selected':'') + '>'+n+'</option>'; }).join('') +
              '</select></div>' +
              '<div class="field" style="width:auto"><label>&nbsp;</label><button class="btn sm" id="fuReset" type="button">Reset</button></div>' +
            '</div>';

          var bulk =
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin:0 0 10px 0;align-items:center">' +
              '<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fuCheckPage"' + (allPageChecked ? ' checked' : '') + '> Pilih halaman ini</label>' +
              '<button class="btn sm" id="fuSelectFiltered" type="button">Pilih Semua Hasil Filter</button>' +
              '<button class="btn sm" id="fuClearSel" type="button">Bersihkan Pilihan</button>' +
              (device.protocol === 'fkweb-http' ? '<button class="btn sm danger" id="fuDeleteSel" type="button">Hapus Terpilih di Mesin (' + selectedCount + ')</button>' : '') +
              '<span class="small muted">Dipilih: ' + selectedCount + ' | Tampil: ' + filtered.length + ' dari ' + state.all.length + '</span>' +
              '<span style="margin-left:auto"></span>' +
              '<button class="btn sm" id="fuPrev" type="button"' + (state.page <= 1 ? ' disabled' : '') + '>Prev</button>' +
              '<span class="small muted">Hal ' + state.page + ' / ' + totalPages + '</span>' +
              '<button class="btn sm" id="fuNext" type="button"' + (state.page >= totalPages ? ' disabled' : '') + '>Next</button>' +
            '</div>';

          var rowsHtml = pageRows.map(function (r) {
            var checked = state.selected[r.device_user_id] ? ' checked' : '';
            return '' +
              '<tr>' +
                '<td><input type="checkbox" class="fu-check" data-pin="' + esc(r.device_user_id) + '"' + checked + '></td>' +
                '<td class="mono">' + esc(r.device_user_id || '-') + '</td>' +
                '<td>' + (r.name_on_device ? esc(r.name_on_device) : '<span class="muted">-</span>') + '</td>' +
                '<td class="mono">' + (r.card_no ? esc(r.card_no) : '<span class="muted">-</span>') + '</td>' +
                '<td>' + (r.matched ? '<span class="badge success">' + esc(r.employee.employee_code) + ' - ' + esc(r.employee.name) + '</span>' : '<span class="badge failed">Belum ada karyawan</span>') + '</td>' +
                '<td>' + (device.protocol === 'fkweb-http' ? '<button class="btn sm danger" data-del-pin="' + esc(r.device_user_id) + '">Hapus</button>' : '<span class="muted">-</span>') + '</td>' +
              '</tr>';
          }).join('');

          target.innerHTML =
            summary + controls + bulk +
            '<div class="table-wrap"><table class="table"><thead><tr>' +
              '<th style="width:40px">Pilih</th>' +
              '<th>PIN / User ID Mesin</th>' +
              '<th>Nama User (Mesin)</th>' +
              '<th>No. Kartu (Mesin)</th>' +
              '<th>Karyawan Tercocok</th>' +
              '<th>Aksi</th>' +
            '</tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="6" class="muted">Tidak ada data sesuai filter.</td></tr>') + '</tbody></table></div>' +
            '<div id="fuProgress" class="small mt"></div>';

          var q = target.querySelector('#fuQ');
          q.addEventListener('input', function () { state.q = q.value; state.page = 1; renderTable(meta); var nq = target.querySelector('#fuQ'); if (nq) { nq.focus(); nq.selectionStart = nq.selectionEnd = nq.value.length; } });
          target.querySelector('#fuMatch').addEventListener('change', function (e) { state.match = e.target.value; state.page = 1; renderTable(meta); });
          target.querySelector('#fuPer').addEventListener('change', function (e) { state.perPage = Number(e.target.value) || 20; state.page = 1; renderTable(meta); });
          target.querySelector('#fuReset').addEventListener('click', function () { state.q=''; state.match='all'; state.page=1; state.perPage=20; renderTable(meta); });
          target.querySelector('#fuPrev').addEventListener('click', function () { if (state.page > 1) { state.page--; renderTable(meta); } });
          target.querySelector('#fuNext').addEventListener('click', function () { if (state.page < totalPages) { state.page++; renderTable(meta); } });

          target.querySelector('#fuCheckPage').addEventListener('change', function (e) {
            var on = e.target.checked;
            pageRows.forEach(function (u) { if (on) state.selected[u.device_user_id] = true; else delete state.selected[u.device_user_id]; });
            renderTable(meta);
          });
          target.querySelector('#fuSelectFiltered').addEventListener('click', function () {
            filtered.forEach(function (u) { state.selected[u.device_user_id] = true; });
            renderTable(meta);
          });
          target.querySelector('#fuClearSel').addEventListener('click', function () { state.selected = {}; renderTable(meta); });

          Array.prototype.slice.call(target.querySelectorAll('.fu-check')).forEach(function (cb) {
            cb.addEventListener('change', function () {
              var pin = cb.getAttribute('data-pin');
              if (cb.checked) state.selected[pin] = true; else delete state.selected[pin];
              renderTable(meta);
            });
          });

          Array.prototype.slice.call(target.querySelectorAll('[data-del-pin]')).forEach(function (btn) {
            btn.addEventListener('click', function () {
              var pin = btn.getAttribute('data-del-pin');
              App.confirm({
                title: 'Hapus User Mesin',
                heading: 'Hapus PIN ' + pin + ' dari mesin?',
                message: 'User akan dihapus dari mesin (jika firmware mendukung). Data karyawan di aplikasi tidak dihapus.',
                danger: true,
                confirmLabel: 'Hapus User',
                onConfirm: function () {
                  api.post('/devices/' + device.id + '/delete-user', { pin: pin })
                    .then(function (r2) { App.toast(r2.message || 'User dihapus.', 'success'); render(); })
                    .catch(function (err) { App.toast(err.message, 'error'); });
                }
              });
            });
          });

          var delSel = target.querySelector('#fuDeleteSel');
          if (delSel) {
            delSel.addEventListener('click', async function () {
              var pins = Object.keys(state.selected);
              if (!pins.length) { App.toast('Pilih minimal 1 user.', 'error'); return; }
              App.confirm({
                title: 'Hapus User Terpilih',
                heading: 'Hapus ' + pins.length + ' user terpilih dari mesin?',
                message: 'Perintah hapus dikirim satu per satu ke mesin (FkWeb). Data karyawan di aplikasi tidak dihapus.',
                danger: true,
                confirmLabel: 'Hapus Terpilih',
                onConfirm: async function () {
                  var progress = target.querySelector('#fuProgress');
                  var ok = 0, fail = 0, errors = [];
                  for (var i = 0; i < pins.length; i++) {
                    var pin = pins[i];
                    if (progress) progress.innerHTML = '<span class="spinner"></span> Menghapus ' + (i + 1) + '/' + pins.length + ': PIN ' + esc(pin) + '...';
                    try {
                      await api.post('/devices/' + device.id + '/delete-user', { pin: pin });
                      ok++;
                      delete state.selected[pin];
                    } catch (err) {
                      fail++;
                      errors.push(pin + ': ' + (err && err.message ? err.message : 'gagal'));
                    }
                  }
                  if (progress) progress.textContent = '';
                  if (fail === 0) App.toast('Berhasil hapus ' + ok + ' user dari mesin.', 'success');
                  else {
                    App.toast('Selesai: ' + ok + ' berhasil, ' + fail + ' gagal.', ok ? 'warning' : 'error');
                    if (progress) progress.innerHTML = '<div class="callout danger"><strong>Sebagian gagal:</strong><br>' + esc(errors.slice(0,8).join(' | ')) + (errors.length > 8 ? ' ...' : '') + '</div>';
                  }
                  render();
                }
              });
            });
          }
        }

        el.querySelector('#btnPushEmployee').addEventListener('click', function () {
          openPushEmployeeToDevice(device, render);
        });
        el.querySelector('#btnCloudSetUser').addEventListener('click', function () {
          openCloudSetUser(device);
        });
        el.querySelector('#btnCloudRegOnline').addEventListener('click', function () {
          openCloudRegOnline(device);
        });
        el.querySelector('#btnCloudSetTime').addEventListener('click', function () {
          openCloudSetTime(device);
        });
        el.querySelector('#btnCloudRestart').addEventListener('click', function () {
          openCloudRestartDevice(device);
        });

        setupCloudFetch(el, device);
        render();
      },
    });
  }

  function openPushEmployeeToDevice(device, onDone) {
    App.modal({
      title: 'Kirim Karyawan ke Mesin (FkWeb)',
      size: 'wide',
      bodyHtml: '<div id="pushEmpBox">' + App.loading('Memuat karyawan...') + '</div>',
      actions: [
        { label: 'Batal' },
        { label: 'Kirim yang Dipilih', className: 'primary', onClick: function (el) { submitPushEmployee(device, el, onDone); return false; } }
      ],
      onMount: function (el) {
        var target = el.querySelector('#pushEmpBox');
        api.get('/employees', { per_page: 500, status: 'aktif' })
          .then(function (res) {
            var rows = (res && res.data) || [];
            if (!rows.length) {
              target.innerHTML = '<div class="empty-state"><div>Tidak ada karyawan aktif.</div></div>';
              return;
            }

            var body = rows.map(function (e) {
              var pin = e.device_user_id ? String(e.device_user_id) : '';
              var hasPin = !!pin;
              return '' +
                '<tr data-emp-id="' + e.id + '">' +
                  '<td><input type="checkbox" class="push-emp-check" data-id="' + e.id + '"' + (hasPin ? ' checked' : ' disabled') + '></td>' +
                  '<td class="mono">' + esc(e.employee_code || '-') + '</td>' +
                  '<td>' + esc(e.name || '-') + '</td>' +
                  '<td><input class="input sm push-pin" data-id="' + e.id + '" value="' + esc(pin) + '" placeholder="PIN mesin" style="width:110px"></td>' +
                  '<td><input class="input sm push-name" data-id="' + e.id + '" value="' + esc(e.name || '') + '" placeholder="Nama di mesin" style="min-width:180px"></td>' +
                  '<td>' + (hasPin ? '<span class="badge success">Siap</span>' : '<span class="badge failed">Belum ada PIN</span>') + '</td>' +
                '</tr>';
            }).join('');

            target.innerHTML =
              '<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
                '<button class="btn sm" id="pushCheckAll" type="button">Pilih Semua (punya PIN)</button>' +
                '<button class="btn sm" id="pushUncheckAll" type="button">Kosongkan</button>' +
                '<span class="small muted" id="pushCount"></span>' +
              '</div>' +
              '<div class="table-wrap"><table class="table">' +
                '<thead><tr>' +
                  '<th style="width:40px">Pilih</th>' +
                  '<th>Kode</th>' +
                  '<th>Nama Karyawan</th>' +
                  '<th>PIN / User ID Mesin</th>' +
                  '<th>Nama di Mesin</th>' +
                  '<th>Status</th>' +
                '</tr></thead>' +
                '<tbody>' + body + '</tbody>' +
              '</table></div>' +
              '<div class="callout small mt">Centang karyawan yang ingin dikirim. Hanya mengirim identitas user (PIN/nama); <strong>enroll sidik jari tetap di mesin</strong>. Fitur FkWeb ini bergantung dukungan firmware.</div>' +
              '<div id="pushProgress" class="small mt"></div>';

            function updateCount() {
              var checked = target.querySelectorAll('.push-emp-check:checked').length;
              var total = target.querySelectorAll('.push-emp-check').length;
              var info = target.querySelector('#pushCount');
              if (info) info.textContent = checked + ' dipilih dari ' + total + ' karyawan.';
            }

            function syncRowState(id) {
              var pinInput = target.querySelector('.push-pin[data-id="' + id + '"]');
              var cb = target.querySelector('.push-emp-check[data-id="' + id + '"]');
              var row = cb ? cb.closest('tr') : null;
              var hasPin = pinInput && pinInput.value.trim();
              if (cb) {
                cb.disabled = !hasPin;
                if (!hasPin) cb.checked = false;
              }
              if (row) {
                var badge = row.querySelector('.badge');
                if (badge) {
                  badge.className = 'badge ' + (hasPin ? 'success' : 'failed');
                  badge.textContent = hasPin ? 'Siap' : 'Belum ada PIN';
                }
              }
              updateCount();
            }

            Array.prototype.slice.call(target.querySelectorAll('.push-pin')).forEach(function (inp) {
              inp.addEventListener('input', function () { syncRowState(inp.getAttribute('data-id')); });
            });
            Array.prototype.slice.call(target.querySelectorAll('.push-emp-check')).forEach(function (cb) {
              cb.addEventListener('change', updateCount);
            });

            target.querySelector('#pushCheckAll').addEventListener('click', function () {
              Array.prototype.slice.call(target.querySelectorAll('.push-emp-check')).forEach(function (cb) {
                if (!cb.disabled) cb.checked = true;
              });
              updateCount();
            });
            target.querySelector('#pushUncheckAll').addEventListener('click', function () {
              Array.prototype.slice.call(target.querySelectorAll('.push-emp-check')).forEach(function (cb) { cb.checked = false; });
              updateCount();
            });

            updateCount();
          })
          .catch(function (err) { target.innerHTML = '<div class="empty-state"><div>' + esc(err.message) + '</div></div>'; });
      }
    });
  }

  async function submitPushEmployee(device, el, onDone) {
    var checks = Array.prototype.slice.call(el.querySelectorAll('.push-emp-check:checked'));
    if (!checks.length) { App.toast('Pilih minimal 1 karyawan yang punya PIN.', 'error'); return false; }

    var items = [];
    for (var i = 0; i < checks.length; i++) {
      var id = checks[i].getAttribute('data-id');
      var pin = (el.querySelector('.push-pin[data-id="' + id + '"]') || {}).value || '';
      var name = (el.querySelector('.push-name[data-id="' + id + '"]') || {}).value || '';
      pin = String(pin).trim();
      name = String(name).trim();
      if (!pin) { App.toast('Ada karyawan terpilih yang PIN-nya kosong.', 'error'); return false; }
      if (!name) { App.toast('Ada karyawan terpilih yang namanya kosong.', 'error'); return false; }
      items.push({ employee_id: Number(id), pin: pin, name: name });
    }

    var progress = el.querySelector('#pushProgress');
    var ok = 0;
    var fail = 0;
    var errors = [];

    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      if (progress) progress.innerHTML = '<span class="spinner"></span> Mengirim ' + (j + 1) + '/' + items.length + ': ' + esc(it.name) + ' (PIN ' + esc(it.pin) + ')...';
      try {
        await api.post('/devices/' + device.id + '/push-user', { employee_id: it.employee_id, pin: it.pin, name: it.name });
        ok++;
      } catch (err) {
        fail++;
        errors.push(it.pin + ' ' + it.name + ': ' + (err && err.message ? err.message : 'gagal'));
      }
    }

    if (progress) progress.textContent = '';
    if (fail === 0) {
      App.toast('Berhasil kirim ' + ok + ' user ke mesin.', 'success');
      App.closeModal();
      if (onDone) onDone();
    } else {
      App.toast('Selesai: ' + ok + ' berhasil, ' + fail + ' gagal.', fail && !ok ? 'error' : 'warning');
      if (progress) progress.innerHTML = '<div class="callout danger"><strong>Sebagian gagal:</strong><br>' + esc(errors.slice(0, 8).join(' | ')) + (errors.length > 8 ? ' ...' : '') + '</div>';
      if (ok > 0 && onDone) onDone();
    }
    return false;
  }

  function cloudEmployeeTableHtml(prefix, opts) {
    opts = opts || {};
    return '' +
      '<div class="form-grid" style="margin-bottom:10px">' +
        '<div class="field"><label>Cloud ID / Serial</label><input id="' + prefix + 'CloudId" value="' + esc(opts.cloudId || '') + '" placeholder="Cloud ID / SN"></div>' +
        (opts.showType ? '<div class="field"><label>Tipe Registrasi</label><select id="' + prefix + 'Type">' +
          '<option value="0">Fingerprint / Telunjuk (0)</option>' +
          '<option value="1">Fingerprint lain (1-9)</option>' +
          '<option value="12">Face (12)</option>' +
          '<option value="14">Card / RFID (14)</option>' +
          '<option value="13">Vein (13)</option>' +
        '</select></div>' : '') +
        (opts.showPrivilege ? '<div class="field"><label>Privilege Default</label><select id="' + prefix + 'Priv"><option value="1">User (1)</option><option value="2">Admin (2 / sesuai device)</option></select></div>' : '') +
      '</div>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
        '<button class="btn sm" id="' + prefix + 'CheckAll" type="button">Pilih Semua (punya PIN)</button>' +
        '<button class="btn sm" id="' + prefix + 'UncheckAll" type="button">Kosongkan</button>' +
        '<span class="small muted" id="' + prefix + 'Count"></span>' +
      '</div>' +
      '<div id="' + prefix + 'Table">' + App.loading('Memuat karyawan...') + '</div>' +
      '<div id="' + prefix + 'Progress" class="small mt"></div>';
  }

  function loadCloudEmployeeTable(el, prefix, opts) {
    opts = opts || {};
    var target = el.querySelector('#' + prefix + 'Table');
    api.get('/employees', { per_page: 500, status: 'aktif' })
      .then(function (res) {
        var rows = (res && res.data) || [];
        if (!rows.length) { target.innerHTML = '<div class="empty-state"><div>Tidak ada karyawan aktif.</div></div>'; return; }
        var body = rows.map(function (e) {
          var pin = e.device_user_id ? String(e.device_user_id) : '';
          var hasPin = !!pin;
          return '' +
            '<tr>' +
              '<td><input type="checkbox" class="' + prefix + '-check" data-id="' + e.id + '"' + (hasPin ? ' checked' : ' disabled') + '></td>' +
              '<td class="mono">' + esc(e.employee_code || '-') + '</td>' +
              '<td>' + esc(e.name || '-') + '</td>' +
              '<td><input class="input sm ' + prefix + '-pin" data-id="' + e.id + '" value="' + esc(pin) + '" style="width:110px"></td>' +
              '<td><input class="input sm ' + prefix + '-name" data-id="' + e.id + '" value="' + esc(e.name || '') + '" style="min-width:180px"></td>' +
              '<td>' + (hasPin ? '<span class="badge success">Siap</span>' : '<span class="badge failed">Belum ada PIN</span>') + '</td>' +
            '</tr>';
        }).join('');
        target.innerHTML =
          '<div class="table-wrap"><table class="table"><thead><tr>' +
            '<th style="width:40px">Pilih</th><th>Kode</th><th>Nama Karyawan</th><th>PIN / User ID</th><th>Nama di Mesin</th><th>Status</th>' +
          '</tr></thead><tbody>' + body + '</tbody></table></div>' +
          (opts.note ? '<div class="callout small mt">' + opts.note + '</div>' : '');

        function updateCount() {
          var checked = el.querySelectorAll('.' + prefix + '-check:checked').length;
          var total = el.querySelectorAll('.' + prefix + '-check').length;
          var info = el.querySelector('#' + prefix + 'Count');
          if (info) info.textContent = checked + ' dipilih dari ' + total + ' karyawan.';
        }
        function syncRowState(id) {
          var pinInput = el.querySelector('.' + prefix + '-pin[data-id="' + id + '"]');
          var cb = el.querySelector('.' + prefix + '-check[data-id="' + id + '"]');
          var row = cb ? cb.closest('tr') : null;
          var hasPin = pinInput && pinInput.value.trim();
          if (cb) { cb.disabled = !hasPin; if (!hasPin) cb.checked = false; }
          if (row) {
            var badge = row.querySelector('.badge');
            if (badge) { badge.className = 'badge ' + (hasPin ? 'success' : 'failed'); badge.textContent = hasPin ? 'Siap' : 'Belum ada PIN'; }
          }
          updateCount();
        }
        Array.prototype.slice.call(el.querySelectorAll('.' + prefix + '-pin')).forEach(function (inp) {
          inp.addEventListener('input', function () { syncRowState(inp.getAttribute('data-id')); });
        });
        Array.prototype.slice.call(el.querySelectorAll('.' + prefix + '-check')).forEach(function (cb) { cb.addEventListener('change', updateCount); });
        var ca = el.querySelector('#' + prefix + 'CheckAll');
        var ua = el.querySelector('#' + prefix + 'UncheckAll');
        if (ca) ca.addEventListener('click', function () { Array.prototype.slice.call(el.querySelectorAll('.' + prefix + '-check')).forEach(function (cb) { if (!cb.disabled) cb.checked = true; }); updateCount(); });
        if (ua) ua.addEventListener('click', function () { Array.prototype.slice.call(el.querySelectorAll('.' + prefix + '-check')).forEach(function (cb) { cb.checked = false; }); updateCount(); });
        updateCount();
      })
      .catch(function (err) { target.innerHTML = '<div class="empty-state"><div>' + esc(err.message) + '</div></div>'; });
  }

  function collectCloudItems(el, prefix, requireName) {
    var checks = Array.prototype.slice.call(el.querySelectorAll('.' + prefix + '-check:checked'));
    if (!checks.length) { App.toast('Pilih minimal 1 karyawan yang punya PIN.', 'error'); return null; }
    var items = [];
    for (var i = 0; i < checks.length; i++) {
      var id = checks[i].getAttribute('data-id');
      var pin = String((el.querySelector('.' + prefix + '-pin[data-id="' + id + '"]') || {}).value || '').trim();
      var name = String((el.querySelector('.' + prefix + '-name[data-id="' + id + '"]') || {}).value || '').trim();
      if (!pin) { App.toast('Ada karyawan terpilih yang PIN-nya kosong.', 'error'); return null; }
      if (requireName && !name) { App.toast('Ada karyawan terpilih yang namanya kosong.', 'error'); return null; }
      items.push({ employee_id: Number(id), pin: pin, name: name });
    }
    return items;
  }

  async function runCloudBatch(el, prefix, items, fn) {
    var progress = el.querySelector('#' + prefix + 'Progress');
    var ok = 0, fail = 0, errors = [];
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      if (progress) progress.innerHTML = '<span class="spinner"></span> Mengirim ' + (j + 1) + '/' + items.length + ': ' + esc(it.name || it.pin) + ' (PIN ' + esc(it.pin) + ')...';
      try {
        await fn(it, j, items.length);
        ok++;
      } catch (err) {
        fail++;
        errors.push(it.pin + ' ' + (it.name || '') + ': ' + (err && err.message ? err.message : 'gagal'));
      }
    }
    if (progress) progress.textContent = '';
    if (fail === 0) {
      App.toast('Berhasil kirim ' + ok + ' perintah.', 'success');
      App.closeModal();
    } else {
      App.toast('Selesai: ' + ok + ' berhasil, ' + fail + ' gagal.', fail && !ok ? 'error' : 'warning');
      if (progress) progress.innerHTML = '<div class="callout danger"><strong>Sebagian gagal:</strong><br>' + esc(errors.slice(0, 8).join(' | ')) + (errors.length > 8 ? ' ...' : '') + '</div>';
    }
  }

  function openCloudFetchModal(prefillCloudId) {
    if (prefillCloudId && typeof prefillCloudId !== 'string') prefillCloudId = '';
    App.modal({
      title: 'Ambil Data Fingerspot Cloud API',
      size: 'wide',
      bodyHtml:
        '<div class="callout small">Kelola perangkat Fingerspot Cloud (Developer API). Ambil data device/PIN, simpan Cloud ID ke database, dan kirim data karyawan ke cloud (set_userinfo / reg_online).</div>' +
        '<div id="cloudPageFetchBox" style="margin-top:10px">' +
          '<div class="form-grid">' +
            '<div class="field"><label>Cloud ID / Serial Number</label><input id="cloudPageFetchId" placeholder="Cloud ID / SN"></div>' +
            '<div class="field"><label>PIN (untuk get_userinfo)</label><input id="cloudPageFetchPin" placeholder="PIN user"></div>' +
            '<div class="field"><label>Tanggal Mulai (get_attlog)</label><input id="cloudPageStartDate" type="date"></div>' +
            '<div class="field"><label>Tanggal Akhir (get_attlog)</label><input id="cloudPageEndDate" type="date"></div>' +
          '</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">' +
            '<button class="btn sm" id="btnCloudPageGetDevice" type="button">Ambil Info Device</button>' +
            '<button class="btn sm" id="btnCloudPageGetAllPin" type="button">Ambil Semua PIN</button>' +
            '<button class="btn sm" id="btnCloudPageGetUserInfo" type="button">Ambil User Info (PIN)</button>' +
            '<button class="btn sm" id="btnCloudPageUsersStatus" type="button">Cek User Cloud vs Lokal</button>' +
            '<button class="btn sm" id="btnCloudPageGetAttlog" type="button">Ambil Attlog (Preview)</button>' +
            '<button class="btn sm primary" id="btnCloudPageSyncAttlog" type="button">Sync Log Cloud (Manual)</button>' +
          '</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">' +
            '<button class="btn sm primary" id="btnCloudSaveDevice" type="button">Simpan ke Perangkat (DB)</button>' +
            '<button class="btn sm" id="btnCloudOpenSetUser" type="button">Kirim Data Karyawan (set_userinfo)</button>' +
            '<button class="btn sm" id="btnCloudOpenRegOnline" type="button">Reg User Online (reg_online)</button>' +
            '<button class="btn sm" id="btnCloudOpenDeleteUser" type="button">Hapus User Cloud</button>' +
          '</div>' +
          '<div id="cloudPageFetchResult" class="small mt"></div>' +
        '</div>',
      actions: [{ label: 'Tutup' }],
      onMount: function (el) {
        var idInput = el.querySelector('#cloudPageFetchId');
        var pinInput = el.querySelector('#cloudPageFetchPin');
        var startInput = el.querySelector('#cloudPageStartDate');
        var endInput = el.querySelector('#cloudPageEndDate');
        var result = el.querySelector('#cloudPageFetchResult');
        var lastDeviceInfo = null;
        // default range: today
        try {
          var today = new Date();
          var y=today.getFullYear(), m=String(today.getMonth()+1).padStart(2,'0'), d=String(today.getDate()).padStart(2,'0');
          var iso = y+'-'+m+'-'+d;
          if (startInput && !startInput.value) startInput.value = iso;
          if (endInput && !endInput.value) endInput.value = iso;
        } catch (e) {}

        function showResult(title, res, isError) {
          if (!result) return;
          if (isError) {
            var msg = (res && res.message) ? res.message : String(res || 'Error');
            result.innerHTML = '<div class="callout danger"><strong>' + esc(title) + '</strong><br>' + esc(msg) + '</div>';
            return;
          }
          var data = (res && res.data !== undefined) ? res.data : res;
          var pretty = '';
          try { pretty = JSON.stringify(data, null, 2); } catch (e) { pretty = String(data); }
          result.innerHTML =
            '<div class="callout success"><strong>' + esc(title) + '</strong>' +
            (res && res.message ? '<div class="small" style="margin-top:4px">' + esc(res.message) + '</div>' : '') +
            '</div>' +
            '<pre class="small" style="white-space:pre-wrap;max-height:320px;overflow:auto;margin-top:8px;background:#f8fafc;padding:8px;border:1px solid #e5e7eb;border-radius:6px">' + esc(pretty) + '</pre>';
        }
        function cloudId() { return String((idInput && idInput.value) || '').trim(); }

        function pickDeviceName(info, fallbackId) {
          if (!info || typeof info !== 'object') return 'Fingerspot Cloud ' + fallbackId;
          var cands = [info.device_name, info.name, info.nama, info.sn_name, info.alias, info.deviceName];
          for (var i = 0; i < cands.length; i++) {
            var v = String(cands[i] || '').trim();
            if (v) return v;
          }
          return 'Fingerspot Cloud ' + fallbackId;
        }

        result.innerHTML = App.loading('Memuat konfigurasi Fingerspot Cloud...');
        api.get('/fingerspot-cloud/config').then(function (res) {
          var cfg = (res && res.data) || {};
          if (!cfg.enabled) {
            result.innerHTML = '<div class="callout warning"><strong>Fingerspot Cloud belum diaktifkan.</strong><br>Aktifkan dulu di menu Pengaturan &gt; Fingerspot Cloud, isi token dan Cloud ID/Serial Number, lalu simpan.</div>';
            return;
          }
          if (idInput && !idInput.value && prefillCloudId) idInput.value = prefillCloudId;
          if (idInput && !idInput.value && cfg.cloud_id) idInput.value = cfg.cloud_id;
          result.innerHTML = '<div class="callout">Fingerspot Cloud aktif. Cloud ID default: <code>' + esc(cfg.cloud_id || '-') + '</code>. Klik <strong>Simpan ke Perangkat (DB)</strong> untuk mendaftarkan Cloud ID ini ke daftar perangkat lokal.</div>';

          el.querySelector('#btnCloudPageGetDevice').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            result.innerHTML = App.loading('Mengambil info device...');
            api.post('/fingerspot-cloud/get-device', { cloud_id: id }).then(function (r) {
              lastDeviceInfo = (r && r.data) || null;
              showResult('Info Device (get_device)', r);
            }).catch(function (err) { showResult('Gagal ambil info device', err, true); });
          });
          el.querySelector('#btnCloudPageGetAllPin').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            result.innerHTML = App.loading('Mengambil semua PIN...');
            api.post('/fingerspot-cloud/get-all-pin', { cloud_id: id }).then(function (r) { showResult('Semua PIN (get_all_pin)', r); }).catch(function (err) { showResult('Gagal ambil semua PIN', err, true); });
          });
          el.querySelector('#btnCloudPageGetUserInfo').addEventListener('click', function () {
            var id = cloudId();
            var pin = String((pinInput && pinInput.value) || '').trim();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            if (!pin) { App.toast('Isi PIN untuk get_userinfo.', 'error'); return; }
            result.innerHTML = App.loading('Mengambil user info...');
            api.post('/fingerspot-cloud/get-userinfo', { cloud_id: id, pin: pin }).then(function (r) { showResult('User Info (get_userinfo) PIN ' + pin, r); }).catch(function (err) { showResult('Gagal ambil user info', err, true); });
          });

          el.querySelector('#btnCloudPageUsersStatus').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            result.innerHTML = App.loading('Mengecek user cloud vs karyawan lokal...');
            api.get('/fingerspot-cloud/users-status', { cloud_id: id }).then(function (r) {
              var d = (r && r.data) || {};
              var rows = d.pins || [];
              var html = '<div class="callout success"><strong>Status User Cloud vs Lokal</strong>' +
                '<div class="small" style="margin-top:4px">Cloud ID: <code>' + esc(d.cloud_id || id) + '</code> | PIN cloud: ' + esc(String(d.total_cloud_pins||0)) +
                ' | cocok lokal: ' + esc(String(d.matched_local||0)) + ' | belum terdaftar lokal: ' + esc(String(d.not_registered_local||0)) + '</div></div>';
              html += '<div class="small muted" style="margin:8px 0">Daftar PIN cloud (cek apakah PIN sudah terdaftar di master karyawan lokal):</div>';
              html += '<div class="table-wrap"><table class="table"><thead><tr><th>PIN Cloud</th><th>Status Lokal</th><th>Karyawan Lokal</th></tr></thead><tbody>';
              if (!rows.length) html += '<tr><td colspan="3" class="muted">Tidak ada PIN dari cloud / response kosong.</td></tr>';
              rows.slice(0, 500).forEach(function (row) {
                html += '<tr>' +
                  '<td class="mono">' + esc(row.pin) + '</td>' +
                  '<td>' + (row.registered_local ? '<span class="badge success">Sudah Terdaftar</span>' : '<span class="badge failed">Belum Terdaftar</span>') + '</td>' +
                  '<td>' + (row.employee ? esc(row.employee.employee_code + ' - ' + row.employee.name) : '<span class="muted">-</span>') + '</td>' +
                '</tr>';
              });
              html += '</tbody></table></div>';
              var miss = d.missing_in_cloud || [];
              html += '<div class="small muted" style="margin:10px 0 6px">Karyawan lokal aktif (punya PIN) yang belum ada di cloud: ' + esc(String(miss.length)) + '</div>';
              if (miss.length) {
                html += '<div class="table-wrap"><table class="table"><thead><tr><th>PIN Lokal</th><th>Karyawan</th></tr></thead><tbody>';
                miss.slice(0, 200).forEach(function (m) {
                  html += '<tr><td class="mono">' + esc(m.fingerprint_pin || '-') + '</td><td>' + esc((m.employee_code || '-') + ' - ' + (m.name || '-')) + '</td></tr>';
                });
                html += '</tbody></table></div>';
              }
              result.innerHTML = html;
            }).catch(function (err) { showResult('Gagal cek user cloud vs lokal', err, true); });
          });

          el.querySelector('#btnCloudPageGetAttlog').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            var start = startInput ? startInput.value : '';
            var end = endInput ? endInput.value : '';
            result.innerHTML = App.loading('Mengambil attlog cloud (preview)...');
            api.post('/fingerspot-cloud/get-attlog', { cloud_id: id, start_date: start || null, end_date: end || null }).then(function (r) {
              showResult('Preview Attlog (get_attlog)', r);
            }).catch(function (err) { showResult('Gagal ambil attlog cloud', err, true); });
          });

          el.querySelector('#btnCloudPageSyncAttlog').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            var start = startInput ? startInput.value : '';
            var end = endInput ? endInput.value : '';
            var okConfirm = window.confirm('Sync manual log cloud (get_attlog) untuk Cloud ID ' + id + '?\nRentang: ' + (start || '-') + ' s/d ' + (end || '-') + '\n\nLog akan disimpan ke attendance_logs (duplikat diabaikan).');
            if (!okConfirm) return;
            result.innerHTML = App.loading('Sync manual attlog cloud...');
            api.post('/fingerspot-cloud/sync-attlog', { cloud_id: id, start_date: start || null, end_date: end || null }).then(function (r) {
              showResult('Sync Attlog Cloud Selesai', r);
              App.toast((r && r.message) || 'Sync cloud selesai.', 'success');
              loadCloudHistory();
            }).catch(function (err) { showResult('Gagal sync attlog cloud', err, true); });
          });

          el.querySelector('#btnCloudOpenSetUser').addEventListener('click', function () {
            openCloudSetUser({ serial_number: cloudId() });
          });
          el.querySelector('#btnCloudOpenRegOnline').addEventListener('click', function () {
            openCloudRegOnline({ serial_number: cloudId() });
          });
          el.querySelector('#btnCloudOpenDeleteUser').addEventListener('click', function () {
            openCloudDeleteUser({ serial_number: cloudId() });
          });

          el.querySelector('#btnCloudSaveDevice').addEventListener('click', function () {
            var id = cloudId();
            if (!id) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
            var btn = el.querySelector('#btnCloudSaveDevice');
            btn.disabled = true;
            result.innerHTML = App.loading('Menyimpan perangkat cloud ke database...');

            var payload = {
              name: pickDeviceName(lastDeviceInfo, id),
              protocol: 'fingerspot-cloud',
              location: 'Fingerspot Cloud',
              serial_number: id,
              is_active: 1,
              auto_sync: 0,
              sync_interval_min: 5
            };

            // Coba ambil info device dulu bila belum ada, supaya nama perangkat lebih bagus.
            var prep = lastDeviceInfo ? Promise.resolve(lastDeviceInfo) : api.post('/fingerspot-cloud/get-device', { cloud_id: id }).then(function (r) {
              lastDeviceInfo = (r && r.data) || null;
              return lastDeviceInfo;
            }).catch(function () { return null; });

            prep.then(function (info) {
              payload.name = pickDeviceName(info || lastDeviceInfo, id);
              var existing = (devices || []).find(function (d) {
                return String(d.serial_number || '').trim().toLowerCase() === id.toLowerCase();
              });
              if (existing) {
                // Sudah ada: update agar idempotent (tidak error duplikat).
                var updatePayload = {
                  name: payload.name,
                  serial_number: id,
                  location: existing.location || payload.location,
                  is_active: 1
                };
                return api.put('/devices/' + existing.id, updatePayload).then(function (res) {
                  return { _updated: true, _id: existing.id, res: res };
                });
              }
              return api.post('/devices', payload).then(function (res) { return { _updated: false, res: res }; });
            }).then(function (out) {
              var wasUpdated = out && out._updated;
              App.toast((out && out.res && out.res.message) || (wasUpdated ? 'Perangkat cloud diperbarui.' : 'Perangkat cloud berhasil disimpan.'), 'success');
              showResult(wasUpdated ? 'Perangkat cloud diperbarui' : 'Perangkat cloud disimpan', {
                message: wasUpdated ? 'Perangkat lokal untuk Cloud ID ' + id + ' sudah ada dan berhasil diperbarui.' : 'Perangkat lokal berhasil dibuat dari Cloud ID ' + id + '.',
                data: { cloud_id: id, saved: true, updated: !!wasUpdated }
              });
              loadAll();
            }).catch(function (err) {
              // Fallback: bila nama bentrok, coba dengan suffix Cloud ID.
              var msg = String((err && err.message) || '');
              if (msg.toLowerCase().indexOf('nama') !== -1 && msg.toLowerCase().indexOf('sudah') !== -1) {
                var retryPayload = Object.assign({}, payload, { name: (payload.name || ('Fingerspot Cloud ' + id)) + ' (' + id.slice(-6) + ')' });
                return api.post('/devices', retryPayload).then(function (res) {
                  App.toast((res && res.message) || 'Perangkat cloud berhasil disimpan.', 'success');
                  showResult('Perangkat cloud disimpan', { message: 'Perangkat lokal berhasil dibuat dari Cloud ID ' + id + '.', data: { cloud_id: id, saved: true, renamed: true } });
                  loadAll();
                }).catch(function (err2) {
                  showResult('Gagal menyimpan perangkat cloud', err2, true);
                  App.toast(err2.message || 'Gagal menyimpan perangkat cloud.', 'error');
                });
              }
              showResult('Gagal menyimpan perangkat cloud', err, true);
              App.toast(err.message || 'Gagal menyimpan perangkat cloud.', 'error');
            }).finally(function () { btn.disabled = false; });
          });
        }).catch(function (err) {
          result.innerHTML = '<div class="callout danger">Gagal memuat config Fingerspot Cloud: ' + esc(err.message) + '</div>';
        });
      }
    });
  }

  function setupCloudFetch(el, device) {
    var box = el.querySelector('#cloudFetchBox');
    if (!box) return;
    var idInput = el.querySelector('#cloudFetchId');
    var pinInput = el.querySelector('#cloudFetchPin');
    var result = el.querySelector('#cloudFetchResult');
    if (idInput) idInput.value = device.serial_number || device.cloud_id || '';

    function showResult(title, res, isError) {
      if (!result) return;
      if (isError) {
        result.innerHTML = '<div class="callout danger"><strong>' + esc(title) + '</strong><br>' + esc(res && res.message ? res.message : String(res)) + '</div>';
        return;
      }
      var data = (res && res.data !== undefined) ? res.data : res;
      var pretty = '';
      try { pretty = JSON.stringify(data, null, 2); } catch (e) { pretty = String(data); }
      result.innerHTML =
        '<div class="callout success"><strong>' + esc(title) + '</strong>' +
        (res && res.message ? '<div class="small" style="margin-top:4px">' + esc(res.message) + '</div>' : '') +
        '</div>' +
        '<pre class="small" style="white-space:pre-wrap;max-height:280px;overflow:auto;margin-top:8px;background:#f8fafc;padding:8px;border:1px solid #e5e7eb;border-radius:6px">' + esc(pretty) + '</pre>';
    }

    function getCloudId() {
      return String((idInput && idInput.value) || '').trim();
    }

    api.get('/fingerspot-cloud/config')
      .then(function (res) {
        var cfg = (res && res.data) || {};
        if (!cfg.enabled) {
          box.style.display = 'none';
          return;
        }
        box.style.display = '';
        if (idInput && !idInput.value && cfg.cloud_id) idInput.value = cfg.cloud_id;

        var btnDevice = el.querySelector('#btnCloudGetDevice');
        var btnPins = el.querySelector('#btnCloudGetAllPin');
        var btnUser = el.querySelector('#btnCloudGetUserInfo');
        var btnSave = el.querySelector('#btnCloudSaveDeviceLocal');
        var lastDeviceInfo = null;

        function pickDeviceName(info, fallbackId) {
          if (!info || typeof info !== 'object') return 'Fingerspot Cloud ' + fallbackId;
          var cands = [info.device_name, info.name, info.nama, info.sn_name, info.alias, info.deviceName];
          for (var i = 0; i < cands.length; i++) { var v = String(cands[i] || '').trim(); if (v) return v; }
          return 'Fingerspot Cloud ' + fallbackId;
        }

        if (btnDevice) btnDevice.addEventListener('click', function () {
          var cloudId = getCloudId();
          if (!cloudId) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
          result.innerHTML = App.loading('Mengambil info device dari Fingerspot Cloud...');
          btnDevice.disabled = true;
          api.post('/fingerspot-cloud/get-device', { cloud_id: cloudId })
            .then(function (r) { lastDeviceInfo = (r && r.data) || null; showResult('Info Device (get_device)', r); })
            .catch(function (err) { showResult('Gagal ambil info device', err, true); })
            .finally(function () { btnDevice.disabled = false; });
        });

        if (btnPins) btnPins.addEventListener('click', function () {
          var cloudId = getCloudId();
          if (!cloudId) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
          result.innerHTML = App.loading('Mengambil semua PIN dari Fingerspot Cloud...');
          btnPins.disabled = true;
          api.post('/fingerspot-cloud/get-all-pin', { cloud_id: cloudId })
            .then(function (r) { showResult('Semua PIN (get_all_pin)', r); })
            .catch(function (err) { showResult('Gagal ambil semua PIN', err, true); })
            .finally(function () { btnPins.disabled = false; });
        });

        if (btnUser) btnUser.addEventListener('click', function () {
          var cloudId = getCloudId();
          var pin = String((pinInput && pinInput.value) || '').trim();
          if (!cloudId) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
          if (!pin) { App.toast('Isi PIN untuk get_userinfo.', 'error'); return; }
          result.innerHTML = App.loading('Mengambil user info dari Fingerspot Cloud...');
          btnUser.disabled = true;
          api.post('/fingerspot-cloud/get-userinfo', { cloud_id: cloudId, pin: pin })
            .then(function (r) { showResult('User Info (get_userinfo) PIN ' + pin, r); })
            .catch(function (err) { showResult('Gagal ambil user info', err, true); })
            .finally(function () { btnUser.disabled = false; });
        });

        if (btnSave) btnSave.addEventListener('click', function () {
          var cloudId = getCloudId();
          if (!cloudId) { App.toast('Cloud ID / Serial Number wajib diisi.', 'error'); return; }
          btnSave.disabled = true;
          result.innerHTML = App.loading('Menyimpan perangkat cloud ke database...');
          var prep = lastDeviceInfo ? Promise.resolve(lastDeviceInfo) : api.post('/fingerspot-cloud/get-device', { cloud_id: cloudId }).then(function (r) {
            lastDeviceInfo = (r && r.data) || null; return lastDeviceInfo;
          }).catch(function () { return null; });
          prep.then(function (info) {
            var name = pickDeviceName(info || lastDeviceInfo, cloudId);
            var existing = (devices || []).find(function (d) { return String(d.serial_number || '').trim().toLowerCase() === cloudId.toLowerCase(); });
            var payload = {
              name: name,
              protocol: 'fingerspot-cloud',
              location: 'Fingerspot Cloud',
              serial_number: cloudId,
              is_active: 1,
              auto_sync: 0,
              sync_interval_min: 5
            };
            if (existing) {
              return api.put('/devices/' + existing.id, { name: name, serial_number: cloudId, is_active: 1, location: existing.location || payload.location })
                .then(function (res) { return { _updated: true, res: res }; });
            }
            return api.post('/devices', payload).then(function (res) { return { _updated: false, res: res }; });
          }).then(function (out) {
            var wasUpdated = out && out._updated;
            App.toast((out && out.res && out.res.message) || (wasUpdated ? 'Perangkat cloud diperbarui.' : 'Perangkat cloud berhasil disimpan.'), 'success');
            showResult(wasUpdated ? 'Perangkat cloud diperbarui' : 'Perangkat cloud disimpan', {
              message: wasUpdated ? 'Perangkat lokal untuk Cloud ID ' + cloudId + ' sudah ada dan berhasil diperbarui.' : 'Perangkat lokal berhasil dibuat dari Cloud ID ' + cloudId + '.',
              data: { cloud_id: cloudId, saved: true, updated: !!wasUpdated }
            });
            loadAll();
          }).catch(function (err) {
            var msg = String((err && err.message) || '');
            if (msg.toLowerCase().indexOf('nama') !== -1 && msg.toLowerCase().indexOf('sudah') !== -1) {
              return api.post('/devices', {
                name: pickDeviceName(lastDeviceInfo, cloudId) + ' (' + cloudId.slice(-6) + ')',
                protocol: 'fingerspot-cloud',
                location: 'Fingerspot Cloud',
                serial_number: cloudId,
                is_active: 1,
                auto_sync: 0,
                sync_interval_min: 5
              }).then(function (res) {
                App.toast((res && res.message) || 'Perangkat cloud berhasil disimpan.', 'success');
                showResult('Perangkat cloud disimpan', { message: 'Perangkat lokal berhasil dibuat dari Cloud ID ' + cloudId + ' (nama disesuaikan karena duplikat).', data: { cloud_id: cloudId, saved: true, renamed: true } });
                loadAll();
              });
            }
            showResult('Gagal menyimpan perangkat cloud', err, true);
            App.toast(err.message || 'Gagal menyimpan perangkat cloud.', 'error');
          }).finally(function () { btnSave.disabled = false; });
        });
      })
      .catch(function () {
        // Jika config tidak bisa dibaca, sembunyikan saja fitur cloud fetch.
        box.style.display = 'none';
      });
  }

  function openCloudSetUser(device) {
    App.modal({
      title: 'Kirim User via Fingerspot Cloud API',
      size: 'wide',
      bodyHtml: cloudEmployeeTableHtml('csu', { cloudId: device.serial_number || '', showPrivilege: true }),
      actions: [
        { label: 'Batal' },
        { label: 'Kirim yang Dipilih', className: 'primary', onClick: function (el) { submitCloudSetUser(el); return false; } }
      ],
      onMount: function (el) {
        loadCloudEmployeeTable(el, 'csu', {
          note: 'Menggunakan Fingerspot Cloud API <code>set_userinfo</code> (async). Hasil akhir masuk ke webhook <code>/api/fingerspot-cloud/webhook</code>. Token API diisi di Pengaturan.'
        });
      }
    });
  }

  async function submitCloudSetUser(el) {
    var cloudId = String((el.querySelector('#csuCloudId') || {}).value || '').trim();
    if (!cloudId) { App.toast('Cloud ID / Serial wajib diisi.', 'error'); return false; }
    var privilege = String((el.querySelector('#csuPriv') || {}).value || '1');
    var items = collectCloudItems(el, 'csu', true);
    if (!items) return false;
    await runCloudBatch(el, 'csu', items, function (it) {
      return api.post('/fingerspot-cloud/set-user', { cloud_id: cloudId, pin: it.pin, name: it.name, privilege: privilege });
    });
    return false;
  }

  function openCloudRegOnline(device) {
    App.modal({
      title: 'Registrasi Biometrik Online (Cloud API)',
      size: 'wide',
      bodyHtml: cloudEmployeeTableHtml('cro', { cloudId: (device && device.serial_number) || '', showType: true }),
      actions: [
        { label: 'Batal' },
        { label: 'Kirim yang Dipilih', className: 'primary', onClick: function (el) { submitCloudRegOnline(el); return false; } }
      ],
      onMount: function (el) {
        loadCloudEmployeeTable(el, 'cro', {
          note: 'Mengirim perintah <code>reg_online</code> per karyawan (async). Mesin harus online ke Fingerspot Cloud dan mendukung tipe biometrik yang dipilih. Hasil via webhook.'
        });
      }
    });
  }

  function openCloudDeleteUser(device) {
    App.modal({
      title: 'Hapus User di Fingerspot Cloud',
      size: 'wide',
      bodyHtml:
        '<div class="callout small">Hapus user di mesin cloud berdasarkan PIN. Bisa pilih dari daftar karyawan (PIN bisa diedit) atau isi PIN manual.</div>' +
        cloudEmployeeTableHtml('cdu', { cloudId: (device && device.serial_number) || '' }) +
        '<div class="divider"></div>' +
        '<div class="form-grid"><div class="field"><label>PIN Manual (opsional, satu PIN)</label><input id="cduManualPin" placeholder="Isi jika ingin hapus 1 PIN manual"></div></div>',
      actions: [
        { label: 'Batal' },
        { label: 'Hapus User Terpilih', className: 'danger', onClick: function (el) { submitCloudDeleteUsers(el); return false; } }
      ],
      onMount: function (el) {
        loadCloudEmployeeTable(el, 'cdu', {
          note: 'Pilih karyawan yang PIN-nya ingin dihapus dari cloud. PIN bisa diedit dulu sebelum dikirim.'
        });
      }
    });
  }

  async function submitCloudDeleteUsers(el) {
    var cloudId = String((el.querySelector('#cduCloudId') || {}).value || '').trim();
    if (!cloudId) { App.toast('Cloud ID / Serial wajib diisi.', 'error'); return false; }
    var manual = String((el.querySelector('#cduManualPin') || {}).value || '').trim();
    var items = [];
    if (manual) {
      items = [{ pin: manual, name: manual }];
    } else {
      items = collectCloudItems(el, 'cdu', false) || [];
      if (!items.length) return false;
    }
    var okConfirm = window.confirm('Kirim perintah hapus ' + items.length + ' user ke Fingerspot Cloud?');
    if (!okConfirm) return false;
    await runCloudBatch(el, 'cdu', items, function (it) {
      return api.post('/fingerspot-cloud/delete-user', { cloud_id: cloudId, pin: it.pin });
    });
    return false;
  }

  async function submitCloudRegOnline(el) {
    var cloudId = String((el.querySelector('#croCloudId') || {}).value || '').trim();
    if (!cloudId) { App.toast('Cloud ID / Serial wajib diisi.', 'error'); return false; }
    var type = String((el.querySelector('#croType') || {}).value || '0');
    var items = collectCloudItems(el, 'cro', false);
    if (!items) return false;
    await runCloudBatch(el, 'cro', items, function (it) {
      return api.post('/fingerspot-cloud/register-online', { cloud_id: cloudId, pin: it.pin, type: type });
    });
    return false;
  }

  function openCloudSetTime(device) {
    var tzGuess = '';
    try { tzGuess = String(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch (e) { tzGuess = ''; }
    var tzValue = tzGuess || 'Asia/Jakarta';
    App.modal({
      title: 'Set Zona Waktu Mesin (Fingerspot Cloud)',
      bodyHtml:
        '<div class="form-grid">' +
          '<div class="field"><label>Cloud ID / Serial</label><input id="cstCloudId" value="' + esc(device.serial_number || '') + '"></div>' +
          '<div class="field full"><label>Zona Waktu IANA</label>' +
            '<input id="cstTimezone" list="cstTimezoneList" value="' + esc(tzValue) + '" placeholder="Asia/Jakarta">' +
            '<datalist id="cstTimezoneList">' +
              '<option value="Asia/Jakarta"></option>' +
              '<option value="Asia/Makassar"></option>' +
              '<option value="Asia/Jayapura"></option>' +
              '<option value="UTC"></option>' +
              '<option value="Asia/Singapore"></option>' +
            '</datalist>' +
          '</div>' +
        '</div>' +
        '<div class="callout small mt">Mengirim perintah <code>set_time</code> via Fingerspot Cloud API (async). Field <code>timezone</code> memakai nama zona waktu IANA, contoh <code>Asia/Jakarta</code>. Hasil akhir masuk ke webhook.' +
        '<br>Timezone browser terdeteksi: <code>' + esc(tzValue) + '</code>. Untuk Mesin Absensi Lain, perintah ini dapat memicu restart.' +
        '</div>',
      actions: [
        { label: 'Batal' },
        { label: 'Kirim', className: 'primary', onClick: function (el) { return submitCloudSetTime(el); } }
      ]
    });
  }

  async function submitCloudSetTime(el) {
    var cloud_id = String((el.querySelector('#cstCloudId') || {}).value || '').trim();
    if (!cloud_id) { App.toast('Cloud ID / Serial wajib diisi.', 'error'); return false; }
    var timezone = String((el.querySelector('#cstTimezone') || {}).value || '').trim();
    if (!timezone) { App.toast('Zona waktu wajib diisi. Contoh: Asia/Jakarta.', 'error'); return false; }
    var payload = { cloud_id: cloud_id, timezone: timezone };
    try {
      var res = await api.post('/fingerspot-cloud/set-time', payload);
      App.toast(res.message || 'Perintah set_time dikirim.', 'success');
      App.closeModal();
    } catch (err) {
      App.toast(err.message, 'error');
    }
    return false;
  }

  function openCloudRestartDevice(device) {
    App.modal({
      title: 'Restart Mesin (Fingerspot Cloud)',
      bodyHtml:
        '<div class="form-grid">' +
          '<div class="field full"><label>Cloud ID / Serial</label><input id="crdCloudId" value="' + esc(device.serial_number || '') + '"></div>' +
        '</div>' +
        '<div class="callout danger small mt">Perintah <code>restart_device</code> akan me-restart mesin (async via Cloud API). Gunakan saat mesin tidak sedang dipakai absensi.</div>',
      actions: [
        { label: 'Batal' },
        { label: 'Restart Mesin', className: 'danger', onClick: function (el) { return submitCloudRestartDevice(el); } }
      ]
    });
  }

  async function submitCloudRestartDevice(el) {
    var cloud_id = String((el.querySelector('#crdCloudId') || {}).value || '').trim();
    if (!cloud_id) { App.toast('Cloud ID / Serial wajib diisi.', 'error'); return false; }
    try {
      var res = await api.post('/fingerspot-cloud/restart-device', { cloud_id: cloud_id });
      App.toast(res.message || 'Perintah restart dikirim.', 'success');
      App.closeModal();
    } catch (err) {
      App.toast(err.message, 'error');
    }
    return false;
  }

  function openHistory(device) {
    App.modal({
      title: 'Riwayat Sinkronisasi: ' + device.name,
      size: 'wide',
      bodyHtml: '<div id="histBox">' + App.loading('Memuat...') + '</div>',
      actions: [{ label: 'Tutup' }],
      onMount: function (el) {
        var target = el.querySelector('#histBox');
        api.get('/devices/history', { device_id: device.id, limit: 50 })
          .then(function (res) {
            var rows = res.data || [];
            target.innerHTML = App.table([
              { key: 'started_at', label: 'Waktu', render: function (r) { return '<span class="small nowrap">' + esc(App.fmtDateTime(r.started_at)) + '</span>'; } },
              { key: 'status', label: 'Status', render: function (r) {
                var s = r.status || 'running';
                return '<span class="badge ' + (s === 'success' ? 'success' : (s === 'running' ? 'running' : 'failed')) + '">' + esc(s) + '</span>';
              } },
              { key: 'fetched', label: 'Log Dibaca', align: 'right', render: function (r) { return App.formatNumber(r.fetched != null ? r.fetched : r.record_count); } },
              { key: 'inserted', label: 'Baru', align: 'right', render: function (r) { return App.formatNumber(r.inserted != null ? r.inserted : r.inserted_count); } },
              { key: 'duplicated', label: 'Duplikat', align: 'right', render: function (r) { return App.formatNumber(r.duplicated != null ? r.duplicated : r.duplicated_count); } },
              { key: 'unmatched', label: 'PIN Tak Cocok', align: 'right', render: function (r) { return App.formatNumber(r.unmatched != null ? r.unmatched : r.unmatched_count); } },
              { key: 'message', label: 'Pesan', render: function (r) { return '<span class="small muted">' + esc(r.message || '-') + '</span>'; } },
            ], rows, { empty: 'Belum ada riwayat sinkronisasi untuk perangkat ini.' });
          })
          .catch(function (err) {
            target.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div>';
          });
      },
    });
  }

  // ---------------------------------------------------------------- Pindai jaringan

  function openScan() {
    App.modal({
      title: 'Pindai Jaringan',
      size: 'wide',
      bodyHtml:
        '<div class="callout">Pindai seluruh alamat di satu subnet untuk menemukan mesin fingerprint. ' +
        'Pastikan komputer dan mesin berada di jaringan yang sama.</div>' +
        '<div class="form-grid">' +
          '<div class="field">' +
            '<label>Subnet <span class="req">*</span></label>' +
            '<input type="text" id="scanSubnet" value="' + esc(guessSubnet()) + '" placeholder="192.168.1">' +
            '<span class="help">Tanpa octet terakhir, contoh 192.168.1</span>' +
          '</div>' +
          '<div class="field">' +
            '<label>Timeout per port (ms)</label>' +
            '<input type="number" id="scanTimeout" value="600" min="100" max="3000">' +
          '</div>' +
        '</div>' +
        '<div id="scanResult" class="mt"></div>',
      actions: [{ label: 'Tutup' }, { label: 'Mulai Pindai', className: 'primary', onClick: function (el) { runScan(el); return false; } }],
      onMount: function (el) {
        el.querySelector('#scanResult').innerHTML =
          '<div class="callout small">Pindai memeriksa 254 alamat x 6 port. Processo bisa memakan waktu 1-3 menit ' +
          'tergantung jumlah koneksi. Jangan tutup halaman ini.</div>';
      },
    });
  }

  function guessSubnet() {
    // Ambil IP lokal dari halaman (disediakan server lewat window.__LOCAL_IP bila ada).
    if (window.__LOCAL_IP) {
      var parts = String(window.__LOCAL_IP).split('.');
      if (parts.length === 4) return parts.slice(0, 3).join('.');
    }
    return '192.168.1';
  }

  function runScan(el) {
    var subnet = el.querySelector('#scanSubnet').value.trim();
    var timeout = Number(el.querySelector('#scanTimeout').value) || 600;
    var result = el.querySelector('#scanResult');

    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(subnet)) {
      App.toast('Subnet harus format "192.168.1".', 'error');
      return;
    }

    result.innerHTML = '<div class="loading-row"><span class="spinner"></span> Memindai ' + esc(subnet) + '.0/24 ...</div>';

    api.post('/devices/scan', { subnet: subnet, timeout: timeout })
      .then(function (res) {
        var d = res.data || {};
        var found = d.open_ports || [];
        var identified = d.identified_devices || [];
        var zkOk = identified.filter(function (x) { return x.ok; });

        result.innerHTML =
          '<div class="callout ' + (found.length > 0 ? 'success' : 'warning') + '">' +
            '<strong>' + esc(d.scanned || '') + ' selesai</strong>' + esc(d.hint || '') +
          '</div>' +
          (found.length > 0
            ? App.table([
                { key: 'ip', label: 'IP', mono: true },
                { key: 'port', label: 'Port', mono: true },
                { key: 'note', label: 'Keterangan', render: function (r) {
                  if (r.port === 4370) return '<span class="badge success">ZKTeco TCP - kandidat mesin</span>';
                  if (r.port === 4371) return '<span class="badge info">Port PUSH / ADMS</span>';
                  if (r.port === 80 || r.port === 8080) return '<span class="badge info">Antarmuka web</span>';
                  return '<span class="faint">layanan lain</span>';
                } },
                { key: 'aksi', label: '', render: function (r) {
                  return App.can('devices:write')
                    ? '<button class="btn sm primary" data-add-device="' + escAttr(r.ip) + '" data-port="' + r.port + '">Tambah Perangkat</button>'
                    : '';
                } },
              ], found, { empty: 'Tidak ada port terbuka.' })
            : '') +
          (identified.length > 0
            ? '<h4 style="margin:14px 0 8px">Hasil Identifikasi Protokol</h4>' +
              App.table([
                { key: 'ip', label: 'IP', mono: true },
                { key: 'ok', label: 'Status', render: function (r) {
                  return r.ok
                    ? '<span class="badge success">Mesin ZKTeco</span>'
                    : '<span class="badge failed">Tidak merespons</span>';
                } },
                { key: 'firmware', label: 'Firmware', render: function (r) { return esc(r.firmware || '-'); } },
                { key: 'error', label: 'Error', render: function (r) { return r.error ? '<span class="small muted">' + esc(r.error) + '</span>' : '<span class="faint">-</span>'; } },
              ], identified)
            : '');

        result.querySelectorAll('button[data-add-device]').forEach(function (b) {
          b.addEventListener('click', function () {
            var ip = b.getAttribute('data-add-device');
            var port = Number(b.getAttribute('data-port'));
            var dlg = el.closest('.modal-backdrop');
            if (dlg) dlg.querySelector('[data-close]').click();
            openPrefilledForm(ip, port);
          });
        });
      })
      .catch(function (err) {
        result.innerHTML = '<div class="callout danger"><strong>Pindai gagal</strong>' + esc(err.message) + '</div>';
      });
  }

  function openPrefilledForm(ip, port) {
    if (!App.perm('devices:write')) {
      App.toast('Anda tidak punya hak akses menambah perangkat.', 'error');
      return;
    }
    openForm({ ip_address: ip, port: port, protocol: 'zkteco-tcp', name: 'Fingerprint ' + ip, location: '', is_active: 1, auto_sync: 1, sync_interval_min: 5 });
    App.toast('Lengkapi nama perangkat lalu simpan.', 'info');
  }
})();
