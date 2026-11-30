import { expect, it } from 'vitest';
import orderShapes from '../fixtures/orders-contract-shapes.json';
import shapes from '../fixtures/delivery-contract-shapes.json';
import { scrub } from '../public/helpers';
import { vi } from 'vitest';
import { api, config, customer, insert, now, staffToken } from '../orders/helpers';

const matched = new Set<number>();
/** Every object's sorted key list, with the type of each value: "key:type". */
function vocabulary(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach(item => vocabulary(item, out));
  else if (value && typeof value === 'object') {
    out.add(Object.entries(value).map(([k, v]) => k + ':' + (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)).sort().join(','));
    Object.values(value).forEach(v => vocabulary(v, out));
  }
  return out;
}
/** null in either body stands for a value not yet recorded in that state. */
const fits = (mine: string, known: Set<string>) => {
  const parts = mine.split(',');
  return [...known].some(entry => {
    const theirs = entry.split(',');
    return theirs.length === parts.length && parts.every((part, i) => {
      const [k, t] = part.split(':'), [k2, t2] = theirs[i].split(':');
      return k === k2 && (t === t2 || t === 'null' || t2 === 'null');
    });
  });
};
/**
 * Recorded orders were in other states, so a response is compared by structure: its top-level keys must match a
 * recording for the same route, method and status, and every object inside must have exactly the keys (and value
 * types) of an object Laravel returned from the order routes, which all share one serializer.
 */
