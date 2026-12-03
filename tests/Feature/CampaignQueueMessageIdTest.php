<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Tests\TestCase;

/**
 * `messageId` item queue harus tersimpan. Sebelumnya validate() membuangnya,
 * sehingga setelah reload item yang sudah diserahkan ke wa-api terbaca sebagai
 * draft dan bisa ditawarkan untuk dikirim ulang.
 */
class CampaignQueueMessageIdTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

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

    public function test_message_id_dan_error_item_queue_tersimpan(): void
    {
        $kepala = ['X-API-Key' => 'kunci-sah'];

        $id = $this->postJson('/api/crm/campaigns', [
            'name' => 'Undangan',
            'queue' => [['phone' => '628111122233', 'status' => 'queued', 'messageId' => 'msg_1']],
        ], $kepala)->assertCreated()->json('campaign.id');

        $this->getJson('/api/crm/campaigns', $kepala)
            ->assertJsonPath('campaigns.0.queue.0.messageId', 'msg_1');

        $this->patchJson("/api/crm/campaigns/{$id}", [
            'queue' => [['phone' => '628111122233', 'status' => 'failed', 'messageId' => 'msg_2', 'error' => 'not_registered']],
        ], $kepala)
            ->assertOk()
            ->assertJsonPath('campaign.queue.0.messageId', 'msg_2')
            ->assertJsonPath('campaign.queue.0.error', 'not_registered');
    }
}
