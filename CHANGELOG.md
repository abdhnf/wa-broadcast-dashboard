# Changelog

Semua perubahan penting pada `wa-broadcast-dashboard` didokumentasikan di file ini.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/).

Dashboard ini adalah antarmuka operator untuk gateway `wa-api`. Perubahan yang
menyentuh perilaku pengiriman (status antrean, jeda, opt-in) harus
dicatat di sini karena berdampak langsung ke broadcast yang sedang berjalan.

---

## [Unreleased] — Export XLSX antrean broadcast

Butuh `npm install` (dependency baru `exceljs`). Tidak ada migrasi.

### Added

- Tombol **Export** di tiap baris daftar broadcast dan **Export XLSX** di tampilan antrean.
  File bergaya berisi sheet Ringkasan (info broadcast, hasil per kategori, tingkat
  berhasil/dibaca, rincian per status & per sesi), Semua Penerima (status terbaru, sesi, jam
  tiap status dalam waktu lokal, alasan gagal, jumlah percobaan, message ID, isi pesan,
  variabel personalisasi), Gagal, dan Belum Selesai. Header beku, autofilter, zebra, warna
  per kategori status.
- Data export diambil ulang dari wa-api (seluruh pesan batch, per 200 baris) lalu digabung
  dengan queue lokal, sehingga draft yang belum diserahkan dan nomor yang hanya ada di wa-api
  ikut tercantum. `exceljs` dimuat dinamis (chunk terpisah) hanya saat export.
- Test `tests/js/exportBroadcast.test.js` (penggabungan baris, ringkasan, paging, isi & gaya
  workbook).

## [Unreleased] — Banner sesi pengirim terputus & pindah antrean

Butuh wa-api dengan field `koneksi`/`tertahanKoneksi` di `GET /sessions/:id/queue/status`, `sesiTertahan` di
ringkasan batch, `POST /sessions/:id/queue/move`, dan setelan Auto-Rotate `pindahSaatPutus`.

### Added

- Halaman Blast: banner saat sesi pengirim terputus (menyambung ulang, berhenti, atau logout) dengan jumlah pesan
  menunggu dan tombol **Sambungkan ulang**. Antrean tidak dijeda; broadcast lanjut sendiri setelah tersambung.
- Banner kini satu per sesi putus yang memegang pesan broadcast (dari `sesiTertahan` ringkasan batch), sehingga
  broadcast Auto-Rotate juga terpantau. Sebelumnya mode Auto-Rotate hanya memantau sesi pertama yang tersambung.
- Tindakan darurat di banner: **Scan ulang QR** (membuka panel wa-api langsung ke alur QR sesi itu),
  **Pindahkan sekarang** (dialog pilih Auto-Rotate atau nomor tertentu; hanya pesan broadcast ini), dan
  **Jeda broadcast**.
- Dashboard: switch **Pindahkan antrean saat sesi putus** (default mati) di samping Auto-Rotate Sesi.
- Webhook `queue.stalled` dicatat sebagai peringatan dan `queue.moved` sebagai info di log.

## [Unreleased] — Bypass darurat kuota penerima baru

Butuh wa-api dengan `PUT /sessions/:id/antiban/kontak-baru-bypass`.

### Added

- Halaman Blast: saat broadcast tertahan kuota penerima baru, banner jeda menawarkan **Bypass
  darurat** (1, 4, atau 24 jam, alasan opsional). Berlaku hanya untuk broadcast yang dibuka, di
  semua sesi sasaran, dan mati sendiri. Kartu "Penerima baru hari ini" menampilkan status bypass
  dan tombol "Matikan bypass", atau "Bypass darurat sekarang…" untuk menyalakannya sebelum tertahan.
- Wizard broadcast langkah 3: opsi **Bypass darurat kuota penerima baru** (lama + alasan). Rencana
  disimpan di browser per broadcast dan baru dinyalakan saat **Mulai Blast**, supaya batas waktunya
  dihitung dari mulai kirim. Kalau gagal dinyalakan, broadcast tetap jalan dengan kuota biasa.
- Pratinjau "Status penerima" di wizard menyebut bypass yang aktif atau yang direncanakan.

## [Unreleased] — Sinkron otomatis status broadcast

Insiden prod 2–3 Des 2026: 10 broadcast tertahan di `in_progress` padahal batch
wa-api sudah selesai, karena `completed` hanya ditulis browser saat detail
broadcast dibuka, dan angka diterima/dibaca 0 karena webhook terdaftar di akun
lain. Butuh wa-api yang punya `GET /api/v1/service/batches/:id/summary` +
`SERVICE_READ_KEY`. Tidak ada migrasi.

### Added

- Halaman list broadcast menyinkronkan broadcast `in_progress`/`paused` dengan
  summary wa-api saat dibuka dan lewat tombol **Sinkronkan** (maks. 3 paralel,
  dibatalkan saat pindah halaman). Indikator "Menyinkronkan…", badge **Perlu
  dicek** (batch milik akun lain / tidak ditemukan; status tidak diubah) dan
  **Gagal sinkron** per broadcast.
- Command `wa:sinkron-broadcast` (`--dry-run`, `--semua`, `--id=*`,
  `--menit=10`), dijadwalkan tiap 5 menit. Memakai kunci layanan baca-saja
  `WA_API_SERVICE_KEY` dan mencocokkan pemilik batch (`ownerUserId`) dengan
  pemilik broadcast sebelum menulis.
