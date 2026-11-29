/** D1 timestamps always use ISO-8601 UTC with fixed millisecond precision. */
export function isoUtc(epochMilliseconds = Date.now()): string {
  return new Date(epochMilliseconds).toISOString();
}

/** Import old Laravel SQL timestamps as UTC; never rely on the host's local timezone. */
export function parseUtcTimestamp(value: string): number {
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value)) {
    return Date.parse(value.replace(' ', 'T') + 'Z');
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return Date.parse(value);
  }
  return Number.NaN;
}
