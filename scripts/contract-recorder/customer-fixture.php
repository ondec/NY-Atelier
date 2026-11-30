<?php

if (getenv('APP_ENV') !== 'testing') {
    throw new RuntimeException('Customer fixtures are testing-only.');
}
putenv('APP_DEBUG=false');
$_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
$api = dirname(__DIR__, 2).'/apps/api';
require $api.'/vendor/autoload.php';
$app = require $api.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
config(['app.env' => 'testing', 'app.debug' => false, 'database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'hashing.bcrypt.rounds' => 4]);
$input = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
config(['app.key' => $input['appKey']]);
$hash = new ReflectionMethod(App\CustomerSignIn::class, 'hash');
$signIn = app(App\CustomerSignIn::class);
$source = Laravel\Passkeys\Support\WebAuthn::fromJson(json_encode($input['credential'], JSON_THROW_ON_ERROR), Webauthn\CredentialRecord::class);
echo json_encode([
    'codeHash' => $hash->invoke($signIn, $input['challengeId'].'|code|'.$input['code']),
    'linkHash' => $hash->invoke($signIn, $input['challengeId'].'|link|'.$input['linkToken']),
    'credential' => json_decode(Laravel\Passkeys\Support\WebAuthn::toJson($source), true, 512, JSON_THROW_ON_ERROR),
    'passwordAccepted' => Illuminate\Support\Facades\Hash::check($input['password'], $input['hash']),
    'nativeHash' => Illuminate\Support\Facades\Hash::make($input['password']),
], JSON_THROW_ON_ERROR);
