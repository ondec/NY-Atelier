// A small port of Laravel's Validator for the rules M4 and M5 use, with the same rule-skipping,
// wildcard expansion, message wording and message order. Checked against recorded Laravel
// responses in test/fixtures/customer-records-validation.json and orders-validation.json.
import { ValidationError } from './errors';

export type Input = Record<string, unknown>;
export type Rule = string | { name: string; check: (value: unknown, attribute: string, data: Input) => boolean | Promise<boolean>; message: string };
export type RuleSet = [pattern: string, rules: Rule[]][];

const IMPLICIT = new Set(['required', 'present', 'required_without', 'required_if', 'required_with', 'required_unless', 'required_if_accepted', 'accepted']);
// Database rules are skipped once the field has failed another rule (Laravel's hasNotFailedPreviousRuleIfPresenceRule).
const AFTER_OTHERS = new Set(['unique', 'exists']);
const NUMERIC = new Set(['numeric', 'integer', 'decimal']);
// Laravel's accepted values.
const ACCEPTED = ['yes', 'on', '1', 1, true, 'true'];

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !(v instanceof File);
const has = (data: unknown, path: string[]): boolean => {
  let current = data;
  for (const key of path) {
    if (!isObject(current) || !Object.hasOwn(current, key)) return false;
    current = (current as Record<string, unknown>)[key];
  }
  return true;
};
export const get = (data: unknown, path: string[]): unknown => {
  let current = data;
  for (const key of path) {
    if (!isObject(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
};

/** PHP is_numeric: numbers, and strings such as " 1", "1.5", ".5" or "1e3". Booleans are not numeric. */
export function isNumeric(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(value);
}
/** PHP's string form of a scalar, as Laravel's string-based rules see it. */
function phpString(value: unknown): string {
  if (value === true) return '1';
  if (value === false || value === null || value === undefined) return '';
  return String(value);
}
/** PHP array_is_list: a JSON array, or an object whose keys are exactly "0".."n-1" in order. */
export function isList(value: unknown): boolean {
  if (Array.isArray(value)) return true;
  if (!isObject(value)) return false;
  return Object.keys(value).every((key, index) => key === String(index));
}
/** Laravel's parseDependentRuleParameters then in_array: loose, so only scalars can match a listed value. */
function dependentMatches(other: unknown, values: string[]): boolean {
  if (other === null || other === undefined) return false;
  if (typeof other === 'boolean') return values.includes(other ? 'true' : 'false');
  return (typeof other === 'string' || typeof other === 'number') && values.includes(String(other));
}
const count = (value: unknown) => Array.isArray(value) ? value.length : Object.keys(value as object).length;

function requiredPasses(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (value instanceof File) return true;
  if (isObject(value)) return count(value) > 0;
  return true;
}

/** Expands "a.*.b" against the data in data order. A "*" over a non-array matches nothing; later fixed segments always expand. */
function expand(pattern: string, data: Input): { attribute: string; path: string[]; wildcard: boolean }[] {
  const parts = pattern.split('.');
  let paths: string[][] = [[]];
  for (const part of parts) {
    const next: string[][] = [];
    for (const path of paths) {
      if (part === '*') {
        const value = get(data, path);
        if (isObject(value)) for (const key of Object.keys(value)) next.push([...path, key]);
      } else next.push([...path, part]);
    }
    paths = next;
  }
  return paths.map(path => ({ attribute: path.join('.'), path, wildcard: parts.includes('*') }));
}

type Parsed = { name: string; params: string[]; custom?: Exclude<Rule, string> };
function parse(rule: Rule): Parsed {
  if (typeof rule !== 'string') return { name: rule.name, params: [], custom: rule };
  const colon = rule.indexOf(':');
  if (colon < 0) return { name: rule, params: [] };
  const name = rule.slice(0, colon), raw = rule.slice(colon + 1);
  return { name, params: name === 'regex' ? [raw] : raw.split(',') };
}

/** Laravel's getSize: numbers only when a numeric rule is present, arrays by count, files in kilobytes, else characters. */
function size(value: unknown, numeric: boolean): number {
  if (numeric && isNumeric(value)) return Number(value);
  if (value instanceof File) return value.size / 1024;
  if (isObject(value)) return count(value);
  return Array.from(phpString(value)).length;
}
function kind(value: unknown, rules: Parsed[]): 'numeric' | 'array' | 'file' | 'string' {
  if (rules.some(r => NUMERIC.has(r.name))) return 'numeric';
  if (rules.some(r => r.name === 'array' || r.name === 'list')) return 'array';
  if (value instanceof File) return 'file';
  return 'string';
}
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
/** Approximates PHP strtotime for the dates staff send: strict Y-m-d first, then the platform parser. */
function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (validDate(text)) return Date.parse(text + 'T00:00:00Z');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  // The relative dates rules use: "today" is midnight UTC, "+N days" is now plus N days.
  if (text === 'today') return Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const relative = /^\+(\d+) days?$/.exec(text);
  if (relative) return Date.now() + Number(relative[1]) * 86_400_000;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}
/**
 * How often each value occurs under one wildcard pattern ("a.*.b" counts a.0.b, a.1.b, …), built once per pattern so
 * distinct stays linear for a 50,000-variant catalogue.
 */
function occurrences(ctx: Context, pattern: string, fold: (value: unknown) => string, cacheKey: string): Map<string, number> {
  const cached = ctx.distinct?.get(cacheKey);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const other of expand(pattern, ctx.data)) {
    if (!has(ctx.data, other.path)) continue;
    const key = fold(get(ctx.data, other.path));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  ctx.distinct?.set(cacheKey, counts);
  return counts;
}

export type Sniffer = (file: File) => Promise<string | null>;
export type Context = { data: Input; sniff?: Sniffer; pattern?: string; distinct?: Map<string, Map<string, number>> };

async function passes(rule: Parsed, value: unknown, attribute: string, all: Parsed[], ctx: Context): Promise<boolean> {
  const numeric = all.some(r => NUMERIC.has(r.name));
  switch (rule.name) {
    case 'required': return requiredPasses(value);
    case 'present': return true; // Checked by key presence before rules run.
    case 'required_without': return rule.params.every(other => requiredPasses(get(ctx.data, other.split('.')))) || requiredPasses(value);
    case 'required_with': return !rule.params.some(other => requiredPasses(get(ctx.data, other.split('.')))) || requiredPasses(value);
    case 'required_if': return !dependentMatches(get(ctx.data, rule.params[0].split('.')), rule.params.slice(1)) || requiredPasses(value);
    case 'prohibited_unless': return dependentMatches(get(ctx.data, rule.params[0].split('.')), rule.params.slice(1)) || !requiredPasses(value);
    case 'boolean': return [true, false, 0, 1, '0', '1'].includes(value as never);
    case 'between': { const n = size(value, numeric); return n >= Number(rule.params[0]) && n <= Number(rule.params[1]); }
    case 'string': return typeof value === 'string';
    // PHP FILTER_VALIDATE_INT: optional sign, no leading zeros, surrounding whitespace allowed.
    case 'integer': return value === true || (typeof value === 'number' && Number.isInteger(value)) || (typeof value === 'string' && /^\s*[+-]?(0|[1-9]\d*)\s*$/.test(value));
    case 'numeric': return isNumeric(value);
    case 'array': return isObject(value) && (rule.params.length === 0 || Object.keys(value).every(key => rule.params.includes(key)));
    case 'list': return isObject(value) && isList(value);
    case 'min': return size(value, numeric) >= Number(rule.params[0]);
    case 'max': return size(value, numeric) <= Number(rule.params[0]);
    case 'decimal': {
      if (!isNumeric(value)) return false;
      const match = /^[+-]?\d*\.?(\d*)$/.exec(phpString(value));
      if (!match) return false;
      const places = match[1].length;
      return places >= Number(rule.params[0]) && places <= Number(rule.params[1] ?? rule.params[0]);
    }
    case 'in': return (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) && rule.params.includes(phpString(value));
    case 'uuid': return typeof value === 'string' && /^[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}$/.test(value);
    case 'date_format': return typeof value === 'string' && (rule.params[0] === 'Y-m-d' ? validDate(value) : rule.params[0] === 'H:i' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));
    case 'before_or_equal': { const at = timestamp(value), limit = timestamp(rule.params[0]); return at !== null && limit !== null && at <= limit; }
    case 'after': { const at = timestamp(value), limit = timestamp(rule.params[0]); return at !== null && limit !== null && at > limit; }
    case 'after_or_equal': { const at=timestamp(value),limit=timestamp(get(ctx.data,rule.params[0].split('.'))??rule.params[0]);return at!==null&&limit!==null&&at>=limit; }
    case 'before': { const at = timestamp(value), limit = timestamp(rule.params[0]); return at !== null && limit !== null && at < limit; }
    case 'distinct': {
      const ignoreCase = rule.params.includes('ignore_case'), pattern = ctx.pattern ?? attribute;
      const fold = (v: unknown) => isObject(v) ? 'object:' + JSON.stringify(v) : 'scalar:' + (ignoreCase ? phpString(v).toLowerCase() : phpString(v));
      return (occurrences(ctx, pattern, fold, pattern + (ignoreCase ? '|i' : '')).get(fold(value)) ?? 0) <= 1;
    }
    case 'required_unless': return dependentMatches(get(ctx.data, rule.params[0].split('.')), rule.params.slice(1)) || requiredPasses(value);
    case 'required_if_accepted': return !ACCEPTED.includes(get(ctx.data, rule.params[0].split('.')) as never) || requiredPasses(value);
    case 'accepted': return requiredPasses(value) && ACCEPTED.includes(value as never);
    case 'gt': return isNumeric(value) && Number(value) > Number(rule.params[0]);
    case 'starts_with': return rule.params.some(prefix => phpString(value).startsWith(prefix));
    case 'url': {
      if (typeof value !== 'string') return false;
      try {
        const url = new URL(value);
        return (rule.params.length === 0 || rule.params.includes(url.protocol.slice(0, -1))) && url.hostname !== '' && !/\s/.test(value);
      } catch { return false; }
    }
    case 'gte': { const other = get(ctx.data, rule.params[0].split('.')); return isNumeric(value) && isNumeric(other) && Number(value) >= Number(other); }
    case 'regex': {
      if (typeof value !== 'string' && !isNumeric(value)) return false;
      const raw = rule.params[0], end = raw.lastIndexOf('/');
      return new RegExp(raw.slice(1, end), raw.slice(end + 1)).test(String(value));
    }
    case 'file': return value instanceof File;
    case 'mimetypes': return value instanceof File && ctx.sniff !== undefined && rule.params.includes((await ctx.sniff(value)) ?? '');
    default:
      if (rule.custom) return rule.custom.check(value, attribute, ctx.data);
      throw new Error('Unsupported validation rule ' + rule.name);
  }
}

function display(attribute: string, wildcard: boolean): string {
  return wildcard ? attribute : attribute.replace(/_/g, ' ').replace(/([A-Z])/g,' $1').trim().toLowerCase();
}
function message(rule: Parsed, attribute: string, value: unknown, all: Parsed[], label: string, data: Input): string {
  const type = kind(value, all);
  const other = rule.name === 'required_if' ? get(data, rule.params[0].split('.')) : undefined;
  switch (rule.name) {
    case 'after_or_equal': return `The ${label} field must be a date after or equal to ${display(rule.params[0],false)}.`;
    case 'required': return `The ${label} field is required.`;
    case 'present': return `The ${label} field must be present.`;
    case 'required_without': return `The ${label} field is required when ${rule.params.map(p => display(p, false)).join(' / ')} is not present.`;
    case 'required_with': return `The ${label} field is required when ${rule.params.map(p => display(p, false)).join(' / ')} is present.`;
    case 'required_if': return `The ${label} field is required when ${display(rule.params[0], false)} is ${phpString(other)}.`;
    case 'prohibited_unless': return `The ${label} field is prohibited unless ${display(rule.params[0], false)} is in ${rule.params.slice(1).join(', ')}.`;
    case 'boolean': return `The ${label} field must be true or false.`;
    case 'between': return { numeric: `The ${label} field must be between ${rule.params[0]} and ${rule.params[1]}.`, array: `The ${label} field must have between ${rule.params[0]} and ${rule.params[1]} items.`, file: `The ${label} field must be between ${rule.params[0]} and ${rule.params[1]} kilobytes.`, string: `The ${label} field must be between ${rule.params[0]} and ${rule.params[1]} characters.` }[type];
    case 'string': return `The ${label} field must be a string.`;
    case 'integer': return `The ${label} field must be an integer.`;
    case 'numeric': return `The ${label} field must be a number.`;
    case 'array': return `The ${label} field must be an array.`;
    case 'list': return `The ${label} field must be a list.`;
    case 'min': return { numeric: `The ${label} field must be at least ${rule.params[0]}.`, array: `The ${label} field must have at least ${rule.params[0]} items.`, file: `The ${label} field must be at least ${rule.params[0]} kilobytes.`, string: `The ${label} field must be at least ${rule.params[0]} characters.` }[type];
    case 'max': return { numeric: `The ${label} field must not be greater than ${rule.params[0]}.`, array: `The ${label} field must not have more than ${rule.params[0]} items.`, file: `The ${label} field must not be greater than ${rule.params[0]} kilobytes.`, string: `The ${label} field must not be greater than ${rule.params[0]} characters.` }[type];
    case 'decimal': return `The ${label} field must have ${rule.params.join('-')} decimal places.`;
    case 'in': return `The selected ${label} is invalid.`;
    case 'uuid': return `The ${label} field must be a valid UUID.`;
    case 'date_format': return `The ${label} field must match the format ${rule.params[0]}.`;
    case 'before_or_equal': return `The ${label} field must be a date before or equal to ${rule.params[0]}.`;
    case 'after': return `The ${label} field must be a date after ${rule.params[0]}.`;
    case 'before': return `The ${label} field must be a date before ${rule.params[0]}.`;
    case 'distinct': return `The ${label} field has a duplicate value.`;
    case 'required_unless': return `The ${label} field is required unless ${display(rule.params[0], false)} is in ${rule.params.slice(1).join(', ')}.`;
    case 'required_if_accepted': return `The ${label} field is required when ${display(rule.params[0], false)} is accepted.`;
    case 'accepted': return `The ${label} field must be accepted.`;
    case 'gt': return { numeric: `The ${label} field must be greater than ${rule.params[0]}.`, array: `The ${label} field must have more than ${rule.params[0]} items.`, file: `The ${label} field must be greater than ${rule.params[0]} kilobytes.`, string: `The ${label} field must be greater than ${rule.params[0]} characters.` }[type];
    case 'starts_with': return `The ${label} field must start with one of the following: ${rule.params.join(', ')}.`;
    case 'url': return `The ${label} field must be a valid URL.`;
    case 'gte': {
      const other = get(data, rule.params[0].split('.'));
      const shown = other === null || other === undefined ? display(rule.params[0], false) : String(size(other, all.some(r => NUMERIC.has(r.name))));
      return { numeric: `The ${label} field must be greater than or equal to ${shown}.`, array: `The ${label} field must have ${shown} items or more.`, file: `The ${label} field must be greater than or equal to ${shown} kilobytes.`, string: `The ${label} field must be greater than or equal to ${shown} characters.` }[type];
    }
    case 'regex': return `The ${label} field format is invalid.`;
    case 'file': return `The ${label} field must be a file.`;
    case 'mimetypes': return `The ${label} field must be a file of type: ${rule.params.join(', ')}.`;
    default: return (rule.custom?.message ?? 'The :attribute field is invalid.').replace(':attribute', label);
  }
}

/** Runs the rules and returns Laravel's error bag (attribute → unique messages, in Laravel's order). */
export async function check(rules: RuleSet, ctx: Context): Promise<Record<string, string[]>> {
  const errors: Record<string, string[]> = {};
  const distinct = new Map<string, Map<string, number>>();
  for (const [pattern, list] of rules) {
    const parsed = list.map(parse);
    const names = new Set(parsed.map(r => r.name));
    for (const { attribute, path, wildcard } of expand(pattern, ctx.data)) {
      const present = has(ctx.data, path), value = get(ctx.data, path);
      if (names.has('sometimes') && !present) continue;
      const failed = new Set<string>();
      for (const rule of parsed) {
        if (rule.name === 'sometimes' || rule.name === 'nullable') continue;
        const implicit = IMPLICIT.has(rule.name);
        if (typeof value === 'string' && value.trim() === '' && !implicit) continue;
        if (!present && !implicit) continue;
        if (!implicit && names.has('nullable') && value === null) continue;
        if (AFTER_OTHERS.has(rule.name) && failed.size > 0) continue;
        const ok = rule.name === 'present' ? present : await passes(rule, value, attribute, parsed, { ...ctx, pattern, distinct });
        if (ok) continue;
        failed.add(rule.name);
        const text = message(rule, attribute, value, parsed, display(attribute, wildcard), ctx.data);
        const bag = (errors[attribute] ??= []);
        if (!bag.includes(text)) bag.push(text);
        // Laravel stops at a failed implicit rule: there is no point checking an absent value further.
        if (implicit) break;
      }
    }
  }
  return errors;
}
export async function validateOrThrow(rules: RuleSet, ctx: Context): Promise<void> {
  const errors = await check(rules, ctx);
  if (Object.keys(errors).length) throw new ValidationError(errors);
}
