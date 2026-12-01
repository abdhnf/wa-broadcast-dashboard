<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use App\Models\WaTemplate;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Media template disimpan di storage dashboard, bukan di wa-api (TTL 6 jam).
 */
class TemplateMediaTest extends TestCase
{
    use RefreshDatabase;

    private const KUNCI = ['X-API-Key' => 'kunci-sah'];

    protected function setUp(): void
    {
        parent::setUp();

        // URL absolut seperti di aplikasi sungguhan (APP_URL/storage).
        Storage::fake('public', ['url' => 'http://dashboard.test/storage']);

        $this->app->bind(CrmController::class, fn () => new class extends CrmController
        {
            protected function resolveUser(Request $request): ?array
            {
                return match ($request->header('X-API-Key')) {
                    'kunci-sah' => ['id' => 'usr_media', 'name' => 'Tester', 'role' => 'user'],
                    'kunci-lain' => ['id' => 'usr_lain', 'name' => 'Lain', 'role' => 'user'],
                    default => null,
                };
            }
        });
    }

    private function unggah(UploadedFile $berkas, array $header = self::KUNCI)
    {
        return $this->post('/api/crm/media', ['file' => $berkas], $header + ['Accept' => 'application/json']);
    }

    /** Path disk dari URL publik hasil unggah. */
    private function pathDari(string $url): string
    {
        return ltrim(substr($url, strlen(Storage::disk('public')->url(''))), '/');
    }

    public function test_gambar_tersimpan_permanen_dengan_nama_acak(): void
    {
        $res = $this->unggah(UploadedFile::fake()->image('brosur promo.jpg', 40, 40));

        $res->assertCreated();
        $res->assertJsonPath('mediaType', 'image');
        $res->assertJsonPath('mimeType', 'image/jpeg');
        $res->assertJsonPath('fileName', 'brosur promo.jpg');

        $url = $res->json('url');
        $this->assertStringNotContainsString('brosur', $url, 'nama asli tidak boleh muncul di URL');
        $this->assertStringNotContainsString('usr_media', $url, 'id pengguna tidak boleh terpampang di URL');
        Storage::disk('public')->assertExists($this->pathDari($url));
    }

    public function test_tipe_berbahaya_ditolak(): void
    {
        $svg = UploadedFile::fake()->createWithContent(
            'logo.svg',
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        );

        $this->unggah($svg)->assertStatus(422);
        $this->assertSame([], Storage::disk('public')->allFiles());
    }

    public function test_tanpa_kunci_ditolak(): void
    {
        $this->unggah(UploadedFile::fake()->image('a.png'), [])->assertStatus(401);
    }

    public function test_berkas_dihapus_saat_template_dihapus(): void
    {
        $url = $this->unggah(UploadedFile::fake()->image('a.png'))->json('url');

        $id = $this->postJson('/api/crm/templates', [
            'title' => 'Promo',
            'messageType' => 'media',
            'mediaType' => 'image',
            'mediaUrl' => $url,
            'content' => 'Halo',
        ], self::KUNCI)->assertCreated()->json('template.id');

        $this->deleteJson("/api/crm/templates/{$id}", [], self::KUNCI)->assertOk();

        Storage::disk('public')->assertMissing($this->pathDari($url));
    }

    public function test_berkas_yang_masih_dipakai_template_lain_tidak_dihapus(): void
    {
        $url = $this->unggah(UploadedFile::fake()->image('a.png'))->json('url');
        $payload = ['title' => 'Promo', 'messageType' => 'media', 'mediaType' => 'image', 'mediaUrl' => $url, 'content' => 'Halo'];

        $id1 = $this->postJson('/api/crm/templates', $payload, self::KUNCI)->json('template.id');
        $this->postJson('/api/crm/templates', $payload + ['title' => 'Salinan'], self::KUNCI)->assertCreated();

        $this->deleteJson("/api/crm/templates/{$id1}", [], self::KUNCI)->assertOk();

        Storage::disk('public')->assertExists($this->pathDari($url));
    }

    public function test_berkas_lama_dihapus_saat_media_template_diganti(): void
    {
        $lama = $this->unggah(UploadedFile::fake()->image('lama.png'))->json('url');
        $baru = $this->unggah(UploadedFile::fake()->image('baru.png'))->json('url');
        $payload = ['title' => 'Promo', 'messageType' => 'media', 'mediaType' => 'image', 'content' => 'Halo'];

        $id = $this->postJson('/api/crm/templates', $payload + ['mediaUrl' => $lama], self::KUNCI)->json('template.id');
        $this->patchJson("/api/crm/templates/{$id}", $payload + ['mediaUrl' => $baru], self::KUNCI)->assertOk();

        Storage::disk('public')->assertMissing($this->pathDari($lama));
        Storage::disk('public')->assertExists($this->pathDari($baru));
    }

    public function test_berkas_milik_pengguna_lain_tidak_bisa_dihapus_lewat_template(): void
    {
        // Pengguna lain menyalin URL media milik usr_media ke templatenya,
        // lalu menghapus template itu. Berkasnya bukan miliknya: tidak disentuh.
        $url = $this->unggah(UploadedFile::fake()->image('a.png'))->json('url');

        $id = $this->postJson('/api/crm/templates', [
            'title' => 'Curian', 'messageType' => 'media', 'mediaType' => 'image', 'mediaUrl' => $url, 'content' => 'x',
        ], ['X-API-Key' => 'kunci-lain'])->json('template.id');

        $this->deleteJson("/api/crm/templates/{$id}", [], ['X-API-Key' => 'kunci-lain'])->assertOk();

        Storage::disk('public')->assertExists($this->pathDari($url));
    }

    public function test_template_lama_dengan_url_wa_api_ditandai_kedaluwarsa(): void
    {
        WaTemplate::create([
            'user_id' => 'usr_media',
            'title' => 'Lama',
            'message_type' => 'media',
            'media_type' => 'image',
            'media_url' => 'http://172.30.30.229:3100/api/v1/media/abc123',
            'content' => 'Halo',
        ]);

        $this->getJson('/api/crm/templates', self::KUNCI)
            ->assertOk()
            ->assertJsonPath('templates.0.mediaEphemeral', true);
    }
}
