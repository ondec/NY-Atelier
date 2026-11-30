<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
$shapes = [];
foreach (glob($root.'/contracts/m3/*.json') as $file) {
    $pair = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    if (! str_starts_with($pair->request->route, '/api/staff/auth/') && ! str_starts_with($pair->request->route, '/api/demo/staff/team')) {
        continue;
    }
    NyAtelier\Contracts\assertProductionBody($pair->response->body);
    $shapes[] = ['method' => $pair->request->method, 'route' => $pair->request->route, 'status' => $pair->response->status, 'body' => $pair->response->body];
}
if ($shapes === []) {
    throw new RuntimeException('Record M3 before extracting staff shapes.');
}
file_put_contents($root.'/fixtures/staff-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." staff contract shapes extracted.\n";
