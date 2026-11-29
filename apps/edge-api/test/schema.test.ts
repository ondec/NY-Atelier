import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import reference from './fixtures/laravel-schema.json';

const omitted = new Set(['cache', 'cache_locks', 'sessions', 'jobs', 'job_batches', 'failed_jobs', 'migrations', 'password_reset_tokens']);

describe('Laravel schema compatibility', () => {
  for (const [table, definition] of Object.entries(reference)) {
    if (omitted.has(table)) continue;
    it(`preserves ${table} columns and primary keys`, async () => {
      const { results } = await env.DB.prepare(`PRAGMA table_info("${table}")`).all<{ name: string; pk: number }>();
      const columns = definition.columns.map(c => c.name === 'payload' && table === 'studio_catalogue_backups' ? 'payload_key' : c.name);
      expect(results.map(c => c.name)).toEqual(expect.arrayContaining(columns));
      expect(results.filter(c => c.pk).map(c => c.name)).toEqual(definition.columns.filter(c => c.pk).map(c => c.name));
    });
  }

  it('creates the split catalogue tables and exact limiter storage', async () => {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all<{ name: string }>();
    expect(results.map(r => r.name)).toEqual(expect.arrayContaining([
      'catalogue_products', 'catalogue_colours', 'catalogue_stock', 'catalogue_collections', 'catalogue_revisions', 'rate_limit_counters',
    ]));
    for (const table of omitted) expect(results.map(r => r.name)).not.toContain(table);
  });

  it('rejects invalid JSON and booleans', async () => {
    await expect(env.DB.prepare('INSERT INTO customers (name) VALUES (?)').bind('Schema customer').run()).resolves.toBeDefined();
    await expect(env.DB.prepare('INSERT INTO customer_measurements (request_id,customer_id,measured_on,"values") VALUES (?,?,?,?)')
      .bind(crypto.randomUUID(), 1, '2026-11-29', 'invalid-json').run()).rejects.toThrow();
    await expect(env.DB.prepare('INSERT INTO users (name,email,password,staff_active) VALUES (?,?,?,2)')
      .bind('Invalid boolean', 'boolean@example.test', 'unused').run()).rejects.toThrow();
  });

  it('retains unique request IDs and foreign key actions', async () => {
    const { meta } = await env.DB.prepare('INSERT INTO customers (name) VALUES (?)').bind('Schema customer').run();
    const id = meta.last_row_id;
    const statement = 'INSERT INTO orders (customer_id,reference,category,status,request_id) VALUES (?,?,?,?,?)';
    const requestId = crypto.randomUUID();
    await env.DB.prepare(statement).bind(id, 'CUS-A', 'Custom', 'Order created', requestId).run();
    await expect(env.DB.prepare(statement).bind(id, 'CUS-B', 'Custom', 'Order created', requestId).run()).rejects.toThrow();
    await expect(env.DB.prepare('DELETE FROM customers WHERE id=?').bind(id).run()).rejects.toThrow();
  });
});
