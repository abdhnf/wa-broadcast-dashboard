<?php

namespace App\Console\Commands;

use App\Models\WaCampaign;
use App\Services\SinkronBroadcast;
use Illuminate\Console\Command;

/**
 * Cadangan sisi server untuk sinkron status broadcast (tidak bergantung
 * browser), sekaligus alat bersih-bersih broadcast lama yang menggantung.
 *
 *   php artisan wa:sinkron-broadcast                # in_progress/paused, diam > 10 menit
 *   php artisan wa:sinkron-broadcast --dry-run      # tampilkan rencana, tanpa menulis
 *   php artisan wa:sinkron-broadcast --semua        # abaikan batas umur (data lama)
 *   php artisan wa:sinkron-broadcast --id=21 --id=22
 */
class SinkronBroadcastCommand extends Command
{
    protected $signature = 'wa:sinkron-broadcast
        {--dry-run : Hanya tampilkan perubahan, tidak menulis ke DB}
        {--id=* : Batasi ke id broadcast tertentu}
        {--menit=10 : Hanya broadcast yang updated_at lebih lama dari N menit}
        {--semua : Abaikan batas --menit}';

    protected $description = 'Cocokkan status broadcast in_progress/paused dengan batch wa-api (completed + angka)';

    public function handle(SinkronBroadcast $sinkron): int
    {
        if (! SinkronBroadcast::aktif()) {
            $this->warn('WA_API_SERVICE_KEY atau WA_API_BASE belum diisi; sinkron server dilewati.');

            return self::SUCCESS;
        }

        $q = WaCampaign::query()
            ->whereIn('status', ['in_progress', 'paused'])
            ->whereNotNull('batch_id')
            ->where('batch_id', '!=', '')
            ->orderBy('id');

        $ids = array_filter(array_map('intval', (array) $this->option('id')));
        if ($ids) {
            $q->whereIn('id', $ids);
        }
        if (! $this->option('semua') && ! $ids) {
            $q->where('updated_at', '<', now()->subMinutes(max(0, (int) $this->option('menit'))));
        }

        $dryRun = (bool) $this->option('dry-run');
        $baris = [];
        $rekap = ['diperbarui' => 0, 'tetap' => 0, 'perlu_dicek' => 0, 'gagal' => 0];

        foreach ($q->cursor() as $b) {
            $h = $sinkron->sinkron($b, $dryRun);
            $rekap[$h['hasil']]++;
            $p = $h['patch'] ?? [];
            $baris[] = [
                $b->id,
                mb_strimwidth((string) $b->name, 0, 30, '…'),
                $h['sebelum'],
                $h['sesudah'],
                $p ? "{$p['sent_count']}/{$p['delivered_count']}/{$p['read_count']}/{$p['failed_count']}" : '-',
                $h['hasil'].(isset($h['alasan']) ? ': '.$h['alasan'] : ''),
            ];
        }

        if ($baris) {
            $this->table(['id', 'nama', 'status lama', 'status baru', 'kirim/terima/baca/gagal', 'hasil'], $baris);
        }
        $this->info(($dryRun ? '[dry-run] ' : '').collect($rekap)->map(fn ($n, $k) => "{$k}={$n}")->implode(' '));

        return $rekap['gagal'] > 0 ? self::FAILURE : self::SUCCESS;
    }
}
