<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
// M5 owns these routes; send-to-production, needs-alteration, production and front-desk routes belong to M6.
$routes = ['/api/demo/orders', '/api/demo/staff/orders', '/api/demo/staff/orders/{reference}', '/api/demo/staff/orders/{reference}/workflow', '/api/demo/staff/studio/orders'];
$shapes = [];
foreach (glob($root.'/contracts/m5/*.json') as $file) {
    $pair = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    if (! in_array($pair->request->route, $routes, true)) {
        continue;
    }
    NyAtelier\Contracts\assertProductionBody($pair->response->body);
    if ($pair->response->body === null) {
        continue;
    }
    $shapes[] = ['method' => $pair->request->method, 'route' => $pair->request->route, 'status' => $pair->response->status, 'body' => $pair->response->body];
}
if ($shapes === []) {
    throw new RuntimeException('Record M5 before extracting order shapes.');
}
usort($shapes, fn (array $a, array $b): int => [$a['route'], $a['method'], $a['status'], json_encode($a['body'])] <=> [$b['route'], $b['method'], $b['status'], json_encode($b['body'])]);
file_put_contents($root.'/fixtures/orders-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." order contract shapes extracted.\n";
