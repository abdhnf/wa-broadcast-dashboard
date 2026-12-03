<?php

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Pastikan akun wa-api pengguna punya webhook `message.status` ke dashboard.
 *
 * wa-api hanya mengirim event ke webhook milik PEMILIK sesi. Webhook yang
 * didaftarkan dari satu akun tidak menerima status pesan akun lain, sehingga
 * angka terkirim/dibaca broadcast pengguna lain selalu 0. Pendaftaran per
 * akun menjaga isolasi: tiap akun hanya mengirim event miliknya sendiri.
 *
 * Hanya event `message.status` yang dilanggan; pesan masuk pengguna tidak
 * dikirim ke dashboard lewat jalur ini. Secret memakai WA_WEBHOOK_SECRET
 * supaya penerima bisa memverifikasi tanda tangan semua akun. wa-api tidak
 * mengizinkan secret diganti lewat PATCH: webhook lama ber-URL sama yang
 * dibuat manual dengan secret lain harus dihapus/dibuat ulang dari panel.
 */
class WebhookOtomatis
{
    private const EVENT = 'message.status';

    private const CACHE_DETIK = 43200; // 12 jam

    public static function aktif(): bool
    {
        return self::url() !== '' && self::secret() !== '' && self::base() !== '';
    }

    private static function url(): string
    {
        return trim((string) config('services.wa_api.webhook_url', ''));
    }

    private static function secret(): string
    {
        return (string) config('services.wa_api.webhook_secret', '');
    }

    private static function base(): string
    {
        return rtrim((string) config('services.wa_api.base', ''), '/');
    }

    /** Jalankan setelah respons terkirim supaya login tidak ikut menunggu. */
    public static function pastikanSetelahRespons(string $apiKey, string $userId): void
    {
        if (! self::aktif() || Cache::has('wa_webhook_ok:'.$userId)) {
            return;
        }
        app()->terminating(fn () => self::pastikan($apiKey, $userId));
    }

    /**
     * @return string terdaftar | diperbarui | sudah_ada | gagal | nonaktif
     */
    public static function pastikan(string $apiKey, string $userId): string
    {
        if (! self::aktif()) {
            return 'nonaktif';
        }

        try {
            $http = Http::withHeaders(['X-API-Key' => $apiKey, 'Accept' => 'application/json'])
                ->timeout(5)
                ->connectTimeout(3);

            $daftar = $http->get(self::base().'/webhooks');
            if (! $daftar->successful()) {
                throw new \RuntimeException("GET /webhooks HTTP {$daftar->status()}");
            }

            $cocok = collect($daftar->json('webhooks') ?? [])
                ->first(fn ($w) => rtrim((string) ($w['url'] ?? ''), '/') === rtrim(self::url(), '/'));

            if ($cocok) {
                $events = (array) ($cocok['events'] ?? []);
                $lengkap = in_array(self::EVENT, $events, true) || in_array('*', $events, true);
                if ($lengkap && ($cocok['status'] ?? '') === 'active') {
                    $hasil = 'sudah_ada';
                } else {
                    $res = $http->patch(self::base().'/webhooks/'.rawurlencode((string) $cocok['id']), [
                        'events' => array_values(array_unique([...$events, self::EVENT])),
                        'status' => 'active',
                    ]);
                    if (! $res->successful()) {
                        throw new \RuntimeException("PATCH /webhooks HTTP {$res->status()}");
                    }
                    $hasil = 'diperbarui';
                }
            } else {
                $res = $http->post(self::base().'/webhooks', [
                    'url' => self::url(),
                    'events' => [self::EVENT],
                    'secret' => self::secret(),
                ]);
                if (! $res->successful()) {
                    throw new \RuntimeException("POST /webhooks HTTP {$res->status()}: ".mb_substr((string) $res->json('error'), 0, 200));
                }
                $hasil = 'terdaftar';
            }

            Cache::put('wa_webhook_ok:'.$userId, true, self::CACHE_DETIK);

            return $hasil;
        } catch (\Throwable $e) {
            Log::warning('Pendaftaran webhook otomatis gagal: '.$e->getMessage(), ['user_id' => $userId]);

            return 'gagal';
        }
    }
}
