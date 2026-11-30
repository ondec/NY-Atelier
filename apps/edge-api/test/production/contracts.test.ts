import { expect, it } from 'vitest';
import orderShapes from '../fixtures/orders-contract-shapes.json';
import shapes from '../fixtures/production-contract-shapes.json';
import { scrub } from '../public/helpers';
import { api, config, customer, fitting, insert, items, now, orderRow, staffToken } from '../orders/helpers';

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
const P = '/api/demo/staff/production';
it('matches recorded production, brief and front-desk shapes', async () => {
  const c = config(), owner = await staffToken(c, 'manager'), manager = await staffToken(c, 'production'), reception = await staffToken(c, 'receptionist');
  const someone = await staffToken(c, 'tailor', { name: 'Kwame Tailor' }), client = await customer({ name: 'Production customer', phone: '+233 24 000 0001' }), fit = await fitting(client);
  const created = await api('/demo/staff/orders', { config: c, token: owner.token, json: { request_id: crypto.randomUUID(), category: 'Custom', service_offering: 'bespoke', customer_id: client, items: [{ garment_name: 'Kaftan' }] } });
  const { reference } = await created.clone().json() as { reference: string };
  const order = (path = '') => `/demo/staff/orders/${reference}${path}`;
  await recorded(await api(order('/send-to-production'), { config: c, token: owner.token, method: 'POST' }), '/api/demo/staff/orders/{reference}/send-to-production', 'POST');
  await recorded(await api(order('/send-to-production'), { config: c, token: manager.token, method: 'POST' }), '/api/demo/staff/orders/{reference}/send-to-production', 'POST');
  await recorded(await api(order('/brief'), { config: c, token: reception.token, method: 'PATCH', json: { specifications: 'Ivory linen', measurement_id: fit } }), '/api/demo/staff/orders/{reference}/brief', 'PATCH');
  await recorded(await api(order('/send-to-production'), { config: c, token: reception.token, method: 'POST' }), '/api/demo/staff/orders/{reference}/send-to-production', 'POST');
  await recorded(await api(order('/brief'), { config: c, token: reception.token, method: 'PATCH', json: { specifications: 'Changed' } }), '/api/demo/staff/orders/{reference}/brief', 'PATCH');
  await recorded(await api('/demo/staff/production', { config: c, token: manager.token }), P);
  await recorded(await api('/demo/staff/production/' + reference, { config: c, token: manager.token }), P + '/{reference}');
  await recorded(await api('/demo/staff/production/UNKNOWN', { config: c, token: manager.token }), P + '/{reference}');
  const tailor = (token: string, id: unknown) => api(`/demo/staff/production/${reference}/tailor`, { config: c, token, method: 'PATCH', json: { tailor_id: id } });
  await recorded(await tailor(manager.token, someone.id), P + '/{reference}/tailor', 'PATCH');
  await recorded(await tailor(manager.token, reception.id), P + '/{reference}/tailor', 'PATCH');
  await recorded(await tailor(someone.token, null), P + '/{reference}/tailor', 'PATCH');
  await recorded(await api('/demo/staff/production', { config: c, token: someone.token }), P);
  const flow = async (token: string, data: Record<string, unknown>) => api(`/demo/staff/production/${reference}/workflow`, { config: c, token, method: 'PATCH',
    json: { request_id: crypto.randomUUID(), version: (await orderRow(reference))!.workflow_version, ...data } });
  await recorded(await flow(manager.token, { action: 'advance', stage: 'production_done' }), P + '/{reference}/workflow', 'PATCH');
  await recorded(await flow(manager.token, { action: 'cancel', note: 'x' }), P + '/{reference}/workflow', 'PATCH');
  const [item] = await items((await orderRow(reference))!.id as number);
  await recorded(await flow(manager.token, { action: 'item_ready', item_id: item.id, ready: true }), P + '/{reference}/workflow', 'PATCH');
  await recorded(await api(`/demo/staff/production/${reference}/to-reception`, { config: c, token: manager.token, method: 'POST' }), P + '/{reference}/to-reception', 'POST');
  await recorded(await api(`/demo/staff/production/${reference}/to-reception`, { config: c, token: manager.token, method: 'POST' }), P + '/{reference}/to-reception', 'POST');
  await recorded(await api('/demo/staff/front-desk/alerts', { config: c, token: reception.token }), '/api/demo/staff/front-desk/alerts');
  await recorded(await api('/demo/staff/front-desk/seen', { config: c, token: reception.token, method: 'POST' }), '/api/demo/staff/front-desk/seen', 'POST');
  await recorded(await api('/demo/staff/production/seen', { config: c, token: manager.token, method: 'POST' }), P + '/seen', 'POST');

  const alteration = await insert('orders', { customer_id: client, reference: 'NY-ALT-BACK', category: 'Alterations', status: 'In production', workflow_stage: 'in_production', sent_to_production_at: now(), specifications: 'Shorten', created_at: now(), updated_at: now() });
  const back = (reason: string) => api('/demo/staff/production/NY-ALT-BACK/return', { config: c, token: manager.token, json: { reason } });
  await recorded(await back(''), P + '/{reference}/return', 'POST');
  await recorded(await back('Which sleeve?'), P + '/{reference}/return', 'POST');
  await recorded(await api('/demo/staff/front-desk/alerts', { config: c, token: reception.token }), '/api/demo/staff/front-desk/alerts');
  expect(alteration).toBeGreaterThan(0);

  const rtw = await insert('orders', { customer_id: client, reference: 'NY-RTW-ALTER', category: 'Ready-to-Wear', status: 'Order created', workflow_stage: 'received', payment_status: 'Paid', fulfilment_method: 'Collection', created_at: now(), updated_at: now() });
  await insert('order_items', { order_id: rtw, garment_name: 'Linen shirt · Size M', status: 'Order created', created_at: now(), updated_at: now() });
  const alter = (token: string, specifications: string) => api('/demo/staff/orders/NY-RTW-ALTER/needs-alteration', { config: c, token, json: { specifications } });
  const records = await staffToken(c, 'records');
  await recorded(await alter(records.token, 'Shorten sleeves'), '/api/demo/staff/orders/{reference}/needs-alteration', 'POST');
  await recorded(await alter(reception.token, ''), '/api/demo/staff/orders/{reference}/needs-alteration', 'POST');
  await recorded(await alter(reception.token, 'Shorten sleeves 2cm'), '/api/demo/staff/orders/{reference}/needs-alteration', 'POST');
  await recorded(await alter(reception.token, 'Again'), '/api/demo/staff/orders/{reference}/needs-alteration', 'POST');
  // Several responses are byte-for-byte the recorded Laravel shapes, not only compatible with them.
  expect(matched.size).toBeGreaterThanOrEqual(8);
});
