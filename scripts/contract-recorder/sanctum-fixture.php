<?php

// Called only by Vitest's config; the generated bearer token must never be printed in test reports.
if (getenv('APP_ENV') !== 'testing') {
    throw new RuntimeException('Sanctum fixtures are testing-only.');
}
$api = dirname(__DIR__, 2).'/apps/api';
putenv('APP_DEBUG=false');
$_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
require $api.'/vendor/autoload.php';
$app = require $api.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
config(['app.env' => 'testing', 'app.debug' => false, 'database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'logging.default' => 'stderr', 'cache.default' => 'array']);
Illuminate\Support\Facades\DB::purge();
Illuminate\Support\Facades\Artisan::call('migrate', ['--force' => true, '--no-interaction' => true]);
$user = App\Models\User::factory()->create(['staff_role' => 'owner', 'staff_active' => true]);
$issued = $user->createToken('interop', ['staff'], now()->addHour());
$token = $issued->accessToken;
$appointmentKey = 'base64:'.base64_encode(random_bytes(32));
$appointmentId = (string) Illuminate\Support\Str::uuid();
config(['app.key' => $appointmentKey]);
echo json_encode([
    'appointment' => ['id' => $appointmentId, 'key' => $appointmentKey, 'token' => App\ConsultationNotice::token($appointmentId)],
    'bearer' => $issued->plainTextToken,
    'user' => ['id' => $user->id, 'staff_role' => $user->staff_role, 'staff_active' => $user->staff_active],
    'token' => ['id' => $token->id, 'tokenable_type' => $token->tokenable_type, 'tokenable_id' => $token->tokenable_id, 'token' => $token->token, 'abilities' => $token->abilities, 'expires_at' => $token->expires_at->toISOString()],
], JSON_THROW_ON_ERROR);
