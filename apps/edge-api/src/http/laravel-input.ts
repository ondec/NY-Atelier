// Request input as Laravel's controllers see it: PHP-style bracket names, query and body merged,
// strings trimmed and empty strings turned into null (TrimStrings + ConvertEmptyStringsToNull).
import type { Context } from 'hono';
import type { AppEnv } from '../env';

export type InputValue = string | File | null | InputValue[] | { [key: string]: InputValue } | number | boolean;
export type InputBag = Record<string, unknown>;

/** Splits "a[b][]" into ["a","b",""]. PHP turns dots and spaces in the top-level name into underscores. */
function segments(name: string): string[] {
  const open = name.indexOf('[');
  if (open <= 0) return [name.replace(/[. ]/g, '_')];
  const parts = [name.slice(0, open).replace(/[. ]/g, '_')];
  const rest = name.slice(open);
  const pattern = /\[([^\]]*)\]/y;
  let match: RegExpExecArray | null, consumed = 0;
  while ((match = pattern.exec(rest))) { parts.push(match[1]); consumed = pattern.lastIndex; }
  if (consumed === 0) return [name.replace(/[. [ ]/g, '_')];
  return parts;
}
function assign(target: InputBag, name: string, value: unknown): void {
  const path = segments(name);
  let current: InputBag = target;
  path.forEach((segment, index) => {
    let key = segment;
    if (key === '') {
      const numbers = Object.keys(current).filter(k => /^\d+$/.test(k)).map(Number);
      key = String(numbers.length ? Math.max(...numbers) + 1 : 0);
    }
    if (index === path.length - 1) { current[key] = value; return; }
    const next = current[key];
    if (next === null || typeof next !== 'object' || next instanceof File) current[key] = {};
    current = current[key] as InputBag;
  });
}
export function parsePairs(pairs: Iterable<[string, unknown]>): InputBag {
  const result: InputBag = {};
  for (const [name, value] of pairs) assign(result, name, value);
  return result;
}

/** Laravel's TrimStrings and ConvertEmptyStringsToNull, which also apply to JSON bodies. Uploaded files are untouched. */
export function clean(value: unknown): unknown {
  if (typeof value === 'string') { const trimmed = value.trim(); return trimmed === '' ? null : trimmed; }
  if (value instanceof File) return value;
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
  return value;
}

/** An empty file input (no file chosen) arrives as a nameless, empty part; PHP treats it as no upload. */
const upload = (value: File | string) => typeof value === 'string' ? value : value.name === '' && value.size === 0 ? null : value;

export async function laravelInput(c: Context<AppEnv>): Promise<InputBag> {
  const url = new URL(c.req.url);
  const query = parsePairs(url.searchParams.entries());
  let body: InputBag = {};
  if (!['GET', 'HEAD'].includes(c.req.method)) {
    const type = c.req.header('Content-Type') ?? '';
    if (/^multipart\/form-data/i.test(type) || /^application\/x-www-form-urlencoded/i.test(type)) {
      try { body = parsePairs(Array.from((await c.req.formData()).entries(), ([k, v]) => [k, upload(v)] as [string, unknown])); }
      catch { body = {}; }
    } else {
      try { const parsed: unknown = await c.req.json(); body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as InputBag : {}; }
      catch { body = {}; }
    }
  }
  return clean({ ...query, ...body }) as InputBag;
}

/** PHP FILTER_VALIDATE_BOOLEAN, as Laravel's $request->boolean() uses it. */
export function phpBoolean(value: unknown): boolean {
  if (value === true || value === 1) return true;
  return typeof value === 'string' && ['1', 'true', 'on', 'yes'].includes(value.trim().toLowerCase());
}

/** What PHP's json_decode(…, true) then json_encode gives back: empty and 0..n-1 keyed objects become lists. */
export function phpJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(phpJson);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.every((k, i) => k === String(i))) return keys.map(k => phpJson((value as InputBag)[k]));
    return Object.fromEntries(keys.map(k => [k, phpJson((value as InputBag)[k])]));
  }
  return value;
}
