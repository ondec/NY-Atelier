<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
// M6 owns NY Production, the brief, send-to-production, needs-alteration and the front-desk bell. Deliveries are M7.
$prefixes = ['/api/demo/staff/production', '/api/demo/staff/front-desk/'];
$routes = ['/api/demo/staff/orders/{reference}/brief', '/api/demo/staff/orders/{reference}/send-to-production', '/api/demo/staff/orders/{reference}/needs-alteration'];
$shapes = [];
foreach (array_merge(glob($root.'/contracts/m6/*.json'), glob($root.'/contracts/m5/*.json')) as $file) {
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
    throw new RuntimeException('Record M6 before extracting production shapes.');
}
$shapes = array_values($shapes);
usort($shapes, fn (array $a, array $b): int => [$a['route'], $a['method'], $a['status'], json_encode($a['body'])] <=> [$b['route'], $b['method'], $b['status'], json_encode($b['body'])]);
file_put_contents($root.'/fixtures/production-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." production contract shapes extracted.\n";
