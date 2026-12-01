<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Tests\TestCase;

/**
 * Tanda opt-in broadcast disimpan di dashboard lalu diteruskan ke wa-api
 * sebagai `optIn` pada send-bulk.
 */
class CampaignOptInTest extends TestCase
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

    public function test_opt_in_bawaan_false_dan_bisa_diubah(): void
    {
        $kepala = ['X-API-Key' => 'kunci-sah'];

        $buat = $this->postJson('/api/crm/campaigns', ['name' => 'Pengumuman'], $kepala);
        $buat->assertCreated();
        $buat->assertJsonPath('campaign.optIn', false);

        $id = $buat->json('campaign.id');
        $ubah = $this->patchJson("/api/crm/campaigns/{$id}", ['optIn' => true], $kepala);
        $ubah->assertOk();
        $ubah->assertJsonPath('campaign.optIn', true);

        $this->postJson('/api/crm/campaigns', ['name' => 'Langsung opt-in', 'optIn' => true], $kepala)
            ->assertCreated()
            ->assertJsonPath('campaign.optIn', true);
    }

    public function test_opt_in_harus_boolean(): void
    {
        $this->postJson('/api/crm/campaigns', ['name' => 'X', 'optIn' => 'ya'], ['X-API-Key' => 'kunci-sah'])
            ->assertStatus(422);
    }
}
