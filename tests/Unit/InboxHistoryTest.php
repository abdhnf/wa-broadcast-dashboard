<?php

namespace Tests\Unit;

use App\Services\InboxHistory;
use Tests\TestCase;

/**
 * Aturan penggabungan riwayat dua arah.
 *
 * Fungsi-fungsi ini murni (tanpa database dan tanpa HTTP) justru karena di
 * sinilah kesalahan paling mahal terjadi: zona waktu, urutan, dan kebocoran
 * field payload.
 */
class InboxHistoryTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['app.timezone' => 'Asia/Jakarta']);
    }

    public function test_waktu_utc_dinormalkan_ke_zona_aplikasi(): void
    {
        $this->assertSame(
            '2026-11-15T11:44:10+07:00',
            InboxHistory::waktuLokal('2026-11-15T04:44:10.599Z'),
        );
    }

    public function test_waktu_kosong_tetap_kosong(): void
    {
        $this->assertNull(InboxHistory::waktuLokal(null));
        $this->assertNull(InboxHistory::waktuLokal(''));
    }

    public function test_pesan_keluar_dipetakan_tanpa_media_base64(): void
    {
        $hasil = InboxHistory::petakanKeluar([
            'id' => 'msg_1',
            'sessionId' => 'sess-1',
            'to' => '628111',
            'mode' => 'media',
            'mediaType' => 'image',
            'mediaBase64' => 'AAAABBBBCCCC',
            'mediaUrl' => 'https://contoh.test/gambar.jpg',
            'mediaMimeType' => 'image/jpeg',
            'caption' => 'Promo akhir tahun',
            'status' => 'delivered',
            'timestamp' => '2026-11-15T04:44:10.599Z',
            'batchId' => 'batch-1',
        ]);

        $this->assertSame('out', $hasil['direction']);
        $this->assertSame('image', $hasil['type']);
        $this->assertSame('delivered', $hasil['status']);
        $this->assertSame('2026-11-15T11:44:10+07:00', $hasil['at']);
        $this->assertArrayNotHasKey('mediaBase64', $hasil);
        $this->assertArrayNotHasKey('payload', $hasil);
    }

    public function test_pesan_lokasi_membawa_koordinat(): void
    {
        $hasil = InboxHistory::petakanKeluar([
            'id' => 'msg_2',
            'sessionId' => 'sess-1',
            'to' => '628111',
            'mode' => 'location',
            'latitude' => -6.225588,
            'longitude' => 106.808591,
            'name' => 'Kantor Pusat',
            'address' => 'Jl. Sudirman',
            'status' => 'sent',
            'timestamp' => '2026-11-15T04:44:10.599Z',
        ]);

        $this->assertSame('location', $hasil['type']);
        $this->assertSame(-6.225588, $hasil['location']['latitude']);
        $this->assertSame('Kantor Pusat', $hasil['location']['name']);
    }

    public function test_pesan_masuk_dipetakan_dari_arsip_wa_api(): void
    {
        $hasil = InboxHistory::petakanMasuk([
            'id' => 'inb_9',
            'type' => 'text',
            'text' => 'Halo',
            'raw' => '{"besar":"sekali"}',
            'receivedAt' => '2026-11-15T03:00:00.000Z',
        ]);

        $this->assertSame('in', $hasil['direction']);
        $this->assertSame('in:inb_9', $hasil['id']);
        $this->assertSame('2026-11-15T10:00:00+07:00', $hasil['at']);
        $this->assertNull($hasil['status']);
        $this->assertArrayNotHasKey('raw', $hasil, 'payload mentah tidak boleh ikut ke browser');
    }

    public function test_penyamar_diterapkan_ke_teks_dan_caption(): void
    {
        $hasil = InboxHistory::petakanMasuk(
            ['id' => 'x', 'text' => 'OTP RAHASIA1', 'mediaCaption' => 'kode RAHASIA2', 'receivedAt' => null],
            fn (?string $t) => $t === null ? null : '[disamarkan]',
        );

        $this->assertSame('[disamarkan]', $hasil['text']);
        $this->assertSame('[disamarkan]', $hasil['caption']);
    }

    public function test_ringkasan_masuk_per_nomor_dengan_jumlah_dan_nama(): void
    {
        // Urutan wa-api: terbaru lebih dulu.
        $ringkas = InboxHistory::ringkasMasuk([
            ['id' => 'a', 'sessionId' => 's1', 'fromPhone' => '6281', 'pushName' => null, 'text' => 'terbaru', 'receivedAt' => '2026-11-15T05:00:00Z'],
            ['id' => 'b', 'sessionId' => 's1', 'fromPhone' => '6281', 'pushName' => 'Budi', 'text' => 'lama', 'receivedAt' => '2026-11-15T04:00:00Z'],
            ['id' => 'c', 'sessionId' => 's2', 'fromPhone' => '6281', 'pushName' => 'Budi', 'text' => 'sesi lain', 'receivedAt' => '2026-11-15T03:00:00Z'],
            ['id' => 'd', 'sessionId' => 's1', 'fromPhone' => null, 'text' => 'tanpa nomor'],
        ]);

        $this->assertCount(2, $ringkas, 'sesi berbeda = percakapan berbeda; baris tanpa nomor dilewati');
        $satu = $ringkas[InboxHistory::kunci('s1', '6281')];
        $this->assertSame('terbaru', $satu['lastText']);
        $this->assertSame(2, $satu['inboundCount']);
        $this->assertSame('Budi', $satu['name'], 'nama diambil dari pesan lain bila pesan terakhir tanpa nama');
        $this->assertSame('in', $satu['lastDirection']);
    }

    public function test_daftar_percakapan_wa_api_melengkapi_jendela_arsip(): void
    {
        $jendela = InboxHistory::ringkasMasuk([
            ['id' => 'a', 'sessionId' => 's1', 'fromPhone' => '6281', 'pushName' => 'Budi', 'type' => 'image', 'mediaCaption' => 'foto', 'receivedAt' => '2026-11-15T05:00:00Z'],
        ]);

        $gabung = InboxHistory::gabungPercakapan($jendela, [
            ['sessionId' => 's1', 'fromPhone' => '6281', 'pushName' => 'Budi', 'lastText' => null, 'lastAt' => '2026-11-15T05:00:00Z', 'total' => 42],
            ['sessionId' => 's1', 'fromPhone' => '6282', 'pushName' => 'Sari', 'lastText' => 'kode 123456', 'lastAt' => '2026-11-01T01:00:00Z', 'total' => 3],
            ['sessionId' => 's2', 'fromPhone' => '6283', 'pushName' => null, 'lastText' => 'sesi lain', 'lastAt' => '2026-11-01T01:00:00Z', 'total' => 1],
        ], fn (?string $t) => $t === null ? null : str_replace('123456', '[disamarkan]', $t), 's1');

        $this->assertCount(2, $gabung, 'percakapan sesi lain disaring bila sesi dipilih');
        $lama = $gabung[InboxHistory::kunci('s1', '6281')];
        $this->assertSame('image', $lama['lastType'], 'baris yang ada di jendela tetap memakai jenis pesannya');
        $this->assertSame(42, $lama['inboundCount'], 'jumlah pesan masuk dari total wa-api');

        $baru = $gabung[InboxHistory::kunci('s1', '6282')];
        $this->assertSame('kode [disamarkan]', $baru['lastText']);
        $this->assertSame('text', $baru['lastType']);
        $this->assertSame(3, $baru['inboundCount']);
        $this->assertSame('2026-11-01T08:00:00+07:00', $baru['lastAt']);
    }

    public function test_pesan_bertimestamp_sama_menaruh_masuk_lebih_dulu(): void
    {
        $waktu = '2026-11-15T11:00:00+07:00';
        $hasil = InboxHistory::gabung(
            [['id' => 'in:1', 'direction' => 'in', 'at' => $waktu]],
            [['id' => 'out:a', 'direction' => 'out', 'at' => $waktu]],
        );

        $this->assertSame(['in:1', 'out:a'], array_column($hasil['messages'], 'id'));
        $this->assertFalse($hasil['truncated']);
    }

    public function test_gabungan_diurutkan_dari_lama_ke_baru(): void
    {
        $hasil = InboxHistory::gabung(
            [
                ['id' => 'in:1', 'direction' => 'in', 'at' => '2026-11-15T10:00:00+07:00'],
                ['id' => 'in:2', 'direction' => 'in', 'at' => '2026-11-15T12:00:00+07:00'],
            ],
            [
                ['id' => 'out:a', 'direction' => 'out', 'at' => '2026-11-15T11:00:00+07:00'],
            ],
        );

        $this->assertSame(
            ['in:1', 'out:a', 'in:2'],
            array_column($hasil['messages'], 'id'),
        );
    }

    public function test_pesan_berlebih_dipotong_dari_yang_tertua(): void
    {
        $masuk = [];
        for ($i = 1; $i <= InboxHistory::BATAS_PESAN + 5; $i++) {
            $masuk[] = [
                'id' => 'in:'.$i,
                'direction' => 'in',
                'at' => sprintf('2026-11-15T10:%02d:%02d+07:00', intdiv($i, 60) % 60, $i % 60),
            ];
        }

        $hasil = InboxHistory::gabung($masuk, []);

        $this->assertTrue($hasil['truncated']);
        $this->assertCount(InboxHistory::BATAS_PESAN, $hasil['messages']);
        $this->assertSame('in:'.(InboxHistory::BATAS_PESAN + 5), end($hasil['messages'])['id']);
        $this->assertSame('in:6', $hasil['messages'][0]['id'], 'lima baris tertua terpotong');
    }

    public function test_ringkasan_keluar_mengambil_pesan_terakhir_per_nomor(): void
    {
        $ringkas = InboxHistory::ringkasKeluar([
            [
                'id' => 'msg_baru',
                'sessionId' => 'sess-1',
                'to' => '628111',
                'mode' => 'text',
                'text' => 'Terbaru',
                'status' => 'read',
                'timestamp' => '2026-11-15T05:00:00.000Z',
            ],
            [
                'id' => 'msg_lama',
                'sessionId' => 'sess-1',
                'to' => '628111',
                'mode' => 'text',
                'text' => 'Lebih lama',
                'status' => 'sent',
                'timestamp' => '2026-11-15T04:00:00.000Z',
            ],
            [
                'id' => 'msg_lain',
                'sessionId' => 'sess-2',
                'to' => '628222',
                'mode' => 'text',
                'text' => 'Nomor lain',
                'status' => 'delivered',
                'timestamp' => '2026-11-15T03:00:00.000Z',
            ],
        ]);

        $this->assertCount(2, $ringkas);
        $this->assertSame('Terbaru', $ringkas['sess-1|628111']['lastText']);
        $this->assertSame('out', $ringkas['sess-1|628111']['lastDirection']);
        $this->assertSame('read', $ringkas['sess-1|628111']['lastStatus']);
    }

    public function test_ringkasan_melewati_baris_tanpa_sesi_atau_nomor(): void
    {
        $ringkas = InboxHistory::ringkasKeluar([
            ['id' => 'msg_1', 'sessionId' => '', 'to' => '628111'],
            ['id' => 'msg_2', 'sessionId' => 'sess-1', 'to' => ''],
            'bukan-array',
        ]);

        $this->assertSame([], $ringkas);
    }
}
