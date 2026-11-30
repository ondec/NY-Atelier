<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
// M7 owns couriers, deliveries, the order's courier and delivery area, and delivery settings.
$prefixes = ['/api/demo/staff/deliveries', '/api/demo/staff/delivery-settings'];
$routes = ['/api/demo/staff/couriers', '/api/demo/staff/orders/{reference}/courier', '/api/demo/staff/orders/{reference}/delivery-zone'];
$shapes = [];
foreach (array_merge(glob($root.'/contracts/m7/*.json'), glob($root.'/contracts/m6/*.json')) as $file) {
    $pair = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    $route = $pair->request->route;
    $owned = in_array($route, $routes, true) || array_filter($prefixes, fn (string $prefix): bool => str_starts_with($route, $prefix)) !== [];
    if (! $owned) {
        continue;
    }
    NyAtelier\Contracts\assertProductionBody($pair->response->body);
    if ($pair->response->body === null) {
        continue;
    }
    $shapes[json_encode([$pair->request->method, $route, $pair->response->status, $pair->response->body])] = ['method' => $pair->request->method, 'route' => $route, 'status' => $pair->response->status, 'body' => $pair->response->body];
}
if ($shapes === []) {
    throw new RuntimeException('Record M7 before extracting delivery shapes.');
}
$shapes = array_values($shapes);
usort($shapes, fn (array $a, array $b): int => [$a['route'], $a['method'], $a['status'], json_encode($a['body'])] <=> [$b['route'], $b['method'], $b['status'], json_encode($b['body'])]);
file_put_contents($root.'/fixtures/delivery-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." delivery contract shapes extracted.\n";
