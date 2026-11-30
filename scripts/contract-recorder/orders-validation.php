<?php

// Local-only M5 validation goldens for creating orders and updating their workflow. Every input is synthetic;
// the staff bearer exists only in memory and is never written to the fixture.
if (getenv('APP_ENV') !== 'testing' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
    throw new RuntimeException('Order validation recording requires an isolated testing database.');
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
Illuminate\Support\Carbon::setTestNow('2026-11-30 12:00:00');
$staff = new App\Models\User(['name' => 'Validation staff', 'email' => 'orders-validation@example.test', 'password' => bin2hex(random_bytes(32))]);
$staff->forceFill(['staff_role' => 'owner', 'staff_active' => true])->save();
$bearer = $staff->createToken('validation', ['staff'])->plainTextToken;
// Fixed ids so the Worker test can seed the same rows.
$demo = App\Models\Customer::query()->forceCreate(['id' => 1, 'name' => config('demo.customer_name')]);
$other = App\Models\Customer::query()->forceCreate(['id' => 2, 'name' => 'Validation customer']);
Illuminate\Support\Facades\DB::table('customer_measurements')->insert(['id' => 1, 'request_id' => '11111111-1111-4111-8111-111111111111', 'customer_id' => 2, 'measured_on' => '2026-01-01', 'values' => '{"chest":40}', 'recorded_unit' => 'cm']);
Illuminate\Support\Facades\DB::table('consultations')->insert(['id' => '22222222-2222-4222-8222-222222222222', 'method' => 'virtual', 'purpose' => 'Custom clothing', 'preferredDate' => '2026-12-01', 'preferredTime' => '10:00', 'status' => 'pending', 'version' => 1]);
$order = App\Models\Order::query()->forceCreate(['id' => 1, 'customer_id' => 1, 'reference' => 'NY-VALID-1', 'category' => 'Ready-to-Wear', 'status' => 'Order created', 'workflow_stage' => 'received', 'fulfilment_method' => 'Collection']);

$uuid = '7f9c2ba4-e88f-4c3a-9d5b-2a1c3e4f5a6b';
$long = fn (int $n) => str_repeat('a', $n);
$alt = fn (array $changes = []) => array_replace(['request_id' => $uuid, 'category' => 'Alterations', 'customer_id' => 2, 'items' => [['garment_name' => 'Hem']]], $changes);
$custom = fn (array $changes = []) => $alt(['category' => 'Custom', 'service_offering' => 'bespoke', ...$changes]);
$delivery = ['recipient_name' => 'Ama', 'phone' => '+233 24 000 0000', 'address' => '12 Oxford Street', 'area' => 'Osu', 'gps_code' => 'GA-123-4567', 'directions' => 'Blue gate', 'latitude' => 5.5, 'longitude' => -0.2];
$deliver = fn (array $changes) => $alt(['fulfilment_method' => 'Delivery', 'delivery' => array_replace($delivery, $changes)]);
$create = '/demo/staff/orders';
$studio = '/demo/staff/studio/orders';
$flow = '/demo/staff/orders/{reference}/workflow';
$step = fn (array $changes) => array_replace(['request_id' => $uuid, 'version' => 1], $changes);
$cases = [
    // Creating orders: presence and types.
    ['POST', $create, []],
    ['POST', $create, ['request_id' => 'x', 'category' => 'Ready-to-Wear', 'customer_id' => 'x', 'items' => 'x']],
    ['POST', $create, ['request_id' => ['x'], 'category' => ['Custom'], 'customer_id' => 1.5, 'items' => []]],
    ['POST', $create, $alt(['customer_id' => 999])],
    ['POST', $create, $alt(['customer_id' => '2', 'measurement_id' => 'abc'])],
    ['POST', $create, $alt(['customer_id' => 1, 'measurement_id' => 1])],
    ['POST', $create, $alt(['measurement_id' => 999])],
    ['POST', $create, $alt(['service_offering' => 'bespoke', 'consultation_id' => $uuid])],
    ['POST', $create, $alt(['service_offering' => 'bad', 'consultation_id' => 'x'])],
    ['POST', $create, $custom(['service_offering' => null])],
    ['POST', $create, $custom(['service_offering' => 'bad', 'consultation_id' => 'x'])],
    ['POST', $create, $alt(['expected_completion_date' => '2026-02-30', 'fulfilment_method' => 'Courier'])],
    ['POST', $create, $alt(['expected_completion_date' => '30/11/2026', 'notes' => $long(1001), 'specifications' => $long(3001)])],
    ['POST', $create, $alt(['notes' => ['x'], 'specifications' => 5])],
    // Items.
    ['POST', $create, $alt(['items' => array_fill(0, 21, ['garment_name' => 'x'])])],
    ['POST', $create, $alt(['items' => ['a' => ['garment_name' => 'x']]])],
    ['POST', $create, $alt(['items' => [null, 'x', [], ['garment_name' => ''], ['garment_name' => 'x', 'extra' => 1]]])],
    ['POST', $create, $alt(['items' => [['garment_name' => $long(151), 'wearer_name' => $long(101)], ['garment_name' => ['x'], 'wearer_name' => ['y']]]])],
    // Delivery details.
    ['POST', $create, $alt(['fulfilment_method' => 'Collection', 'delivery' => $delivery])],
    ['POST', $create, $alt(['delivery' => $delivery])],
    ['POST', $create, $alt(['fulfilment_method' => 'Delivery', 'delivery' => 'x'])],
    ['POST', $create, $alt(['fulfilment_method' => 'Delivery', 'delivery' => [...$delivery, 'extra' => 1]])],
    ['POST', $create, $deliver(['address' => ''])],
    ['POST', $create, $deliver(['address' => null, 'latitude' => null])],
    ['POST', $create, $deliver(['longitude' => null])],
    ['POST', $create, $deliver(['latitude' => 91, 'longitude' => -181])],
    ['POST', $create, $deliver(['latitude' => 'abc', 'longitude' => '1e1'])],
    ['POST', $create, $deliver(['phone' => 'call me', 'gps_code' => 'GA12345678'])],
    ['POST', $create, $deliver(['phone' => '123', 'gps_code' => 'G-123-4567', 'area' => $long(101), 'directions' => $long(1001)])],
    ['POST', $create, $deliver(['recipient_name' => $long(101), 'address' => $long(256), 'phone' => $long(31)])],
    ['POST', $create, $deliver(['recipient_name' => ['x'], 'address' => ['x'], 'phone' => 233, 'gps_code' => 5])],
    // Consultations.
    ['POST', $create, $custom(['consultation_id' => '22222222-2222-4222-8222-222222222222'])],
    ['POST', $create, $custom(['consultation_id' => '22222222-2222-4222-8222-222222222222', 'consultation_held' => true])],
    ['POST', $create, $custom(['customer_id' => 1, 'consultation_id' => '22222222-2222-4222-8222-222222222222', 'consultation_held' => 'yes'])],
    // Workflow updates: the rules.
    ['PATCH', $flow, []],
    ['PATCH', $flow, ['request_id' => 'x', 'version' => 0, 'action' => 'move']],
    ['PATCH', $flow, ['request_id' => $uuid, 'version' => 'x', 'action' => ['advance']]],
    ['PATCH', $flow, ['request_id' => $uuid, 'version' => 1.5, 'action' => 'advance']],
    ['PATCH', $flow, $step(['action' => 'skip', 'stage' => null])],
    ['PATCH', $flow, $step(['action' => 'advance', 'stage' => 'cutting'])],
    ['PATCH', $flow, $step(['action' => 'advance', 'stage' => ['packaged']])],
    ['PATCH', $flow, $step(['action' => 'note', 'note' => $long(1001), 'notify' => 'yes', 'client_visible' => 2, 'ready' => 'x'])],
    ['PATCH', $flow, $step(['action' => 'note', 'note' => ['x'], 'notify' => null, 'client_visible' => 'true'])],
    ['PATCH', $flow, $step(['action' => 'item_ready'])],
    ['PATCH', $flow, $step(['action' => 'item_ready', 'item_id' => 'x'])],
    ['PATCH', $flow, $step(['action' => 'handover'])],
    ['PATCH', $flow, $step(['action' => 'handover', 'fulfilment_method' => 'Courier', 'handover_instructions' => $long(1001), 'courier_name' => $long(151), 'tracking_reference' => $long(151)])],
    ['PATCH', $flow, $step(['action' => 'handover', 'fulfilment_method' => 'Delivery', 'handover_instructions' => ['x'], 'courier_name' => 5, 'tracking_reference' => ['x']])],
    // Workflow updates: the order's own checks.
    ['PATCH', $flow, $step(['action' => 'advance', 'stage' => 'ready_collection'])],
    ['PATCH', $flow, $step(['action' => 'skip', 'stage' => 'packaged', 'note' => 'Not needed'])],
    ['PATCH', $flow, $step(['action' => 'cancel', 'note' => '   '])],
    ['PATCH', $flow, $step(['action' => 'note'])],
    ['PATCH', $flow, $step(['action' => 'handover', 'fulfilment_method' => 'Delivery'])],
    ['PATCH', $flow, $step(['action' => 'item_ready', 'item_id' => 1, 'ready' => false])],
];
App\Models\OrderItem::query()->forceCreate(['id' => 1, 'order_id' => 1, 'garment_name' => 'Test garment', 'status' => 'Order created']);
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$fixtures = [];
foreach ($cases as $index => [$method, $route, $input]) {
    Illuminate\Support\Facades\Auth::forgetGuards();
    Illuminate\Support\Facades\Cache::flush();
    $path = '/api'.str_replace('{reference}', 'NY-VALID-1', $route);
    $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.$bearer, 'REMOTE_ADDR' => '192.0.2.'.(($index % 200) + 1), 'CONTENT_TYPE' => 'application/json'];
    $request = Illuminate\Http\Request::create($path, $method, [], [], [], $server, json_encode($input, JSON_THROW_ON_ERROR));
    $response = $kernel->handle($request);
    if ($response->getStatusCode() !== 422) {
        throw new RuntimeException("Order validation case $index returned {$response->getStatusCode()}, not 422: ".$response->getContent());
    }
    $body = json_decode($response->getContent(), false, 512, JSON_THROW_ON_ERROR);
    NyAtelier\Contracts\assertProductionBody($body);
    $fixtures[] = ['name' => "Order validation $index", 'method' => $method, 'route' => $route, 'input' => $input === [] ? (object) [] : $input, 'body' => $body];
    $kernel->terminate($request, $response);
}
if (App\Models\Order::query()->count() !== 1 || App\Models\OrderEvent::query()->count() !== 0 || App\Models\Order::query()->value('workflow_version') !== 1) {
    throw new RuntimeException('A validation case saved data.');
}
file_put_contents(dirname(__DIR__, 2).'/apps/edge-api/test/fixtures/orders-validation.json', json_encode($fixtures, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n");
echo count($fixtures)." order validation goldens recorded.\n";
