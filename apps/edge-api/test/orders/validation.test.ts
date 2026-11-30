import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/orders-validation.json';
import { DEMO_CUSTOMER_NAME } from '../../src/modules/records/service';
import { api, config, staffToken } from './helpers';

// The same rows scripts/contract-recorder/orders-validation.php seeds in Laravel.
async function seed() {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO customers (id,name) VALUES (1,?),(2,?)').bind(DEMO_CUSTOMER_NAME, 'Validation customer'),
    env.DB.prepare(`INSERT INTO customer_measurements (id,request_id,customer_id,measured_on,"values",recorded_unit) VALUES (1,'11111111-1111-4111-8111-111111111111',2,'2026-01-01','{"chest":40}','cm')`),
    env.DB.prepare(`INSERT INTO consultations (id,method,purpose,"preferredDate","preferredTime",status,version) VALUES ('22222222-2222-4222-8222-222222222222','virtual','Custom clothing','2026-12-01','10:00','pending',1)`),
    env.DB.prepare("INSERT INTO orders (id,customer_id,reference,category,status,workflow_stage,fulfilment_method) VALUES (1,1,'NY-VALID-1','Ready-to-Wear','Order created','received','Collection')"),
    env.DB.prepare("INSERT INTO order_items (id,order_id,garment_name,status) VALUES (1,1,'Test garment','Order created')"),
  ]);
}

describe('Order validation matches production Laravel responses', () => {
  it.each(fixtures)('$name', async fixture => {
    await seed();
    const c = config(), { token } = await staffToken(c);
    const response = await api(fixture.route.replace('{reference}', 'NY-VALID-1'), { config: c, token, method: fixture.method, json: fixture.input });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual(fixture.body);
    const [orders, events, version] = await env.DB.batch([
      env.DB.prepare('SELECT COUNT(*) AS n FROM orders'), env.DB.prepare('SELECT COUNT(*) AS n FROM order_events'), env.DB.prepare('SELECT workflow_version AS n FROM orders WHERE id=1'),
    ]);
    expect([orders, events, version].map(r => (r.results[0] as { n: number }).n)).toEqual([1, 0, 1]);
  });
});
