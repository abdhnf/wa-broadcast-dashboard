<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use App\Models\WaTemplate;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Tests\TestCase;

/**
 * Aturan chatbot wa-api menyimpan salinan isi template. Mengubah atau menghapus
 * template harus memperbarui salinan itu, tanpa menggagalkan perubahan
 * template bila wa-api tidak terjangkau.
 */
class TemplateChatbotSyncTest extends TestCase
{
    use RefreshDatabase;

    private const KUNCI = ['X-API-Key' => 'kunci-sah', 'Accept' => 'application/json'];

    /** @var array<int, array{method:string, path:string, body:?array}> */
    public static array $panggilan = [];

    public static int $statusWaApi = 200;

    protected function setUp(): void
    {
        parent::setUp();
        self::$panggilan = [];
        self::$statusWaApi = 200;

        $this->app->bind(CrmController::class, fn () => new class extends CrmController
        {
            protected function resolveUser(Request $request): ?array
            {
                return $request->header('X-API-Key') === 'kunci-sah'
                    ? ['id' => 'usr_bot', 'name' => 'Tester', 'role' => 'user']
                    : null;
            }

            protected function panggilWaApi(Request $request, string $method, string $path, ?array $body = null): array
            {
                TemplateChatbotSyncTest::$panggilan[] = compact('method', 'path', 'body');
                $status = TemplateChatbotSyncTest::$statusWaApi;

                return ['status' => $status, 'data' => $status === 200
                    ? ($method === 'PUT' ? ['updated' => 2] : ['total' => 3, 'disabled' => 3])
                    : null];
            }
        });
    }

    private function template(array $isi = []): WaTemplate
    {
        return WaTemplate::create($isi + [
            'user_id' => 'usr_bot',
            'title' => 'Brosur',
            'message_type' => 'text',
            'content' => 'Halo {{nama}}',
        ]);
    }

    public function test_ubah_template_media_mengirim_salinan_ke_wa_api(): void
    {
        $t = $this->template();

        $res = $this->patchJson("/api/crm/templates/{$t->id}", [
            'title' => 'Brosur Desember',
            'messageType' => 'media',
            'mediaType' => 'image',
            'mediaUrl' => 'https://contoh.test/b.jpg',
            'fileName' => 'b.jpg',
            'content' => 'Promo {{nama}}',
        ], self::KUNCI);

        $res->assertOk()->assertJsonPath('chatbot.updated', 2);
        $this->assertCount(1, self::$panggilan);
        $this->assertSame('PUT', self::$panggilan[0]['method']);
        $this->assertSame("/chatbot/templates/{$t->id}", self::$panggilan[0]['path']);
        $this->assertSame([
            'title' => 'Brosur Desember',
            'replyMessage' => [
                'type' => 'media',
                'mediaUrl' => 'https://contoh.test/b.jpg',
                'mediaType' => 'image',
                'fileName' => 'b.jpg',
                'text' => 'Promo {{nama}}',
            ],
        ], self::$panggilan[0]['body']);
    }

    public function test_template_lokasi_dipetakan_ke_balasan_lokasi(): void
    {
        $t = $this->template();

        $this->patchJson("/api/crm/templates/{$t->id}", [
            'title' => 'Kantor',
            'messageType' => 'location',
            'content' => 'Lokasi kami',
            'location' => ['latitude' => -7.56, 'longitude' => 110.85, 'name' => 'Kantor Pusat', 'address' => ''],
        ], self::KUNCI)->assertOk();

        $this->assertSame([
            'type' => 'location',
            'location' => ['latitude' => -7.56, 'longitude' => 110.85, 'name' => 'Kantor Pusat', 'address' => null],
        ], self::$panggilan[0]['body']['replyMessage']);
    }

    public function test_wa_api_mati_template_tetap_tersimpan_dengan_peringatan(): void
    {
        self::$statusWaApi = 0;
        $t = $this->template();

        $res = $this->patchJson("/api/crm/templates/{$t->id}", [
            'title' => 'Baru', 'messageType' => 'text', 'content' => 'Isi baru',
        ], self::KUNCI);

        $res->assertOk()->assertJsonPath('template.title', 'Baru');
        $this->assertStringContainsString('tidak terjangkau', $res->json('chatbot.error'));
        $this->assertSame('Isi baru', $t->fresh()->content);
    }

    public function test_hapus_template_menonaktifkan_aturan_chatbot(): void
    {
        $t = $this->template();

        $res = $this->deleteJson("/api/crm/templates/{$t->id}", [], self::KUNCI);

        $res->assertOk()->assertJsonPath('chatbot.disabled', 3);
        $this->assertSame('DELETE', self::$panggilan[0]['method']);
        $this->assertNull(WaTemplate::find($t->id));
    }

    public function test_template_milik_orang_lain_tidak_memicu_sinkron(): void
    {
        $t = $this->template(['user_id' => 'usr_lain']);

        $this->patchJson("/api/crm/templates/{$t->id}", [
            'title' => 'X', 'messageType' => 'text', 'content' => 'Y',
        ], self::KUNCI)->assertNotFound();
        $this->assertSame([], self::$panggilan);
    }
}
