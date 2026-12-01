<?php

namespace App\Services;

use Carbon\CarbonImmutable;

/**
 * Penggabungan riwayat pesan masuk (arsip `/inbound` wa-api) dengan pesan
 * keluar (`/messages` wa-api) menjadi satu percakapan dua arah.
 *
 * Semua fungsi di sini murni: tidak ada query, tidak ada HTTP. Itu disengaja —
 * aturan penggabungan adalah bagian yang paling mudah salah (zona waktu,
 * urutan, duplikat), jadi harus bisa diuji tanpa database maupun gateway.
 *
 * Semua waktu dinormalkan ke ISO-8601 zona aplikasi sebelum dibandingkan,
 * supaya urutan tidak bergantung pada format yang dikirim tiap endpoint.
 *
 * Penyamaran token OTP diteruskan sebagai callable (`$samarkan`): keputusan
 * menyamarkan butuh database (lihat `ReverseOtp::tokenDikenal()`), sedangkan
 * kelas ini tetap bebas query.
 */
class InboxHistory
{
    /** Batas pesan yang dikirim ke browser per percakapan. */
    public const BATAS_PESAN = 300;

    /** Batas baris pesan keluar yang ditarik untuk menyusun daftar percakapan. */
    public const BATAS_RINGKASAN = 200;

    /** Batas halaman pesan saat membuka satu percakapan (200 baris/halaman, per arah). */
    public const BATAS_HALAMAN = 3;

    /**
     * Batas halaman arsip pesan masuk untuk menyusun daftar percakapan
     * (200 baris/halaman). Jendela ini memberi jenis pesan terakhir (teks,
     * gambar, dst.); cakupan percakapan yang lebih tua datang dari
     * `/inbound/conversations` (lihat `gabungPercakapan`).
     */
    public const BATAS_HALAMAN_MASUK = 1;

    /** Kunci percakapan: satu nomor pada satu sesi. */
    public static function kunci(string $sessionId, string $phone): string
    {
        return $sessionId.'|'.$phone;
    }

    /**
     * Petakan satu baris arsip pesan masuk wa-api menjadi bentuk tampilan.
     *
     * Daftar putih field: `raw` (salinan payload mentah) tidak pernah ikut ke
     * browser. `$samarkan` menerima teks dan mengembalikan teks yang token
     * OTP-nya sudah disamarkan; arsip wa-api menyimpan teks apa adanya.
     *
     * @param  callable(?string): ?string|null  $samarkan
     */
    public static function petakanMasuk(array $baris, ?callable $samarkan = null): array
    {
        $samarkan ??= fn (?string $teks): ?string => $teks;

        return [
            'id' => 'in:'.(string) ($baris['id'] ?? ''),
            'direction' => 'in',
            'type' => ($baris['type'] ?? '') ?: 'text',
            'text' => $samarkan($baris['text'] ?? null),
            'caption' => $samarkan($baris['mediaCaption'] ?? null),
            'mime' => $baris['mediaMime'] ?? null,
            'mediaUrl' => null,
            'fileName' => null,
            'location' => null,
            'at' => self::waktuLokal($baris['receivedAt'] ?? null),
            'status' => null,
            'error' => null,
            'batchId' => null,
        ];
    }

