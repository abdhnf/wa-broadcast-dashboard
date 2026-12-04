<?php

namespace App\Http\Controllers;

use App\Models\WaCampaign;
use App\Services\ReverseOtp;
use App\Services\SinkronBroadcast;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Penerima webhook dari wa-api.
 *
 * Rute ini TIDAK memakai API key: pemanggilnya server wa-api, bukan browser.
 * Autentikasinya tanda tangan HMAC-SHA256 atas `${timestamp}.${body}` dengan
 * `WA_WEBHOOK_SECRET` — nilai yang sama dengan yang ditampilkan wa-api sekali
 * saat webhook didaftarkan.
 *
 * Tiga hal yang dijaga di sini:
 *
 *   1. **Tanda tangan diverifikasi sebelum body diurai.** Body yang tidak sah
 *      tidak boleh menyentuh database sama sekali.
 *   2. **Timestamp diperiksa.** Tanpa jendela waktu, kiriman lama yang
 *      tertangkap bisa diputar ulang kapan saja.
 *   3. **Idempoten.** `delivery_id` unik, jadi kiriman ulang dari retry wa-api
 *      tidak membuat baris ganda.
 */
class WaWebhookController extends Controller
{
    /** Toleransi jam antara server wa-api dan dashboard. */
    private const TOLERANSI_DETIK = 300;

