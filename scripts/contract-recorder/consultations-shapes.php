<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
// M9 owns demo consultation actions and the staff consultation desk.
$prefixes = ['/api/demo/consultations', '/api/demo/staff/consultations'];
$routes = [];
$shapes = [];
foreach (glob($root.'/contracts/m9/*.json') as $file) {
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
    throw new RuntimeException('Record M9 before extracting studio shapes.');
}
$shapes = array_values($shapes);
usort($shapes, fn (array $a, array $b): int => [$a['route'], $a['method'], $a['status'], json_encode($a['body'])] <=> [$b['route'], $b['method'], $b['status'], json_encode($b['body'])]);
file_put_contents($root.'/fixtures/consultations-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." consultation contract shapes extracted.\n";
