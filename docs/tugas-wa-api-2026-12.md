# Tugas wa-api agar sinkron dengan wa-broadcast-dashboard

Disusun 2026-12-01 dari wa-api `main` @ `0c04e88` ditambah perubahan anti-ban yang
belum di-commit saat itu. Periksa ulang nomor baris dan perilaku sebelum mengubah.

Konteks: dashboard (`~/dev/wa-broadcast-dashboard`) mengendalikan kampanye lewat
**jeda per-batch** (`/batches/:id/*`), bukan jeda per-sesi. Audit lengkap:
`~/dev/wa-broadcast-dashboard/docs/audit-fungsi-halaman-2026-12.md`.

## A. Wajib (bug/keamanan)

1. **Jeda batch harus menahan pesan yang sedang pacing** (`session-manager.ts`)
   - Pemeriksaan ulang sebelum kirim (blok "6b", setelah pacing) kini hanya melihat
     `pausedSessions`. Tambahkan `pausedBatches.get(msg.batchId)?.isPaused` (kecuali
     pesan di `dipaksaJalan`); kembalikan pesan ke antrean dengan `kembalikanKeAntrean()`.
   - Pengambilan dari antrean prioritas (`priorityQueue.shift()`) jangan mengambil pesan
     dari batch yang dijeda.
   - `clearBatch()` ikut membersihkan `priorityQueues`, dan pesan batch itu yang sedang di
     `sedangDiproses` berstatus `pacing` ditandai `dibatalkanSaatJalan` + `cancelled`
     (seperti `clearQueue()`).
   - `resumeBatch()` juga memicu `processQueue` untuk sesi yang menyimpan pesan batch itu
     di antrean prioritas.
   - Kriteria selesai: batch dijeda saat pesannya pacing → pesan tidak terkirim dan
     kembali `queued`; batch di-clear → tidak ada pesan batch itu yang terkirim.

2. **Celah kepemilikan `GET /messages/status/bulk/:batchId`** (`routes/pesan.ts`)
   - Query `WHERE batch_id = ?` tanpa cek pemilik: siapa pun bisa membaca isi pesan batch
     orang lain. Tambahkan `userOwnsBatch` seperti rute `/batches/*`, dan jangan
     kembalikan `mediaBase64`.

3. **Pesan satuan ber-`batchId` jangan lolos lewat prioritas tinggi**
   - `send-bulk` sudah memaksa `normal`, tetapi `/messages/send`, `send-media`,
     `send-location` masih menerima `priority: 'high'` walau membawa `batchId`. Retry/kirim
     ulang satuan dari dashboard lewat jalur ini, jadi tetap bisa melewati guard.
   - Saran: bila ada `batchId`, paksa `normal`; `retryMessage()` jangan mempertahankan
     `high` untuk pesan ber-batch.

## B. Endpoint baru yang dibutuhkan dashboard

4. **`GET /batches/:batchId/summary`** (cek pemilik)
   `{ batchId, total, byStatus: {queued, pacing, sent, delivered, read, failed, cancelled, ...}, pending, recipients: [{ id, to, sessionId, status, errorDetail, updatedAt }] }`
   dari SQL, tanpa `payload`/`mediaBase64`, sampai 5.000 penerima.
   Tujuan: dashboard cukup satu poll per kampanye. Sekarang dashboard hanya membaca 50
   nomor per halaman tabel, sehingga statistik salah dan kampanye >50 penerima tidak
   pernah `completed`.

5. **`GET /messages/stats?since=<iso>&until=<iso>&groupBy=hour[&sessionId=]`**
   `{ total, byStatus, buckets: [{ at, sent, failed, ... }], batches: [{ batchId, total, byStatus, lastAt }] }`
   per pengguna (admin boleh `scope=all`).
   Tujuan: halaman Dashboard kini menghitung metrik dari `GET /messages/all` yang hanya
   mengembalikan 50 pesan terakhir (dengan payload media) tiap 15 detik.

6. **Daftar pesan versi ringan**: `GET /messages/:sessionId?fields=lite` (atau buang
   `mediaBase64` secara bawaan, ganti `hasMedia: true`). Cek pemakaian di panel dulu.
   Tabel antrean dashboard memanggil endpoint ini tiap 5 detik.

7. **Sumber jeda sesi**: `GET /sessions/:id/queue/status` ditambah
   `pauseSource: 'manual' | 'guard'`, disimpan di `PersistedPauseEntry` (nilainya sudah
   diketahui dari `pauseQueue(..., { manual })`).
   Tujuan: dashboard hanya menawarkan "Lanjutkan sesi" bila jedanya manual, supaya tidak
   membuka jeda dari guard anti-ban.

## C. Disarankan

8. **Saringan `chatType` di `/inbound/conversations` dan `/inbound/conversation`.**
   Keduanya mencampur pesan grup ke percakapan nomor pengirim (juga terjadi di Inbox
   panel sendiri), dan `total` di `listConversations` ikut menghitung pesan grup.
   Dashboard sementara memakai `/inbound?chatType=private`.

9. **Pertanyaan:** setelah "anggaran kontak baru" menggantikan contact graph di jalur
   kirim, apakah `POST/GET/DELETE /sessions/:id/contact-graph/batch` (whitelist penerima
   per kampanye) masih berpengaruh? Dashboard punya switch + kolom whitelist yang
   memakainya. Bila tidak berpengaruh lagi, dashboard akan menghapusnya; bila masih,
   jelaskan perannya sekarang.

## D. Setelah selesai, laporkan balik

- Commit/branch, dan path + bentuk respons final untuk poin 4–7.
- Pastikan wa-api dev di :3100 sudah di-build dan di-restart.
- Perbarui `Docs.tsx` dan CHANGELOG wa-api untuk setiap perubahan kontrak.
