<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use App\Models\WaOtpChallenge;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Inbox dua arah, seluruhnya dibaca dari wa-api: pesan masuk dari arsip
 * `/inbound`, pesan keluar dari `/messages`.
 *
 * Verifikasi API key di-stub (tidak memanggil curl) dan wa-api dipalsukan
 * dengan router kecil yang meniru penyaringan `/inbound` (sesi, nomor, jenis
 * obrolan), sehingga tes ini memeriksa penyusunan percakapan — bukan
 * ketersediaan gateway.
 */
class InboxHistoryTest extends TestCase
{
    use RefreshDatabase;

    private const USER = 'usr_uji';

    private const SESI = 'sess-1';

    private const NOMOR = '628111222333';

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'app.timezone' => 'Asia/Jakarta',
            'cache.default' => 'array',
            'services.wa_api.base' => 'http://wa-api.test/api/v1',
            'services.wa_api.history_enabled' => true,
            'services.wa_api.history_timeout' => 3,
        ]);

        // CrmController::resolveUser() memanggil wa-api lewat curl. Diganti
        // dengan identitas tetap supaya tes tidak bergantung pada gateway.
        $this->app->bind(CrmController::class, fn () => new class extends CrmController
        {
            protected function resolveUser(Request $request): ?array
            {
                return $request->header('X-API-Key') === 'kunci-sah'
                    ? ['id' => 'usr_uji', 'name' => 'Tester', 'role' => 'user']
                    : null;
            }
        });
    }

    /** Satu baris arsip `/inbound` wa-api. */
    private function masuk(array $ganti = []): array
    {
        return array_merge([
            'id' => 'inb_'.uniqid(),
            'sessionId' => self::SESI,
            'userId' => self::USER,
            'fromPhone' => self::NOMOR,
            'pushName' => 'Budi',
            'chatType' => 'private',
            'type' => 'text',
            'text' => 'Halo, masih buka?',
            'raw' => '{"payload":"mentah"}',
            'receivedAt' => '2026-11-15T03:00:00.000Z', // 10:00 WIB
        ], $ganti);
    }

    /**
     * Palsukan wa-api.
     *
     * @param  array<int, array>  $masuk  arsip pesan masuk (urut terbaru dulu)
     * @param  array<int, array>  $keluar  pesan keluar (urut terbaru dulu)
     * @param  array<int, array>|null  $sesi  null = `/sessions` gagal
     */
    private function fakeWaApi(
        array $masuk = [],
        array $keluar = [],
        ?array $sesi = null,
        int $statusMasuk = 200,
        int $statusKeluar = 200,
    ): void {
        Http::fake(function (HttpRequest $req) use ($masuk, $keluar, $sesi, $statusMasuk, $statusKeluar) {
            $path = parse_url($req->url(), PHP_URL_PATH);
            parse_str((string) parse_url($req->url(), PHP_URL_QUERY), $q);

            if (str_ends_with($path, '/inbound/conversations')) {
                if ($statusMasuk !== 200) {
                    return Http::response(['error' => 'gagal'], $statusMasuk);
                }
                // Tiru wa-api: satu baris per sesi+nomor (pesan terbaru), hanya chat pribadi.
                $per = [];
                foreach ($masuk as $m) {
                    if (($q['chatType'] ?? 'private') !== 'all' && $m['chatType'] !== ($q['chatType'] ?? 'private')) {
                        continue;
                    }
                    $k = $m['sessionId'].'|'.$m['fromPhone'];
                    if (! isset($per[$k])) {
                        $per[$k] = ['sessionId' => $m['sessionId'], 'fromPhone' => $m['fromPhone'], 'pushName' => $m['pushName'],
                            'lastText' => $m['text'] ?? null, 'lastAt' => $m['receivedAt'], 'total' => 0];
                    }
                    $per[$k]['total']++;
                }

                return Http::response(['conversations' => array_values($per)]);
            }

            if (str_ends_with($path, '/inbound')) {
                if ($statusMasuk !== 200) {
                    return Http::response(['error' => 'gagal'], $statusMasuk);
                }
                $baris = array_values(array_filter($masuk, fn (array $m) => (! isset($q['chatType']) || $m['chatType'] === $q['chatType'])
                    && (! isset($q['sessionId']) || $m['sessionId'] === $q['sessionId'])
                    && (! isset($q['fromPhone']) || $m['fromPhone'] === $q['fromPhone'])));
                $limit = (int) ($q['limit'] ?? 50);
                $page = (int) ($q['page'] ?? 1);

                return Http::response([
                    'messages' => array_slice($baris, ($page - 1) * $limit, $limit),
                    'total' => count($baris),
                ]);
            }

            if (str_ends_with($path, '/sessions')) {
                return $sesi === null
                    ? Http::response(['error' => 'gagal'], 500)
                    : Http::response(['sessions' => $sesi]);
            }

            if (str_contains($path, '/messages/')) {
                if ($statusKeluar !== 200) {
                    return Http::response(['error' => 'gagal'], $statusKeluar);
                }
                $baris = $keluar;
                if (isset($q['phones'])) {
                    $baris = array_values(array_filter($baris, fn (array $m) => $m['to'] === $q['phones']));
                }

                return Http::response(['messages' => $baris, 'total' => count($baris)]);
            }

            return Http::response([], 404);
        });
    }

    private function keluar(array $ganti = []): array
    {
        return array_merge([
            'id' => 'msg_'.uniqid(),
            'sessionId' => self::SESI,
            'to' => self::NOMOR,
            'mode' => 'text',
            'text' => 'Masih kak, silakan',
            'status' => 'delivered',
            'timestamp' => '2026-11-15T03:30:00.000Z', // 10:30 WIB
        ], $ganti);
    }

    public function test_percakapan_menggabungkan_masuk_dan_keluar_urut_waktu(): void
    {
        $this->fakeWaApi([$this->masuk()], [$this->keluar()]);

        $res = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );

        $res->assertOk();
        $res->assertJsonPath('degraded', false);
        $res->assertJsonCount(2, 'messages');
        $res->assertJsonPath('messages.0.direction', 'in');
        $res->assertJsonPath('messages.0.at', '2026-11-15T10:00:00+07:00');
        $res->assertJsonPath('messages.1.direction', 'out');
        $res->assertJsonPath('messages.1.status', 'delivered');
        $res->assertJsonPath('messages.1.at', '2026-11-15T10:30:00+07:00');
        $this->assertArrayNotHasKey('raw', $res->json('messages.0'));
    }

    public function test_pesan_grup_tidak_bercampur_ke_percakapan_pribadi(): void
    {
        // Pengirim yang sama menulis di grup: arsip wa-api mencatat fromPhone
        // pengirimnya, jadi tanpa saringan chatType pesan ini ikut masuk.
        $this->fakeWaApi([
            $this->masuk(['text' => 'pesan di grup', 'chatType' => 'group', 'receivedAt' => '2026-11-15T04:00:00Z']),
            $this->masuk(['text' => 'pesan pribadi']),
        ]);

        $utas = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );
        $utas->assertOk();
        $this->assertSame(['pesan pribadi'], array_column($utas->json('messages'), 'text'));

        $daftar = $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah']);
        $daftar->assertOk();
        $daftar->assertJsonPath('conversations.0.lastText', 'pesan pribadi');
        $daftar->assertJsonPath('conversations.0.inboundCount', 1);
    }

    public function test_token_otp_disamarkan_sebelum_sampai_ke_browser(): void
    {
        // Arsip wa-api menyimpan teks apa adanya, termasuk token yang masih
        // berlaku. Bentuk telanjang seluruh huruf hanya dikenali lewat database.
        WaOtpChallenge::create([
            'user_id' => self::USER,
            'token_hash' => hash('sha256', 'GRQQCYTU'),
            'phone' => self::NOMOR,
            'purpose' => 'login',
            'status' => 'verified',
            'expires_at' => now()->addMinutes(5),
            'failed_attempts' => 0,
        ]);

        $this->fakeWaApi([
            $this->masuk(['text' => 'GRQQCYTU', 'receivedAt' => '2026-11-15T04:00:00Z']),
            $this->masuk(['text' => 'OTP 8B2XQ7KM']),
        ]);

        $utas = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );
        $utas->assertOk();
        $this->assertSame(['OTP ****', '****'], array_column($utas->json('messages'), 'text'));

        $daftar = $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah']);
        $daftar->assertJsonPath('conversations.0.lastText', '****');
    }

    public function test_pesan_keluar_tidak_membawa_media_base64_ke_browser(): void
    {
        $this->fakeWaApi([], [$this->keluar([
            'mode' => 'media',
            'mediaType' => 'image',
            'mediaBase64' => str_repeat('A', 5000),
            'caption' => 'Brosur',
            'text' => null,
        ])]);

        $res = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );

        $res->assertOk();
        $this->assertStringNotContainsString('AAAAAAAAAA', $res->getContent());
        $res->assertJsonPath('messages.0.type', 'image');
    }

    public function test_pesan_keluar_gagal_dibaca_pesan_masuk_tetap_tampil_dengan_penanda_degraded(): void
    {
        $this->fakeWaApi([$this->masuk()], [], null, 200, 500);

        $res = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );

        $res->assertOk();
        $res->assertJsonPath('degraded', true);
        $res->assertJsonCount(1, 'messages');
        $res->assertJsonPath('messages.0.direction', 'in');
    }

    public function test_arsip_masuk_tidak_terbaca_dijawab_502(): void
    {
        $this->fakeWaApi([], [], null, 503);

        $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah'])->assertStatus(502);
        $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        )->assertStatus(502);
    }

    public function test_kunci_tidak_sah_ditolak(): void
    {
        $this->getJson('/api/crm/inbox')->assertStatus(401);
    }

    public function test_daftar_memuat_percakapan_yang_hanya_punya_pesan_keluar(): void
    {
        $this->fakeWaApi([$this->masuk()], [
            $this->keluar([
                'to' => '628999888777',
                'text' => 'Blast saja',
                'status' => 'sent',
                'batchId' => 'batch-9',
                'timestamp' => '2026-11-15T06:00:00.000Z',
            ]),
            $this->keluar([
                'text' => 'Balasan terbaru',
                'status' => 'read',
                'timestamp' => '2026-11-15T05:00:00.000Z',
            ]),
        ]);

        $res = $this->getJson('/api/crm/inbox?limit=50', ['X-API-Key' => 'kunci-sah']);

        $res->assertOk();
        $res->assertJsonPath('outboundAvailable', true);
        $res->assertJsonCount(2, 'conversations');

        // Yang paling baru (06:00 UTC = 13:00 WIB) harus di urutan pertama.
        $res->assertJsonPath('conversations.0.phone', '628999888777');
        $res->assertJsonPath('conversations.0.lastDirection', 'out');
        $res->assertJsonPath('conversations.0.batchId', 'batch-9');
        $res->assertJsonPath('conversations.0.inboundCount', 0);

        // Nomor yang punya pesan masuk: pesan keluar lebih baru menjadi baris
        // terakhir, tetapi nama dan jumlah pesan masuk tetap dari arsip.
        $res->assertJsonPath('conversations.1.phone', self::NOMOR);
        $res->assertJsonPath('conversations.1.lastText', 'Balasan terbaru');
        $res->assertJsonPath('conversations.1.name', 'Budi');
        $res->assertJsonPath('conversations.1.inboundCount', 1);
    }

    public function test_daftar_memuat_percakapan_lama_di_luar_jendela_arsip(): void
    {
        // 200 pesan terbaru dari satu nomor memenuhi jendela arsip (1 halaman);
        // nomor lain yang lebih lama hanya terlihat lewat /inbound/conversations.
        $masuk = [];
        for ($i = 0; $i < 200; $i++) {
            $masuk[] = $this->masuk(['text' => "ramai $i", 'receivedAt' => '2026-11-15T05:00:00Z']);
        }
        $masuk[] = $this->masuk(['fromPhone' => '628777666555', 'pushName' => 'Sari', 'text' => 'pesan lama', 'receivedAt' => '2026-11-01T01:00:00Z']);
        $masuk[] = $this->masuk(['fromPhone' => '628444', 'chatType' => 'group', 'text' => 'di grup', 'receivedAt' => '2026-10-01T01:00:00Z']);
        $this->fakeWaApi($masuk, [], [['id' => self::SESI, 'name' => 'CS', 'status' => 'connected']]);

        $res = $this->getJson('/api/crm/inbox?limit=50', ['X-API-Key' => 'kunci-sah']);

        $res->assertOk();
        $res->assertJsonCount(2, 'conversations');
        $res->assertJsonPath('conversations.0.inboundCount', 200);
        $res->assertJsonPath('conversations.1.phone', '628777666555');
        $res->assertJsonPath('conversations.1.lastText', 'pesan lama');
        $res->assertJsonPath('conversations.1.name', 'Sari');
    }

    public function test_daftar_tetap_tampil_saat_riwayat_keluar_gagal(): void
    {
        $this->fakeWaApi([$this->masuk()], [], null, 200, 503);

        $res = $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah']);

        $res->assertOk();
        $res->assertJsonPath('outboundAvailable', false);
        $res->assertJsonCount(1, 'conversations');
        $res->assertJsonPath('conversations.0.lastDirection', 'in');
    }

    public function test_sesi_yang_sudah_dihapus_tidak_muncul_di_daftar(): void
    {
        $this->fakeWaApi(
            [$this->masuk(), $this->masuk(['sessionId' => 'sess_sudah_dihapus', 'fromPhone' => '628999000111'])],
            [],
            [['id' => self::SESI, 'name' => 'Nomor Bisnis', 'phone' => '628111', 'status' => 'connected']],
        );

        $res = $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah']);

        $res->assertOk();
        $res->assertJsonPath('sessionsKnown', true);
        $res->assertJsonCount(1, 'conversations');
        $res->assertJsonPath('conversations.0.sessionId', self::SESI);
        $res->assertJsonCount(1, 'sessions');
        $res->assertJsonPath('sessions.0.name', 'Nomor Bisnis');
        $res->assertJsonPath('sessions.0.status', 'connected');
    }

    public function test_percakapan_dari_sesi_yang_sudah_dihapus_ditolak(): void
    {
        $this->fakeWaApi(
            [$this->masuk(['sessionId' => 'sess_sudah_dihapus'])],
            [],
            [['id' => self::SESI, 'name' => 'Nomor Bisnis', 'phone' => '628111', 'status' => 'connected']],
        );

        $res = $this->getJson(
            '/api/crm/inbox/conversation?sessionId=sess_sudah_dihapus&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );

        $res->assertStatus(404);
        $res->assertJsonPath('error', 'Sesi ini sudah tidak aktif. Riwayatnya disembunyikan.');
    }

    public function test_pilihan_sesi_membawa_nama_dan_status(): void
    {
        $this->fakeWaApi([$this->masuk()], [], [
            ['id' => 'sess-b', 'name' => 'Nomor Bisnis', 'phone' => '628111', 'status' => 'connected'],
            ['id' => 'sess-a', 'name' => 'Cadangan', 'phone' => '628222', 'status' => 'disconnected'],
        ]);

        $res = $this->getJson('/api/crm/inbox', ['X-API-Key' => 'kunci-sah']);

        $res->assertOk();
        $res->assertJsonCount(2, 'sessions');
        // Diurutkan menurut nama, bukan id.
        $res->assertJsonPath('sessions.0.name', 'Cadangan');
        $res->assertJsonPath('sessions.0.status', 'disconnected');
        $res->assertJsonPath('sessions.1.name', 'Nomor Bisnis');
    }

    public function test_riwayat_keluar_bisa_dimatikan_lewat_konfigurasi(): void
    {
        config(['services.wa_api.history_enabled' => false]);
        $this->fakeWaApi([$this->masuk()], [], null, 200, 500);

        $res = $this->getJson(
            '/api/crm/inbox/conversation?sessionId='.self::SESI.'&phone='.self::NOMOR,
            ['X-API-Key' => 'kunci-sah'],
        );

        $res->assertOk();
        $res->assertJsonPath('degraded', false);
        $res->assertJsonPath('outboundEnabled', false);
        $res->assertJsonCount(1, 'messages');
    }
}
