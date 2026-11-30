<?php

require __DIR__.'/scrub.php';

use function NyAtelier\Contracts\scrub;
use function NyAtelier\Contracts\assertProductionBody;

$input = (object) ['token' => bin2hex(random_bytes(32)), 'customer' => (object) ['email' => 'private@example.test', 'measurements' => [95.7, 80]], 'ok' => true, 'nothing' => null, 'empty' => new stdClass];
$output = scrub($input);
$expected = (object) ['token' => '<redacted>', 'customer' => (object) ['email' => '<redacted>', 'measurements' => [0, 0]], 'ok' => true, 'nothing' => null, 'empty' => new stdClass];
if (json_encode($output) !== json_encode($expected)) {
    throw new RuntimeException('Scrubber did not preserve shape or remove private values.');
}
$dynamic = scrub((object) ['private@example.test' => 'anything']);
if (array_keys(get_object_vars($dynamic)) !== ['<redacted-key>']) {
    throw new RuntimeException('Sensitive dynamic key was not removed.');
}
$checks = 2;
foreach (['exception', 'file', 'line', 'trace'] as $key) {
    foreach ([(object) [$key => 'private'], (object) ['nested' => [(object) [$key => 'private']]]] as $body) {
        $rejected = false;
        try {
            assertProductionBody($body);
        } catch (LogicException) {
            $rejected = true;
        }
        if (! $rejected) {
            throw new RuntimeException('A debug response was accepted by the recorder.');
        }
        $checks++;
    }
}
assertProductionBody((object) ['message' => 'Conflict', 'errors' => (object) ['name' => ['Required']]]);
$checks++;
foreach (glob(dirname(__DIR__, 2).'/apps/edge-api/test/contracts/*/*.json') as $file) {
    $contract = json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR);
    if (($contract->kind ?? null) === 'command') {
        if (isset($contract->output) || isset($contract->stdout) || ! is_int($contract->exitCode)) {
            throw new RuntimeException('Unsafe command contract.');
        }
        $arguments = json_decode(json_encode($contract->arguments), true);
        array_walk_recursive($arguments, function ($value): void { if (is_string($value) && $value !== '<redacted>') throw new RuntimeException('Unscrubbed command argument.'); });
        $options = json_decode(json_encode($contract->options), true);
        array_walk_recursive($options, function ($value): void { if (is_string($value) && $value !== '<redacted>') throw new RuntimeException('Unscrubbed command option.'); });
        continue;
    }
    assertProductionBody($contract->request->body);
    assertProductionBody($contract->response->body);
}
$checks++;
foreach (glob(dirname(__DIR__, 2).'/apps/edge-api/test/fixtures/*-contract-shapes.json') as $file) {
    foreach (json_decode(file_get_contents($file), false, 512, JSON_THROW_ON_ERROR) as $shape) {
        if (($shape->kind ?? null) === 'command') {
            if (isset($shape->output) || isset($shape->stdout) || ! is_int($shape->exitCode)) {
                throw new RuntimeException('Unsafe command shape.');
            }
            foreach ([$shape->arguments, $shape->options] as $values) {
                $values = json_decode(json_encode($values), true);
                array_walk_recursive($values, function ($value): void { if (is_string($value) && $value !== '<redacted>') throw new RuntimeException('Unscrubbed command shape.'); });
            }
        } else {
            assertProductionBody($shape->body);
        }
    }
}
$checks++;
echo "Contract scrubber: $checks checks passed.\n";