    /**
     * Ringkas arsip pesan masuk menjadi satu baris per percakapan.
     *
     * Baris dari wa-api urut terbaru lebih dulu, jadi kemunculan pertama setiap
     * pasangan sesi+nomor adalah pesan terakhirnya. `inboundCount` dihitung dari
     * baris yang diterima saja (jendela terbaru), bukan seluruh riwayat.
     *
     * @param  callable(?string): ?string|null  $samarkan
     * @return array<string, array> kunci => ringkasan
     */
    public static function ringkasMasuk(array $baris, ?callable $samarkan = null): array
    {
        $hasil = [];
        foreach ($baris as $satu) {
            if (! is_array($satu)) {
                continue;
            }

            $sesi = (string) ($satu['sessionId'] ?? '');
            $nomor = (string) ($satu['fromPhone'] ?? '');
            if ($sesi === '' || $nomor === '') {
                continue;
            }

            $kunci = self::kunci($sesi, $nomor);
            if (isset($hasil[$kunci])) {
                $hasil[$kunci]['inboundCount']++;
                // Nama kontak bisa kosong di pesan terakhir tetapi ada di pesan
                // sebelumnya; ambil yang pertama tersedia.
                $hasil[$kunci]['name'] ??= $satu['pushName'] ?? null;

                continue;
            }

            $pesan = self::petakanMasuk($satu, $samarkan);
            $hasil[$kunci] = [
                'sessionId' => $sesi,
                'phone' => $nomor,
                'name' => $satu['pushName'] ?? null,
                'lastText' => $pesan['text'] ?? $pesan['caption'],
                'lastType' => $pesan['type'],
                'lastAt' => $pesan['at'],
                'lastDirection' => 'in',
                'lastStatus' => null,
                'batchId' => null,
                'inboundCount' => 1,
            ];
        }

        return $hasil;
    }

    /**
     * Lengkapi ringkasan dari jendela arsip dengan daftar percakapan wa-api.
     *
     * `/inbound/conversations` mencakup 200 percakapan terbaru berapa pun
     * jumlah pesannya, dan `total`-nya menghitung seluruh pesan masuk. Tetapi
     * ia hanya membawa teks (tanpa jenis/caption media), jadi baris yang juga
     * ada di jendela arsip tetap memakai pesan dari jendela itu.
     *
     * @param  array<string, array>  $dariJendela  hasil `ringkasMasuk`
     * @param  callable(?string): ?string|null  $samarkan
     * @return array<string, array>
     */
    public static function gabungPercakapan(array $dariJendela, array $percakapan, ?callable $samarkan = null, string $sessionId = ''): array
    {
        $samarkan ??= fn (?string $teks): ?string => $teks;
        $hasil = $dariJendela;

        foreach ($percakapan as $satu) {
            if (! is_array($satu)) {
                continue;
            }
            $sesi = (string) ($satu['sessionId'] ?? '');
            $nomor = (string) ($satu['fromPhone'] ?? '');
            if ($sesi === '' || $nomor === '' || ($sessionId !== '' && $sesi !== $sessionId)) {
                continue;
            }

            $kunci = self::kunci($sesi, $nomor);
            $total = (int) ($satu['total'] ?? 0);
            if (isset($hasil[$kunci])) {
                $hasil[$kunci]['inboundCount'] = max($hasil[$kunci]['inboundCount'], $total);
                $hasil[$kunci]['name'] ??= $satu['pushName'] ?? null;

                continue;
            }

            $teks = $samarkan($satu['lastText'] ?? null);
            $hasil[$kunci] = [
                'sessionId' => $sesi,
                'phone' => $nomor,
                'name' => $satu['pushName'] ?? null,
                'lastText' => $teks,
                // Jenis pesan tidak dikirim endpoint ini; tanpa teks berarti media.
                'lastType' => $teks !== null && $teks !== '' ? 'text' : null,
                'lastAt' => self::waktuLokal($satu['lastAt'] ?? null),
                'lastDirection' => 'in',
                'lastStatus' => null,
                'batchId' => null,
                'inboundCount' => $total,
            ];
        }

        return $hasil;
    }

