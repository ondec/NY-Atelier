import { describe, expect, it } from 'vitest';
import { isoUtc, parseUtcTimestamp } from '../src/db/dates';

describe('canonical UTC timestamps', () => {
  it('parses legacy Laravel timestamps explicitly as UTC', () => {
    expect(parseUtcTimestamp('2026-11-29 10:15:30')).toBe(Date.UTC(2026, 10, 29, 10, 15, 30));
    expect(isoUtc(parseUtcTimestamp('2026-11-29 10:15:30'))).toBe('2026-11-29T10:15:30.000Z');
  });
  it('normalizes timezone offsets and fractional seconds to ISO UTC milliseconds', () => {
    expect(isoUtc(parseUtcTimestamp('2026-11-29T12:15:30.123456+02:00'))).toBe('2026-11-29T10:15:30.123Z');
  });
  it.each(['invalid', '2026-11-29', '2026-11-29T10:15:30'])('rejects ambiguous timestamps: %s', value => {
    expect(Number.isNaN(parseUtcTimestamp(value))).toBe(true);
  });
});
