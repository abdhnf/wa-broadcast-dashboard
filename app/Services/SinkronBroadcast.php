<?php

namespace App\Services;

use App\Models\WaCampaign;
use Illuminate\Support\Facades\Http;

/**
 * Sinkron status broadcast dari sisi server, tanpa browser.
 *
 * Aturannya SAMA dengan `resources/js/lib/sinkronBroadcast.js` (dipakai
 * halaman list & detail); ubah keduanya bersamaan.
 *
 * Server dashboard tidak memegang API key pengguna, jadi summary dibaca lewat
 * rute layanan wa-api `GET /service/batches/:id/summary` dengan kunci
 * baca-saja `WA_API_SERVICE_KEY` (= `SERVICE_READ_KEY` di wa-api). Rute itu
 * mengembalikan `ownerUserId`; hasil hanya dipakai bila pemiliknya sama dengan
 * pemilik broadcast, supaya batchId yang keliru tidak menimpa data akun lain.
 */
class SinkronBroadcast
{
    public const STATUS_SUKSES = ['sent', 'delivered', 'read'];

    public const STATUS_GAGAL = ['failed', 'invalid_number', 'not_registered'];

    public static function aktif(): bool
    {
        return self::kunci() !== '' && self::base() !== '';
    }

    private static function kunci(): string
    {
        return trim((string) config('services.wa_api.service_key', ''));
    }

    private static function base(): string
    {
        return rtrim((string) config('services.wa_api.base', ''), '/');
    }

    /** Sama dengan `normalizePhone` di CrmController dan lib/phone.js. */
    public static function normalisasiNomor(?string $nilai): string
    {
        $digits = ltrim(preg_replace('/\D/', '', (string) $nilai) ?? '', '0');
        if ($digits === '') {
            return '';
        }

        return str_starts_with($digits, '62') ? $digits : '62'.$digits;
    }

    private static function itemDraft(array $item): bool
    {
        return empty($item['messageId']) && (empty($item['status']) || $item['status'] === 'draft');
    }

    /**
     * Bandingkan broadcast dengan summary wa-api.
     *
     * `patch` memakai nama kolom DB; null bila tidak ada perubahan.
     *
     * @return array{patch: ?array, adaDraft: bool, batchHilang: bool}
     */
    public static function hitung(WaCampaign $b, array $summary, bool $sending = false): array
    {
        $queue = is_array($b->queue) ? $b->queue : [];
        $recipients = is_array($summary['recipients'] ?? null) ? $summary['recipients'] : [];
        $total = (int) ($summary['total'] ?? 0);

        $live = [];
        foreach ($recipients as $r) {
            $k = self::normalisasiNomor($r['to'] ?? '');
            if ($k !== '' && ! empty($r['status'])) {
                $live[$k] = $r;
            }
        }

        $queueBerubah = false;
        $nextQueue = array_map(function ($item) use ($live, &$queueBerubah) {
            if (! is_array($item)) {
                return $item;
            }
            $r = $live[self::normalisasiNomor($item['phone'] ?? '')] ?? null;
            if ($r && (($r['status'] ?? null) !== ($item['status'] ?? null) || (! empty($r['id']) && $r['id'] !== ($item['messageId'] ?? null)))) {
                $queueBerubah = true;
                $item['status'] = $r['status'];
                $item['messageId'] = $r['id'] ?? ($item['messageId'] ?? null);
            }

            return $item;
        }, $queue);

        $by = is_array($summary['byStatus'] ?? null) ? $summary['byStatus'] : [];
        $jumlah = fn (array $kunci) => array_sum(array_map(fn ($k) => (int) ($by[$k] ?? 0), $kunci));
        $sent = $jumlah(self::STATUS_SUKSES);
        $failed = $jumlah(self::STATUS_GAGAL);
        $read = (int) ($by['read'] ?? 0);
        $delivered = (int) ($by['delivered'] ?? 0) + $read;

        $terpotong = (bool) ($summary['truncated'] ?? false);
        $draftTersisa = array_filter($nextQueue, fn ($i) => is_array($i)
            && ! isset($live[self::normalisasiNomor($i['phone'] ?? '')])
            && self::itemDraft($i));
        $adaDraft = $terpotong
            ? count($draftTersisa) > 0 && $total < count($nextQueue)
            : count($draftTersisa) > 0;

        $sudahAdaTerkirim = collect($queue)->contains(fn ($i) => is_array($i) && ! empty($i['messageId']))
            || (int) $b->sent_count > 0 || (int) $b->failed_count > 0;

        if ($total === 0 && $sudahAdaTerkirim) {
            return [
                'patch' => null,
                'adaDraft' => collect($queue)->contains(fn ($i) => is_array($i) && self::itemDraft($i)),
                'batchHilang' => true,
            ];
        }

        $status = $b->status;
        if (! empty($summary['isPaused'])) {
            if ($status === 'in_progress') {
                $status = 'paused';
            }
        } elseif (! empty($summary['done']) && $total > 0 && ! $adaDraft && ! $sending) {
            $status = 'completed';
        }

        $angkaBerubah = $sent !== (int) $b->sent_count
            || $failed !== (int) $b->failed_count
            || $delivered !== (int) $b->delivered_count
            || $read !== (int) $b->read_count;

        $patch = null;
        if ($queueBerubah || $angkaBerubah || $status !== $b->status) {
            $patch = [
                'sent_count' => $sent,
                'failed_count' => $failed,
                'delivered_count' => $delivered,
                'read_count' => $read,
                'status' => $status,
            ];
            if ($queueBerubah) {
                $patch['queue'] = $nextQueue;
            }
        }

        return ['patch' => $patch, 'adaDraft' => $adaDraft, 'batchHilang' => false];
    }

