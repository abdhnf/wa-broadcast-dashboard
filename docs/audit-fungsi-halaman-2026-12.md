# Audit fungsi halaman dashboard & sinkronisasi dengan wa-api

Tanggal: 2026-12-01. Basis: dashboard `main` @ `83a6896`, wa-api `main` @ `0c04e88`.

Cara audit: setiap panggilan HTTP di `resources/js` dan `app/` dicocokkan dengan rute,
skema zod, dan bentuk respons di `wa-api/backend/src`. Temuan yang ditandai
**terverifikasi** sudah dibuktikan dari kode atau data dev, bukan dugaan.

## Yang sudah sesuai (tidak perlu diubah)

- Kontrak kirim: `/messages/send`, `send-media`, `send-location`, `send-bulk` (v2,
  maks 500 item per request = `BULK_CHUNK_SIZE`), format `batchId` `cmp_<ts>_<rand>`
  lolos regex `^[A-Za-z0-9_-]{3,64}$`.
- Kontrol antrean: `batches/:id/{pause,resume,clear,status}`, `sessions/:id/queue/*`,
  `messages/:id/{retry,start,cancel}`.
- Whitelist `contact-graph/batch` dan `PUT sessions/:id/antiban`.
- Webhook: tanda tangan `sha256=HMAC(timestamp + "." + body)`, `deliveryId` di body,
  payload `message.status` membawa `batchId`, `messageId`, `status`.
- Login `POST /auth/verify-blast-launch`: field respons yang dipakai ada semua.

## Temuan

Prioritas: **P0** = fitur rusak atau data salah sekarang; **P1** = perilaku salah
atau ambigu; **P2** = kebersihan.

### P0

| # | Halaman | Temuan | Bukti |
|---|---|---|---|
| 1 | Templates, Broadcast | **Media template kedaluwarsa setelah 6 jam.** Unggahan disimpan di wa-api `/media/upload` yang punya TTL `MEDIA_TTL_MS` = 6 jam, tetapi URL-nya disimpan permanen di `wa_templates.media_url`. Blast dengan template media setelah itu gagal mengunduh. Komentar `uploadMediaFile()` bilang "storage lokal Laravel", padahal tidak. | Terverifikasi: 2 template media di DB dev menunjuk `…/api/v1/media/<id>`, folder `wa-api/backend/data/media` kosong. |
| 2 | Broadcast | **Jeda kampanye bocor.** wa-api memeriksa ulang jeda tepat sebelum kirim hanya untuk jeda *sesi*, bukan jeda *batch*, jadi pesan yang sedang `pacing` (≤60 dtk) tetap terkirim setelah tombol Jeda. Antrean prioritas juga tidak melihat `pausedBatches` sama sekali, jadi kampanye prioritas tinggi tidak bisa dijeda. | `session-manager.ts`: blok "6b" hanya `pausedSessions`; pengambilan `priorityQueue.shift()` tanpa cek batch. |
| 3 | (wa-api) | **IDOR:** `GET /messages/status/bulk/:batchId` tidak memeriksa pemilik batch, jadi pengguna lain bisa membaca isi pesan batch siapa pun bila tahu `batchId`. | `routes/pesan.ts`: query `WHERE batch_id = ?` tanpa `userOwnsBatch`. |
| 4 | Broadcast | **Statistik kampanye punya dua penulis dan bergantung halaman tabel.** Webhook menaikkan `sent/delivered/read/failed_count`; `loadLiveQueue()` menimpa `sentCount/failedCount` dari antrean lokal yang hanya disegarkan untuk 50 nomor di halaman yang sedang dibuka. Akibatnya angka bisa turun, dan kampanye >50 penerima tidak pernah menjadi `completed` kecuali operator membuka semua halaman. | `Broadcast.jsx` `loadLiveQueue`: `phones: pagePhones`, lalu `onCampaignUpdate({ sentCount, failedCount, status })`. |
| 5 | Inbox | **Balasan operator masuk antrean blast.** `sendText` tanpa `priority`, jadi masuk antrean normal: menunggu di belakang blast yang berjalan dan ikut tertahan jeda kampanye/guard blast. wa-api menyediakan antrean prioritas justru untuk balasan manual. | `Inbox.jsx:400`. |

### P1

