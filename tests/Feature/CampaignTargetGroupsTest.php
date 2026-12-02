<?php

namespace Tests\Feature;

use App\Http\Controllers\CrmController;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Tests\TestCase;

/**
 * Broadcast bisa menargetkan beberapa segmen sekaligus (`targetGroups`);
 * `groupName` tetap berisi label gabungan untuk tampilan.
 */
class CampaignTargetGroupsTest extends TestCase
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

    public function test_multi_segmen_disimpan_dan_bisa_diubah(): void
    {
        $kepala = ['X-API-Key' => 'kunci-sah'];

        $buat = $this->postJson('/api/crm/campaigns', [
            'name' => 'Undangan',
            'groupName' => 'Dosen, Tendik',
            'targetType' => 'group',
            'targetGroups' => ['Dosen', 'Tendik'],
        ], $kepala);
        $buat->assertCreated();
        $buat->assertJsonPath('campaign.targetGroups', ['Dosen', 'Tendik']);

        $id = $buat->json('campaign.id');
        $this->patchJson("/api/crm/campaigns/{$id}", ['targetGroups' => ['Mahasiswa']], $kepala)
            ->assertOk()
            ->assertJsonPath('campaign.targetGroups', ['Mahasiswa']);
    }

    public function test_broadcast_lama_tanpa_target_groups_berisi_array_kosong(): void
    {
        $this->postJson('/api/crm/campaigns', ['name' => 'Lama', 'groupName' => 'Dosen'], ['X-API-Key' => 'kunci-sah'])
            ->assertCreated()
            ->assertJsonPath('campaign.targetGroups', []);
    }

    public function test_target_groups_harus_array_string(): void
    {
        $this->postJson('/api/crm/campaigns', ['name' => 'X', 'targetGroups' => 'Dosen'], ['X-API-Key' => 'kunci-sah'])
            ->assertStatus(422);
    }
}
