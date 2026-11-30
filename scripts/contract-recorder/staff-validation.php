<?php

// Local-only validation goldens. Generated credentials stay in memory; fixture
// inputs retain placeholders, never the bearer, password or activation proof.
if (getenv('APP_ENV') !== 'testing' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
    throw new RuntimeException('Staff validation recording requires an isolated testing database.');
}
putenv('APP_DEBUG=false');
$_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
$api = dirname(__DIR__, 2).'/apps/api';
require $api.'/vendor/autoload.php';
$app = require $api.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
config(['app.env' => 'testing', 'app.debug' => false, 'database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'cache.default' => 'array', 'hashing.bcrypt.rounds' => 4]);
Illuminate\Support\Facades\Artisan::call('migrate', ['--force' => true]);
$owner = new App\Models\User(['name' => 'Validation staff', 'email' => 'validation@example.test', 'password' => bin2hex(random_bytes(32))]);
$owner->forceFill(['staff_role' => 'owner', 'staff_active' => true])->save();
$bearer = $owner->createToken('validation', ['staff'])->plainTextToken;
$password = bin2hex(random_bytes(20)).'x9';
$token = bin2hex(random_bytes(32));
$cases = [];
foreach (['login', 'activation', 'activate', 'forgot-password', 'reset-password'] as $route) {
    $cases[] = ['/staff/auth/'.$route, []];
}
$cases[] = ['/staff/auth/login', ['email' => 'bad', 'password' => 12]];
$cases[] = ['/staff/auth/login', ['email' => str_repeat('a', 256).'@test', 'password' => str_repeat('a', 256)]];
$cases[] = ['/staff/auth/activation', ['token' => 123]];
$cases[] = ['/staff/auth/activation', ['token' => 'BAD']];
$cases[] = ['/staff/auth/forgot-password', ['email' => 'bad', 'next' => null]];
$cases[] = ['/staff/auth/forgot-password', ['email' => 'bad', 'next' => 'https://untrusted.test']];
foreach ([null, [], ['x'], ['x' => 'y'], false, true, 123, 'short1', 'onlyletterslong', '12345678901234', str_repeat('a', 256).'1', '十二三四五六七八九十十二'] as $invalid) {
    $cases[] = ['/staff/auth/reset-password', ['email' => 'test@example.test', 'token' => '@generated-token', 'password' => $invalid, 'password_confirmation' => $invalid]];
}
$cases[] = ['/staff/auth/activate', ['token' => '@generated-token', 'password' => '@generated-password', 'password_confirmation' => 'different']];
$cases[] = ['/demo/staff/team/invitations', ['name' => 'X', 'email' => 'bad', 'role' => 'owner', 'location' => 'bad']];
$cases[] = ['/demo/staff/team/invitations', []];
$cases[] = ['/demo/staff/team/invitations', ['name' => ['a'], 'email' => [], 'role' => ['records'], 'location' => 1]];
$cases[] = ['/demo/staff/team/1/role', ['role' => 'owner', 'location' => []], 'PATCH'];
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$fixtures = [];
foreach ($cases as $index => $case) {
    [$route, $template] = $case;
    $method = $case[2] ?? 'POST';
    $input = array_map(fn ($value) => $value === '@generated-password' ? $password : ($value === '@generated-token' ? $token : $value), $template);
    Illuminate\Support\Facades\Auth::forgetGuards();
    $request = Illuminate\Http\Request::create('/api'.$route, $method, [], [], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.$bearer, 'REMOTE_ADDR' => '192.0.2.'.($index + 1)], json_encode($input, JSON_THROW_ON_ERROR));
    $response = $kernel->handle($request);
    if ($response->getStatusCode() !== 422) {
        throw new RuntimeException('Staff validation case '.$index.' did not fail validation.');
    }
    $body = json_decode($response->getContent(), false, 512, JSON_THROW_ON_ERROR);
    require_once __DIR__.'/scrub.php';
    NyAtelier\Contracts\assertProductionBody($body);
    $fixtures[] = ['name' => 'Staff validation '.$index, 'route' => $route, 'method' => $method, 'input' => (object) $template, 'body' => $body];
    $kernel->terminate($request, $response);
}
file_put_contents(dirname(__DIR__, 2).'/apps/edge-api/test/fixtures/staff-validation.json', json_encode($fixtures, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n");
echo count($fixtures)." staff validation goldens recorded.\n";
