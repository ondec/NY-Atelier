import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { nextReference } from '../../src/modules/orders/service';
import { api, config, customer, insert, json, staffToken } from './helpers';

const create = (customerId: number, category: 'Custom' | 'Alterations') => ({
  request_id: crypto.randomUUID(), category, customer_id: customerId,
  ...(category === 'Custom' ? { service_offering: 'bespoke' } : {}),
  items: [{ garment_name: 'Jacket' }],
});

describe('Running order references', () => {
  it('starts each type at 1001 and leaves old references untouched', async () => {
    const c = config(), { token } = await staffToken(c), client = await customer();
    await insert('orders', { customer_id: client, reference: 'CUS-4K7P', category: 'Custom', status: 'Order created' });
    const make = async (category: 'Custom' | 'Alterations') => {
      const response = await api('/demo/staff/orders', { config: c, token, json: create(client, category) });
      expect(response.status).toBe(201);
      return (await json<{ reference: string }>(response)).reference;
    };
    expect(await make('Custom')).toBe('CUS-1001');
    expect(await make('Alterations')).toBe('ALT-1001');
    expect(await make('Custom')).toBe('CUS-1002');
    const old = await env.DB.prepare("SELECT reference FROM orders WHERE reference='CUS-4K7P'").first<{ reference: string }>();
    expect(old?.reference).toBe('CUS-4K7P');
  });

  it('allocates distinct numbers to simultaneous callers', async () => {
    const c = config();
    const references = await Promise.all(Array.from({ length: 12 }, () => nextReference(c, 'Ready-to-Wear')));
    expect(references.sort()).toEqual(Array.from({ length: 12 }, (_, i) => `RTW-${1001 + i}`));
  });

  it('keeps the orders.reference uniqueness check if an existing order already has the next number', async () => {
    const c = config(), { token } = await staffToken(c), client = await customer();
    await insert('orders', { customer_id: client, reference: 'CUS-1001', category: 'Custom', status: 'Order created' });
    const response = await api('/demo/staff/orders', { config: c, token, json: create(client, 'Custom') });
    expect(response.status).toBe(201);
    expect((await json<{ reference: string }>(response)).reference).toBe('CUS-1002');
    const references = (await env.DB.prepare('SELECT reference FROM orders ORDER BY id').all<{ reference: string }>()).results;
    expect(references.map(row => row.reference)).toEqual(['CUS-1001', 'CUS-1002']);
  });
});
