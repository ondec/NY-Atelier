<?php

require __DIR__.'/scrub.php';

$root = dirname(__DIR__, 2).'/apps/edge-api/test';
$routes = ['/api/shop/catalogue', '/api/size-charts', '/api/consultations', '/api/consultations/{id}/view', '/api/consultations/{id}/reply'];
$shapes = [];
foreach (glob($root.'/contracts/m1/*.json') as $file) {
    $pair = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    if (! in_array($pair->request->route, $routes, true)) {
        continue;
    }
    NyAtelier\Contracts\assertProductionBody($pair->response->body);
    $shapes[] = ['method' => $pair->request->method, 'route' => $pair->request->route, 'status' => $pair->response->status, 'body' => $pair->response->body];
}
if ($shapes === []) {
    throw new RuntimeException('Record M1 before extracting its public shapes.');
}
file_put_contents($root.'/fixtures/public-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." public contract shapes extracted.\n";
