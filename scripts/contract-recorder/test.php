<?php

require __DIR__.'/scrub.php';

use function NyAtelier\Contracts\scrub;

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
echo "Contract scrubber: 2 checks passed.\n";