    /** Summary batch lewat rute layanan wa-api. Melempar bila gagal. */
    public function ambilRingkasan(string $batchId): array
    {
        $res = Http::withHeaders(['X-Service-Key' => self::kunci(), 'Accept' => 'application/json'])
            ->timeout(10)
            ->connectTimeout(5)
            ->get(self::base().'/service/batches/'.rawurlencode($batchId).'/summary');

        if (! $res->successful()) {
            throw new \RuntimeException("wa-api membalas HTTP {$res->status()}");
        }

        $json = $res->json();
        if (! is_array($json)) {
            throw new \RuntimeException('Balasan wa-api bukan JSON');
        }

        return $json;
    }

    /**
     * Sinkronkan satu broadcast.
     *
     * `hasil`: diperbarui | tetap | perlu_dicek | gagal.
     *
     * @return array{hasil: string, alasan?: string, sebelum: string, sesudah: string, patch: ?array}
     */
    public function sinkron(WaCampaign $b, bool $dryRun = false): array
    {
        $dasar = ['sebelum' => (string) $b->status, 'sesudah' => (string) $b->status, 'patch' => null];

        try {
            $summary = $this->ambilRingkasan((string) $b->batch_id);
        } catch (\Throwable $e) {
            return $dasar + ['hasil' => 'gagal', 'alasan' => $e->getMessage()];
        }

        $pemilik = $summary['ownerUserId'] ?? null;
        if ($pemilik !== null && $pemilik !== $b->user_id) {
            return $dasar + ['hasil' => 'perlu_dicek', 'alasan' => 'Batch milik akun lain di wa-api'];
        }

        $h = self::hitung($b, $summary);
        if ($h['batchHilang']) {
            return $dasar + ['hasil' => 'perlu_dicek', 'alasan' => 'Batch tidak ditemukan di wa-api'];
        }
        if ($h['patch'] === null) {
            return $dasar + ['hasil' => 'tetap'];
        }

        if (! $dryRun) {
            // Hanya ditulis bila status di DB belum berubah sejak dibaca (mis.
            // pengguna baru saja menjeda dari browser).
            WaCampaign::where('id', $b->id)->where('status', $b->status)->update(
                array_merge($h['patch'], isset($h['patch']['queue']) ? ['queue' => json_encode($h['patch']['queue'])] : [])
            );
        }

        return ['hasil' => 'diperbarui', 'sebelum' => (string) $b->status, 'sesudah' => $h['patch']['status'], 'patch' => $h['patch']];
    }
}