- Webhook `message.status` didaftarkan otomatis ke akun wa-api tiap pengguna saat
  masuk (`WA_WEBHOOK_URL`), sehingga isolasi per akun tetap terjaga.
- Test JS `npm run test:js` (node:test, tanpa dependency baru).

### Changed

- Aturan sinkron dipindah ke `lib/sinkronBroadcast.js` dan dipakai halaman list
  maupun detail. Angka `deliveredCount`/`readCount` kini juga diambil dari summary.
- Dialog "lanjutkan broadcast terhenti" baru dievaluasi SETELAH sinkron selesai;
  item yang sudah ada di wa-api tidak dianggap draft, dan broadcast yang gagal
  sinkron / milik akun lain tidak ditawarkan (anti kirim ganda).
- Webhook `message.status` tidak lagi menaikkan angka per event bila sinkron
  server aktif; ia memicu sinkron broadcast terkait (maks. 1×/30 detik).

### Fixed

- `messageId` dan `error` item queue tidak pernah tersimpan (dibuang
  `validate()`), sehingga setelah reload item yang sudah diserahkan terbaca
  sebagai draft.

---

## [Unreleased] — Chatbot dengan balasan template

Butuh wa-api versi yang punya `PUT/DELETE /api/v1/chatbot/templates/:id` dan
`replyMessage` di aturan chatbot. Deploy wa-api dulu. Tidak ada migrasi.

### Added

- Menu **Chatbot**: daftar aturan balas otomatis di wa-api (pemicu, balasan, prioritas, sakelar
  aktif), tambah/ubah aturan kata kunci dengan balasan **dari template** (teks, media, lokasi,
  dengan pratinjau) atau teks manual, hapus, dan "Coba aturan" (simulasi tanpa mengirim).
  Alur bertingkat ditampilkan saja; diubah di panel wa-api. Aturan yang templatenya sudah
  dihapus ditandai "Template dihapus".
- Templates: penanda "Chatbot ×N" untuk template yang dipakai bot; hapus template yang dipakai
  meminta konfirmasi.

### Changed

- Ubah template memperbarui salinan isinya di aturan chatbot wa-api
  (`PUT /chatbot/templates/:id`); hapus template menonaktifkan aturan yang memakainya. Bila
  wa-api tidak terjangkau, template tetap tersimpan dan respons membawa `chatbot.error`
  yang ditampilkan di halaman Templates.

### Fixed

- `file_name` template tidak pernah tersimpan (kolom tidak ada di `$fillable`), sehingga
  dokumen terkirim tanpa nama berkas aslinya.

## [Unreleased] — Multi segmen, pagination broadcast, dashboard bergrafik

Perlu `php artisan migrate` (kolom baru `wa_campaigns.target_groups`).

### Added

