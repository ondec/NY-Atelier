<?php
// Command records contain scrubbed argument shapes and exit status only. Never console output.
require __DIR__.'/scrub.php';
$root = dirname(__DIR__, 2).'/apps/edge-api/test';
$commands = [];
foreach (glob($root.'/contracts/m11/*.json') as $file) {
    $record = json_decode(file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
    if (($record['kind'] ?? null) === 'command') {
        if (isset($record['output']) || isset($record['stdout'])) {
            throw new RuntimeException('Console output must not be recorded.');
        }
        $commands[] = $record;
    }
}
if (! $commands) throw new RuntimeException('Record M11 command tests first.');
file_put_contents($root.'/fixtures/operations-contract-shapes.json', json_encode($commands, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n");
echo count($commands)." command contracts extracted.\n";
