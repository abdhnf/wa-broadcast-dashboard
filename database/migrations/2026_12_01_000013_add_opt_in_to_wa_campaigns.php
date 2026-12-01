<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Tanda bahwa penerima broadcast sudah memberi izin (opt-in). Diteruskan ke
     * wa-api sebagai `optIn` pada send-bulk: tanpa itu preset broadcast memakai
     * anggaran kontak baru yang lebih kecil.
     */
    public function up(): void
    {
        Schema::table('wa_campaigns', function (Blueprint $table) {
            if (! Schema::hasColumn('wa_campaigns', 'opt_in')) {
                $table->boolean('opt_in')->default(false)->after('message_content');
            }
        });
    }

    public function down(): void
    {
        Schema::table('wa_campaigns', function (Blueprint $table) {
            if (Schema::hasColumn('wa_campaigns', 'opt_in')) {
                $table->dropColumn('opt_in');
            }
        });
    }
};
