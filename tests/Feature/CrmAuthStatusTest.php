<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Dashboard me-logout pengguna pada 401. Karena itu API CRM hanya membalas
 * 401 untuk API key yang memang tidak sah; wa-api yang mati atau belum
 * dikonfigurasi dibalas 503 supaya gangguan gateway tidak mengeluarkan
 * semua orang.
 */
class CrmAuthStatusTest extends TestCase
{
    use RefreshDatabase;

    public function test_tanpa_kunci_tetap_401(): void
    {
        $this->getJson('/api/crm/groups')->assertStatus(401);
    }

    public function test_alamat_wa_api_kosong_dibalas_503(): void
    {
        config(['services.wa_api.base' => '']);

        $this->getJson('/api/crm/groups', ['X-API-Key' => 'kunci-apa-saja'])
            ->assertStatus(503);
    }

    public function test_wa_api_tidak_terjangkau_dibalas_503(): void
    {
        // Port 9 (discard) di loopback: koneksi ditolak seketika.
        config(['services.wa_api.base' => 'http://127.0.0.1:9/api/v1']);

        $this->getJson('/api/crm/groups', ['X-API-Key' => 'kunci-apa-saja'])
            ->assertStatus(503)
            ->assertJsonPath('error', 'wa-api tidak dapat dihubungi untuk memeriksa API key. Coba lagi sebentar.');
    }
}
