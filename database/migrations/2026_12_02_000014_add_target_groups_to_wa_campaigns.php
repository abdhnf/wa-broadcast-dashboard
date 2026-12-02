<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Daftar segmen target broadcast (bisa lebih dari satu). `group_name` tetap
     * diisi label gabungan untuk tampilan; broadcast lama tanpa kolom ini
     * dibaca dari `group_name`.
     */
    public function up(): void
    {
        Schema::table('wa_campaigns', function (Blueprint $table) {
            if (! Schema::hasColumn('wa_campaigns', 'target_groups')) {
                $table->json('target_groups')->nullable()->after('target_tags');
            }
        });
    }

    public function down(): void
    {
        Schema::table('wa_campaigns', function (Blueprint $table) {
            if (Schema::hasColumn('wa_campaigns', 'target_groups')) {
                $table->dropColumn('target_groups');
            }
        });
    }
};
