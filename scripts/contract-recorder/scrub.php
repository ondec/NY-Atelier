<?php

namespace NyAtelier\Contracts;

/** Refuse debug responses rather than treating their stack frames as API contracts. */
function assertProductionBody(mixed $value): void
{
    if (! is_object($value) && ! is_array($value)) {
        return;
    }
    foreach ($value as $key => $item) {
        if (in_array($key, ['exception', 'file', 'line', 'trace'], true)) {
            throw new \LogicException('Debug metadata is not permitted in contract bodies.');
        }
        assertProductionBody($item);
    }
}

/** Record contract shape only: never preserve string values, personal readings or credentials. */
function scrub(mixed $value): mixed
{
    if (is_string($value)) {
        return '<redacted>';
    }
    if (is_int($value) || is_float($value)) {
        return 0;
    }
    if (is_object($value)) {
        $result = new \stdClass;
        foreach (get_object_vars($value) as $key => $item) {
            $safe = preg_match('/[@\\/\\[\\]{}]|[a-f0-9]{32,}/i', (string) $key) ? '<redacted-key>' : $key;
            $result->{$safe} = scrub($item);
        }

        return $result;
    }
    if (is_array($value)) {
        return array_map(__NAMESPACE__.'\\scrub', $value);
    }

    return $value;
}