| # | Halaman | Temuan |
|---|---|---|
| 6 | Dashboard | Metrik "terkirim hari ini", tingkat sukses, grafik per jam, dan daftar batch dihitung dari `fetchMessages('all')` tanpa `limit`, yang di wa-api default **50 pesan terakhir**. Angkanya salah begitu ada >50 pesan. Payload juga memuat `mediaBase64` utuh dan di-poll tiap 15 dtk (Broadcast tiap 5 dtk). |
| 7 | Settings | Panduan Google OAuth menampilkan origin & callback **dashboard** (`/auth/google/callback`, rute yang tidak ada), padahal login Google milik panel wa-api (`<panel>/api/v1/auth/google/callback`). Field `turnstile*` dan `panelBaseUrl` tidak ada, jadi halaman ini setengah salinan dari pengaturan panel. |
| 8 | Broadcast | Jeda level sesi (dari Live Monitor wa-api atau guard) tidak bisa dibuka dari dashboard. Sudah diberi keterangan, tetapi wa-api tidak mengirim *sumber* jeda (manual vs guard), jadi dashboard tidak bisa menawarkan tombol "Lanjutkan sesi" dengan aman. |
| 9 | Broadcast | Prioritas kampanye (`campaignPriority`) tidak disimpan ke DB (tidak ada kolom `priority` di `wa_campaigns`). Setelah muat ulang, Retry dan kirim ulang selalu `normal`. |
| 10 | Semua | Penanganan sesi kedaluwarsa tidak terpusat. `ApiError.isUnauthorized` menganggap **403** sebagai logout; hanya halaman Dashboard yang membersihkan kunci, sementara `app.jsx` tetap memegang `user`, sehingga halaman lain terus memanggil API tanpa kunci. Kunci yang di-rotate di panel tidak memaksa login ulang. |
| 11 | Contacts | Aturan panjang tag tidak konsisten: kolom `tag` 255, validasi `store/update/batch` `max:60`, sedangkan bulk-update mode `append` menggabungkan tag tanpa batas. Kontak hasil append >60 karakter tidak bisa diedit lagi (422); hasil >255 gagal di MySQL. |
| 12 | Semua | Dua `normalizePhone` berbeda: `lib/api.js` hanya membuang non-digit (`08…` tetap `08…`), `lib/phone.js` mengubah ke `628…`. Nomor `08…` yang lolos ke wa-api disimpan mentah sebagai `recipient`, sehingga pencocokan riwayat Inbox per nomor (`phones=628…`) tidak menemukannya. |
| 13 | README | README menjanjikan tombol **Reset Cooldown** di dashboard; tidak ada. wa-api menyediakan `POST /sessions/:id/antiban/reset-cooldown`. |
| 14 | Broadcast | Preset anti-ban mode Auto-Rotate: yang *dibaca* hanya sesi terhubung pertama, yang *ditulis* semua sesi. Bila preset antar-sesi berbeda, tampilan menyesatkan. |
| 15 | Inbox | Tidak ada pembaruan otomatis; pesan baru baru muncul setelah klik Muat ulang. Daftar percakapan untuk nomor yang belum membalas diambil dari `/messages/all?limit=200`, jadi penerima blast lama hilang dari daftar. Pesan masuk juga sekarang disimpan **dua kali** (wa-api punya arsip `/inbound/*` sendiri sejak `9ab535e`). |
| 16 | Templates | Template lokasi wajib punya `content` padahal isi itu tidak pernah dikirim (pesan lokasi tidak punya teks). Caption media juga wajib, padahal di wa-api opsional. |
| 17 | Playground | Koordinat lokasi yang tidak valid diam-diam diganti koordinat Jakarta (`-6.225588, 106.808591`), jadi pesan terkirim ke lokasi yang salah tanpa peringatan. |

### P2

| # | Temuan |
|---|---|
| 18 | `sendBulk()` (v1) tidak dipakai di mana pun. |
| 19 | `xlsx@0.18.5` dari npm punya kerentanan yang diketahui (prototype pollution, ReDoS); versi perbaikan hanya di CDN SheetJS. |
| 20 | Login mengirim nama pengguna ke layanan luar `ui-avatars.com` untuk avatar. Inisial bisa dibuat lokal. |
| 21 | `.env` dev: `WA_WEBHOOK_SECRET` kosong → webhook 503, sehingga `delivered/read_count` dan Inbox masuk tidak terisi di dev. |
| 22 | CHANGELOG masih menyebut whitelist "belum di-merge ke main"; sudah ter-merge. |

## Rancangan pembenahan

Urutan disusun supaya perubahan wa-api yang menjadi dasar dikerjakan lebih dulu.

### Tahap 1 — wa-api (dasar)

