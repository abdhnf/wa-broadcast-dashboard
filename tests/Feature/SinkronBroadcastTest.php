<?php

namespace Tests\Feature;

use App\Models\WaCampaign;
use App\Services\WebhookOtomatis;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Sinkron status broadcast dari sisi server (command `wa:sinkron-broadcast`,
 * webhook `message.status`) dan pendaftaran webhook otomatis per akun.
 *
 * Insiden 2–3 Des 2026: broadcast tertahan di `in_progress` karena status
 * `completed` hanya ditulis browser saat detail broadcast dibuka.
 */
class SinkronBroadcastTest extends TestCase
{
    use RefreshDatabase;

    private const BASE = 'http://wa-api.test/api/v1';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.wa_api.base' => self::BASE,
            'services.wa_api.service_key' => str_repeat('k', 40),
            'services.wa_api.webhook_secret' => 'rahasia-uji',
        ]);
    }

    private function broadcast(array $over = []): WaCampaign
    {
        $b = WaCampaign::create(array_merge([
            'user_id' => 'usr_a',
            'name' => 'Uji',
            'batch_id' => 'batch_1',
            'status' => 'in_progress',
            'queue' => [
                ['phone' => '081111', 'status' => 'queued', 'messageId' => 'm1'],
                ['phone' => '082222', 'status' => 'queued', 'messageId' => 'm2'],
            ],
        ], $over));
        // Broadcast "diam" lebih dari 10 menit.
        WaCampaign::where('id', $b->id)->update(['updated_at' => now()->subMinutes(30)]);

        return $b->fresh();
    }

    private function summary(array $over = []): array
    {
        return array_merge([
            'batchId' => 'batch_1',
            'ownerUserId' => 'usr_a',
            'total' => 2,
            'byStatus' => ['delivered' => 1, 'read' => 1, 'failed' => 0],
            'pending' => 0,
            'done' => true,
            'truncated' => false,
            'isPaused' => false,
            'recipients' => [
                ['id' => 'm1', 'to' => '6281111', 'status' => 'delivered'],
                ['id' => 'm2', 'to' => '6282222', 'status' => 'read'],
            ],
        ], $over);
    }

    private function fakeSummary(array $summary, int $status = 200): void
    {
        Http::fake([self::BASE.'/service/batches/*' => Http::response($summary, $status)]);
    }

    public function test_broadcast_selesai_ditandai_completed_dengan_angka_wa_api(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary());

        $this->artisan('wa:sinkron-broadcast')->assertSuccessful();

        $b->refresh();
        $this->assertSame('completed', $b->status);
        $this->assertSame(2, $b->sent_count);
        $this->assertSame(2, $b->delivered_count);
        $this->assertSame(1, $b->read_count);
        $this->assertSame(['delivered', 'read'], array_column($b->queue, 'status'));
        Http::assertSent(fn (HttpRequest $r) => $r->hasHeader('X-Service-Key', str_repeat('k', 40)));
    }

    public function test_dry_run_tidak_menulis(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary());

        $this->artisan('wa:sinkron-broadcast', ['--dry-run' => true])
            ->expectsOutputToContain('[dry-run] diperbarui=1')
            ->assertSuccessful();

        $this->assertSame('in_progress', $b->fresh()->status);
    }

    public function test_batch_dijeda_tidak_completed(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary(['isPaused' => true]));

        $this->artisan('wa:sinkron-broadcast')->assertSuccessful();

        $this->assertSame('paused', $b->fresh()->status);
    }

    public function test_draft_lokal_menahan_status_selesai(): void
    {
        $b = $this->broadcast(['queue' => [
            ['phone' => '081111', 'status' => 'queued', 'messageId' => 'm1'],
            ['phone' => '083333', 'status' => 'draft'],
        ]]);
        $this->fakeSummary($this->summary([
            'total' => 1,
            'byStatus' => ['delivered' => 1],
            'recipients' => [['id' => 'm1', 'to' => '6281111', 'status' => 'delivered']],
        ]));

        $this->artisan('wa:sinkron-broadcast')->assertSuccessful();

        $b->refresh();
        $this->assertSame('in_progress', $b->status);
        $this->assertSame('draft', $b->queue[1]['status']);
    }

    public function test_batch_milik_akun_lain_tidak_diubah(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary(['ownerUserId' => 'usr_lain']));

        $this->artisan('wa:sinkron-broadcast')
            ->expectsOutputToContain('perlu_dicek=1')
            ->assertSuccessful();

        $this->assertSame('in_progress', $b->fresh()->status);
    }

    public function test_batch_tidak_ditemukan_perlu_dicek(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary(['ownerUserId' => null, 'total' => 0, 'byStatus' => [], 'recipients' => []]));

        $this->artisan('wa:sinkron-broadcast')
            ->expectsOutputToContain('perlu_dicek=1')
            ->assertSuccessful();

        $this->assertSame('in_progress', $b->fresh()->status);
    }

    public function test_gangguan_wa_api_tidak_mengubah_status(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary(['error' => 'x'], 502);

        $this->artisan('wa:sinkron-broadcast')->assertFailed();

        $this->assertSame('in_progress', $b->fresh()->status);
    }

    public function test_broadcast_baru_diubah_dilewati_kecuali_semua(): void
    {
        $b = $this->broadcast();
        WaCampaign::where('id', $b->id)->update(['updated_at' => now()]);
        $this->fakeSummary($this->summary());

        $this->artisan('wa:sinkron-broadcast')->assertSuccessful();
        $this->assertSame('in_progress', $b->fresh()->status);

        $this->artisan('wa:sinkron-broadcast', ['--semua' => true])->assertSuccessful();
        $this->assertSame('completed', $b->fresh()->status);
    }

    public function test_tanpa_service_key_dilewati(): void
    {
        config(['services.wa_api.service_key' => '']);
        $b = $this->broadcast();
        Http::fake();

        $this->artisan('wa:sinkron-broadcast')->assertSuccessful();

        Http::assertNothingSent();
        $this->assertSame('in_progress', $b->fresh()->status);
    }

    private function kirimWebhook(array $payload): TestResponse
    {
        $body = json_encode($payload);
        $ts = (string) time();
        $sig = 'sha256='.hash_hmac('sha256', $ts.'.'.$body, 'rahasia-uji');

        return $this->call('POST', '/api/wa/webhook', [], [], [], [
            'HTTP_X-WA-Timestamp' => $ts,
            'HTTP_X-WA-Signature' => $sig,
            'CONTENT_TYPE' => 'application/json',
        ], $body);
    }

    public function test_webhook_status_memicu_sinkron_dan_completed(): void
    {
        $b = $this->broadcast();
        $this->fakeSummary($this->summary());

        $this->kirimWebhook([
            'event' => 'message.status',
            'deliveryId' => 'dlv_1',
            'data' => ['messageId' => 'm2', 'batchId' => 'batch_1', 'status' => 'read'],
        ])->assertOk();

        $b->refresh();
        $this->assertSame('completed', $b->status);
        $this->assertSame(1, $b->read_count);
    }

    public function test_webhook_otomatis_mendaftar_bila_belum_ada(): void
    {
        config(['services.wa_api.webhook_url' => 'https://dash.test/api/wa/webhook']);
        Http::fake([
            self::BASE.'/webhooks' => Http::sequence()
                ->push(['webhooks' => []])
                ->push(['success' => true, 'webhookId' => 'whk_1'], 201),
        ]);

        $this->assertSame('terdaftar', WebhookOtomatis::pastikan('kunci-user', 'usr_a'));

        Http::assertSent(fn (HttpRequest $r) => $r->method() === 'POST'
            && $r['url'] === 'https://dash.test/api/wa/webhook'
            && $r['events'] === ['message.status']
            && $r['secret'] === 'rahasia-uji'
            && $r->hasHeader('X-API-Key', 'kunci-user'));
        $this->assertTrue(Cache::has('wa_webhook_ok:usr_a'));
    }

    public function test_webhook_otomatis_melengkapi_event_yang_kurang(): void
    {
        config(['services.wa_api.webhook_url' => 'https://dash.test/api/wa/webhook']);
        Http::fake([
            self::BASE.'/webhooks' => Http::response(['webhooks' => [[
                'id' => 'whk_9', 'url' => 'https://dash.test/api/wa/webhook',
                'events' => ['message.received'], 'status' => 'active',
            ]]]),
            self::BASE.'/webhooks/whk_9' => Http::response(['success' => true]),
        ]);

        $this->assertSame('diperbarui', WebhookOtomatis::pastikan('kunci-user', 'usr_a'));

        Http::assertSent(fn (HttpRequest $r) => $r->method() === 'PATCH'
            && $r['events'] === ['message.received', 'message.status']);
    }

    public function test_webhook_otomatis_mati_tanpa_url(): void
    {
        config(['services.wa_api.webhook_url' => '']);
        Http::fake();

        $this->assertSame('nonaktif', WebhookOtomatis::pastikan('kunci-user', 'usr_a'));
        Http::assertNothingSent();
    }
}