    /**
     * Petakan satu baris pesan keluar dari wa-api.
     *
     * Daftar field di sini adalah daftar putih, bukan daftar hitam: payload
     * wa-api memuat `mediaBase64` (bisa beberapa megabyte) dan salinan mentah
     * pesan. Apa pun yang tidak disebut di sini tidak pernah sampai ke browser.
     */
    public static function petakanKeluar(array $baris): array
    {
        $mode = (string) ($baris['mode'] ?? 'text');
        $mediaType = $baris['mediaType'] ?? null;

        $tipe = match (true) {
            $mode === 'location' => 'location',
            $mode === 'media' => is_string($mediaType) && $mediaType !== '' ? $mediaType : 'document',
            default => 'text',
        };

        $lokasi = null;
        if ($mode === 'location') {
            $lokasi = [
                'name' => $baris['name'] ?? null,
                'address' => $baris['address'] ?? null,
                'latitude' => $baris['latitude'] ?? null,
                'longitude' => $baris['longitude'] ?? null,
            ];
        }

        return [
            'id' => 'out:'.(string) ($baris['id'] ?? ''),
            'direction' => 'out',
            'type' => $tipe,
            'text' => $baris['text'] ?? null,
            'caption' => $baris['caption'] ?? null,
            'mime' => $baris['mediaMimeType'] ?? null,
            'mediaUrl' => $baris['mediaUrl'] ?? null,
            'fileName' => $baris['fileName'] ?? null,
            'location' => $lokasi,
            'at' => self::waktuLokal($baris['timestamp'] ?? $baris['created_at'] ?? null),
            'status' => $baris['status'] ?? null,
            'error' => $baris['errorDetail'] ?? null,
            'batchId' => $baris['batchId'] ?? null,
        ];
    }

    /**
     * Gabungkan dua arah menjadi satu urutan lama → baru.
     *
     * Bila waktunya sama, pesan masuk diletakkan lebih dulu: balasan operator
     * selalu datang setelah pesan yang dibalasnya.
     *
     * @return array{messages: array<int, array>, truncated: bool}
     */
    public static function gabung(array $masuk, array $keluar): array
    {
        $semua = array_merge($masuk, $keluar);

        usort($semua, function (array $a, array $b): int {
            return [
                (string) ($a['at'] ?? ''),
                $a['direction'] === 'in' ? 0 : 1,
                (string) ($a['id'] ?? ''),
            ] <=> [
                (string) ($b['at'] ?? ''),
                $b['direction'] === 'in' ? 0 : 1,
                (string) ($b['id'] ?? ''),
            ];
        });

        $terpotong = count($semua) > self::BATAS_PESAN;

        return [
            'messages' => $terpotong ? array_slice($semua, -self::BATAS_PESAN) : $semua,
            'truncated' => $terpotong,
        ];
    }

    /**
     * Ringkas pesan keluar menjadi satu baris per percakapan.
     *
     * wa-api mengembalikan baris terbaru lebih dulu, jadi kemunculan pertama
     * setiap pasangan sesi+nomor sudah merupakan pesan terakhirnya. Tidak perlu
     * mengurutkan ulang di sini.
     *
     * @return array<string, array> kunci => ringkasan
     */
    public static function ringkasKeluar(array $baris): array
    {
        $hasil = [];

        foreach ($baris as $satu) {
            if (! is_array($satu)) {
                continue;
            }

            $sesi = (string) ($satu['sessionId'] ?? '');
            $nomor = (string) ($satu['to'] ?? '');
            if ($sesi === '' || $nomor === '') {
                continue;
            }

            $kunci = self::kunci($sesi, $nomor);
            if (isset($hasil[$kunci])) {
                continue;
            }

            $pesan = self::petakanKeluar($satu);
            $hasil[$kunci] = [
                'sessionId' => $sesi,
                'phone' => $nomor,
                'lastText' => $pesan['text'] ?? $pesan['caption'],
                'lastType' => $pesan['type'],
                'lastAt' => $pesan['at'],
                'lastDirection' => 'out',
                'lastStatus' => $pesan['status'],
                'batchId' => $pesan['batchId'],
            ];
        }

        return $hasil;
    }

    /** Normalkan waktu apa pun ke ISO-8601 zona aplikasi. */
    public static function waktuLokal(mixed $nilai): ?string
    {
        if ($nilai === null || $nilai === '') {
            return null;
        }

        try {
            return CarbonImmutable::parse($nilai)
                ->setTimezone((string) config('app.timezone', 'UTC'))
                ->toIso8601String();
        } catch (\Throwable) {
            return null;
        }
    }
}