1. **Jeda batch yang benar** (#2): pemeriksaan "6b" ikut melihat
   `pausedBatches.get(msg.batchId)`; antrean prioritas melewati pesan dari batch
   yang dijeda (bukan `shift()` buta); `clearBatch` ikut membersihkan antrean
   prioritas dan menandai pesan `pacing` milik batch itu di `dibatalkanSaatJalan`.
2. **Tutup IDOR** (#3): `userOwnsBatch` pada `status/bulk/:batchId`, dan kembalikan
   field ringkas saja (tanpa `mediaBase64`).
3. **Ringkasan batch** (#4): `GET /batches/:id/summary` →
   `{ total, byStatus, recipients: [{ to, id, status, errorDetail, updatedAt }] }`
   dari SQL, tanpa payload. Satu panggilan per poll untuk seluruh kampanye.
4. **Statistik pesan** (#6): `GET /messages/stats?since=<iso>&groupBy=hour` per
   pengguna, plus daftar pesan default tanpa `mediaBase64`.
5. **Sumber jeda sesi** (#8): `getQueueStatus` menambah `pauseSource: 'manual' | 'guard'`
   (`pauseManual` sudah diketahui di `pauseQueue(opsi.manual)`).
6. **Media permanen** (#1), *pilih salah satu*: (a) dashboard menyimpan sendiri
   (lihat tahap 2), atau (b) `POST /media/upload?persist=true` yang dikecualikan
   dari TTL dan dihapus eksplisit lewat `DELETE /media/:id`. Rekomendasi: **(a)**,
   supaya wa-api tidak menjadi tempat penyimpanan aset kampanye.

### Tahap 2 — dashboard backend (Laravel)

1. **Media template** (#1): `POST /api/crm/media` (X-API-Key) menyimpan ke
   `storage/app/public/media/<user_id>/`, mengembalikan URL absolut berbasis
   `APP_URL` yang bisa dijangkau wa-api; `MediaUploadField` di Templates memakai
   ini, sedangkan Playground boleh tetap memakai wa-api (sekali kirim). Perintah
   `php artisan templates:audit-media` untuk menandai template yang URL-nya mati.
2. **Satu penulis statistik** (#4): hitungan kampanye hanya ditulis webhook/server.
   `updateCampaign` berhenti menerima `sentCount/deliveredCount/readCount/failedCount`
   dari klien; status `completed` ditentukan server dari ringkasan batch (tahap 1.3)
   saat `campaigns()` dipanggil, atau dari webhook saat tidak ada lagi pesan menunggu.
3. **Kolom `priority`** di `wa_campaigns` + serialisasi (#9).
4. **Tag** (#11): aturan tunggal — tiap tag maks 60, gabungan maks 255,
   divalidasi juga di bulk-update; `store/update/batch` menerima 255.
5. **Template** (#16): `content` opsional untuk `location` dan `media`.

### Tahap 3 — dashboard frontend

1. **Broadcast**: polling memakai `GET /batches/:id/summary` untuk seluruh kampanye
   (bukan per halaman); hapus penulisan statistik dari klien; tombol "Lanjutkan
   sesi" hanya bila `pauseSource === 'manual'`; tampilkan preset anti-ban per
   sesi atau label "campuran" (#14); tombol Reset Cooldown (#13).
2. **Inbox**: `priority: 'high'` untuk balasan (#5); polling 20 dtk saat tab
   terlihat (`document.visibilityState`) (#15).
3. **Dashboard**: pakai `/messages/stats` dan `/usage`; hentikan unduh 50 payload
   pesan tiap 15 dtk (#6).
4. **Auth terpusat** (#10): `apiFetch`/`crmFetch` memancarkan event saat 401;
   `app.jsx` memanggil `handleLogout()`. 403 tidak lagi dianggap logout.
5. **Nomor** (#12): hapus `normalizePhone` di `lib/api.js`, semua jalur memakai
   `lib/phone.js`.
6. **Settings** (#7): ubah menjadi halaman info koneksi (base URL, API key
   tersamar, uji koneksi) + tautan ke Pengaturan panel; buang form Google OAuth
   yang menduplikasi panel. Bila form tetap dipertahankan, origin/callback harus
   diambil dari `panelBaseUrl`.
7. **Playground** (#17): tolak koordinat tidak valid alih-alih memakai default.

### Tahap 4 — kebersihan

`sendBulk` dihapus (#18); `xlsx` diganti ke build SheetJS 0.20.x dari CDN resmi
(#19); avatar inisial lokal (#20); isi `WA_WEBHOOK_SECRET` dev (#21); koreksi
CHANGELOG & README (#13, #22).

### Keputusan (2026-12-01)

1. Media template disimpan di Laravel. → **Selesai** (#1).
2. Inbox membaca langsung arsip `/inbound` wa-api. → **Selesai** (#15), termasuk
   balasan prioritas tinggi (#5) dan pembaruan otomatis.
3. Settings dipangkas menjadi info koneksi. → **Selesai** (#7).

README juga dikoreksi soal Reset Cooldown (#13).

### Ditunda: menunggu pekerjaan wa-api yang belum di-commit

Saat keputusan dikerjakan, working tree wa-api berisi perubahan besar yang belum
di-commit (penguatan anti-ban, 26 berkas termasuk `session-manager.ts`). Tahap 1
(wa-api) ditunda supaya tidak bertabrakan. Catatan dari isi perubahan itu:

- `send-bulk` selalu antrean normal (`priority: 'high'` diabaikan), jadi
  sebagian #2 (antrean prioritas tidak bisa dijeda) dan #9 (prioritas kampanye
  tidak tersimpan) tidak relevan lagi untuk blast. Tetapi Retry dan kirim ulang
  satuan dari Broadcast masih mengirim `priority` kampanye lewat
  `/messages/send`, yang tetap menghormati `high`, jadi celah itu perlu ditutup
  di dashboard (kirim `normal` untuk pesan ber-`batchId`) atau di wa-api.
- Guard "anggaran kontak baru" menggantikan contact graph di jalur kirim, jadi
  fitur whitelist penerima di Broadcast perlu ditinjau ulang setelah perubahan
  itu masuk.
- `send-bulk` menerima `optIn`; Broadcast belum mengirimnya.
