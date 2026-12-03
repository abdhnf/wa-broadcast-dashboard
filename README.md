# WhatsApp Blast Dashboard & CRM Suite

Modern, responsive WhatsApp Broadcast & Campaign Management Dashboard built with **Laravel 13**, **Inertia.js v3**, **React 19**, and **Tailwind CSS v4**.

Aplikasi ini didesain khusus sebagai UI/UX layer untuk mengelola broadcast WhatsApp terintegrasi langsung dengan gateway [wa-api](https://github.com/abdhnf/wa-api). Dilengkapi sistem CRM kontak & segmen, manajemen template pesan, visualisasi antrean terpadu, penyesuaian parameter anti-ban dinamis, dan fitur **Retry Antrean Gagal**.

---

## 📑 Daftar Isi

- [0. System Requirements](#0-system-requirements)
- [1. Pilihan Metode Instalasi](#1-pilihan-metode-instalasi)
  - [Metode A: Standalone VPS / VM (PHP & Nginx)](#metode-a-standalone-vps--vm-php--nginx)
  - [Metode B: aaPanel Web Manager (GUI Control Panel)](#metode-b-aapanel-web-manager-gui-control-panel)
  - [Metode C: Docker Compose (All-in-One Container)](#metode-c-docker-compose-all-in-one-container)
- [2. Environment & Integrasi wa-api](#2-environment--integrasi-wa-api)
- [3. Fitur Utama](#3-fitur-utama)
- [4. Struktur Direktori](#4-struktur-direktori)
- [5. Troubleshooting & FAQ](#5-troubleshooting--faq)
- [6. Lisensi](#6-lisensi)

---

## 0. System Requirements

Pastikan infrastruktur server Anda telah memenuhi spesifikasi berikut:

### 1. Hardware & OS
- **Sistem Operasi:** Linux x86_64 atau ARM64 (Ubuntu 22.04/24.04 LTS, Debian 12, Rocky Linux 9, atau Proxmox VE VM).
- **Spesifikasi Minimal:** 1 vCPU, 1 GB RAM, 10 GB SSD.
- **Spesifikasi Rekomendasi:** 2 vCPU, 2 GB RAM (nyaman untuk multi-tenant & ribuan antrean pesan).

### 2. Software & Runtime
- **PHP:** Versi `>= 8.2` atau `8.3` / `8.4` (ekstensi wajib: `pdo_mysql`, `mbstring`, `openssl`, `tokenizer`, `xml`, `ctype`, `json`, `bcmath`, `curl`).
- **Composer:** Versi `>= 2.6`.
- **Node.js & Package Manager:** Node.js `>= 20.x LTS` dan `npm` / `pnpm`.
- **Database:** MySQL `>= 8.0` atau MariaDB `>= 10.6` (menggunakan database `wa_blast`).
- **Web Server:** Nginx (rekomendasi reverse proxy / PHP-FPM) atau Apache.

### 3. Jaringan & Dependensi Gateway
- **WhatsApp API Gateway:** Instance [wa-api](https://github.com/abdhnf/wa-api) yang sudah running (default port `3100`).
- **Port Dashboard:** Port default `8085` (atau port `80` / `443` via Nginx reverse proxy).

---

## 1. Pilihan Metode Instalasi

Pilih salah satu metode instalasi yang paling sesuai dengan kebutuhan server Anda:

---

### Metode A: Standalone VPS / VM (PHP & Nginx) 🚀
> **Cocok untuk VPS Ubuntu/Debian native atau VM Proxmox.**

#### 1. Clone Repository
```bash
git clone https://github.com/abdhnf/wa-blast-dashboard.git
cd wa-blast-dashboard
```

#### 2. Install Dependensi Backend & Frontend
```bash
# Install package PHP
composer install --no-dev --optimize-autoloader

# Install package Node.js & compile asset React/Vite
npm install
npm run build
```

#### 3. Konfigurasi Environment & Key
```bash
cp .env.production.example .env
php artisan key:generate
```
Sesuaikan konfigurasi database MariaDB/MySQL dan URL gateway di `.env`:
```env
APP_NAME="WA Broadcast Suite"
APP_ENV=production
APP_URL=http://IP_SERVER:8085

DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=wa_blast
DB_USERNAME=wa_blast
DB_PASSWORD=secret_password

WA_API_BASE=http://127.0.0.1:3100/api/v1
VITE_WA_API_BASE="http://IP_SERVER:3100/api/v1"
```

#### 4. Jalankan Migrasi Database & Tautan Storage
```bash
php artisan migrate --force
# Wajib: media template disajikan dari public/storage dan diunduh wa-api dari APP_URL.
php artisan storage:link
```

#### 5. Jalankan Web Server
Anda dapat menjalankan via systemd service atau PHP-FPM + Nginx.

**Contoh systemd service (`/etc/systemd/system/wa-blast.service`):**
```ini
[Unit]
Description=WA Broadcast Dashboard (Laravel)
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/var/www/wa-blast-dashboard
ExecStart=/usr/bin/php artisan serve --host=0.0.0.0 --port=8085
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```
Aktifkan dan jalankan:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now wa-blast.service
```

---

### Metode B: aaPanel Web Manager (GUI Control Panel) 🌐
> **Cocok untuk VPS yang dikelola via aaPanel.**

#### 1. Persiapan Environment di aaPanel
- Buka **App Store** ➔ Install **PHP 8.2/8.3**, **MySQL/MariaDB**, dan **Nginx**.
- Pastikan ekstensi PHP aktif: `fileinfo`, `redis` (opsional), `curl`, `pdo_mysql`.
- Buat database baru di menu **Databases**:
  - Nama DB: `wa_blast`
  - User: `wa_blast`
  - Simpan username & password untuk konfigurasi `.env`.

#### 2. Deploy Repository
- Masuk ke folder `/www/wwwroot/` via File Manager aaPanel atau Terminal.
- Clone repository:
  ```bash
  cd /www/wwwroot
  git clone https://github.com/abdhnf/wa-blast-dashboard.git
  cd wa-blast-dashboard
  ```
- Jalankan setup via Terminal:
  ```bash
  composer install --no-dev --optimize-autoloader
  npm install && npm run build
  cp .env.production.example .env
  php artisan key:generate
  ```

#### 3. Tambahkan Website di aaPanel
- Buka menu **Website** ➔ Klik **Add site**:
  - **Domain name:** `blast.domainanda.com` (atau IP server).
  - **Root directory:** `/www/wwwroot/wa-blast-dashboard/public` (arahkan ke folder `public`).
  - **PHP Version:** Pilih PHP 8.2 atau 8.3.
- Buka pengaturan website yang baru dibuat:
  - Tab **URL rewrite**: Pilih template `Laravel 5` (untuk mendukung routing Inertia SPA).
  - Tab **SSL**: Pasang sertifikat Let's Encrypt jika menggunakan domain publik.
- Atur permission direktori storage:
  ```bash
  chown -R www:www /www/wwwroot/wa-blast-dashboard/storage /www/wwwroot/wa-blast-dashboard/bootstrap/cache
  chmod -R 775 /www/wwwroot/wa-blast-dashboard/storage /www/wwwroot/wa-blast-dashboard/bootstrap/cache
  ```
- Eksekusi migrasi database dan buat tautan storage (wajib untuk media template):
  ```bash
  php artisan migrate --force
  php artisan storage:link
  ```

---

### Metode C: Docker Compose (All-in-One Container) 🐳
> **Instalasi otomatis berbasis kontainer tanpa setup PHP manual di OS.**

Buat file `docker-compose.yml` di root proyek:
```yaml
services:
  app:
    image: dunglas/frankenphp:latest-php8.3
    restart: unless-stopped
    ports:
      - "8085:80"
    volumes:
      - ./:/app
    environment:
      - APP_ENV=production
      - APP_DEBUG=false
    entrypoint: >
      sh -c "php artisan migrate --force && php artisan storage:link --force && frankenphp run --config /etc/caddy/Caddyfile"
```
Jalankan dengan perintah:
```bash
docker compose up -d
```

---

## 2. Environment & Integrasi wa-api

Dashboard ini memerlukan sinkronisasi langsung dengan endpoint API gateway [wa-api](https://github.com/abdhnf/wa-api).

| Parameter `.env` | Deskripsi | Contoh Nilai |
| :--- | :--- | :--- |
| `WA_API_BASE` | URL internal gateway yang dihubungi oleh backend Laravel | `http://127.0.0.1:3100/api/v1` |
| `VITE_WA_API_BASE` | URL publik gateway yang dihubungi langsung dari browser pengguna | `http://192.168.1.50:3100/api/v1` |
| `WA_WEBHOOK_SECRET` | Secret untuk memverifikasi tanda tangan webhook dari wa-api | `whsec_...` |
| `WA_WEBHOOK_URL` | URL publik penerima webhook. Bila diisi (bersama `WA_WEBHOOK_SECRET`), webhook `message.status` didaftarkan otomatis ke akun wa-api tiap pengguna saat masuk | `https://blast.domain.com/api/wa/webhook` |
| `WA_API_SERVICE_KEY` | Kunci layanan baca-saja wa-api (sama dengan `SERVICE_READ_KEY` di wa-api, min. 32 karakter) untuk sinkron status broadcast dari server | `openssl rand -hex 32` |
| `APP_URL` | Domain atau URL akses aplikasi dashboard blast. **Harus bisa dijangkau server wa-api**: URL media template dibentuk dari nilai ini dan diunduh wa-api saat mengirim | `http://192.168.1.50:8085` |

> ⚠️ **Catatan Penting Vite:** Nilai `VITE_WA_API_BASE` ditanam ke dalam file Javascript statis pada saat proses kompilasi (`npm run build`). Jika URL gateway berubah, selalu jalankan ulang `npm run build`.

### Menerima Pesan Masuk (Webhook)

Dashboard menerima event dari wa-api lewat `POST /api/wa/webhook`. Rute ini
tidak memakai API key — pemanggilnya server wa-api — dan autentikasinya tanda
tangan HMAC-SHA256.

Langkah menghubungkan:

1. Daftarkan webhook di wa-api (sekali saja):

   ```bash
   curl -s -X POST https://wa-api.domain.com/api/v1/webhooks \
     -H "X-API-Key: wa_live_xxx" -H "Content-Type: application/json" \
     -d '{"url":"https://blast.domain.com/api/wa/webhook",
          "events":["message.received","message.status"]}'
   ```

2. Salin nilai `secret` dari respons ke `WA_WEBHOOK_SECRET` di `.env` dashboard.
   Nilai itu **hanya ditampilkan sekali**; pembacaan berikutnya disamarkan.

3. Jalankan `php artisan migrate --force`.

Webhook dipakai untuk dua hal: **verifikasi Reverse OTP** (`message.received`)
dan **statistik broadcast** (`message.status`). Isi Inbox TIDAK bergantung pada
webhook — Inbox membaca arsip `/inbound` wa-api langsung, dan pesan masuk tidak
disalin ke database dashboard. Setiap kiriman webhook dicatat di
`wa_webhook_events` sehingga kegagalan bisa ditelusuri. Kiriman ulang
dengan `deliveryId` yang sama diabaikan (idempoten).

> Bila `WA_WEBHOOK_SECRET` kosong, endpoint menolak semua kiriman dengan 503.
> Ini disengaja: menerima kiriman yang tidak bisa diverifikasi lebih buruk
> daripada gagal terang-terangan.

### Sinkron Status Broadcast

Status broadcast (`completed`, angka terkirim/diterima/dibaca/gagal) dicocokkan
dengan summary batch wa-api lewat tiga jalur dengan aturan yang sama
(`resources/js/lib/sinkronBroadcast.js` dan `app/Services/SinkronBroadcast.php`):

1. **Halaman list broadcast**: sekali saat dibuka dan lewat tombol *Sinkronkan*
   (maks. 3 permintaan paralel, tanpa polling). Batch yang tidak bisa diakses
   atau tidak ditemukan ditandai **Perlu dicek** tanpa mengubah statusnya.
   Dialog "lanjutkan broadcast terhenti" baru muncul setelah sinkron selesai.
2. **Command server** `php artisan wa:sinkron-broadcast` (terjadwal tiap 5 menit)
   untuk broadcast `in_progress`/`paused` yang diam lebih dari 10 menit. Butuh
   `WA_API_SERVICE_KEY` dan cron Laravel:

   ```cron
   * * * * * cd /path/wa-broadcast-dashboard && php artisan schedule:run >> /dev/null 2>&1
   ```

3. **Webhook `message.status`**: memicu sinkron broadcast terkait (maks. sekali
   per 30 detik per broadcast).

Bersih-bersih broadcast lama yang menggantung (jalankan setelah backup DB):

```bash
php artisan wa:sinkron-broadcast --dry-run --semua   # lihat rencana
php artisan wa:sinkron-broadcast --semua             # terapkan
php artisan wa:sinkron-broadcast --id=21 --id=22     # broadcast tertentu
```

### Alur Autentikasi Magic Launch Token & PIN
Dashboard menggunakan sistem autentikasi aman tanpa pendaftaran publik terbuka:
1. Admin membuka panel wa-api (port `5174`).
2. Klik tombol **Blast App** ➔ Gateway akan men-generate Launch Token sekali pakai (`blst_xxx`).
3. Browser diarahkan ke dashboard blast (`/auth/launch?token=blst_xxx`).
4. Masukkan **6-Digit PIN Keamanan** admin untuk masuk ke dashboard CRM.

---

## 3. Fitur Utama

- 📊 **Dashboard (Overview)**:
  - Panel **Perlu perhatian**: nomor terputus/berisiko tinggi, kuota hampir habis,
    tingkat gagal hari ini >10%, dan broadcast yang dijeda.
  - Kinerja pengiriman 7/14/30 hari dibanding periode sebelumnya: pesan berhasil,
    persentase sampai, dibaca, dan gagal; grafik pesan per hari, rincian status,
    dan aktivitas 24 jam terakhir (`GET /messages/stats`, bucket per jam yang
    dijumlah per hari lokal). Setiap grafik punya tombol "Lihat tabel".
  - Daftar broadcast di Blast Engine memakai pagination (10/20/50 per halaman).
  - **Export XLSX** per broadcast (tombol *Export* di daftar broadcast dan *Export XLSX* di
    tampilan antrean). Data diambil ulang dari wa-api (seluruh pesan batch, 200 per permintaan)
    dan digabung dengan queue lokal. Isi: sheet *Ringkasan* (info broadcast, hasil per kategori,
    tingkat berhasil/dibaca, rincian per status & per sesi), *Semua Penerima* (status, sesi,
    jam masuk/terkirim/diterima/dibaca/gagal, alasan gagal, jumlah percobaan, message ID, isi
    pesan, variabel personalisasi), serta *Gagal* dan *Belum Selesai* bila ada. Header beku,
    autofilter, warna per kategori status. Pustaka `exceljs` dimuat hanya saat export.
  - Kuota pengiriman tampil di sidebar di atas info akun, di semua halaman.

- 🔄 **Monitoring Antrean Terpadu (Unified Queue)**:
  - Menyatukan data antrean lokal broadcast (MariaDB) dan status live pesan dari gateway (Fastify) ke dalam 1 tabel progres real-time.
  - Status seluruh penerima dibaca dengan satu permintaan `GET /batches/:id/summary`
    tiap 5 detik (statistik dan status selesai benar untuk broadcast berapa pun
    penerimanya); detail baris halaman tabel memakai `GET /messages/all?fields=lite`.
  - Jeda/Lanjutkan/Stop per broadcast (`/batches/:id/*`) dan Start/Stop per nomor.
    Jeda level sesi hanya bisa dilanjutkan dari dashboard bila dipasang operator
    (`pauseSource: manual`); jeda dari guard anti-ban dibiarkan.
  - Centang **"Penerima sudah mengenal nomor pengirim ini"** per broadcast
    diteruskan ke wa-api (`optIn` pada send-bulk). Penerima yang belum dikenal
    wa-api lalu diperlakukan sesuai setelan sesi `kontakDitandai`, yang bisa dipilih
    langsung di wizard dan di kartu **Penerima baru hari ini**:
    **Dilonggarkan 3×** (bawaan, kuota penerima baru ×3) atau **Ikut batas umum sesi**
    (tanpa kuota penerima baru). Kelonggaran dicabut 24 jam setelah sanksi 463/475.
  - Penerima yang **sudah dikenal** nomor pengirim (pernah chat, atau punya token
    kontak tepercaya WhatsApp) tidak memakai kuota penerima baru, dicentang atau
    tidak. Langkah 3 wizard menampilkan "X dikenal · Y baru" untuk sesi terpilih,
    kuota yang berlaku, dan perkiraan berapa hari penerima baru habis
    (`POST /sessions/:id/kontak-dikenal`, wa-api).
  - Halaman **Kontak** punya pilihan "Dikenal oleh <nomor pengirim>": badge
    Dikenal/Baru per kontak dan saringan Dikenal/Belum dikenal. Status ini milik
    nomor pengirim, jadi tidak disimpan di data kontak.
  - Tabel menampilkan hitung mundur jeda per pesan (`pacingSince` + `jitterDelayMs`,
    dihitung dengan jam server dari `serverNow`). Polling: 2,5 detik selama ada
    pesan yang jeda/dikirim, 5 detik normal, 15 detik saat dijeda, dan berhenti
    saat broadcast selesai (pakai tombol Refresh Status).
  - Pesan broadcast selalu masuk antrean normal wa-api (tidak ada pilihan
    prioritas), supaya tidak melewati guard anti-ban.

- 🔁 **Fitur Retry Antrean Gagal (Selective Retry)**:
  - **Retry Per Kontak**: Mengulang pengiriman nomor gagal langsung dari tabel antrean cukup dengan 1 klik.
  - **Retry Semua Gagal**: Tombol batch pada toolbar antrean untuk memproses ulang semua pesan gagal secara otomatis dengan jeda pacing human-like.
  - **Penjelasan Error Transparan**: Menampilkan alasan pasti kegagalan nomor (misal: *Reply ratio cooldown 24h*, *Nomor tidak terdaftar*, atau *Koneksi socket terputus*).

- 🎛️ **Kompatibel Penuh dengan Preset Anti-Ban Engine**:
  - Preset diatur di wa-api; dashboard hanya memilihnya. Nilai saat ini (wa-api 50c1e13):
    - **Strict**: jeda 20-60 detik, 200 pesan & 20 penerima baru per hari, kirim 08.00-20.00.
    - **Balanced**: jeda 10-30 detik, 600 pesan & 80 penerima baru per hari, kirim 07.00-21.00.
    - **Broadcast**: jeda 15-45 detik, 800 pesan & 80 penerima baru per hari, kirim 07.00-21.00.
    - Broadcast bertanda "penerima sudah mengenal": kuota penerima baru ×3 atau ikut batas umum (setelan sesi).
  - Panel **Aturan anti-ban** di tampilan antrean (dari
    `GET /sessions/:id/antiban/settings`, wa-api ≥ 566e1ad): jam kirim, pesan
    terkirim hari ini/jam ini, penerima baru hari ini, dan pemanasan nomor, supaya
    pesan yang tertahan (tetap `queued`) punya penjelasan.
  - Jam kirim bisa diatur per sesi dari dashboard (`PATCH .../antiban/settings`
    `{ jamKirim }`): sakelar **Abaikan jam kirim** untuk keadaan mendesak (dengan
    konfirmasi) dan **Atur jam** untuk jendela khusus sesi atau kembali ke preset.
    Pada Auto-Rotate, perubahan berlaku ke semua sesi terhubung.
  - Jeda jam kirim hanya menahan broadcast (`pauseBatchOnly`); pesan satuan
    (Start, Retry) tetap jalan.
  - Reset Cooldown dilakukan dari panel wa-api (menu Monitor & Queue); dashboard belum punya tombolnya.

- 👥 **CRM & Manajemen Audiens**:
  - Manajemen Kontak dengan dukungan variabel dinamis JSON (`nama`, `kota`, `tier`, `url`, dsb.).
  - Pengelompokan kontak ke dalam Segmen Audiens untuk target broadcast cepat.
    Wizard broadcast bisa memilih **beberapa segmen sekaligus** (kolom
    `wa_campaigns.target_groups`); kontak yang sama hanya masuk antrean sekali.
  - Pencarian kontak berbasis nomor/nama dan modal tambah nomor cepat.

- 📝 **Template Pesan Dinamis & WhatsApp Formatting**:
  - Live preview tampilan balon chat WhatsApp (*WhatsApp Bubble Preview*).
  - Toolbar pemformatan teks (*bold*, *italic*, *strikethrough*, *monospace*).
  - Dukungan pengiriman media (Gambar, Dokumen PDF, Audio, Video) dan Lokasi GPS.
  - Berkas media template disimpan permanen di storage dashboard
    (`storage/app/public/media`, maks 16 MB) dan dihapus saat template dihapus
    atau medianya diganti. Template lama yang medianya masih di penyimpanan
    sementara wa-api (TTL 6 jam) ditandai "Media kedaluwarsa, unggah ulang".

- 📥 **Inbox Dua Arah (masuk + terkirim)**:
  - Kedua arah dibaca langsung dari wa-api: pesan masuk dari arsip `/inbound`
    dan `/inbound/conversations` (hanya obrolan pribadi; pesan grup tidak
    dicampur), pesan keluar dari
    `/messages`. Dashboard tidak menyimpan salinan pesan, jadi hanya ada satu
    sumber kebenaran. Token OTP di teks pesan disamarkan sebelum tampil.
  - Daftar dan utas diperbarui otomatis tiap 20 detik selama tab terlihat.
  - Balasan operator dikirim dengan prioritas tinggi, sehingga tidak antre di
    belakang blast yang sedang berjalan.
  - Tampilan gelembung seperti WhatsApp: pesan keluar hijau di kanan dengan
    centang status (`queued`/`sent`/`delivered`/`read`/`failed`), pesan masuk
    terang di kiri, dan pemisah hari. Masuk dan terkirim berada dalam satu alur,
    tidak dipisah per arah.
  - Balas langsung dari Inbox dengan editor berformat WhatsApp (tebal, miring,
    coret, monospace, emoji, variabel). Enter mengirim, Shift+Enter menambah
    baris. Tombol kirim nonaktif bila sesi sedang terputus.
  - Pilihan sesi memakai nama dan status (`Terhubung`/`Menghubungkan`/
    `Terputus`), bukan id. Sesi yang sudah dihapus di wa-api tidak muncul lagi
    beserta pesannya.
  - Daftar percakapan per nomor dengan pencarian isi pesan, termasuk nomor yang
    baru menerima blast dan belum pernah membalas.
  - Bila riwayat terkirim gagal dimuat, pesan masuk tetap tampil dengan
    pemberitahuan. Bila arsip pesan masuk wa-api tidak terjangkau, Inbox
    menampilkan galat (tidak ada salinan lokal sebagai cadangan).
  - Status broadcast (`sent`/`delivered`/`read`/`failed`) diperbarui otomatis dari
    event `message.status`, dengan penghitungan idempoten.

---

## 4. Struktur Direktori

```text
wa-broadcast-dashboard/
├── app/
│   ├── Http/Controllers/      # Controller Laravel (Campaign, Contact, Auth)
│   └── Models/                # Eloquent Models (Campaign, Contact, Template, Group)
├── database/
│   └── migrations/            # Skema tabel MySQL/MariaDB
├── resources/
│   ├── css/                   # Tailwind CSS v4 styling
│   ├── js/
│   │   ├── components/        # Reusable UI components (Dialog, Toolbar, Layout)
│   │   ├── lib/
│   │   │   ├── api.js         # API Client gateway wa-api & endpoint retry
│   │   │   └── phone.js       # Normalisasi nomor telepon (62xxx)
│   │   └── Pages/
│   │       ├── Dashboard.jsx  # Ringkasan statistik & sesi aktif
│   │       ├── Broadcast.jsx  # Blast engine, antrean pesan, dan aksi retry
│   │       ├── Contacts.jsx   # Manajemen buku telepon & data kustom
│   │       ├── Groups.jsx     # Segmen audiens
│   │       └── Templates.jsx  # Editor template pesan
│   └── views/
│       └── app.blade.php      # Root template Inertia HTML
├── public/                    # Compiled assets (Vite production build)
├── routes/
│   └── web.php                # Rute aplikasi & proteksi session
└── .env.production.example    # Template konfigurasi environment produksi
```

---

## 5. Troubleshooting & FAQ

#### 1. Pesan gagal dengan error `Reply ratio too low (0.0% < 10.0%). Cooldown 24h`
- **Penyebab**: Akun mengirim minimal 5 pesan satu arah ke nomor yang belum pernah membalas chat. Layer keamanan `ReplyRatioGuard` membekukan nomor kontak tersebut selama 24 jam untuk menghindari report spam.
- **Solusi**:
  1. Buka web panel `wa-api` (:5174) ➔ Menu **Monitor & Queue**.
  2. Ubah preset menjadi **`Broadcast`** (layer reply ratio otomatis dinonaktifkan) atau klik tombol **`Reset Cooldown`**.
  3. Kembali ke Blast Dashboard, klik tombol **`Retry`** pada baris kontak yang gagal.

#### 2. Tampilan blank saat pertama kali deploy
- Pastikan database sudah dimigrasi: `php artisan migrate --force`.
- Periksa permission folder storage: `chmod -R 775 storage bootstrap/cache`.
- Pastikan build asset sudah dijalankan: `npm run build`.

#### 3. Error saat klik Retry: `UNIQUE constraint failed: messages.id`
- Pastikan backend `wa-api` Anda sudah menggunakan versi terbaru yang mendukung handler `updateMessageStatus` pada endpoint `/api/v1/messages/:id/retry`.

---

## 6. Lisensi

Proyek ini dilisensikan di bawah [MIT License](LICENSE). Bebas digunakan, dimodifikasi, dan didistribusikan untuk kebutuhan komersial maupun pribadi.
