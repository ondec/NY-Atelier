<?php

// Local-only M4 validation goldens for staff customer records and fittings. Every input is synthetic;
// the staff bearer exists only in memory and is never written to the fixture.
if (getenv('APP_ENV') !== 'testing' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
    throw new RuntimeException('Customer records validation recording requires an isolated testing database.');
}
putenv('APP_DEBUG=false');
$_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
$api = dirname(__DIR__, 2).'/apps/api';
require $api.'/vendor/autoload.php';
require_once __DIR__.'/scrub.php';
$app = require $api.'/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
config(['app.env' => 'testing', 'app.debug' => false, 'database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'cache.default' => 'array', 'hashing.bcrypt.rounds' => 4]);
Illuminate\Support\Facades\Artisan::call('migrate', ['--force' => true]);
// A fixed clock keeps "today in Accra" stable in the recorded before_or_equal messages.
Illuminate\Support\Carbon::setTestNow('2026-11-30 12:00:00');
$staff = new App\Models\User(['name' => 'Validation staff', 'email' => 'records-validation@example.test', 'password' => bin2hex(random_bytes(32))]);
$staff->forceFill(['staff_role' => 'records', 'staff_active' => true])->save();
$bearer = $staff->createToken('validation', ['staff'])->plainTextToken;
$customer = App\Models\Customer::query()->create(['name' => 'Validation customer', 'email' => 'taken@example.test', 'account_reference' => 'NY-TAKEN']);

$uuid = '7f9c2ba4-e88f-4c3a-9d5b-2a1c3e4f5a6b';
$fit = fn (array $changes = []) => array_replace(['request_id' => $uuid, 'measured_on' => '2026-01-01', 'values' => ['chest' => 40]], $changes);
$long = fn (int $n) => str_repeat('a', $n);
$customers = '/demo/staff/customers';
$measure = '/demo/staff/customers/{customer}/measurements';
$cases = [
    // Directory paging and search.
    ['GET', $customers, ['q' => $long(101), 'page' => '0', 'per_page' => '101']],
    ['GET', $customers, ['page' => 'x', 'per_page' => '0']],
    ['GET', $customers, ['page' => '10001', 'per_page' => '1.5']],
    ['GET', $customers, ['q' => ['a']]],
    // Creating and editing customers.
    ['POST', $customers, []],
    ['POST', $customers, ['name' => 'Walk-in']],
    ['POST', $customers, ['name' => 'Walk-in', 'email' => '', 'phone' => '   ']],
    ['POST', $customers, ['name' => $long(151), 'email' => 'not-an-email', 'phone' => 'abc']],
    ['POST', $customers, ['name' => ['a'], 'email' => ['a'], 'phone' => 2330000000]],
    ['POST', $customers, ['name' => 'A', 'phone' => '+233 20 000 0000 ext']],
    ['POST', $customers, ['name' => 'A', 'phone' => '+() .-']],
    ['POST', $customers, ['name' => 'A', 'phone' => $long(41)]],
    ['POST', $customers, ['name' => 'A', 'email' => $long(250).'@example.test']],
    ['POST', $customers, ['name' => 'A', 'email' => 'new@example.test', 'account_reference' => 'NY-TAKEN']],
    ['POST', $customers, ['name' => 'A', 'email' => 'new@example.test', 'account_reference' => $long(101)]],
    ['POST', $customers, ['name' => 'A', 'email' => 'new@example.test', 'account_reference' => ['x']]],
    ['POST', $customers, ['name' => 'Ama Mensah (demo)', 'email' => 'demo-claim@example.test']],
    ['PATCH', '/demo/staff/customers/{customer}', ['name' => '', 'email' => null, 'phone' => null]],
    // Fittings: presence, types and formats.
    ['POST', $measure, []],
    ['POST', $measure, ['request_id' => 'not-a-uuid', 'measured_on' => '2026-13-01', 'unit' => 'feet', 'values' => 'x', 'notes' => ['a'], 'garment_type' => 'robe']],
    ['POST', $measure, $fit(['measured_on' => '2999-01-01'])],
    ['POST', $measure, $fit(['measured_on' => '01/02/2026'])],
    ['POST', $measure, $fit(['values' => null])],
    ['POST', $measure, $fit(['values' => ['chest' => -5, 'waist' => 'abc', 'hips' => 1.234, 'neck' => 1000, 'arm' => null, 'wrist' => 0.05, 'top_length' => true]])],
    ['POST', $measure, $fit(['values' => ['unexpected_field' => 10]])],
    ['POST', $measure, $fit(['values' => ['chest' => '40.50', 'waist' => ' 82 ', 'hips' => '1e2', 'neck' => '.5']])],
    ['POST', $measure, $fit(['values' => []])],
    ['POST', $measure, $fit(['notes' => $long(1001), 'unit' => null])],
    // Fittings: additional measurements.
    ['POST', $measure, $fit(['additional_measurements' => 'x'])],
    ['POST', $measure, $fit(['additional_measurements' => ['a' => ['label' => 'x', 'value' => 1]]])],
    ['POST', $measure, $fit(['additional_measurements' => array_fill(0, 31, ['label' => 'x', 'value' => 1])])],
    ['POST', $measure, $fit(['additional_measurements' => [null, 'x', ['label' => 'x'], ['label' => 'y', 'value' => 1, 'extra' => 1]]])],
    ['POST', $measure, $fit(['additional_measurements' => [['label' => $long(81), 'value' => 0, 'group' => $long(81)], ['label' => ['x'], 'value' => 'big', 'group' => ['y']]]])],
    ['POST', $measure, $fit(['additional_measurements' => [['label' => '   ', 'value' => 5]]])],
    ['POST', $measure, $fit(['additional_measurements' => [['label' => 'Label length', 'value' => 1], ['label' => 'label length', 'value' => 2]]])],
    ['POST', $measure, $fit(['additional_measurements' => [['label' => 'Chest / bust', 'value' => 1]]])],
    // Fittings: added pieces.
    ['POST', $measure, $fit(['pieces' => 'x'])],
    ['POST', $measure, $fit(['pieces' => array_fill(0, 7, ['key' => 'custom', 'title' => 'x', 'values' => []])])],
    ['POST', $measure, $fit(['pieces' => [[], null, ['key' => 'bad', 'values' => []], ['key' => 'jacket'], ['key' => 'custom', 'title' => $long(61), 'values' => 'x'], ['key' => 'jacket', 'values' => ['chest' => 0], 'extra' => 1]]])],
    ['POST', $measure, $fit(['garment_type' => 'suit', 'pieces' => [['key' => 'jacket', 'values' => ['chest' => 40]]]])],
    ['POST', $measure, $fit(['pieces' => [['key' => 'custom', 'title' => '  ', 'values' => []]]])],
    ['POST', $measure, $fit(['pieces' => [['key' => 'waistcoat', 'values' => []]]])],
    ['POST', $measure, $fit(['pieces' => [['key' => 'waistcoat', 'values' => ['inseam' => 30]]]])],
    ['POST', $measure, $fit(['pieces' => [['key' => 'shirt-long', 'values' => ['neck' => 15]], ['key' => 'shirt-long', 'values' => ['neck' => 15]]]])],
    ['POST', $measure, $fit(['pieces' => [['key' => 'shirt-long', 'values' => ['neck' => 15]]], 'additional_measurements' => [['label' => 'neck', 'value' => 1, 'group' => 'shirt']]])],
    // Fittings: upload fields sent without files.
    ['POST', $measure, $fit(['attachments' => 'x'])],
    ['POST', $measure, $fit(['attachments' => ['x', null]])],
    ['POST', $measure, $fit(['attachments' => ['a' => 'x']])],
    ['POST', $measure, $fit(['attachments' => array_fill(0, 7, 'x')])],
    // Multipart fittings: the JSON payload field.
    ['FORM', $measure, ['payload' => '{']],
    ['FORM', $measure, ['payload' => '5']],
    ['FORM', $measure, ['payload' => '"text"']],
    ['FORM', $measure, ['payload' => json_encode(['request_id' => $uuid, 'measured_on' => ' 2026-01-01 ', 'values' => ['chest' => '40'], 'notes' => '', 'unit' => ''])]],
];
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$fixtures = [];
foreach ($cases as $index => [$method, $route, $input]) {
    Illuminate\Support\Facades\Auth::forgetGuards();
    Illuminate\Support\Facades\Cache::flush();
    $path = '/api'.str_replace('{customer}', (string) $customer->id, $route);
    $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.$bearer, 'REMOTE_ADDR' => '192.0.2.'.(($index % 200) + 1)];
    if ($method === 'GET') {
        $request = Illuminate\Http\Request::create($path, 'GET', $input, [], [], $server);
    } elseif ($method === 'FORM') {
        $request = Illuminate\Http\Request::create($path, 'POST', $input, [], [], $server + ['CONTENT_TYPE' => 'application/x-www-form-urlencoded']);
    } else {
        $request = Illuminate\Http\Request::create($path, $method, [], [], [], $server + ['CONTENT_TYPE' => 'application/json'], json_encode($input, JSON_THROW_ON_ERROR));
    }
    $response = $kernel->handle($request);
    if ($response->getStatusCode() !== 422) {
        throw new RuntimeException("Customer records validation case $index returned {$response->getStatusCode()}, not 422.");
    }
    $body = json_decode($response->getContent(), false, 512, JSON_THROW_ON_ERROR);
    NyAtelier\Contracts\assertProductionBody($body);
    $fixtures[] = ['name' => "Customer records validation $index", 'method' => $method, 'route' => $route, 'input' => $input === [] ? (object) [] : $input, 'body' => $body];
    $kernel->terminate($request, $response);
}
if (Illuminate\Support\Facades\DB::table('customer_measurements')->count() !== 0 || App\Models\Customer::query()->count() !== 1) {
    throw new RuntimeException('A validation case saved data.');
}
file_put_contents(dirname(__DIR__, 2).'/apps/edge-api/test/fixtures/customer-records-validation.json', json_encode($fixtures, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n");
echo count($fixtures)." customer records validation goldens recorded.\n";