- Wizard broadcast: pilih **beberapa segmen** sekaligus (daftar centang + "Pilih
  semua"), dengan jumlah kontak unik. Disimpan di `targetGroups`; `groupName`
  berisi label gabungan. "Muat Kontak Segmen" dan Edit ikut membaca semua segmen;
  broadcast lama (satu segmen) tetap terbaca dari `groupName`.
- Pagination daftar broadcast (10/20/50 per halaman).
- Dashboard: panel "Perlu perhatian", pilihan rentang 7/14/30 hari, KPI dengan
  perbandingan periode sebelumnya (berhasil, sampai, dibaca, gagal), grafik pesan
  per hari, rincian status, dan aktivitas 24 jam terakhir. Grafik dibuat tanpa
  pustaka tambahan (`components/charts.jsx`), dengan tooltip dan tampilan tabel.
  Warna seri biru/merah (`--color-chart-ok/fail`) lolos uji buta warna.
- Kuota pengiriman pindah dari Overview ke sidebar, di atas info akun
  (`components/QuotaCard.jsx`, dimuat ulang tiap 60 detik dan saat pindah halaman;
  saat sidebar diciutkan tampil persentase). Kartu rata-rata jeda dihapus.

### Fixed

- Centang "penerima sudah mengenal" (`optIn`) saat membuat broadcast baru tidak
  ikut tersimpan karena tidak diteruskan `app.jsx` ke API.

## [Unreleased] — Penerima dikenal & broadcast bertanda

Butuh wa-api dengan endpoint `POST /sessions/:id/kontak-dikenal` dan setelan
`kontakDitandai` (perubahan wa-api di working tree, 2 Des 2026).

### Changed

- Centang opt-in kini **"Penerima sudah mengenal nomor pengirim ini"** (field `opt_in`
  tetap; tidak perlu migrasi). Saat dicentang, wizard menampilkan pilihan perlakuan
  penerima yang belum dikenal: **Dilonggarkan 3×** atau **Ikut batas umum sesi**, dengan
  keterangan masing-masing; diterapkan ke sesi terpilih atau seluruh pool Auto-Rotate.
- Kartu **Penerima baru hari ini** menjelaskan kuota yang berlaku untuk broadcast
  bertanda (termasuk bila kelonggaran dicabut setelah 463/475) dan bisa mengganti mode.
- Badge kampanye "Penerima setuju" menjadi "Penerima mengenal".

### Added

- Langkah 3 wizard: ringkasan **"X dikenal · Y baru"** untuk sesi terpilih (dikenal =
  pernah chat atau punya token kontak tepercaya WhatsApp), kuota penerima baru yang
  berlaku, dan perkiraan berapa hari penerima baru habis. Untuk Auto-Rotate ditampilkan
  catatan bahwa status dikenal dicek per sesi saat dikirim.
- Halaman Kontak: pilihan **"Dikenal oleh <nomor pengirim>"** dengan badge Dikenal/Baru
  per kontak dan saringan Dikenal/Belum dikenal.
- `lib/api.js`: `checkKnownContacts(sessionId, phones)` (dipecah per 1000 nomor).

## [Unreleased] — Alur masuk & sesi login

Hasil audit dari sesi wa-api. Butuh wa-api dengan PIN brute-force guard dan kuota
efektif (perubahan wa-api di working tree setelah 566e1ad).

### Fixed

- **Link milik akun lain diabaikan.** Token link peluncuran disimpan saat login
  (`wa_blast_launch_token`). Dashboard yang dibuka dengan `?token=` berbeda keluar
  dan menampilkan form PIN untuk link itu; token sama tetap masuk tanpa PIN.
- **401 tidak membawa ke form PIN.** `lib/api.js` mengirim event `wa-blast:auth-expired`
  dari semua jalur (wa-api, CRM, unggah); `app.jsx` mengosongkan state, kembali ke
  `/auth/launch?token=<token tersimpan>`, dan menampilkan "Sesi berakhir, masukkan PIN
  lagi". Berlaku juga saat API key dirotasi dari panel (teruji: ±15 detik).
- **403 biasa tidak lagi me-logout.** `ApiError.isUnauthorized` hanya untuk 401 atau
  403 yang menyebut akun di-suspend; ada `isForbidden` untuk 403 lain.
- API CRM Laravel membalas **503** (bukan 401) saat wa-api tidak terjangkau/5xx/alamat
  kosong, dan **403** dengan pesan wa-api saat akun di-suspend. Sebelumnya gangguan
  wa-api akan mengeluarkan semua pengguna.
- Mode dev: modul entry dimuat dua kali oleh HMR Vite (self-import `app.jsx?t=`),
  `createRoot` terpanggil dua kali. Root dipakai ulang dan pembacaan sesi awal disimpan
  sekali per muat halaman.

### Changed

- Form PIN menampilkan pesan server apa adanya ("Sisa N percobaan", "dikunci 15
  menit", akun di-suspend). Saat 429 tombol dinonaktifkan dengan hitung mundur.
  Pesan fallback tidak lagi menyebut port.
- Kartu kuota Dashboard: "Periode baru mulai saat pesan berikutnya" bila
  `quotaResetAt` null, sisa kuota dari `remainingInPeriod`, nama periode dalam
  bahasa Indonesia. Field `remainingInPeriod` yang tidak ada tidak lagi dianggap
  "tanpa batas".

---

## [Unreleased] — Jam kirim & aturan anti-ban dari wa-api 566e1ad, tabel antrean dirapikan

### Added

- Panel **Aturan anti-ban** di tampilan antrean, dari `GET /sessions/:id/antiban/settings`:
  jam kirim (preset/khusus sesi, buka/tutup, kapan dibuka lagi), pesan terkirim hari
  ini dan jam ini terhadap batasnya, penerima baru hari ini, dan pemanasan nomor.
  Kartu yang sedang menahan pengiriman diberi warna peringatan.
- Sakelar **Abaikan jam kirim** (dengan dialog konfirmasi) dan modal **Atur jam**
  (jendela khusus sesi, atau "Ikuti preset"), lewat `PATCH .../antiban/settings`
  `{ jamKirim }`. Di mode Auto-Rotate berlaku ke semua sesi terhubung.
- Banner jeda membedakan jeda jam kirim (`pauseBatchOnly`: hanya broadcast yang
  ditahan) dan menawarkan tombol Abaikan jam kirim; badge header "Menunggu jam kirim".
- Hitung mundur jeda per pesan di kolom Status (ikon jam berputar + bilah progres),
  memakai `pacingSince` dan `serverNow`; polling 2,5 detik selama ada pesan berjalan.

### Changed

- Tabel antrean: kolom "Broadcast / Pesan" dan "Variabel Khusus" digabung menjadi
  "Pesan"; status dan jamnya satu baris (tanggal lengkap di tooltip); tombol aksi
  menjadi ikon dengan tooltip dan `aria-label`.
- Ganti preset memakai `PATCH .../antiban/settings` (tidak menghapus jam kirim khusus
  sesi). Keterangan preset diambil dari angka wa-api; badge preset yang dobel dengan
  dropdown dihapus; preset Custom ditampilkan bila aktif.
- Status sesi pengirim di header antrean kini nyata (sebelumnya selalu "Terkoneksi").
- Jeda level sesi tidak lagi mengubah tombol header menjadi "Lanjutkan Antrean"
  (tombol itu membuka jeda batch, jadi tidak berpengaruh pada jeda sesi).
- Polling antrean berhenti saat broadcast selesai (`summary.done` untuk batch yang
  dibuka); status dibaca terbaru lewat tombol Refresh Status. Retry, Start, atau
  Kirim Sisa Target menghidupkannya lagi. Saat dijeda polling tiap 15 detik
  (sebelumnya 5 detik terus-menerus, termasuk untuk broadcast yang sudah selesai).
- Label opt-in: "Semua penerima sudah setuju menerima pesan dari kami" dengan contoh
  dan angka batas dari preset; badge daftar "Penerima setuju".

### Fixed

- `AlertTriangle` dipakai di wizard langkah 3 tanpa di-import: halaman error saat
  sesi berprofil Fresh dipilih.

### Catatan deploy

- Butuh wa-api ≥ 566e1ad (`/antiban/settings`, `pacingSince`, `serverNow`,
  `pauseBatchOnly`). Tanpa migrasi baru.

---

## [Unreleased] — Sinkron dengan wa-api 50c1e13 + 226fad5, istilah "broadcast"

wa-api menyelesaikan tugas di `docs/tugas-wa-api-2026-12.md`: jeda/clear batch
kini menahan pesan pacing dan antrean prioritas, pesan ber-batch selalu antrean
normal, dan ada endpoint ringkasan/statistik. Dashboard menyesuaikan.

### Added

- Polling antrean broadcast memakai `GET /batches/:id/summary` (status seluruh
  penerima, `done`, `isPaused`) ditambah daftar `fields=lite` untuk halaman tabel.
  Statistik terkirim/gagal dan status **Selesai** kini dihitung atas semua
  penerima, bukan 50 nomor di halaman tabel; broadcast >50 penerima kini bisa selesai.
- Centang **opt-in** di wizard broadcast (kolom baru `wa_campaigns.opt_in`,
  migrasi `2026_12_01_000013`), diteruskan sebagai `optIn` ke `send-bulk`. Badge
  "Opt-in" di daftar broadcast.
- Info **Batas anti-ban** di tabel antrean: penerima baru hari ini / anggaran,
  jam kirim (dan kapan dibuka lagi), penghentian karena lonjakan blokir.
  Disegarkan tiap menit.
- Tombol **Lanjutkan Sesi** di banner jeda sesi, hanya untuk jeda manual
  (`pauseSource: 'manual'`). Banner menyebut asal jeda (operator/guard).
- Halaman Dashboard memakai `GET /messages/stats` (7 hari, per jam): Antrean
  Aktif, Terkirim Hari Ini, Tingkat Pengiriman, grafik 12 jam, dan daftar
  broadcast terbaru (dengan nama broadcast dari dashboard).
- Inbox: daftar percakapan dilengkapi `GET /inbound/conversations?chatType=private`
  (200 percakapan terbaru, `inboundCount` = jumlah seluruh pesan masuk). Jendela
  arsip `/inbound` dipangkas dari 3 ke 1 halaman; jenis pesan terakhir tetap dari situ.
- Tes: `CampaignOptInTest` (2), penggabungan percakapan (unit + fitur).

### Changed

- Istilah **"kampanye" diganti "broadcast"** di seluruh teks UI, pesan galat
  backend, alasan jeda yang dikirim ke wa-api, dan komentar kode.
- Pilihan **Prioritas Antrean** (Normal/High) di wizard dan badge "High" dihapus:
  wa-api selalu memasukkan pesan ber-`batchId` ke antrean normal. Kirim ulang
  satuan dan penyerahan satu per satu juga tidak lagi mengirim `priority`.
- Estimasi durasi di wizard memakai jeda rata-rata 30 detik (preset Broadcast
  15-45 detik) dan menyebut kuota harian/jam kirim. Label preset di toolbar
  disesuaikan.

### Removed

- **Whitelist penerima** (toggle "Penerima lolos handshake" dan kolom Whitelist)
  beserta `fetchBatchApproval`/`approveBatchRecipients`/`revokeBatchApproval`:
  `contact-graph/batch` wa-api tidak berpengaruh lagi sejak anggaran kontak baru.

### Catatan deploy

- Jalankan `php artisan migrate --force` (kolom `opt_in`).
- Butuh wa-api ≥ 226fad5. Pada wa-api lama, `/batches/:id/summary` dan
  `/messages/stats` 404: tabel antrean dan Dashboard akan menampilkan galat.

---

## [Unreleased] — Media template permanen, Inbox dari arsip wa-api, Info Koneksi

Tindak lanjut audit `docs/audit-fungsi-halaman-2026-12.md` (temuan #1, #5, #7,
#13, #15) sesuai keputusan: media di Laravel, Inbox langsung dari arsip
`/inbound`, Settings dipangkas menjadi info koneksi.

### Added

- **`POST /api/crm/media`** (`CrmController::uploadMedia`): unggah media
  template ke disk `public` Laravel (`storage/app/public/media/<hash-user>/`,
  nama UUID, maks 16 MB, daftar putih MIME berdasarkan isi berkas; SVG/HTML
  ditolak). wa-api mengunduhnya dari `APP_URL/storage/...` saat mengirim.
- Pembersihan berkas: media lokal dihapus saat template dihapus atau medianya
  diganti, kecuali masih dipakai template lain milik pengguna yang sama.
- Penanda `mediaEphemeral` pada template yang medianya masih di
  `/api/v1/media/` wa-api (TTL 6 jam). Templates menampilkan "Media
  kedaluwarsa, unggah ulang", dan Broadcast menolak memulai blast dengan
  template seperti itu.
- Inbox diperbarui otomatis tiap 20 detik selama tab terlihat (daftar dan utas
  yang terbuka); utas tidak menggulir sendiri bila isinya tidak berubah.
- Tes: `TemplateMediaTest` (8), Inbox ditulis ulang untuk sumber wa-api,
  termasuk pesan grup tidak bercampur dan token OTP disamarkan.

### Changed

- **Inbox membaca arsip `/inbound` wa-api**, bukan `wa_inbound_messages`.
  Hanya `chatType=private`: arsip wa-api juga memuat pesan grup dengan
  `fromPhone` pengirimnya, dan endpoint `/inbound/conversation(s)` tidak bisa
  menyaringnya. Daftar percakapan disusun dari jendela 600 pesan masuk terbaru
  (cache 15 detik) ditambah ringkasan pesan keluar. Token OTP disamarkan di
  server sebelum dikirim ke browser.
- **Webhook `message.received` hanya untuk Reverse OTP**: pesan tidak lagi
  disalin ke `wa_inbound_messages`. Tabel dan barisnya dibiarkan sebagai arsip
  historis.
- **Balasan Inbox dikirim `priority: 'high'`** sehingga tidak antre di belakang
  blast dan tidak ikut tertahan jeda kampanye.
- **Settings → "Info Koneksi"**: hanya menampilkan URL API, API key tersamar,
  akun, daftar sesi, URL dashboard, dan URL webhook untuk didaftarkan di
  wa-api. Form pengaturan gateway (Google OAuth, pendaftaran) dihapus; diubah
  lewat panel wa-api. Panduan origin/callback Google yang keliru ikut hilang.
- `MediaUploadField` menerima `uploader`; Templates memakai storage dashboard,
  Playground tetap memakai `/media/upload` wa-api (sekali kirim).

### Removed

- `php artisan inbox:backfill` beserta tesnya dan konfigurasi
  `WA_API_BACKFILL_KEY`: tidak ada lagi tabel lokal yang perlu diisi.
- `fetchRemoteSettings()` / `updateRemoteSettings()` di `lib/api.js`.

### Catatan operasional

- **Wajib** `php artisan storage:link` di setiap instalasi, dan `APP_URL` harus
  bisa dijangkau server wa-api.
- Template media lama (URL `/api/v1/media/...`) harus diunggah ulang. Di dev
  ada 2 template seperti itu.
- Bila wa-api tidak terjangkau, Inbox menampilkan galat 502; tidak ada salinan
  lokal sebagai cadangan.

---

## [Unreleased] — Antrean kampanye: Start & Stop satuan

Menyesuaikan dashboard dengan wa-api `0c04e88` ("jeda semua, start & stop
satuan di Live Monitor").

### Added

- **Tombol Start per baris antrean** (`Broadcast.jsx`, `startMessage()` di
  `lib/api.js` → `POST /messages/:id/start`). Mengirim satu pesan `queued`/
  `pending` lebih dulu walau kampanye atau sesinya dijeda; pesan lain tetap
  tertahan. Guard anti-ban dan jeda aman tetap berlaku, jadi pesan bisa saja
  tetap `queued` bila guard menahannya.
- **Tombol Stop per baris antrean** (`cancelMessage()` →
  `POST /messages/:id/cancel`). Berlaku untuk `queued`/`pending`/`pacing`;
  pesan yang sedang pacing dibuang gateway tepat sebelum dikirim. Pesan yang
  dibatalkan bisa di-Retry.
- **Keterangan jeda level sesi.** Bila sesi pengirim dijeda dari Live Monitor
  wa-api atau oleh guard, alasannya tampil di atas tabel antrean, termasuk
  penanda `pauseAll` (balasan chatbot/inbox ikut tertahan). Tombol Lanjutkan di
  dashboard hanya membuka jeda kampanye, dan sekarang hal itu dijelaskan.

### Fixed

- **Stop kampanye tidak menghentikan pesan yang sedang pacing.**
  `POST /batches/:id/clear` hanya mengosongkan antrean blast di memori gateway,
  sehingga pesan dalam jeda aman (sampai 60 detik) tetap terkirim, dan pesan
  kampanye berprioritas tinggi tidak tersentuh sama sekali. Setelah
  `clearBatch`, dashboard kini membatalkan sisa pesan batch satu per satu
  (`cancelBatchLeftovers()`), dan melaporkan pesan yang tidak bisa dihentikan.

### Catatan

- Start/Stop hanya muncul untuk baris yang status dan id pesannya terbaca dari
  gateway, bukan dari tebakan lokal.
- **Jeda kampanye belum menahan pesan yang sedang pacing.** Pemeriksaan ulang
  sebelum kirim di wa-api hanya melihat jeda sesi, bukan jeda batch. Perbaikan
  ini ada di sisi wa-api; dashboard tidak bisa menutupnya.

---

## [Unreleased] — Inbox: sesi aktif, balasan, satu alur

Penyempurnaan Inbox setelah dipakai: menyembunyikan sesi yang sudah dihapus,
menamai pilihan sesi, menambah editor balasan, dan menghapus pemisahan
Masuk/Terkirim supaya percakapan mengalir seperti aplikasi chat.

### Added

- **Balasan langsung dari Inbox.** Editor teks dengan toolbar pemformatan
  WhatsApp (tebal/miring/coret/monospace, emoji, spintax, variabel) yang sama
  dengan Playground. Enter mengirim, Shift+Enter menambah baris. Pengiriman
  memakai jalur yang sudah ada (`POST /messages/send`), lalu riwayat dimuat
  ulang supaya status yang tampil adalah status asli gateway — bukan tebakan
  lokal.
- **Status sesi di header percakapan.** Titik warna dan label
  (`Terhubung`/`Menghubungkan`/`Terputus`) memberi tahu apakah balasan bisa
  dikirim. Tombol kirim dinonaktifkan saat sesi tidak terhubung.

### Changed

- **Tombol kirim mengapung di dalam kotak teks** (kanan bawah), bukan di kolom
  terpisah. Kotak teks memakai padding kanan 56px supaya teks tidak tertutup.
- **Kotak balasan tumbuh mengikuti isi** (`field-sizing: content`, 52–132px),
  lalu menggulir sendiri setelah melewati batas.
- **Enter mengirim lewat jalur form native.** Editor dibungkus `<form>` dengan
  tombol `type="submit"`; Enter hanya pintasan (`requestSubmit()`). Ditambah
  penjaga IME (`isComposing` + `keyCode 229`) supaya Enter yang sedang
  mengonfirmasi kandidat huruf Jepang/China/Korea tidak mengirim pesan
  setengah jadi, dan `enterkeyhint="send"` agar keyboard ponsel menampilkan
  tombol Kirim.
- **Pilihan sesi memakai nama dan status**, bukan `sess-xxxx`. Datanya diambil
  dari `GET /sessions` wa-api dan di-cache 30 detik; bila gateway tidak
  terjangkau, pilihan jatuh kembali ke daftar sesi yang punya pesan di database
  sendiri tanpa nama.
- **Daftar percakapan tidak lagi dipisah Masuk/Terkirim.** Semua percakapan
  tampil dalam satu urutan aktivitas terbaru; pencarian tetap ada.

### Fixed

- **Balasan tidak muncul di daftar percakapan.** Setelah mengirim, hanya utas
  yang dimuat ulang; daftar di kiri tetap menampilkan pesan lama dan
  percakapannya tidak naik ke atas. Sekarang keduanya diperbarui (daftar secara
  senyap, tanpa kedipan indikator), dan gelembung pesan ditambahkan langsung
  memakai id asli dari gateway sehingga tidak berkedip saat riwayat dimuat.
- **Pesan bisa terkirim lewat sesi lain tanpa penjelasan.** Bila sesi yang
  dipakai sedang tidak sehat, gateway memindahkan pengiriman ke sesi lain
  (auto-rotate) sehingga pesan tidak muncul di utas yang sedang dibuka.
  Kondisi itu sekarang dideteksi dari `messageId` dan diberi keterangan,
  bukan dibiarkan seolah pesan hilang.
- **Sesi yang sudah dihapus tidak muncul lagi.** Riwayat pesan tidak ikut
  terhapus saat sesi dihapus di wa-api, sehingga nomor-nomor lama terus tampil
  (sebelumnya 43 percakapan, 23 setelah disaring). Daftar kini hanya memuat
  sesi yang masih terdaftar, dan membuka percakapan dari sesi lama dijawab 404
  "Sesi ini sudah tidak aktif" — termasuk pesannya, tidak hanya namanya.

---

## [Unreleased] — Inbox Dua Arah (riwayat masuk + terkirim)

Inbox sebelumnya hanya membaca `wa_inbound_messages`, sehingga pesan yang
dikirim operator tidak pernah terlihat — padahal pesan itu tidak pernah
melewati dashboard (browser memanggil wa-api langsung). Sekarang percakapan
menampilkan kedua arah, dengan tampilan gelembung seperti WhatsApp. Rancangan
lengkap: `docs/inbox-history.md`.

### Added

- **Riwayat pesan terkirim di Inbox.** `CrmController::conversation()` membaca
  pesan keluar dari wa-api (`GET /messages/{sessionId}?phones=…`) lalu
  menggabungkannya dengan pesan masuk lokal lewat `InboxHistory::gabung()`.
  Tidak ada tabel baru: wa-api sudah menyimpan riwayat itu lengkap dan tidak
  pernah menghapusnya, jadi menyalinnya ke dashboard hanya menciptakan sumber
  kebenaran kedua yang harus disinkronkan statusnya.
- **Daftar percakapan dua arah.** `CrmController::inbox()` menambahkan
  percakapan yang hanya punya pesan keluar (nomor hasil blast yang belum pernah
  membalas) dan menandai arah pesan terakhir (`lastDirection`, `lastStatus`,
  `batchId`). Ringkasan pesan keluar diambil dalam SATU panggilan untuk semua
  sesi, bukan satu panggilan per baris.
- **`WaApiClient`** (`app/Services/WaApiClient.php`). Klien baca-saja ke wa-api
  dengan timeout pendek; kegagalan mengembalikan `null`, bukan exception, supaya
  gateway yang mati tidak menjatuhkan halaman.
- **`InboxHistory`** (`app/Services/InboxHistory.php`). Fungsi murni untuk
  memetakan dan menggabungkan dua sumber: daftar putih field (payload wa-api
  memuat `mediaBase64` yang bisa beberapa megabyte), normalisasi waktu UTC →
  zona aplikasi, urutan, dan pemotongan.
- **`php artisan inbox:backfill`** (`app/Console/Commands/InboxBackfill.php`).
  Menarik riwayat pesan masuk lama dari wa-api. Idempoten (kunci
  `session_id` + `wa_message_id`), menyamarkan token OTP sebelum menyimpan, dan
  punya `--dry-run`.
- **UI Inbox bergaya WhatsApp** (`resources/js/Pages/Inbox.jsx`): gelembung
  keluar hijau di kanan dengan centang status, gelembung masuk terang di kiri,
  wallpaper doodle, pemisah hari, saringan Semua/Masuk/Terkirim, pencarian isi
  pesan, dan tata letak master-detail di layar kecil.
- **`resources/js/lib/whatsappText.js`**: pemformatan teks WhatsApp dipindahkan
  dari `WhatsAppBubblePreview` supaya pratinjau dan riwayat memakai aturan yang
  sama.
- **Index `wa_inbound_conv_idx`** pada `(user_id, session_id, from_phone,
  received_at)` untuk query riwayat percakapan.

### Changed

- **Verifikasi API key di-cache 60 detik** (`CrmController::resolveUser()`).
  wa-api membatasi `/auth/*` 30 permintaan per menit **per IP**, dan seluruh
  pengunjung dashboard berbagi satu IP. Tanpa cache, membuka 30 percakapan
  dalam semenit membuat semua request berikutnya ditolak 429 — dan Inbox
  memang membuka satu percakapan per klik. Hanya verifikasi yang berhasil yang
  disimpan; kunci salah tetap ditolak seketika. Kompromi: kunci yang dicabut
  masih berlaku paling lama satu menit.
- **429 dari gateway dibedakan dari 401.** Sebelumnya batas laju dilaporkan
  sebagai "API key tidak valid", yang menyesatkan operator.

### Fixed

- **Klaim README "inbox tetap bisa dibaca walau gateway mati" tidak benar.**
  `resolveUser()` memanggil wa-api pada setiap request CRM, jadi gateway mati
  berarti semua endpoint CRM menjawab 401. README diperbaiki; perilakunya
  sendiri tidak diubah (kecuali cache di atas).

### Catatan operasional

- Jalankan `php artisan inbox:backfill --api-key=…` sekali setelah deploy untuk
  mengisi riwayat masuk yang datang sebelum webhook terpasang.
- `WA_API_HISTORY_ENABLED=false` mengembalikan Inbox ke perilaku lama tanpa
  deploy ulang.

---

## [Unreleased] — Reverse OTP / User-Initiated Magic Link

Alur verifikasi terbalik: pengguna mengirim token dari WhatsApp-nya sendiri,
wa-api meneruskan lewat webhook, aplikasi mencocokkan token + nomor pengirim.
Tidak ada pesan yang dikirim aplikasi, dan nomor terbukti aktif karena ada
pesan keluar darinya. Panduan lengkap: `docs/reverse-otp.md`.

### Added

- **`ReverseOtp`** (`app/Services/ReverseOtp.php`). Normalisasi nomor
  (`08xx`/`+62`/`62` → `628`), ekstraksi token dari teks maupun caption gambar,
  dan verifikasi atomik. Token disimpan sebagai SHA-256; klaim memakai `UPDATE`
  bersyarat `status = 'pending'` sehingga dua pesan identik yang tiba bersamaan
  hanya memverifikasi sekali. Batas 5 percobaan salah, masa berlaku 5 menit,
  satu challenge aktif per nomor.
- **API `api/otp/*`** (`OtpController`): buat challenge, cek status untuk
  polling, batalkan. Otorisasi header `X-API-Key` seperti grup CRM; batas laju
  5 permintaan/menit per user dan per nomor.
- **Tabel `wa_otp_challenges`** dengan index unik `(user_id, token_hash)`.
- **Penyambungan ke webhook**: `WaWebhookController::cobaVerifikasiOtp()`
  dipanggil dari `handleMessageReceived()`. Kegagalan pencocokan tidak pernah
  menggagalkan penyimpanan pesan.
- **Redaksi token sebelum disimpan** (`ReverseOtp::samarkanToken()`). Verifikasi
  dijalankan lebih dulu, lalu teks disamarkan sebelum masuk
  `wa_inbound_messages.text`, kolom `raw`, dan `wa_webhook_events.payload`:
  `OTP GRQQCYTU` → `OTP ****`. Kedua tabel itu tidak pernah dibersihkan, jadi
  tanpa redaksi token hidup di sana selamanya — dan token yang belum terpakai
  masih sah sampai masa berlakunya habis.
- **`ReverseOtp::tokenDikenal()`**, dipakai khusus untuk memutuskan penyamaran.
  Bentuk token tanpa label tidak bisa dibedakan dari kata biasa delapan huruf:
  `sekarang`, `harganya`, dan `sebentar` seluruhnya ada di alfabet token. Pola
  yang menyamarkan semua teks delapan karakter merusak pesan pelanggan; pola
  yang tidak menyamarkan apa pun membiarkan ~6% token (yang kebetulan seluruhnya
  huruf) tersimpan mentah. Karena itu bentuk telanjang ditanyakan ke database —
  apakah hash-nya milik challenge user ini yang belum kedaluwarsa. Pemeriksaan
  bentuk dilakukan lebih dulu supaya pesan biasa tidak menghasilkan query.
- **Tes**: 33 lulus (125 asersi). `ReverseOtpTest` 19 tes, `OtpControllerTest`
  6 tes, `WaWebhookRetryTest` 3 tes.

### Fixed

- **Event webhook yang gagal tidak pernah diproses ulang.** Penerima hanya
  memeriksa `delivery_id` sudah ada atau belum, sehingga kiriman ulang dari
  wa-api setelah galat 500 dijawab "duplicate" — dan event itu hilang
  selamanya. Pada alur OTP akibatnya: pelanggan mengirim token, dashboard gagal
  sesaat, token tidak pernah terverifikasi. Sekarang hanya baris `processed`
  yang dianggap duplikat; baris `failed` diklaim ulang secara atomik.
- **`api/otp/*` dikecualikan dari CSRF** (`bootstrap/app.php`). Rute ini
  diautentikasi API key, bukan cookie sesi; tanpa pengecualian, klien non-browser
  selalu ditolak 419 meski kuncinya sah.
- **Pesan biasa berubah menjadi `****`.** Versi pertama `samarkanToken()`
  menyamarkan setiap teks delapan karakter dari alfabet token, sehingga
  "sekarang" dan "harganya" ikut hilang dari inbox. Ditutup dengan
  `tokenDikenal()` di atas.
- **Token yang dikirim dari nomor yang salah tetap tersimpan mentah.** Versi
  yang membedakan berdasarkan hasil verifikasi melewatkannya, karena
  verifikasinya gagal — padahal justru token seperti itu yang paling berbahaya
  bila bocor. `tokenDikenal()` tidak bergantung pada hasil verifikasi.

---

## [Unreleased] — branch `feat/campaign-recipient-whitelist`

**Tema:** kendali whitelist penerima kampanye (contactGraph) di dashboard.
**Basis:** `cf4d791` (produksi). **Belum di-merge ke `main`.**

### Added

- **Switch whitelist penerima di header kampanye** (`Broadcast.jsx`).
  Mendaftarkan seluruh penerima kampanye sekaligus agar boleh melewati handshake
  contactGraph, lengkap dengan jumlah nomor yang terdaftar.

  Dikirim sebagai **satu permintaan** berisi seluruh nomor, bukan satu panggilan
  per nomor. Kampanye dapat berisi ratusan penerima; memanggil endpoint per nomor
  akan membanjiri gateway sekaligus membuat UI terasa macet.

- **Kolom `Whitelist` pada tabel antrean** (`Broadcast.jsx`).
  Menampilkan status per nomor — `Terdaftar` (boleh lewat handshake) atau
  `Handshake` (akan tertahan) — sekaligus menjadi override per baris.

  Sumber kebenaran tetap di gateway; kolom ini hanya cermin dari `batchApproval`
  yang dimuat lewat `loadBatchApproval()`. Dashboard tidak menyimpan state
  whitelist sendiri, supaya tidak muncul dua sumber kebenaran seperti pada kasus
  status jeda antrean.

- **Fungsi API whitelist** (`lib/api.js`): `fetchBatchApproval()`,
  `approveBatchRecipients()`, `revokeBatchApproval()` — memetakan endpoint
  `contact-graph/batch` di gateway.

### Changed

- **Nomor tidak valid dilaporkan, tidak dilewati diam-diam.**
  Bila sebagian nomor ditolak gateway, jumlah dan contohnya ditampilkan. Diam-diam
  melewatinya membuat operator mengira seluruh penerima sudah terdaftar padahal
  sebagian tidak — dan blast berikutnya akan macet tanpa penjelasan.

- **`colSpan` baris kosong tabel antrean** disesuaikan (7/8 → 8/9) mengikuti kolom
  baru.

### Notes for reviewer

- Loader whitelist gagal **senyap** (catch tanpa error). Whitelist hanya informasi
  tambahan; kegagalan memuatnya tidak boleh mengganggu tampilan antrean kampanye.
- Sel whitelist menampilkan `—` bila `batchId` atau `sessionId` belum tersedia
  (kampanye baru yang belum pernah di-start).
- Perubahan ini **belum teruji di browser**. Verifikasi yang sudah dilakukan:
  `vite build` exit 0, dan penanda fitur (`contact-graph/batch`, `lolos handshake`,
  `batchWhitelist`) ada di bundle hasil build.

### Dependencies

- Membutuhkan endpoint `contact-graph/batch` di `wa-api` — tersedia pada branch
  `feat/contactgraph-batch-whitelist`. Tanpa endpoint tersebut, switch dan kolom
  whitelist akan gagal senyap dan hanya menampilkan `—`.

---

## Riwayat sebelumnya

Perubahan berikut sudah berjalan di produksi (`cf4d791` dan sebelumnya).

### Fixed

- **Timezone tampilan waktu.** OS `Asia/Jakarta`, Laravel `UTC`, dan
  `CrmController.php:792` menempel `' WIB'` tanpa konversi — jam yang ditampilkan
  meleset 7 jam. Diperbaiki dengan `APP_TIMEZONE=Asia/Jakarta`.

- **Gelombang ganda pada `sess-mu2512ti`.** Tombol Resume memanggil
  `handleStartBlast()` ulang sehingga 52 target terkirim 97 kali. Diperbaiki di
  `0d8c1fc`.

### Changed

- **Status `queued` dipisah dari `pending`.** `queued` = menunggu di gateway,
  `pending` = draft lokal dashboard. Data lama tetap dibaca
  (`status IN ('queued','pending')`) supaya tidak ada pesan yang hilang dari
  tampilan.

- **Sumber kebenaran status jeda adalah per-batch.** `loadQueueStatus()` mencoba
  `fetchBatchStatus(campBatchId)` lebih dulu dan langsung `return`; status per-sesi
  hanya fallback bila `batchId` belum terbentuk. Sebelumnya dua sumber ini bisa
  berbeda dan menghasilkan tampilan jeda yang salah.

- **Status `cancelled` dibedakan dari `failed`.** `QUEUE_CANCELLED_STATUSES` dan
  label "Dibatalkan" ditambahkan, agar pembatalan oleh operator tidak terhitung
  sebagai kegagalan pengiriman.

### Added

- **Selector preset anti-ban** dengan `handleChangeAntibanPreset()` dan
  `fetchAntiBanStatus()`, mendukung penggantian preset untuk semua sesi sekaligus.
