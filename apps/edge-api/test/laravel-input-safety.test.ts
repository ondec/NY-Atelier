import { describe, expect, it } from 'vitest';
import { parsePairs } from '../src/http/laravel-input';

describe('laravelInput field names', () => {
  it('never reaches Object.prototype through bracket names', () => {
    const bag = parsePairs([['__proto__[polluted]', 'x'], ['a[__proto__][polluted]', 'x'], ['constructor[prototype][polluted]', 'x'], ['__proto__', 'x'], ['b[constructor]', 'x']]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(bag)).toBe(Object.prototype);
    expect(bag).toEqual({});
  });
  it('still builds ordinary nested fields', () => {
    expect(parsePairs([['a[b][]', '1'], ['a[b][]', '2'], ['toString[x]', 'y']])).toEqual({ a: { b: { 0: '1', 1: '2' } }, toString: { x: 'y' } });
  });
});
