<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Cadangan sinkron status broadcast tanpa browser (lihat SinkronBroadcastCommand).
// Butuh cron: * * * * * php /path/artisan schedule:run
Schedule::command('wa:sinkron-broadcast')->everyFiveMinutes()->withoutOverlapping(10);