// The detail views embed the order serializer, so M5's recorded order objects are known shapes too.
const KNOWN = vocabulary([...shapes, ...orderShapes].map(shape => shape.body));
function compatible(mine: unknown, recordings: unknown[]): boolean {
  const top = (value: unknown) => JSON.stringify(Object.keys(value as object).sort());
  return recordings.some(r => top(r) === top(mine)) && [...vocabulary(mine)].every(entry => fits(entry, KNOWN));
}
async function recorded(response: Response, route: string, method = 'GET') {
  const body = scrub(await response.clone().json());
  const candidates = shapes.map((shape, index) => ({ shape, index })).filter(({ shape }) => shape.route === route && shape.method === method && shape.status === response.status);
  expect(candidates.length, `${method} ${route} ${response.status}`).toBeGreaterThan(0);
  expect(compatible(body, candidates.map(({ shape }) => shape.body)), `${method} ${route} ${response.status} ${JSON.stringify(body).slice(0, 400)}`).toBe(true);
  for (const { shape, index } of candidates) if (JSON.stringify(shape.body) === JSON.stringify(body)) matched.add(index);
}
const D = '/api/demo/staff/deliveries', S = '/api/demo/staff/delivery-settings';
it('matches recorded delivery, courier and settings shapes', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('down', { status: 503 }));
  const c = config(), ops = await staffToken(c, 'operations'), kofi = await staffToken(c, 'courier', { name: 'Kofi Courier' }), reception = await staffToken(c, 'receptionist');
  const client = await customer({ name: 'Ama Owusu', phone: '+233200000001' });
  const make = async (reference: string, stage: string, extra: Record<string, unknown> = {}) => {
    const id = await insert('orders', { reference, customer_id: client, category: 'Ready-to-Wear', source: 'studio', status: 'Out for delivery', workflow_stage: stage, workflow_version: 1, payment_status: 'Paid',
      fulfilment_method: 'Delivery', fulfilment_status: 'To be arranged', delivery_address: '12 Ring Road, Osu', delivery_phone: '+233200000002', created_at: now(), updated_at: now(), ...extra });
    await insert('order_items', { order_id: id, garment_name: 'Ember Pocket · Size M', status: 'Packaged', sort_order: 0, completed_at: now(), created_at: now(), updated_at: now() });
  };
  await make('NY-RTW-A', 'out_for_delivery');
  await make('NY-RTW-B', 'packaged', { delivery_latitude: 5.56, delivery_longitude: -0.18 });
  await recorded(await api('/demo/staff/couriers', { config: c, token: ops.token }), '/api/demo/staff/couriers');
  const give = (token: string, reference: string, id: unknown) => api(`/demo/staff/orders/${reference}/courier`, { config: c, token, method: 'PATCH', json: { courier_id: id } });
  await recorded(await give(ops.token, 'NY-RTW-A', kofi.id), '/api/demo/staff/orders/{reference}/courier', 'PATCH');
  await recorded(await give(ops.token, 'NY-RTW-A', 999), '/api/demo/staff/orders/{reference}/courier', 'PATCH');
  await recorded(await give(reception.token, 'NY-RTW-B', kofi.id), '/api/demo/staff/orders/{reference}/courier', 'PATCH');
  await recorded(await api('/demo/staff/deliveries', { config: c, token: ops.token }), D);
  await recorded(await api('/demo/staff/deliveries', { config: c, token: kofi.token }), D);
  await recorded(await api('/demo/staff/deliveries/NY-RTW-B/claim', { config: c, token: kofi.token, method: 'POST' }), D + '/{reference}/claim', 'POST');
  const other = await staffToken(c, 'courier');
  await recorded(await api('/demo/staff/deliveries/NY-RTW-B/claim', { config: c, token: other.token, method: 'POST' }), D + '/{reference}/claim', 'POST');
  const route = (body: Record<string, unknown>) => api('/demo/staff/deliveries/route', { config: c, token: kofi.token, json: { start: { latitude: 5.55, longitude: -0.19 }, ...body } });
  await recorded(await route({ references: ['NY-RTW-A', 'NY-RTW-B'] }), D + '/route', 'POST');
  await recorded(await route({ references: ['NY-RTW-UNKNOWN'] }), D + '/route', 'POST');
  await recorded(await api('/demo/staff/deliveries/start', { config: c, token: kofi.token, json: { references: ['NY-RTW-B'] } }), D + '/start', 'POST');
  const deliver = (reference: string, note: string) => api(`/demo/staff/deliveries/${reference}/delivered`, { config: c, token: kofi.token, json: { request_id: crypto.randomUUID(), note } });
  await recorded(await deliver('NY-RTW-A', ''), D + '/{reference}/delivered', 'POST');
  await recorded(await deliver('NY-RTW-A', 'Handed to Ama at the gate'), D + '/{reference}/delivered', 'POST');
  await recorded(await deliver('NY-RTW-NONE', 'Handed over'), D + '/{reference}/delivered', 'POST');
  const postpone = (body: Record<string, unknown>) => api('/demo/staff/deliveries/NY-RTW-B/postpone', { config: c, token: kofi.token, json: body });
  await recorded(await postpone({ reason: 'x' }), D + '/{reference}/postpone', 'POST');
  await recorded(await postpone({ reason: 'Customer travelling', new_date: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) }), D + '/{reference}/postpone', 'POST');
  await recorded(await postpone({ reason: 'Again' }), D + '/{reference}/postpone', 'POST');

  const zone = (token: string, body: Record<string, unknown>) => api('/demo/staff/delivery-settings/zones', { config: c, token, json: body });
  const created = await zone(ops.token, { name: 'Inside Accra', min_days: 2, max_days: 3 });
  await recorded(created, S + '/zones', 'POST');
  await recorded(await zone(ops.token, { name: 'Inside Accra', min_days: 1, max_days: 1 }), S + '/zones', 'POST');
  await recorded(await zone(ops.token, { name: 'Kumasi', min_days: 5, max_days: 3 }), S + '/zones', 'POST');
  await recorded(await zone(reception.token, { name: 'Tema', min_days: 1, max_days: 2 }), S + '/zones', 'POST');
  await recorded(await api('/demo/staff/delivery-settings/start-points', { config: c, token: ops.token, json: { name: 'Osu shop', latitude: 5.556, longitude: -0.182 } }), S + '/start-points', 'POST');
  await recorded(await api('/demo/staff/delivery-settings', { config: c, token: ops.token }), S);
  await recorded(await api('/demo/staff/delivery-settings', { config: c, token: reception.token }), S);
  await make('NY-RTW-C', 'packaged');
  const { zone: saved } = await created.clone().json() as { zone: { id: number } };
  await recorded(await api('/demo/staff/orders/NY-RTW-C/delivery-zone', { config: c, token: ops.token, method: 'PATCH', json: { zone_id: saved.id } }), '/api/demo/staff/orders/{reference}/delivery-zone', 'PATCH');
  // Several responses are byte-for-byte the recorded Laravel shapes, not only compatible with them.
  expect(matched.size).toBeGreaterThanOrEqual(8);
});