    /**
     * Salinan payload untuk kolom `wa_webhook_events.payload`.
     *
     * Kolom itu menyimpan riwayat dan tidak pernah dibersihkan, jadi isinya
     * harus aman disimpan lama. Token OTP disamarkan; sisa payload dibiarkan
     * utuh karena dibutuhkan untuk menelusuri masalah integrasi.
     *
     * Bentuk token tanpa label tidak bisa dibedakan dari kata biasa delapan
     * huruf ("sekarang", "harganya"), jadi `ReverseOtp::tokenDikenal()`
     * menanyakannya ke database — bukan menebak dari bentuk.
     */
    private function payloadUntukLog(array $payload): string
    {
        if (isset($payload['data']) && is_array($payload['data'])) {
            $userId = (string) ($payload['data']['userId'] ?? '');

            foreach (['text', 'mediaCaption'] as $kunci) {
                if (array_key_exists($kunci, $payload['data'])) {
                    $teks = $payload['data'][$kunci];
                    $payload['data'][$kunci] = ReverseOtp::samarkanToken(
                        $teks,
                        ReverseOtp::tokenDikenal($userId, $teks),
                    );
                }
            }
        }

        return json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    public function receive(Request $request)
    {
        $secret = (string) config('services.wa_api.webhook_secret', '');
        if ($secret === '') {
            // Konfigurasi yang belum diisi bukan alasan menerima semua kiriman.
            Log::warning('Webhook wa-api ditolak: WA_WEBHOOK_SECRET belum diisi.');

            return response()->json(['error' => 'Webhook belum dikonfigurasi'], 503);
        }

        $body = $request->getContent();
        $timestamp = (string) $request->header('X-WA-Timestamp', '');
        $signature = (string) $request->header('X-WA-Signature', '');

        if ($timestamp === '' || $signature === '') {
            return response()->json(['error' => 'Header tanda tangan tidak lengkap'], 401);
        }

        // Jendela waktu: menolak kiriman yang terlalu tua atau dari masa depan.
        if (abs(time() - (int) $timestamp) > self::TOLERANSI_DETIK) {
            return response()->json(['error' => 'Timestamp di luar jendela yang diizinkan'], 401);
        }

        $expected = 'sha256='.hash_hmac('sha256', $timestamp.'.'.$body, $secret);
        // `hash_equals` membandingkan dalam waktu konstan, sehingga tanda tangan
        // tidak bisa ditebak lewat perbedaan waktu respons.
        if (! hash_equals($expected, $signature)) {
            return response()->json(['error' => 'Tanda tangan tidak valid'], 401);
        }

        $payload = json_decode($body, true);
        if (! is_array($payload)) {
            return response()->json(['error' => 'Body bukan JSON yang valid'], 400);
        }

        $event = (string) ($payload['event'] ?? '');
        $deliveryId = (string) ($payload['deliveryId'] ?? '');

        if ($deliveryId === '') {
            return response()->json(['error' => 'deliveryId wajib ada'], 400);
        }

        // Idempotensi. Yang dianggap duplikat HANYA kiriman yang sudah selesai
        // diproses.
        //
        // Sebelumnya cukup `exists()`, sehingga event yang gagal (500) lalu
        // dikirim ulang oleh wa-api dengan `deliveryId` yang sama langsung
        // dijawab "duplicate" — dan event itu hilang selamanya. Pada alur OTP
        // akibatnya nyata: pelanggan mengirim token, dashboard gagal sesaat,
        // dan token tidak pernah terverifikasi.
        $existing = DB::table('wa_webhook_events')->where('delivery_id', $deliveryId)->first();

        if ($existing && $existing->status === 'processed') {
            return response()->json(['ok' => true, 'duplicate' => true]);
        }

        if ($existing) {
            // Klaim baris dengan syarat status: dua kiriman yang datang
            // bersamaan tidak boleh sama-sama memproses. Hanya satu yang
            // berhasil mengubah status menjadi `processing`.
            $diklaim = DB::table('wa_webhook_events')
                ->where('id', $existing->id)
                ->whereIn('status', ['failed', 'received'])
                ->update([
                    'status' => 'processing',
                    'error' => null,
                    'updated_at' => now(),
                ]);

            if ($diklaim === 0) {
                // Baris sedang diproses permintaan lain, atau sudah selesai.
                return response()->json(['ok' => true, 'duplicate' => true]);
            }

            $logId = $existing->id;
        } else {
            // `insertOrIgnore` menutup balapan dua kiriman pertama yang tiba
            // bersamaan: yang kalah tidak melempar, lalu mengambil baris milik
            // pemenang dan mencoba mengklaimnya.
            DB::table('wa_webhook_events')->insertOrIgnore([
                'delivery_id' => $deliveryId,
                'event' => $event,
                'status' => 'processing',
                // Salinan untuk riwayat, bukan body mentah: baris ini tidak
                // pernah dihapus, dan token OTP tidak boleh hidup lebih lama
                // dari masa berlakunya. Tanda tangan HMAC sudah diverifikasi
                // di atas, jadi body asli tidak diperlukan lagi.
                'payload' => $this->payloadUntukLog($payload),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $baris = DB::table('wa_webhook_events')->where('delivery_id', $deliveryId)->first();
            $logId = $baris->id;

            if ($baris->status === 'processed') {
                return response()->json(['ok' => true, 'duplicate' => true]);
            }
        }

        try {
            match ($event) {
                'message.received' => $this->handleMessageReceived($payload['data'] ?? []),
                'message.status' => $this->handleMessageStatus($payload['data'] ?? []),
                'session.status' => $this->handleSessionStatus($payload['data'] ?? []),
                'queue.stalled' => $this->handleQueueStalled($payload['data'] ?? []),
                'queue.moved' => $this->handleQueueMoved($payload['data'] ?? []),
                default => null,
            };
            DB::table('wa_webhook_events')->where('id', $logId)->update([
                'status' => 'processed',
                'updated_at' => now(),
            ]);
        } catch (\Throwable $e) {
            // Galat dicatat lalu dijawab 500 supaya wa-api mencoba ulang.
            // Menjawab 200 di sini akan membuat event hilang tanpa jejak.
            DB::table('wa_webhook_events')->where('id', $logId)->update([
                'status' => 'failed',
                'error' => mb_substr($e->getMessage(), 0, 1000),
                'updated_at' => now(),
            ]);
            Log::error('Webhook wa-api gagal diproses: '.$e->getMessage(), ['event' => $event]);

            return response()->json(['error' => 'Gagal memproses event'], 500);
        }

        return response()->json(['ok' => true]);
    }

    /**
     * Tangani pesan masuk: cocokkan dengan challenge Reverse OTP.
     *
     * Pesan TIDAK lagi disalin ke `wa_inbound_messages`. Inbox membaca arsip
     * `/inbound` wa-api langsung, jadi salinan lokal hanya menjadi sumber
     * kebenaran kedua yang bisa berbeda isinya. Tabel lama dibiarkan sebagai
     * arsip historis (tidak ditulis lagi).
     *
     * `user_id` diambil dari payload — hanya wa-api yang tahu pemilik sesi.
     * Payload tanpa `userId` tidak bisa dicocokkan dengan challenge siapa pun.
     *
     * Mengembalikan `true` bila pesan ini memverifikasi sebuah challenge.
     */
    private function handleMessageReceived(array $data): bool
    {
        $sessionId = (string) ($data['sessionId'] ?? '');

        if ($sessionId === '') {
            throw new \RuntimeException('sessionId tidak ada pada payload message.received');
        }

        $userId = (string) ($data['userId'] ?? '');
        if ($userId === '') {
            Log::warning('Webhook message.received tanpa userId; Reverse OTP dilewati.', [
                'session_id' => $sessionId,
            ]);

            return false;
        }

        return $this->cobaVerifikasiOtp($userId, $data);
    }

    /**
     * Cocokkan pesan dengan challenge OTP yang menunggu.
     *
     * Kegagalan di sini tidak dilempar: melempar membuat wa-api mencoba ulang
     * seluruh event, padahal galat pencocokan (mis. data challenge rusak)
     * tidak akan sembuh dengan sendirinya.
     */
    private function cobaVerifikasiOtp(string $userId, array $data): bool
    {
        try {
            $hasil = ReverseOtp::cocokkanPesan(
                userId: $userId,
                fromPhone: $data['from'] ?? null,
                text: $data['text'] ?? null,
                mediaCaption: $data['mediaCaption'] ?? null,
                waMessageId: $data['waMessageId'] ?? null,
                sessionId: $data['sessionId'] ?? null,
            );

            if ($hasil === null) {
                return false;
            }

            Log::info('Reverse OTP terverifikasi', [
                'challenge_id' => $hasil['challenge']->id,
                'user_id' => $userId,
                'phone' => $hasil['challenge']->verified_by_phone,
                'purpose' => $hasil['challenge']->purpose,
            ]);

            return true;
        } catch (\Throwable $e) {
            Log::error('Gagal mencocokkan Reverse OTP: '.$e->getMessage(), [
                'user_id' => $userId,
            ]);

            return false;
        }
    }

    /**
     * Perbarui hitungan broadcast dari perubahan status pesan.
     *
     * Dihitung dari status yang dilaporkan, bukan dihitung ulang dari tabel
     * pesan: dashboard tidak menyimpan setiap pesan keluar, hanya agregatnya.
     */
    private function handleMessageStatus(array $data): void
    {
        $batchId = $data['batchId'] ?? null;
        if (! $batchId) {
            return;
        }

        $campaign = WaCampaign::where('batch_id', $batchId)->first();
        if (! $campaign) {
            return;
        }

        // Sinkron server aktif: angka & status completed diambil ulang dari
        // summary wa-api (satu sumber kebenaran, aturan sama dengan browser),
        // bukan dinaikkan per event. Dibatasi sekali per 30 detik per broadcast
        // dan dijalankan setelah respons supaya webhook tetap cepat dijawab.
        if (SinkronBroadcast::aktif()) {
            if (in_array($campaign->status, ['in_progress', 'paused'], true)
                && Cache::add('wa_sinkron_broadcast:'.$campaign->id, true, 30)) {
                $id = $campaign->id;
                app()->terminating(function () use ($id) {
                    $b = WaCampaign::find($id);
                    if ($b && in_array($b->status, ['in_progress', 'paused'], true)) {
                        app(SinkronBroadcast::class)->sinkron($b);
                    }
                });
            }

            return;
        }

        $kolom = match ($data['status'] ?? '') {
            'sent' => 'sent_count',
            'delivered' => 'delivered_count',
            'read' => 'read_count',
            'failed', 'invalid_number', 'not_registered' => 'failed_count',
            default => null,
        };

        if ($kolom === null) {
            return;
        }

        $messageId = (string) ($data['messageId'] ?? '');
        if ($messageId === '') {
            return;
        }

        // Naikkan hanya bila status ini belum pernah dihitung untuk pesan itu.
        // Kunci unik (message_id, status) yang menjaganya, bukan pemeriksaan
        // teks pada payload — pemeriksaan teks bisa salah cocok dan tidak
        // atomik terhadap dua kiriman yang datang bersamaan.
        $baru = DB::table('wa_status_counted')->insertOrIgnore([
            'message_id' => $messageId,
            'status' => (string) $data['status'],
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($baru === 0) {
            return;
        }

        WaCampaign::where('id', $campaign->id)->increment($kolom);
    }

    /**
     * Catat perubahan status koneksi sesi.
     *
     * Disimpan sebagai baris log, bukan kolom pada tabel sesi: dashboard tidak
     * memiliki tabel sesi sendiri (itu milik wa-api), dan yang dibutuhkan di
     * sini hanyalah jejak kapan nomor terputus atau tersambung kembali.
     */
    private function handleSessionStatus(array $data): void
    {
        $sessionId = (string) ($data['sessionId'] ?? '');
        if ($sessionId === '') {
            return;
        }

        Log::info('Status sesi wa-api berubah', [
            'session_id' => $sessionId,
            'status' => $data['status'] ?? null,
            'reason' => $data['reason'] ?? null,
            'occurred_at' => $data['occurredAt'] ?? null,
        ]);
    }

    /**
     * Antrean sesi tertahan karena sesi terputus (sekali per kejadian putus).
     * Halaman Blast sudah menampilkan bannernya dari status antrean; di sini
     * cukup dicatat sebagai peringatan supaya terlihat di log server.
     */
    private function handleQueueStalled(array $data): void
    {
        Log::warning('Antrean wa-api tertahan: sesi terputus', [
            'session_id' => $data['sessionId'] ?? null,
            'status' => $data['status'] ?? null,
            'needs_action' => $data['needsAction'] ?? null,
            'since' => $data['since'] ?? null,
            'pending' => $data['pending'] ?? null,
            'batch_ids' => $data['batchIds'] ?? [],
        ]);
    }

    /**
     * Antrean dipindah dari sesi yang putus ke sesi lain (otomatis lewat switch
     * Auto-Rotate atau manual dari banner). Status per pesan tetap disinkronkan
     * lewat ringkasan batch; event ini hanya dicatat untuk jejak operasional.
     */
    private function handleQueueMoved(array $data): void
    {
        Log::info('Antrean wa-api dipindah ke sesi lain', [
            'from_session_id' => $data['fromSessionId'] ?? null,
            'cause' => $data['cause'] ?? null,
            'moved' => $data['moved'] ?? null,
            'by_target' => $data['byTarget'] ?? [],
            'remaining' => $data['remaining'] ?? null,
            'batch_ids' => $data['batchIds'] ?? [],
        ]);
    }
}
