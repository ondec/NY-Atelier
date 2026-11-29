import type { Context } from 'hono';
import type { ZodType, output } from 'zod';
import type { AppEnv } from '../env';
import { ValidationError } from './errors';

// Route schemas supply Laravel's exact messages; never expose Zod's default wording.
export function normalizeInput(value: unknown, field = ''): unknown {
  if (typeof value === 'string') {
    const normalized = ['current_password', 'password', 'password_confirmation'].includes(field) ? value : value.trim();
    return normalized === '' ? null : normalized;
  }
  if (Array.isArray(value)) return value.map(item => normalizeInput(item, field));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeInput(item, key)]));
  return value;
}
export function validateData<T extends ZodType>(schema: T, value: unknown): output<T> {
  const result = schema.safeParse(normalizeInput(value));
  if (result.success) return result.data;
  const errors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.map(String).join('.') || '_form';
    (errors[field] ??= []).push(issue.message);
  }
  throw new ValidationError(errors);
}
export async function validate<T extends ZodType>(c: Context<AppEnv>, schema: T): Promise<output<T>> {
  let body: unknown;
  try { body = await c.req.json(); }
  catch { body = {}; } // Laravel's JSON input bag treats malformed/empty JSON as missing input.
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return validateData(schema, { ...c.req.query(), ...fields });
}
