<?php

namespace NyAtelier\Contracts;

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
