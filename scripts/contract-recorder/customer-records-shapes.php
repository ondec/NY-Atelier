<?php

require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
$shapes = [];
foreach (glob($root.'/contracts/m4/*.json') as $file) {
    $pair = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    if (! str_starts_with($pair->request->route, '/api/demo/staff/customers')) {
        continue;
    }
    NyAtelier\Contracts\assertProductionBody($pair->response->body);
    if ($pair->response->body === null) {
        continue;
    }
    $shapes[] = ['method' => $pair->request->method, 'route' => $pair->request->route, 'status' => $pair->response->status, 'body' => $pair->response->body];
}
if ($shapes === []) {
    throw new RuntimeException('Record M4 before extracting customer record shapes.');
}
file_put_contents($root.'/fixtures/customer-records-contract-shapes.json', json_encode($shapes, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($shapes)." customer record contract shapes extracted.\n";
