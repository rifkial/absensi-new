/* =============================================================================
 * Halaman PENGATURAN
 * ========================================================================== */

(function () {
  'use strict';

  var App = window.App;
  var api = App.api;
  var esc = App.esc;

  window.Pages = window.Pages || {};
  var tab = 'general';

  window.Pages.settings = function (root) {
    root.innerHTML =
      '<div class="card">' +
        '<div class="card-header">' +
          '<div class="btn-group">' +
            '<button class="btn ' + (tab === 'general' ? 'primary' : '') + '" data-tab="general">Pengaturan Umum</button>' +
            '<button class="btn ' + (tab === 'attendance' ? 'primary' : '') + '" data-tab="attendance">Jadwal Global</button>' +
            '<button class="btn ' + (tab === 'holiday' ? 'primary' : '') + '" data-tab="holiday">Hari Libur</button>' +
            '<button class="btn ' + (tab === 'device' ? 'primary' : '') + '" data-tab="device">Perangkat &amp; Sinkron</button>' +
            '<button class="btn ' + (tab === 'notify' ? 'primary' : '') + '" data-tab="notify">Notifikasi</button>' +
            '<button class="btn ' + (tab === 'cloud' ? 'primary' : '') + '" data-tab="cloud">Fingerspot Cloud</button>' +
            '<button class="btn ' + (tab === 'gsheets' ? 'primary' : '') + '" data-tab="gsheets">Google Sheet</button>' +
            '<button class="btn ' + (tab === 'cron' ? 'primary' : '') + '" data-tab="cron">Cronjob</button>' +
            '<button class="btn ' + (tab === 'system' ? 'primary' : '') + '" data-tab="system">Status Sistem</button>' +
            '<button class="btn ' + (tab === 'backup' ? 'primary' : '') + '" data-tab="backup">Backup</button>' +
          '</div>' +
          '<div class="btn-group">' +
            '<button class="btn" id="setReload">&#8635; Muat Ulang</button>' +
            (App.can('settings:write') ? '<button class="btn primary" id="setSave">Simpan Perubahan</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="setBody"></div>';

    root.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.getAttribute('data-tab');
        window.Pages.settings(root);
      });
    });

    var reload = document.getElementById('setReload');
    if (reload) reload.addEventListener('click', load);

    load();
  };

  var cached = {};

  function load() {
    var box = document.getElementById('setBody');
    box.innerHTML = App.loading('Memuat pengaturan...');

    api.get('/settings')
      .then(function (res) {
        cached = res.data || {};
        if (tab === 'general') paintGeneral(cached, box);
        else if (tab === 'attendance') paintAttendance(cached, box);
        else if (tab === 'holiday') paintHoliday(cached, box);
        else if (tab === 'device') paintDevice(cached, box);
        else if (tab === 'notify') paintNotify(cached, box);
        else if (tab === 'cloud') paintCloud(cached, box);
        else if (tab === 'gsheets') paintGoogleSheets(cached, box);
        else if (tab === 'cron') paintCron(cached, box);
        else if (tab === 'backup') paintBackup(box);
        else paintSystem(box, cached);
      })
      .catch(function (err) {
        box.innerHTML = '<div class="card"><div class="empty-state"><div class="big">&#9888;</div><div>' + esc(err.message) + '</div></div></div>';
      });
  }

  function field(label, id, value, type, placeholder, min, max, help) {
    var v = value === null || value === undefined ? '' : String(value);
    var attrs = '';
    if (placeholder) attrs += ' placeholder="' + esc(placeholder) + '"';
    if (min !== undefined && min !== '') attrs += ' min="' + min + '"';
    if (max !== undefined && max !== '') attrs += ' max="' + max + '"';
    var helpHtml = help ? '<span class="help">' + help + '</span>' : '';
    return '<div class="field"><label>' + esc(label) + '</label><input type="' + type + '" id="' + id + '" value="' + esc(v) + '"' + attrs + '>' + helpHtml + '</div>';
  }

  function toBool(v, def) {
    if (v === undefined || v === null || v === '') return Boolean(def);
    if (v === true || v === 1) return true;
    if (!v) return false;
    return ['1', 'true', 'yes', 'on', 'ya'].indexOf(String(v).toLowerCase()) >= 0;
  }

  var DAY_NAMES = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

  /**
   * Pemilih hari kerja (1..7 = Senin..Minggu, sama seperti shifts.work_days).
   * Nilai disimpan sebagai input tersembunyi "1,2,3,4,5" agar cocok dengan
   * kolom work_days di tabel shifts.
   */
  function workDaysField(value) {
    var selected = String(value || '1,2,3,4,5')
      .split(',')
      .map(function (v) { return Number(v.trim()); })
      .filter(function (v) { return v >= 1 && v <= 7; });
    if (selected.length === 0) selected = [1, 2, 3, 4, 5];

    var boxes = DAY_NAMES.map(function (name, i) {
      var day = i + 1;
      var on = selected.indexOf(day) >= 0;
      return '<div class="field checkbox full" style="grid-column:auto">' +
        '<input type="checkbox" class="wdDay" value="' + day + '" id="wd' + day + '"' + (on ? ' checked' : '') + '>' +
        '<label for="wd' + day + '">' + name + '</label></div>';
    }).join('');

    return '<div class="field full"><label for="global_work_days">Hari Kerja</label>' +
      '<input type="hidden" id="global_work_days" value="' + esc(selected.join(',')) + '">' +
      '<div class="row" id="wdRow" style="gap:14px;flex-wrap:wrap">' + boxes + '</div>' +
      '<span class="help">Hari yang tidak dicentang tidak dihitung sebagai hari kerja (tidak menambah persentase kehadiran, tidak menambah alpa).</span>' +
      '</div>';
  }

  /**
   * Sinkronkan input tersembunyi global_work_days dengan checkbox hari.
   * Mengembalikan undefined bila tab Jadwal Global tidak sedang tampil, supaya
   * payload tidak menimpa nilai global_work_days yang sudah tersimpan.
   */
  function syncWorkDays() {
    var hidden = document.getElementById('global_work_days');
    if (!hidden) return undefined;
    var picked = Array.prototype.slice
      .call(document.querySelectorAll('.wdDay'))
      .filter(function (cb) { return cb.checked; })
      .map(function (cb) { return Number(cb.value); })
      .sort(function (a, b) { return a - b; });
    if (picked.length === 0) {
      App.toast('Pilih minimal satu hari kerja.', 'error');
      return undefined;
    }
    hidden.value = picked.join(',');
    return hidden.value;
  }

  function paintGeneral(s, box) {
    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Pengaturan Umum</h2><p class="card-subtitle">Informasi dasar aplikasi</p></div></div>' +
        '<div class="card-body">' +
          '<div class="form-grid">' +
            field('Nama Aplikasi', 'app_name', s.app_name, 'text', 'Aplikasi Absensi Fingerprint') +
            field('Nama Perusahaan', 'company_name', s.company_name, 'text', 'PT Contoh Sejahtera') +
            field('Zona Waktu', 'timezone', s.timezone, 'text', 'Asia/Jakarta') +
            field('Pengingat Telat (HH:MM)', 'late_reminder_time', s.late_reminder_time, 'time') +
            field('Pengumuman Harian (HH:MM)', 'daily_notify_time', s.daily_notify_time, 'time') +
            field('Hari Laporan Bulanan (1-31)', 'monthly_report_day', s.monthly_report_day, 'number', '', '1', '31') +
          '</div>' +
        '</div>' +
      '</div>';

    bindSave();
  }

  function paintAttendance(s, box) {
    box.innerHTML =
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Jadwal Global</h2>' +
          '<p class="card-subtitle">Hari kerja, jam masuk, jam pulang, dan jam istirahat</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              workDaysField(s.global_work_days) +
              field('Jam Masuk (HH:MM)', 'global_check_in', s.global_check_in, 'time') +
              field('Jam Pulang (HH:MM)', 'global_check_out', s.global_check_out, 'time') +
              '<div class="field checkbox full"><input type="checkbox" id="global_saturday_enabled"' + (toBool(s.global_saturday_enabled) ? ' checked' : '') + '><label for="global_saturday_enabled">Pakai jam pulang khusus hari Sabtu</label></div>' +
              field('Jam Pulang Sabtu (HH:MM)', 'global_saturday_check_out', s.global_saturday_check_out || '15:30', 'time', '', '', '', 'Opsional. Hanya dipakai bila opsi di atas dicentang; jam masuk Sabtu tetap mengikuti Jam Masuk global. Sabtu juga harus dicentang di Hari Kerja agar jam ini dipakai. Setelah diubah, hitung ulang rekap tanggal Sabtu yang bersangkutan agar laporan mengikuti jam baru.') +
              field('Istirahat Mulai (HH:MM)', 'global_break_start', s.global_break_start || '', 'time', 'Kosongkan bila tidak ada istirahat') +
              field('Istirahat Selesai (HH:MM)', 'global_break_end', s.global_break_end || '', 'time', 'Kosongkan bila tidak ada istirahat') +
              field('Toleransi Terlambat (menit)', 'global_late_tolerance', s.global_late_tolerance, 'number', '', '0', '240') +
              '<div class="field checkbox full"><input type="checkbox" id="use_global_when_no_shift"' + (toBool(s.use_global_when_no_shift) ? ' checked' : '') + '><label for="use_global_when_no_shift">Pakai Jadwal Global bila karyawan tidak punya shift</label></div>' +
            '</div>' +
            '<div class="callout mt"><strong>Siapa yang memakai Jadwal Global?</strong>' +
            'Hanya karyawan yang <strong>tidak punya shift</strong>. Karyawan dengan shift sendiri ' +
            'mengikuti jam shift-nya. Urutan aturan: Jadwal per tanggal &gt; Shift Default Karyawan &gt; Jadwal Global.</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Perilaku Absensi</h2><p class="card-subtitle">Aturan umum perhitungan absensi</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              field('Batas Akhir Scan (HH:MM:SS)', 'attendance_cutoff_time', s.attendance_cutoff_time, 'text', '23:59:59', '', '', 'Karyawan dianggap alpa jika belum absen setelah melewati batas ini') +
              field('Toleransi Telat Default (menit)', 'default_late_tolerance', s.default_late_tolerance, 'number', '', '0', '240') +
              field('Maks. Jam Kerja Harian (menit)', 'max_daily_work_minutes', s.max_daily_work_minutes, 'number', '', '0', '1440') +
              field('Backfill Rekap (hari terakhir)', 'backfill_days', s.backfill_days, 'number', '', '0', '365') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    bindSave();
  }

  function paintHoliday(s, box) {
    box.innerHTML =
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Sinkronisasi Hari Libur</h2>' +
          '<p class="card-subtitle">Ambil daftar libur nasional Indonesia dari API secara otomatis</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field checkbox full"><input type="checkbox" id="holiday_sync_enabled"' +
                (toBool(s.holiday_sync_enabled) ? ' checked' : '') + '>' +
                '<label for="holiday_sync_enabled">Sinkronkan hari libur nasional otomatis</label></div>' +
              field('Interval Sinkron (hari)', 'holiday_sync_interval_days', s.holiday_sync_interval_days, 'number', '', '1', '365',
                'Berapa lama jarak antar sinkronisasi. 30 = sekali sebulan.') +
              field('Tahun ke Depan', 'holiday_sync_years_ahead', s.holiday_sync_years_ahead, 'number', '', '0', '5',
                'Besides tahun berjalan, berapa tahun berikutnya ikut diunduh. 1 = sampai tahun depan.') +
              '<div class="field"><label>Sinkron Terakhir</label>' +
                '<input type="text" id="holiday_sync_last_at" value="' +
                esc(s.holiday_sync_last_at ? App.fmtDate(s.holiday_sync_last_at) : 'belum pernah') + '" disabled>' +
                '<span class="help">Diisi otomatis oleh sistem.</span></div>' +
            '</div>' +
            '<div class="callout mt"><strong>Cara kerjanya</strong> ' +
              'Saat server berjalan, daftar libur diunduh dari API publik hari libur nasional Indonesia (gratis, tanpa API key) ' +
              'bila sudah lewat interval di atas. Hasilnya disimpan di tabel <code>holidays</code>, jadi rekap absensi tetap bisa ' +
              'dihitung walau internet mati. Tanggal libur otomatis berstatus <strong>Hari Libur</strong> dan tidak dihitung alpa.</div>' +
            '<div class="callout mt"><strong>Tambah hari libur sendiri</strong> ' +
              'Buka menu <strong>Hari Libur</strong> untuk menambah libur tambahan perusahaan atau mengubah data hasil sinkronisasi. ' +
              'Perubahan manual tidak akan ditimpa saat sinkron ulang.</div>' +
          '</div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Libur Tambahan</h2>' +
          '<p class="card-subtitle">Daftar libur yang akan datang</p></div>' +
          '<div id="hlPreview"></div>' +
        '</div>' +
      '</div>';

    bindSave();

    // Pratinjau 8 libur terdekat supaya admin bisa sanity-check tanpa pindah menu.
    api.get('/holidays/upcoming?days=180')
      .then(function (res) {
        var list = (res.data || []).slice(0, 8);
        var target = document.getElementById('hlPreview');
        if (!target) return;
        target.style.padding = '14px 16px';
        target.innerHTML = list.length === 0
          ? '<div class="small faint">Belum ada hari libur terdaftar. Klik "Sinkronkan dari API" di menu Hari Libur.</div>'
          : list.map(function (h) {
              return '<div class="small" style="padding:3px 0">' +
                '<strong>' + esc(App.fmtDate(h.holiday_date)) + '</strong> - ' + esc(h.name) +
                (Number(h.is_workday) === 1 ? ' <span class="badge warning">Tetap bekerja</span>' : '') +
                '</div>';
            }).join('');
      })
      .catch(function () {});
  }

  function paintDevice(s, box) {
    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Sinkronisasi &amp; Perangkat</h2><p class="card-subtitle">Pengaturan polling &amp; PUSH mesin fingerprint</p></div></div>' +
        '<div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field checkbox full"><input type="checkbox" id="sync_enabled"' + (toBool(s.sync_enabled) ? ' checked' : '') + '><label for="sync_enabled">Nyalakan Auto-sync (MATI = UI tidak macet)</label></div>' +
            field('Interval Sinkron (menit)', 'sync_interval_minutes', s.sync_interval_minutes, 'number', '', '1', '1440') +
            field('Timeout Mesin (ms)', 'device_timeout_ms', s.device_timeout_ms, 'number', '', '1000', '120000') +
            '<div class="field checkbox full"><input type="checkbox" id="device_clear_log_after_sync"' + (toBool(s.device_clear_log_after_sync) ? ' checked' : '') + '><label for="device_clear_log_after_sync">Hapus log di mesin setelah sinkron</label></div>' +
            field('Port PUSH (ADMS)', 'push_port', s.push_port, 'number', '', '1', '65535') +
            field('Token PUSH (opsional)', 'push_auth_token', s.push_auth_token, 'password', '') +
          '</div>' +
        '</div>' +
      '</div>';

    bindSave();
  }

  function paintNotify(s, box) {
    box.innerHTML =
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Email (SMTP)</h2><p class="card-subtitle">Kirim notifikasi via email</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field checkbox full"><input type="checkbox" id="mail_enabled"' + (toBool(s.mail_enabled) ? ' checked' : '') + '><label for="mail_enabled">Aktifkan Email</label></div>' +
              field('SMTP Host', 'mail_host', s.mail_host, 'text', 'smtp.gmail.com') +
              field('SMTP Port', 'mail_port', s.mail_port, 'number', '', '1', '65535') +
              '<div class="field checkbox full"><input type="checkbox" id="mail_secure"' + (toBool(s.mail_secure) ? ' checked' : '') + '><label for="mail_secure">Gunakan TLS (secure)</label></div>' +
              field('Username SMTP', 'mail_user', s.mail_user, 'text') +
              field('Password SMTP', 'mail_pass', s.mail_pass, 'password') +
              field('Alamat Pengirim', 'mail_from', s.mail_from, 'text', 'Aplikasi Absensi <absensi@contoh.com>') +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">WhatsApp</h2><p class="card-subtitle">Nomor sendiri (scan QR) atau gateway</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field checkbox full"><input type="checkbox" id="whatsapp_enabled"' + (toBool(s.whatsapp_enabled) ? ' checked' : '') + '><label for="whatsapp_enabled">Aktifkan WhatsApp</label></div>' +
              '<div class="field"><label for="whatsapp_provider">Provider</label><select id="whatsapp_provider">' +
                '<option value="self"' + ((s.whatsapp_provider || 'gateway') === 'self' ? ' selected' : '') + '>Nomor sendiri (scan QR)</option>' +
                '<option value="gateway"' + ((s.whatsapp_provider || 'gateway') !== 'self' ? ' selected' : '') + '>Gateway (Fonnte/Wablas/custom)</option>' +
              '</select><span class="help">Nomor sendiri = kirim dari HP sendiri, tanpa biaya gateway.</span></div>' +
              '<div class="field checkbox full"><input type="checkbox" id="whatsapp_self_autostart"' + (toBool(s.whatsapp_self_autostart, true) ? ' checked' : '') + '><label for="whatsapp_self_autostart">Sambungkan otomatis saat server nyala (provider nomor sendiri)</label></div>' +
              '<div id="waGatewayFields" style="display:contents">' +
              field('URL Gateway', 'whatsapp_url', s.whatsapp_url, 'url', 'https://api.fonnte.com/send', '', '', 'Contoh: https://api.fonnte.com/send. Hanya provider Gateway. Jadi cadangan bila nomor sendiri gagal.') +
              field('Token/Bearer', 'whatsapp_token', s.whatsapp_token, 'password', 'isi-token-gateway-disini') +
              '</div>' +
              field('Nomor Penerima Default', 'whatsapp_target', s.whatsapp_target, 'text', '62812xxxxxxx, 62813xxxxxxx', '', '', 'Bisa banyak, pisahkan koma untuk broadcast. Contoh: 62812xxxxxxx, 62813xxxxxxx. Ini nomor TUJUAN, bukan pengirim — pengirim = HP yang scan QR.') +
              '<div class="field"><label>&nbsp;</label><button type="button" class="btn sm" id="waPickEmp">Pilih dari karyawan</button><span class="help">Ambil nomor HP dari data karyawan.</span></div>' +
              field('Field Target (JSON)', 'whatsapp_field_target', s.whatsapp_field_target, 'text', 'target', '', '', 'Contoh Fonnte: target. Contoh Wablas: phone.') +
              field('Field Pesan (JSON)', 'whatsapp_field_message', s.whatsapp_field_message, 'text', 'message', '', '', 'Contoh Fonnte: message. Contoh Wablas: message.') +
              field('Jeda WA min (ms)', 'whatsapp_self_min_delay_ms', s.whatsapp_self_min_delay_ms, 'number', '', '1000', '60000', 'Jeda acak antar pesan. Makin besar makin aman dari banned.') +
              field('Jeda WA maks (ms)', 'whatsapp_self_max_delay_ms', s.whatsapp_self_max_delay_ms, 'number', '', '1000', '120000') +
              field('Maks WA / menit', 'whatsapp_self_per_minute', s.whatsapp_self_per_minute, 'number', '', '1', '60') +
              field('Maks WA / hari', 'whatsapp_self_daily_limit', s.whatsapp_self_daily_limit, 'number', '', '10', '5000') +
            '</div>' +
            '<div id="waSelfBox" style="margin-top:12px"></div>' +
            '<div class="callout mt"><strong>Nomor sendiri (anti-banned)</strong> ' +
              'Klik Simpan dulu, lalu klik "Hubungkan" dan scan QR dari WhatsApp HP (Perangkat Tertaut). ' +
              'Kirim massal otomatis antre FIFO + jeda acak + batas per menit/hari. ' +
              'Sesi tersimpan di server, scan cukup sekali sampai logout. Bila nomor sendiri gagal tapi gateway terisi, kirim otomatis lewat gateway.</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Keamanan Login</h2>' +
          '<p class="card-subtitle">Pembatas percobaan login untuk menahan brute force</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field checkbox full"><input type="checkbox" id="login_rate_limit_enabled"' +
                (toBool(s.login_rate_limit_enabled) ? ' checked' : '') +
                '><label for="login_rate_limit_enabled">Aktifkan Pembatas Login</label></div>' +
              field('Percobaan Gratis', 'login_free_attempts', s.login_free_attempts, 'number', '', '1', '100',
                'Jumlah salah ketik yang masih bebas sebelum permintaan ditunda.') +
              field('Ambang Kunci Akun', 'login_lock_threshold', s.login_lock_threshold, 'number', '', '1', '1000',
                'Total gagal untuk satu username sebelum akun dikunci sementara.') +
              field('Durasi Kunci (detik)', 'login_lock_seconds', s.login_lock_seconds, 'number', '', '30', '86400',
                'Lama akun terkunci. 900 detik = 15 menit.') +
            '</div>' +
            '<div class="callout mt"><strong>Cara kerjanya</strong>' +
            'Percobaan yang gagal dihitung per pasangan alamat IP dan username. Setelah melewati Percobaan Gratis, ' +
            'permintaan berikutnya harus menunggu dan jeda bertambah setiap kali gagal. Bila satu username gagal ' +
            'sebanyak Ambang Kunci Akun (bisa dari IP berbeda), akunnya dikunci selama Durasi Kunci. ' +
            'Riwayat hanya bertambah pada login gagal, jadi login berhasil langsung membersihkan hitungan.</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    bindSave();
    bindWaSelf();
    bindWaPickEmp();
    toggleWaGateway();
    var providerSel = document.getElementById('whatsapp_provider');
    if (providerSel) providerSel.addEventListener('change', toggleWaGateway);
  }

  function bindWaPickEmp() {
    var btn = document.getElementById('waPickEmp');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var targetInput = document.getElementById('whatsapp_target');
      var existing = targetInput ? targetInput.value : '';
      var picked = {};
      existing.split(/[,;\n]+/).forEach(function (p) {
        var t = p.trim();
        if (t) picked[t] = true;
      });
      App.modal({
        title: 'Pilih Nomor Karyawan',
        bodyHtml:
          '<div class="field"><label>Cari</label><input type="text" id="waEmpSearch" placeholder="Nama / kode..."></div>' +
          '<label style="display:flex;gap:10px;padding:6px 2px;align-items:center;cursor:pointer;border-bottom:1px solid var(--line,#e5e7eb);margin-bottom:6px">' +
            '<input type="checkbox" id="waEmpAll" style="width:16px;height:16px;flex:0 0 auto;cursor:pointer">' +
            '<span style="font-weight:600">Pilih semua</span>' +
            '<span class="faint small" id="waEmpCount"></span>' +
          '</label>' +
          '<div id="waEmpList" style="max-height:50vh;overflow:auto;padding-right:4px">' + App.loading('Memuat karyawan...') + '</div>',
        actions: [
          { label: 'Batal' },
          { label: 'Pakai Nomor Ini', className: 'primary', value: 'use' },
        ],
        onAction: function (value, el) {
          if (value !== 'use') return true;
          // Sinkronkan pilihan yang sedang tampil (sumber utama: picked)
          el.querySelectorAll('.waEmp').forEach(function (cb) {
            if (cb.checked) picked[cb.value] = true;
            else delete picked[cb.value];
          });
          var merged = Object.keys(picked).filter(Boolean).join(', ');
          if (targetInput) targetInput.value = merged;
          if (!App.can('settings:write')) {
            App.toast(Object.keys(picked).length + ' nomor dipilih. Klik Simpan butuh admin.', 'warning');
            return true;
          }
          api.put('/settings', { whatsapp_target: merged })
            .then(function () { App.toast(Object.keys(picked).length + ' nomor disimpan.', 'success'); })
            .catch(function (err) { App.toast('Nomor dipilih, tapi gagal simpan: ' + err.message, 'error'); });
          return true;
        },
        onMount: function (el) {
          var list = [];
          var box = el.querySelector('#waEmpList');
          function syncSelectAll() {
            var all = el.querySelector('#waEmpAll');
            var count = el.querySelector('#waEmpCount');
            var cbs = Array.prototype.slice.call(box.querySelectorAll('.waEmp:not(:disabled)'));
            var checked = cbs.filter(function (cb) { return cb.checked; }).length;
            if (count) count.textContent = checked ? ('(' + checked + ' dipilih)') : '';
            if (!all) return;
            if (cbs.length === 0) {
              all.checked = false;
              all.indeterminate = false;
              all.disabled = true;
              return;
            }
            all.disabled = false;
            all.checked = checked === cbs.length;
            all.indeterminate = checked > 0 && checked < cbs.length;
          }

          function paint(filter) {
            var q = String(filter || '').toLowerCase();
            var show = list.filter(function (e) {
              if (!q) return true;
              return (e.name + ' ' + e.employee_code + ' ' + (e.phone || '')).toLowerCase().indexOf(q) >= 0;
            });
            box.innerHTML = show.length === 0
              ? '<div class="empty-state">Tidak ada karyawan aktif yang cocok.</div>'
              : show.map(function (e) {
                  var phone = String(e.phone || '').trim();
                  var hasPhone = !!phone;
                  var checked = hasPhone && picked[phone] ? ' checked' : '';
                  var disabled = hasPhone ? '' : ' disabled';
                  return '<label style="display:flex;gap:10px;padding:6px 2px;align-items:center;' + (hasPhone ? 'cursor:pointer' : 'opacity:.6;cursor:not-allowed') + '">' +
                    '<input type="checkbox" class="waEmp" value="' + esc(phone) + '"' + checked + disabled + ' style="width:16px;height:16px;flex:0 0 auto;' + (hasPhone ? 'cursor:pointer' : '') + '">' +
                    '<span style="line-height:1.35">' + esc((e.employee_code || '-') + ' - ' + (e.name || '-')) +
                    ' <span class="faint">' + (hasPhone ? esc(phone) : '(belum ada nomor HP)') + '</span></span>' +
                  '</label>';
                }).join('');
            box.querySelectorAll('.waEmp').forEach(function (cb) {
              cb.addEventListener('change', function () {
                if (!this.value) return;
                if (this.checked) picked[this.value] = true;
                else delete picked[this.value];
                syncSelectAll();
              });
            });
            syncSelectAll();
          }
          el.querySelector('#waEmpSearch').addEventListener('input', function () { paint(this.value); });
          var allCb = el.querySelector('#waEmpAll');
          if (allCb) {
            allCb.addEventListener('change', function () {
              var on = this.checked;
              box.querySelectorAll('.waEmp:not(:disabled)').forEach(function (cb) {
                cb.checked = on;
                if (cb.value) {
                  if (on) picked[cb.value] = true;
                  else delete picked[cb.value];
                }
              });
              syncSelectAll();
            });
          }
          api.get('/employees/options/list')
            .then(function (res) {
              var rows = (res && res.data) || [];
              // Kompatibilitas: jika server lama belum mengirim field phone, fallback ke endpoint daftar karyawan.
              if (rows.length > 0 && !('phone' in rows[0])) {
                return api.get('/employees', { status: 'aktif', per_page: 500 }).then(function (r2) {
                  var rows2 = (r2 && r2.data) || [];
                  return rows2.map(function (e) {
                    return {
                      employee_code: e.employee_code || '',
                      name: e.name || '',
                      phone: e.phone || ''
                    };
                  });
                });
              }
              return rows;
            })
            .then(function (rows) {
              // Tampilkan karyawan aktif. Yang punya nomor HP bisa dipilih.
              list = (rows || []).filter(function (e) { return e && e.name; });
              if (!list.length) {
                box.innerHTML = '<div class="empty-state">Belum ada karyawan aktif.</div>';
                return;
              }
              paint('');
            })
            .catch(function (err) { box.innerHTML = '<div class="empty-state">Gagal memuat: ' + esc(err.message) + '</div>'; });
        },
      });
    });
  }

  function toggleWaGateway() {
    var sel = document.getElementById('whatsapp_provider');
    var wrap = document.getElementById('waGatewayFields');
    if (!sel || !wrap) return;
    wrap.style.display = sel.value === 'self' ? 'none' : 'contents';
  }

  var waSelfTimer = null;

  function bindWaSelf() {
    if (waSelfTimer) { clearInterval(waSelfTimer); waSelfTimer = null; }
    var box = document.getElementById('waSelfBox');
    if (!box) return;
    if (!App.can('notify:send')) {
      box.innerHTML = '<div class="callout">Status WhatsApp nomor sendiri hanya untuk Admin/HR.</div>';
      return;
    }
    loadWaSelf();
    waSelfTimer = setInterval(function () {
      if (!document.getElementById('waSelfBox')) {
        clearInterval(waSelfTimer);
        waSelfTimer = null;
        return;
      }
      loadWaSelf(true);
    }, 5000);
  }

  function loadWaSelf(quiet) {
    var box = document.getElementById('waSelfBox');
    if (!box) return;
    if (!quiet) box.innerHTML = App.loading('Memuat status WhatsApp...');
    api.get('/whatsapp/self/status')
      .then(function (res) { paintWaSelf(res.data || {}); })
      .catch(function (err) {
        if (!quiet) box.innerHTML = '<div class="callout warning">Status WA gagal dimuat: ' + esc(err.message) + '</div>';
      });
  }

  function paintWaSelf(st) {
    var box = document.getElementById('waSelfBox');
    if (!box) return;
    var badge = st.ready
      ? '<span class="badge success">Terhubung' + (st.phone ? ' +' + esc(st.phone) : '') + '</span>'
      : st.state === 'qr'
        ? '<span class="badge warning">Menunggu scan QR</span>'
        : '<span class="badge idle">' + esc(st.state || 'belum terhubung') + '</span>';
    var q = st.queue || {};
    var html = '<div class="callout"><strong>Nomor sendiri</strong> ' + badge +
      (st.lastError ? '<div class="small" style="margin-top:4px">Catatan: ' + esc(st.lastError) + '</div>' : '') +
      '<div class="small faint" style="margin-top:4px">Antrean: ' + (q.queued || 0) + ' menunggu | ' +
        (q.sentLastMinute || 0) + '/' + (st.perMinute || '-') + '/menit | ' +
        (q.sentToday || 0) + '/' + (st.dailyLimit || '-') + '/hari | jeda ' +
        (st.minDelayMs || '-') + '-' + (st.maxDelayMs || '-') + ' ms</div></div>';

    if (st.qrDataUrl) {
      html += '<div style="text-align:center;margin:8px 0">' +
        '<img src="' + st.qrDataUrl + '" alt="QR WhatsApp" style="width:280px;max-width:100%;border:1px solid var(--border);border-radius:8px">' +
        '<div class="small faint">Buka WhatsApp HP &gt; Perangkat Tertaut &gt; Tautkan Perangkat, lalu scan.</div></div>';
    }

    html += '<div class="row" style="margin-top:8px">' +
      '<button class="btn sm primary" id="waSelfStart">Hubungkan / Tampilkan QR</button>' +
      '<button class="btn sm" id="waSelfStop">Putuskan</button>' +
      '<button class="btn sm danger" id="waSelfLogout">Logout + hapus sesi</button>' +
      '<button class="btn sm" id="waSelfTest">Kirim uji</button>' +
    '</div>';

    if (st.provider && st.provider !== 'self') {
      html += '<div class="callout warning mt">Provider aktif masih <strong>Gateway</strong>. Pilih "Nomor sendiri", klik Simpan, lalu Hubungkan.</div>';
    }

    box.innerHTML = html;

    document.getElementById('waSelfStart').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      // Simpan dulu provider + centang aktif dari form, supaya klik Hubungkan
      // tidak gagal 500 karena settings tersimpan masih 'gateway'/mati.
      var providerEl = document.getElementById('whatsapp_provider');
      var enabledEl = document.getElementById('whatsapp_enabled');
      var savePayload = {};
      if (providerEl) savePayload.whatsapp_provider = providerEl.value;
      if (enabledEl) savePayload.whatsapp_enabled = enabledEl.checked;
      api.put('/settings', savePayload)
        .then(function () {
          if (providerEl) providerEl.value = 'self';
          return api.post('/whatsapp/self/start', {});
        })
        .then(function (res) { paintWaSelf(res.data || {}); App.toast('Sesi WhatsApp dimulai. Scan QR bila muncul.', 'success'); })
        .catch(function (err) { App.toast(err.message, 'error'); })
        .then(function () { btn.disabled = false; loadWaSelf(true); });
    });
    document.getElementById('waSelfStop').addEventListener('click', function () {
      api.post('/whatsapp/self/stop', {})
        .then(function (res) { paintWaSelf(res.data || {}); })
        .catch(function (err) { App.toast(err.message, 'error'); });
    });
    document.getElementById('waSelfLogout').addEventListener('click', function () {
      if (!confirm('Hapus sesi WhatsApp? HP perlu scan ulang.')) return;
      api.post('/whatsapp/self/logout', {})
        .then(function (res) { paintWaSelf(res.data || {}); })
        .catch(function (err) { App.toast(err.message, 'error'); });
    });
    document.getElementById('waSelfTest').addEventListener('click', function () {
      var target = (document.getElementById('whatsapp_target') || {}).value || '';
      if (!target) { App.toast('Isi Nomor Penerima Default dulu (nomor HP tujuan).', 'error'); return; }
      api.post('/whatsapp/self/test', { target: target })
        .then(function (res) {
          var d = res.data || {};
          App.toast(d.ok ? 'Pesan uji terkirim.' : ('Gagal: ' + (d.error || 'unknown')), d.ok ? 'success' : 'error');
        })
        .catch(function (err) { App.toast(err.message, 'error'); });
    });
  }

  function paintSystem(box, s) {
    if (window.Pages && typeof window.Pages.settingsStatus === 'function') {
      window.Pages.settingsStatus(box, s || cached);
      return;
    }
    box.innerHTML = '<div class="card"><div class="empty-state"><div class="big">&#9881;</div><div>Halaman status sistem belum siap.</div></div></div>';
  }

  function paintCloud(s, box) {
    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Fingerspot Cloud Developer API</h2>' +
        '<p class="card-subtitle">Integrasi opsional untuk kirim/set user dan registrasi online via cloud Fingerspot (async + webhook)</p></div></div>' +
        '<div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field checkbox full"><input type="checkbox" id="fingerspot_cloud_enabled"' + (toBool(s.fingerspot_cloud_enabled) ? ' checked' : '') + '><label for="fingerspot_cloud_enabled">Aktifkan Fingerspot Cloud API</label></div>' +
            field('Base URL API', 'fingerspot_cloud_api_url', s.fingerspot_cloud_api_url || 'https://developer.fingerspot.io/api', 'url', 'https://developer.fingerspot.io/api') +
            field('Bearer Token API', 'fingerspot_cloud_token', s.fingerspot_cloud_token, 'password', 'Token dari portal developer.fingerspot.io') +
            field('Webhook Secret (opsional)', 'fingerspot_cloud_webhook_secret', s.fingerspot_cloud_webhook_secret, 'text', 'secret untuk validasi callback') +
            field('Cloud ID / Serial Number (default)', 'fingerspot_cloud_cloud_id', s.fingerspot_cloud_cloud_id, 'text', 'contoh: C26030513500523', '', '', 'Disimpan agar tidak perlu isi ulang saat tes/kirim perintah cloud.') +
          '</div>' +
          '<div class="callout mt"><strong>Webhook callback URL</strong><br>' +
            'Set URL webhook perangkat di portal Fingerspot ke: <code>' + esc(location.origin) + '/api/fingerspot-cloud/webhook</code>' +
            (s.fingerspot_cloud_webhook_secret ? '' : '<br>Disarankan isi Webhook Secret, lalu kirim header <code>X-Fingerspot-Secret</code> / query <code>?secret=...</code> bila memungkinkan.') +
          '</div>' +
          '<div class="callout mt small">' +
            '<strong>Catatan:</strong> API Cloud Fingerspot bersifat async. Endpoint set_userinfo/delete_userinfo/reg_online hanya mengembalikan konfirmasi; hasil akhir dikirim ke webhook. ' +
            'Fitur ini terpisah dari FkWeb lokal. Untuk mesin FkWeb lokal, gunakan tombol "Kirim Karyawan ke Mesin (FkWeb)" di menu Perangkat &gt; User Mesin.' +
          '</div>' +
          '<div style="margin-top:12px" class="row gap">' +
            '<button type="button" class="btn" id="btnCloudTest">Tes Koneksi Cloud (get_device)</button>' +
            '<input id="cloudTestId" placeholder="Cloud ID / Serial Number" style="max-width:260px" value="' + esc(s.fingerspot_cloud_cloud_id || '') + '">' +
          '</div>' +
          '<div id="cloudTestResult" class="small mt"></div>' +
        '</div>' +
      '</div>';

    bindSave();
    var btn = document.getElementById('btnCloudTest');
    if (btn) btn.addEventListener('click', function () {
      var cloudId = (document.getElementById('cloudTestId').value || '').trim();
      var out = document.getElementById('cloudTestResult');
      if (!cloudId) { App.toast('Isi Cloud ID / Serial Number dulu.', 'error'); return; }
      // Simpan cloud_id default agar tidak hilang setelah refresh/restart.
      api.put('/settings', { fingerspot_cloud_cloud_id: cloudId }).catch(function () {});
      out.textContent = 'Menguji...';
      api.post('/fingerspot-cloud/test-connection', { cloud_id: cloudId })
        .then(function (res) { out.innerHTML = '<span class="badge success">OK</span> ' + esc(res.message || 'OK') + '<pre class="small" style="white-space:pre-wrap;margin-top:8px">' + esc(JSON.stringify(res.data || {}, null, 2)) + '</pre>'; })
        .catch(function (err) { out.innerHTML = '<span class="badge failed">Gagal</span> ' + esc(err.message); });
    });
  }

  function paintGoogleSheets(s, box) {
    var lastAt = s.google_sheets_last_sync_at ? App.fmtDateTime(s.google_sheets_last_sync_at) : 'Belum pernah';
    var lastStatus = s.google_sheets_last_status || '-';
    var hasJson = !!(s.google_sheets_service_account_json && String(s.google_sheets_service_account_json).trim());
    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Sync Laporan ke Google Sheet</h2>' +
        '<p class="card-subtitle">Kirim data laporan ke Google Spreadsheet memakai Service Account (Google API account)</p></div></div>' +
        '<div class="card-body">' +
          '<div class="form-grid gsheets-grid">' +
            '<div class="field checkbox full"><input type="checkbox" id="google_sheets_enabled"' + (toBool(s.google_sheets_enabled) ? ' checked' : '') + '><label for="google_sheets_enabled">Aktifkan integrasi Google Sheets</label></div>' +
            field('Spreadsheet ID', 'google_sheets_spreadsheet_id', s.google_sheets_spreadsheet_id, 'text', 'contoh: 1AbCDefGhIjkLmNoPqRsTuVwXyZ', '', '', 'Ambil dari URL spreadsheet: https://docs.google.com/spreadsheets/d/<strong>SPREADSHEET_ID</strong>/edit') +
            field('Nama Sheet / Tab', 'google_sheets_sheet_name', s.google_sheets_sheet_name || 'Rekap Absensi', 'text', 'Rekap Absensi', '', '', 'Nama tab tujuan. Jika belum ada, tab akan dibuat otomatis.') +
            '<div class="field full"><label for="google_sheets_service_account_json">Service Account JSON (API account)</label>' +
              '<textarea id="google_sheets_service_account_json" rows="8" placeholder="{&#10;  &quot;type&quot;: &quot;service_account&quot;,&#10;  &quot;client_email&quot;: &quot;...&quot;,&#10;  &quot;private_key&quot;: &quot;-----BEGIN PRIVATE KEY-----...&quot;&#10;}" style="font-family:monospace;font-size:12px">' + esc(s.google_sheets_service_account_json || '') + '</textarea>' +
              '<span class="help">Tempel isi file JSON service account dari Google Cloud Console. ' + (hasJson ? '<span class="badge success">JSON tersimpan</span>' : '<span class="badge warning">Belum diisi</span>') + '</span>' +
            '</div>' +
            '<div class="field"><label>Status Sinkron Terakhir</label><input type="text" value="' + esc(lastAt) + '" disabled></div>' +
            '<div class="field"><label>Hasil Terakhir</label><input type="text" value="' + esc(lastStatus) + '" disabled></div>' +
          '</div>' +
          '<div class="callout mt"><strong>Multi-sheet</strong>' +
            '<strong>Sync Semua Jenis Laporan</strong> membuat satu tab per jenis laporan di halaman Laporan. ' +
            'Tab yang belum ada dibuat otomatis; tab per jenis ini dipisah, bukan satu sheet besar.</div>' +
        '<div class="callout mt"><strong>Cara setup</strong>' +
            '<ol style="margin:8px 0 0 18px">' +
              '<li>Buka Google Cloud Console, buat project (atau pakai yang ada).</li>' +
              '<li>Aktifkan <strong>Google Sheets API</strong>.</li>' +
              '<li>Buat <strong>Service Account</strong>, lalu buat key JSON dan unduh filenya.</li>' +
              '<li>Buka Google Spreadsheet tujuan, klik <strong>Share</strong>, lalu tambahkan email service account (client_email) sebagai Editor.</li>' +
              '<li>Tempel isi JSON di atas, isi Spreadsheet ID, lalu klik <strong>Simpan Perubahan</strong>.</li>' +
            '</ol>' +
          '</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">' +
            '<button class="btn" id="gsTest" type="button">Tes Koneksi Google Sheet</button>' +
            '<button class="btn primary" id="gsSyncAll" type="button">Sync Semua Jenis Laporan</button>' +
            '<button class="btn" id="gsOpenSheet" type="button">Buka Spreadsheet</button>' +
          '</div>' +
          '<div id="gsTestResult" class="small mt"></div>' +
        '</div>' +
      '</div>';

    bindSave();

    var testBtn = document.getElementById('gsTest');
    if (testBtn) testBtn.addEventListener('click', function () {
      var out = document.getElementById('gsTestResult');
      var payload = {
        spreadsheet_id: (document.getElementById('google_sheets_spreadsheet_id') || {}).value || '',
        sheet_name: (document.getElementById('google_sheets_sheet_name') || {}).value || '',
        service_account_json: (document.getElementById('google_sheets_service_account_json') || {}).value || '',
      };
      out.innerHTML = '<span class="spinner"></span> Menguji koneksi...';
      testBtn.disabled = true;
      api.post('/reports/sync/google-sheets/test', payload)
        .then(function (res) {
          var d = res.data || {};
          out.innerHTML = '<span class="badge success">OK</span> ' + esc(res.message || 'Koneksi berhasil.') +
            '<div class="small" style="margin-top:6px">Spreadsheet: <strong>' + esc(d.spreadsheetTitle || d.spreadsheetId || '-') + '</strong>' +
            '<br>Tab: <strong>' + esc(d.sheetName || '-') + '</strong> ' + (d.sheetExists ? '(sudah ada)' : '(akan dibuat saat sync)') +
            (d.availableSheets && d.availableSheets.length ? '<br>Tab tersedia: ' + esc(d.availableSheets.join(', ')) : '') +
            '</div>';
        })
        .catch(function (err) {
          out.innerHTML = '<span class="badge failed">Gagal</span> ' + esc(err.message);
        })
        .finally(function () { testBtn.disabled = false; });
    });

    var syncAllBtn = document.getElementById('gsSyncAll');
    if (syncAllBtn) syncAllBtn.addEventListener('click', function () {
      var out = document.getElementById('gsTestResult');
      var payload = {
        spreadsheet_id: (document.getElementById('google_sheets_spreadsheet_id') || {}).value || '',
        service_account_json: (document.getElementById('google_sheets_service_account_json') || {}).value || '',
        // Periode default mengikuti halaman Laporan: bulan ini s/d hari ini.
        month: (window.App.today ? App.today() : new Date().toISOString().slice(0, 10)).slice(0, 7),
        from: window.App.startOfMonth ? App.startOfMonth() : (new Date().toISOString().slice(0, 7) + '-01'),
        to: window.App.today ? App.today() : new Date().toISOString().slice(0, 10),
      };
      out.innerHTML = '<span class="spinner"></span> Menyinkronkan semua jenis laporan...';
      syncAllBtn.disabled = true;
      api.post('/reports/sync/google-sheets/all', payload)
        .then(function (res) {
          var d = res.data || {};
          var names = d.sheetNames || [];
          out.innerHTML = '<span class="badge success">OK</span> ' + esc(res.message || 'Multi-sheet berhasil disinkronkan.') +
            (names.length
              ? '<div class="small" style="margin-top:6px">Sheet: <strong>' + esc(names.join(', ')) + '</strong></div>'
              : '');
        })
        .catch(function (err) {
          out.innerHTML = '<span class="badge failed">Gagal</span> ' + esc(err.message);
        })
        .finally(function () { syncAllBtn.disabled = false; });
    });

    var openBtn = document.getElementById('gsOpenSheet');
    if (openBtn) openBtn.addEventListener('click', function () {
      var id = ((document.getElementById('google_sheets_spreadsheet_id') || {}).value || '').trim();
      if (!id) { App.toast('Isi Spreadsheet ID dulu.', 'error'); return; }
      window.open('https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/edit', '_blank');
    });
  }

  function paintCron(s, box) {
    box.innerHTML =
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Scheduler Sync (Dalam Aplikasi)</h2>' +
          '<p class="card-subtitle">Scheduler bawaan proses Node (auto-sync saat server berjalan)</p></div></div>' +
          '<div class="card-body">' +
            '<div class="form-grid">' +
              '<div class="field checkbox full"><input type="checkbox" id="sync_enabled"' + (toBool(s.sync_enabled) ? ' checked' : '') + '><label for="sync_enabled">Aktifkan Auto-sync bawaan aplikasi</label></div>' +
              field('Interval Sinkron (menit)', 'sync_interval_minutes', s.sync_interval_minutes, 'number', '', '1', '1440', 'Dipakai scheduler bawaan aplikasi dan tombol sync yang mengikuti interval.') +
              field('Timeout Mesin (ms)', 'device_timeout_ms', s.device_timeout_ms, 'number', '', '1000', '120000') +
            '</div>' +
            '<div class="callout mt small">' +
              '<strong>Catatan:</strong> Jika memakai cronjob OS (script di bawah), sebaiknya <strong>matikan</strong> auto-sync bawaan agar tidak double-sync.' +
            '</div>' +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">' +
              '<button class="btn" id="cronRefreshStatus" type="button">Refresh Status</button>' +
              '<button class="btn" id="cronStartScheduler" type="button">Nyalakan Scheduler</button>' +
              '<button class="btn" id="cronStopScheduler" type="button">Matikan Scheduler</button>' +
              '<button class="btn primary" id="cronSyncNow" type="button">Sync Semua Sekarang</button>' +
            '</div>' +
            '<div id="cronStatusBox" class="mt">' + App.loading('Memuat status scheduler...') + '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Cronjob OS (Disarankan untuk Production)</h2>' +
          '<p class="card-subtitle">Jalankan sync lewat cron OS / Task Scheduler (proses terpisah)</p></div></div>' +
          '<div class="card-body">' +
            '<div class="callout small">' +
              'Script: <code>scripts/cron-sync.sh</code><br>' +
              'Log: <code>storage/logs/cron-sync.log</code><br>' +
              'Lock (anti overlap): <code>storage/locks/cron-sync.lock</code>' +
            '</div>' +
            '<div class="field mt"><label>Contoh Crontab (tiap 5 menit)</label>' +
              '<textarea id="cronExample" rows="5" readonly style="width:100%;font-family:monospace;font-size:12px"></textarea>' +
              '<span class="help">Sesuaikan path project di server. Simpan dengan <code>crontab -e</code>.</span>' +
            '</div>' +
            '<div class="form-grid">' +
              field('SYNC_DAYS (opsional)', 'cron_days_hint', '2', 'number', '', '1', '60', 'Jumlah hari rekap yang dihitung ulang saat cron jalan.') +
              field('SYNC_FORCE (opsional)', 'cron_force_hint', '1', 'text', '1 / 0', '', '', '1 = paksa sync walau interval belum jatuh tempo.') +
              field('SYNC_DEVICE_ID (opsional)', 'cron_device_hint', '', 'text', 'kosong = semua device', '', '', 'Isi ID device untuk sync satu mesin saja.') +
            '</div>' +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
              '<button class="btn sm" id="cronCopy" type="button">Copy Contoh Cron</button>' +
              '<button class="btn sm" id="cronBuild" type="button">Update Contoh</button>' +
            '</div>' +
            '<div class="callout mt small">' +
              '<strong>Manual test:</strong> <code>npm run sync:cron</code> atau <code>bash scripts/cron-sync.sh</code><br>' +
              '<strong>Tanpa cron OS (pakai scheduler bawaan):</strong> aktifkan "Auto-sync bawaan aplikasi" lalu Simpan.' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div><h2 class="card-title">Fingerspot Cloud Sync Log (Cronjob OS)</h2>' +
          '<p class="card-subtitle">Ambil Data Fingerspot Cloud API + sync log cloud lewat cron OS</p></div></div>' +
          '<div class="card-body">' +
            '<div class="callout small">' +
              'Script: <code>scripts/cron-fingerspot-cloud-sync.sh</code><br>' +
              'Log: <code>storage/logs/cron-fingerspot-cloud-sync.log</code><br>' +
              'Lock (anti overlap): <code>storage/locks/cron-fingerspot-cloud-sync.lock</code><br>' +
              'Sync log cloud: <code>POST /api/fingerspot-cloud/sync-attlog</code> / <code>get_attlog</code>' +
            '</div>' +
            '<div class="field mt"><label>Contoh Crontab Fingerspot Cloud (tiap 5 menit)</label>' +
              '<textarea id="cronFingerspotCloudExample" rows="6" readonly style="width:100%;font-family:monospace;font-size:12px"></textarea>' +
              '<span class="help">Isi Cloud ID di Pengaturan Fingerspot Cloud atau env <code>FINGERSPOT_CLOUD_ID</code>. Fingerspot <code>get_attlog</code> rentang per permintaan maksimal 2 hari; skrip otomatis memecah rentang.</span>' +
            '</div>' +
            '<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">' +
              '<button class="btn sm" id="cronFingerspotCloudCopy" type="button">Copy Fingerspot Cloud Cron</button>' +
              '<button class="btn sm" id="cronFingerspotCloudBuild" type="button">Update Contoh</button>' +
            '</div>' +
            '<div class="callout mt small">' +
              '<strong>Manual test:</strong> <code>npm run sync:fingerspot-cloud</code> atau <code>bash scripts/cron-fingerspot-cloud-sync.sh</code><br>' +
              '<strong>Env:</strong> <code>FINGERSPOT_CLOUD_ID</code>, <code>FINGERSPOT_CLOUD_DAYS=1</code>, <code>FINGERSPOT_CLOUD_START_DATE</code>, <code>FINGERSPOT_CLOUD_END_DATE</code>, <code>FINGERSPOT_CLOUD_DEVICE_ID</code>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    bindSave();
    bindCron(s);
  }

  function bindCron(s) {
    var statusBox = document.getElementById('cronStatusBox');
    function renderStatus(data) {
      if (!statusBox) return;
      var s = data || {};
      var last = s.last_cycle || null;
      var lastText = last ? (last.finished_at || last.started_at || '-') : '-';
      var lastMsg = last ? ((last.failed || 0) > 0 ? ('Ada gagal: ' + (last.failed || 0)) : 'OK') : 'Belum ada siklus';
      statusBox.innerHTML =
        '<div class="callout ' + (s.running ? 'warning' : (s.enabled ? 'success' : '')) + '">' +
          '<strong>Status Scheduler:</strong> ' + (s.enabled ? 'AKTIF' : 'MATI') +
          ' | Running: ' + (s.running ? 'YA' : 'TIDAK') +
          ' | Interval: ' + esc(String(s.interval_minutes || '-')) + ' menit' +
          ' | Cycle: ' + esc(String(s.cycle_count || 0)) +
          '<br><span class="small muted">Last cycle: ' + esc(String(lastText)) + ' (' + esc(lastMsg) + ')</span>' +
        '</div>';
    }

    function loadStatus() {
      if (!statusBox) return;
      statusBox.innerHTML = App.loading('Memuat status scheduler...');
      api.get('/devices/status')
        .then(function (res) { renderStatus(res.data || {}); })
        .catch(function (err) { statusBox.innerHTML = '<div class="callout danger">' + esc(err.message) + '</div>'; });
    }

    function buildCronLine() {
      var days = (document.getElementById('cron_days_hint') || {}).value || '2';
      var force = String((document.getElementById('cron_force_hint') || {}).value || '1').trim();
      var dev = String((document.getElementById('cron_device_hint') || {}).value || '').trim();
      var envs = [];
      if (days && String(days) !== '2') envs.push('SYNC_DAYS=' + String(days).trim());
      if (force && force !== '1') envs.push('SYNC_FORCE=' + force);
      if (dev) envs.push('SYNC_DEVICE_ID=' + dev);
      var prefix = envs.length ? envs.join(' ') + ' ' : '';
      // Use a generic path placeholder; user can replace.
      var pathHint = '/path/to/absensi';
      try {
        // best effort from current location (works when served by app)
        var p = window.location.pathname || '';
        if (p && p !== '/') pathHint = '/path/to/absensi';
      } catch (e) {}
      var line = '*/5 * * * * cd ' + pathHint + ' && ' + prefix + 'bash scripts/cron-sync.sh >/dev/null 2>&1';
      var txt = document.getElementById('cronExample');
      if (txt) txt.value = line + '\n\n# Contoh lain (tiap 10 menit)\n*/10 * * * * cd ' + pathHint + ' && ' + prefix + 'bash scripts/cron-sync.sh >/dev/null 2>&1\n\n# Cek log\n# tail -n 100 storage/logs/cron-sync.log';
      return line;
    }

    function shQuote(value) {
      return "'" + String(value || '').replace(/'/g, "'\\''") + "'";
    }

    function buildFingerspotCloudCronLine() {
      var pathHint = '/path/to/absensi';
      var cloudId = String((document.getElementById('fingerspot_cloud_cloud_id') || {}).value || (s && s.fingerspot_cloud_cloud_id) || '').trim();
      var cloudEnv = cloudId ? 'FINGERSPOT_CLOUD_ID=' + shQuote(cloudId) + ' ' : '';
      var line =
        '*/5 * * * * cd ' + pathHint + ' && ' +
        cloudEnv +
        'FINGERSPOT_CLOUD_DAYS=1 bash scripts/cron-fingerspot-cloud-sync.sh >/dev/null 2>&1';
      var txt = document.getElementById('cronFingerspotCloudExample');
      if (txt) {
        txt.value =
          line +
          '\n\n# Varian otomatis rentang hari terakhir: FINGERSPOT_CLOUD_DAYS=1 hari ini; FINGERSPOT_CLOUD_DAYS=2 kemarin + hari ini.\n' +
          '*/5 * * * * cd ' + pathHint + ' && ' + cloudEnv + 'FINGERSPOT_CLOUD_DAYS=2 bash scripts/cron-fingerspot-cloud-sync.sh >/dev/null 2>&1\n\n' +
          '# Varian rentang tanggal manual (skrip memecah query Fingerspot maksimal 2 hari per request):\n' +
          '# */5 * * * * cd ' + pathHint + ' && ' + cloudEnv + 'FINGERSPOT_CLOUD_START_DATE=YYYY-MM-DD FINGERSPOT_CLOUD_END_DATE=YYYY-MM-DD bash scripts/cron-fingerspot-cloud-sync.sh >/dev/null 2>&1\n\n' +
          '# Cek log\n# tail -n 100 storage/logs/cron-fingerspot-cloud-sync.log';
      }
      return line;
    }

    var btnBuild = document.getElementById('cronBuild');
    if (btnBuild) btnBuild.addEventListener('click', buildCronLine);
    var btnCopy = document.getElementById('cronCopy');
    if (btnCopy) btnCopy.addEventListener('click', function () {
      var line = buildCronLine();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(line).then(function () { App.toast('Contoh cron disalin.', 'success'); }).catch(function () { fallbackCopy(line); });
      } else {
        fallbackCopy(line);
      }
    });
    function fallbackCopy(text) {
      var ta = document.getElementById('cronExample');
      if (ta) { ta.focus(); ta.select(); try { document.execCommand('copy'); App.toast('Contoh cron disalin.', 'success'); return; } catch (e) {} }
      App.toast('Gagal copy otomatis, silakan salin manual.', 'warning');
    }

    var btnFingerspotCloudBuild = document.getElementById('cronFingerspotCloudBuild');
    if (btnFingerspotCloudBuild) btnFingerspotCloudBuild.addEventListener('click', buildFingerspotCloudCronLine);
    var btnFingerspotCloudCopy = document.getElementById('cronFingerspotCloudCopy');
    if (btnFingerspotCloudCopy) btnFingerspotCloudCopy.addEventListener('click', function () {
      var line = buildFingerspotCloudCronLine();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(line).then(function () { App.toast('Contoh Fingerspot Cloud cron disalin.', 'success'); }).catch(function () { fallbackCopyFingerspotCloud(line); });
      } else {
        fallbackCopyFingerspotCloud(line);
      }
    });
    function fallbackCopyFingerspotCloud(text) {
      var ta = document.getElementById('cronFingerspotCloudExample');
      if (ta) { ta.value = text; ta.focus(); ta.select(); try { document.execCommand('copy'); App.toast('Contoh Fingerspot Cloud cron disalin.', 'success'); return; } catch (e) {} }
      App.toast('Gagal copy otomatis, silakan salin manual.', 'warning');
    }

    var startBtn = document.getElementById('cronStartScheduler');
    if (startBtn) startBtn.addEventListener('click', function () {
      api.post('/devices/scheduler', { enabled: true }).then(function (res) { App.toast(res.message || 'Scheduler dinyalakan.', 'success'); loadStatus(); }).catch(function (err) { App.toast(err.message, 'error'); });
    });
    var stopBtn = document.getElementById('cronStopScheduler');
    if (stopBtn) stopBtn.addEventListener('click', function () {
      api.post('/devices/scheduler', { enabled: false }).then(function (res) { App.toast(res.message || 'Scheduler dimatikan.', 'success'); loadStatus(); }).catch(function (err) { App.toast(err.message, 'error'); });
    });
    var syncNow = document.getElementById('cronSyncNow');
    if (syncNow) syncNow.addEventListener('click', function () {
      syncNow.disabled = true;
      api.post('/devices/sync-all', { regenerate_days: 2 }).then(function (res) {
        App.toast(res.message || 'Sync dijalankan.', 'info');
        setTimeout(loadStatus, 1500);
      }).catch(function (err) { App.toast(err.message, 'error'); }).finally(function(){ syncNow.disabled = false; });
    });
    var refresh = document.getElementById('cronRefreshStatus');
    if (refresh) refresh.addEventListener('click', loadStatus);

    buildCronLine();
    buildFingerspotCloudCronLine();
    loadStatus();
  }

  function paintBackup(box) {
    box.innerHTML =
      '<div class="card">' +
        '<div class="card-header"><div><h2 class="card-title">Backup &amp; Restore Database</h2>' +
        '<p class="card-subtitle">Khusus admin. File tersimpan di server + bisa diunduh.</p></div>' +
        '<div class="btn-group">' +
          '<button class="btn primary" id="bkNow">Buat Backup Sekarang</button>' +
          '<button class="btn" id="bkReload">&#8635; Muat Ulang</button>' +
        '</div></div>' +
        '<div class="card-body">' +
          '<div class="callout warning"><strong>Restore menimpa seluruh data.</strong> ' +
          'Sistem otomatis buat backup pra-restore + matikan sync selama proses. ' +
          'Untuk restore wajib ketik persis nama database sebagai konfirmasi.</div>' +
          '<div class="form-grid">' +
            '<div class="field"><label>Upload file .sql ke server</label><input type="file" id="bkFile" accept=".sql"></div>' +
            '<div class="field" style="align-self:end"><label>&nbsp;</label><button class="btn" id="bkUpload">Upload</button></div>' +
          '</div>' +
        '</div>' +
        '<div class="card-body tight" id="bkBody">' + App.loading('Memuat daftar backup...') + '</div>' +
      '</div>';
    document.getElementById('bkReload').addEventListener('click', loadBackup);
    document.getElementById('bkNow').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Membuat backup...';
      api.post('/backup', {})
        .then(function () { App.toast('Backup selesai dan terunduh otomatis.', 'success'); loadBackup(); })
        .catch(function (err) { App.toast(err.message, 'error'); })
        .then(function () { btn.disabled = false; btn.textContent = 'Buat Backup Sekarang'; });
    });
    document.getElementById('bkUpload').addEventListener('click', function () {
      var file = document.getElementById('bkFile').files[0];
      if (!file) { App.toast('Pilih file .sql dulu.', 'error'); return; }
      var form = new FormData();
      form.append('file', file);
      api.upload('/backup/upload', form)
        .then(function () { App.toast('File terupload ke server.', 'success'); loadBackup(); })
        .catch(function (err) { App.toast(err.message, 'error'); });
    });
    loadBackup();
  }

  function loadBackup() {
    var box = document.getElementById('bkBody');
    if (!box) return;
    box.innerHTML = App.loading('Memuat daftar backup...');
    api.get('/backup')
      .then(function (res) {
        var d = res.data || {};
        var files = d.files || [];
        box.innerHTML = App.table([
          { key: 'file', label: 'File' },
          { key: 'size', label: 'Ukuran', align: 'right', render: function (r) { return App.fmtBytes(r.size); } },
          { key: 'created_at', label: 'Dibuat', render: function (r) { return esc(App.fmtDateTime(r.created_at)); } },
          { key: 'aksi', label: '', width: '260px', render: function (r) {
            var protected_ = String(r.name || '').indexOf('pre-restore-') === 0;
            return '<div class="btn-group">' +
              '<button class="btn sm" data-bk="download" data-name="' + esc(r.name) + '">Unduh</button>' +
              '<button class="btn sm primary" data-bk="restore" data-name="' + esc(r.name) + '">Restore</button>' +
              (protected_ ? '' : '<button class="btn sm danger" data-bk="delete" data-name="' + esc(r.name) + '">Hapus</button>') +
            '</div>';
          } },
        ], files, { empty: 'Belum ada backup. Klik "Buat Backup Sekarang".', emptyIcon: '&#128193;' }) +
        '<div class="small faint" style="padding:8px 12px">Database: ' + esc(d.database || '-') +
          ' | Backup pra-restore dilindungi dari hapus UI.</div>';
        box.querySelectorAll('[data-bk]').forEach(function (b) {
          b.addEventListener('click', function () {
            var name = b.getAttribute('data-name');
            var act = b.getAttribute('data-bk');
            if (act === 'download') downloadBackup(name);
            else if (act === 'delete') deleteBackup(name);
            else if (act === 'restore') restoreBackup(name);
          });
        });
      })
      .catch(function (err) {
        box.innerHTML = '<div class="empty-state"><div class="big">&#9888;</div><div>' +
          esc(err.status === 403 ? 'Halaman Backup khusus role admin.' : err.message) + '</div></div>';
      });
  }

  function downloadBackup(name) {
    api.download('/backup/download/' + encodeURIComponent(name))
      .then(function (res) {
        var url = URL.createObjectURL(res.blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = res.filename || (name + '.sql');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      })
      .catch(function (err) { App.toast('Gagal mengunduh: ' + err.message, 'error'); });
  }

  function deleteBackup(name) {
    App.confirm({
      title: 'Hapus file backup',
      heading: 'Hapus ' + name + '.sql?',
      message: 'File di server ikut terhapus. Data database tidak berubah.',
      danger: true,
      confirmLabel: 'Ya, Hapus',
      onConfirm: function () {
        api.del('/backup/' + encodeURIComponent(name))
          .then(function () { App.toast('File backup dihapus.', 'success'); loadBackup(); })
          .catch(function (err) { App.toast(err.message, 'error'); });
      },
    });
  }

  function restoreBackup(name) {
    App.modal({
      title: 'Restore database',
      bodyHtml:
        '<div class="callout danger"><strong>Restore menimpa seluruh data dari ' + esc(name) + '.sql.</strong> ' +
        'Backup pra-restore otomatis dibuat. Sync dimatikan selama proses.</div>' +
        '<div class="field"><label>Ketik nama database untuk konfirmasi <span class="req">*</span></label>' +
        '<input type="text" id="bkConfirm" placeholder="nama database" autocomplete="off"></div>',
      actions: [
        { label: 'Batal' },
        { label: 'Restore Sekarang', className: 'danger', value: 'go' },
      ],
      onAction: function (value, el) {
        if (value !== 'go') return true;
        var confirm = el.querySelector('#bkConfirm').value.trim();
        if (!confirm) { App.toast('Ketik nama database dulu.', 'error'); return false; }
        el.closeModal();
        App.toast('Restore berjalan, jangan tutup halaman...', 'info');
        api.post('/backup/restore', { name: name, confirm: confirm })
          .then(function (res) {
            var d = res.data || {};
            App.toast('Restore selesai: ' + d.executed + ' statement. Pra-restore: ' + (d.preBackup || '-'), 'success');
            loadBackup();
          })
          .catch(function (err) { App.toast(err.message, 'error'); });
        return true;
      },
    });
  }

  function bindSave() {
    var btn = document.getElementById('setSave');
    if (!btn) return;
    btn.onclick = function () {
      if (!App.can('settings:write')) { App.toast('Tidak punya hak akses.', 'error'); return; }
      var body = document.getElementById('setBody');
      var payload = compact({
        app_name: getVal(body, '#app_name'),
        company_name: getVal(body, '#company_name'),
        timezone: getVal(body, '#timezone'),
        late_reminder_time: getVal(body, '#late_reminder_time'),
        daily_notify_time: getVal(body, '#daily_notify_time'),
        monthly_report_day: numVal(body, '#monthly_report_day', 1),
        attendance_cutoff_time: getVal(body, '#attendance_cutoff_time'),
        default_late_tolerance: numVal(body, '#default_late_tolerance', 10),
        max_daily_work_minutes: numVal(body, '#max_daily_work_minutes', 600),
        backfill_days: numVal(body, '#backfill_days', 30),
        use_global_when_no_shift: chkVal(body, '#use_global_when_no_shift'),
        global_work_days: syncWorkDays(),
        global_check_in: orDefault(getVal(body, '#global_check_in'), '08:00'),
        global_check_out: orDefault(getVal(body, '#global_check_out'), '17:00'),
        global_saturday_enabled: chkVal(body, '#global_saturday_enabled'),
        global_saturday_check_out: orDefault(getVal(body, '#global_saturday_check_out'), '15:30'),
        global_late_tolerance: numVal(body, '#global_late_tolerance', 10),
        global_break_start: orDefault(getVal(body, '#global_break_start'), ''),
        global_break_end: orDefault(getVal(body, '#global_break_end'), ''),
        holiday_sync_enabled: chkVal(body, '#holiday_sync_enabled'),
        holiday_sync_interval_days: numVal(body, '#holiday_sync_interval_days', 30),
        holiday_sync_years_ahead: numVal(body, '#holiday_sync_years_ahead', 1),
        sync_enabled: chkVal(body, '#sync_enabled'),
        sync_interval_minutes: numVal(body, '#sync_interval_minutes', 5),
        device_timeout_ms: numVal(body, '#device_timeout_ms', 20000),
        device_clear_log_after_sync: chkVal(body, '#device_clear_log_after_sync'),
        push_port: numVal(body, '#push_port', 3001),
        push_auth_token: getVal(body, '#push_auth_token'),
        mail_enabled: chkVal(body, '#mail_enabled'),
        mail_host: getVal(body, '#mail_host'),
        mail_port: numVal(body, '#mail_port', 587),
        mail_secure: chkVal(body, '#mail_secure'),
        mail_user: getVal(body, '#mail_user'),
        mail_pass: getVal(body, '#mail_pass'),
        mail_from: getVal(body, '#mail_from'),
        whatsapp_enabled: chkVal(body, '#whatsapp_enabled'),
        whatsapp_provider: getVal(body, '#whatsapp_provider'),
        whatsapp_self_autostart: chkVal(body, '#whatsapp_self_autostart'),
        whatsapp_self_min_delay_ms: numVal(body, '#whatsapp_self_min_delay_ms', 4000),
        whatsapp_self_max_delay_ms: numVal(body, '#whatsapp_self_max_delay_ms', 9000),
        whatsapp_self_per_minute: numVal(body, '#whatsapp_self_per_minute', 12),
        whatsapp_self_daily_limit: numVal(body, '#whatsapp_self_daily_limit', 300),
        whatsapp_url: getVal(body, '#whatsapp_url'),
        whatsapp_token: getVal(body, '#whatsapp_token'),
        whatsapp_target: getVal(body, '#whatsapp_target'),
        whatsapp_field_target: getVal(body, '#whatsapp_field_target'),
        whatsapp_field_message: getVal(body, '#whatsapp_field_message'),

        login_rate_limit_enabled: chkVal(body, '#login_rate_limit_enabled'),
        login_free_attempts: numVal(body, '#login_free_attempts', 5),
        login_lock_threshold: numVal(body, '#login_lock_threshold', 10),
        login_lock_seconds: numVal(body, '#login_lock_seconds', 900),

        fingerspot_cloud_enabled: chkVal(body, '#fingerspot_cloud_enabled'),
        fingerspot_cloud_api_url: getVal(body, '#fingerspot_cloud_api_url') || 'https://developer.fingerspot.io/api',
        fingerspot_cloud_token: getVal(body, '#fingerspot_cloud_token'),
        fingerspot_cloud_webhook_secret: getVal(body, '#fingerspot_cloud_webhook_secret'),
        fingerspot_cloud_cloud_id: getVal(body, '#fingerspot_cloud_cloud_id'),

        google_sheets_enabled: chkVal(body, '#google_sheets_enabled'),
        google_sheets_spreadsheet_id: getVal(body, '#google_sheets_spreadsheet_id'),
        google_sheets_sheet_name: getVal(body, '#google_sheets_sheet_name'),
        google_sheets_service_account_json: getVal(body, '#google_sheets_service_account_json'),
      });

      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Menyimpan...';
      api.put('/settings', payload)
        .then(function (res) {
          // Server bisa memberi tahu bahwa ada pengaturan yang baru berlaku
          // setelah restart, jadi pesan baliknya dipakai apa adanya.
          App.toast(res.message || 'Pengaturan berhasil disimpan.', 'success');
        })
        .catch(function (err) { App.toast(err.message, 'error'); })
        .then(function () { btn.disabled = false; btn.textContent = 'Simpan Perubahan'; });
    };
  }

  /* Field yang tidak ada di tab aktif dikembalikan `undefined`, lalu dibuang
     dari payload. Tanpa ini, checkbox tab lain terkirim `false` dan diam-diam
     mematikan pengaturan yang tidak sedang ditampilkan. */
  function getVal(root, sel) {
    var el = root.querySelector(sel);
    return el ? el.value : undefined;
  }
  function numVal(root, sel, def) {
    var v = getVal(root, sel);
    if (v === undefined) return undefined;
    if (v === '') return def;
    var n = Number(v);
    return isFinite(n) ? n : def;
  }
  function chkVal(root, sel) {
    var el = root.querySelector(sel);
    return el ? el.checked : undefined;
  }

  /** Nilai cadangan hanya dipakai bila fieldnya benar-benar ada di tab ini. */
  function orDefault(value, fallback) {
    if (value === undefined) return undefined;
    return value === '' ? fallback : value;
  }

  /** Buang key yang bernilai undefined supaya tidak menimpa nilai tersimpan. */
  function compact(obj) {
    var out = {};
    Object.keys(obj).forEach(function (k) {
      if (obj[k] !== undefined) out[k] = obj[k];
    });
    return out;
  }
})();
