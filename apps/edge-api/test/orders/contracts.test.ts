import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import shapes from '../fixtures/orders-contract-shapes.json';
import { scrub } from '../public/helpers';
import { api, config, consultation, customer, fitting, order, orderRow, staffToken, workflow } from './helpers';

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
const KNOWN = vocabulary(shapes.map(shape => shape.body));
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
const SHOW = '/api/demo/staff/orders/{reference}', FLOW = '/api/demo/staff/orders/{reference}/workflow';

it('matches recorded order list, detail, workflow and creation shapes', async () => {
  const c = config(), owner = await staffToken(c, 'owner'), token = owner.token, flow = workflow(c, token);
  const { id } = await order();
  await recorded(await api('/demo/orders', { config: c }), '/api/demo/orders');
  await recorded(await api('/demo/orders', { config: { ...c, NY_DEMO_API_ENABLED: 'false' } }), '/api/demo/orders');
  await recorded(await api('/demo/staff/orders', { config: c, token }), '/api/demo/staff/orders');
  await recorded(await api('/demo/staff/orders/NY-TEST-1', { config: c, token }), SHOW);
  await recorded(await api('/demo/staff/orders/UNKNOWN', { config: c, token }), SHOW);
  await recorded(await flow.send({ action: 'note', note: 'Internal', client_visible: false }), FLOW, 'PATCH');
  await recorded(await flow.send({ action: 'cancel' }), FLOW, 'PATCH');
  await recorded(await flow.advance('collected'), FLOW, 'PATCH');
  await recorded(await flow.send({ action: 'notify' }), FLOW, 'PATCH');
  await flow.ready();
  const payload = await flow.payload({ action: 'advance', stage: 'packaged' });
  const url = '/demo/staff/orders/NY-TEST-1/workflow';
  await recorded(await api(url, { config: c, token, method: 'PATCH', json: payload }), FLOW, 'PATCH');
  await recorded(await api(url, { config: c, token, method: 'PATCH', json: { ...payload, note: 'Different' } }), FLOW, 'PATCH');
  await recorded(await api(url, { config: c, token, method: 'PATCH', json: { ...payload, request_id: crypto.randomUUID() } }), FLOW, 'PATCH');
  await recorded(await api('/demo/staff/orders/UNKNOWN/workflow', { config: c, token, method: 'PATCH', json: payload }), FLOW, 'PATCH');
  // Laravel recorded no detail view whose next step is Collected, so only the update itself is compared here.
  await recorded(await flow.advance('ready_collection'), FLOW, 'PATCH');
  await recorded(await api('/demo/orders', { config: c }), '/api/demo/orders');

  // A delivery order through to delivered, and a custom order waiting for production.
  await env.DB.prepare("UPDATE orders SET reference='NY-DONE' WHERE id=?").bind(id).run();
  const delivery = await order({ fulfilment_method: 'Delivery' }), d = workflow(c, token);
  await d.ready();
  await d.advance('packaged');
  await recorded(await d.advance('out_for_delivery'), FLOW, 'PATCH');
  await recorded(await d.send({ action: 'handover', fulfilment_method: 'Delivery', handover_instructions: 'Call on arrival', tracking_reference: 'T-1' }), FLOW, 'PATCH');
  await recorded(await d.advance('out_for_delivery'), FLOW, 'PATCH');
  await recorded(await d.advance('delivered', { note: 'Received' }), FLOW, 'PATCH');
  await env.DB.prepare("UPDATE orders SET reference='NY-DELIVERED' WHERE id=?").bind(delivery.id).run();
  await order({ category: 'Custom' });
  await recorded(await api('/demo/staff/orders/NY-TEST-1', { config: c, token }), SHOW);
  await recorded(await workflow(c, token).advance('measurements'), FLOW, 'PATCH');

  // Creating orders.
  // The demo customer the first order() made is the oldest, so consultations link to it.
  const client = (await orderRow('NY-DONE'))!.customer_id as number, booked = await consultation(), other = await customer();
  const base = { category: 'Custom', service_offering: 'bespoke', customer_id: client, items: [{ garment_name: 'Suit' }] };
  await recorded(await api('/demo/staff/orders', { config: c, token, json: { ...base, request_id: crypto.randomUUID(), consultation_id: booked } }), '/api/demo/staff/orders', 'POST');
  const linked = { ...base, request_id: crypto.randomUUID(), consultation_id: booked, consultation_held: true };
  await recorded(await api('/demo/staff/orders', { config: c, token, json: linked }), '/api/demo/staff/orders', 'POST');
  await recorded(await api('/demo/staff/orders', { config: c, token, json: linked }), '/api/demo/staff/orders', 'POST');
  await recorded(await api('/demo/staff/orders', { config: c, token, json: { ...linked, request_id: crypto.randomUUID() } }), '/api/demo/staff/orders', 'POST');
  await recorded(await api('/demo/staff/orders', { config: c, token, json: { category: 'Ready-to-Wear', customer_id: client, items: base.items, request_id: crypto.randomUUID() } }), '/api/demo/staff/orders', 'POST');
  const studio = '/api/demo/staff/studio/orders';
  await recorded(await api('/demo/staff/studio/orders', { config: c, json: {} }), studio, 'POST');
  const reception = await staffToken(c, 'receptionist');
  await recorded(await api('/demo/staff/studio/orders', { config: c, token: reception.token, json: { ...base, customer_id: other, request_id: crypto.randomUUID() } }), studio, 'POST');
  const fit = await fitting(other);
  const made = await api('/demo/staff/studio/orders', { config: c, token, json: { ...base, customer_id: other, measurement_id: fit, specifications: 'Navy', request_id: crypto.randomUUID() } });
  await recorded(made, studio, 'POST');
  const delivered = { ...base, customer_id: other, request_id: crypto.randomUUID(), fulfilment_method: 'Delivery', delivery: { address: '12 Oxford Street', latitude: 5.5, longitude: -0.2 } };
  await recorded(await api('/demo/staff/studio/orders', { config: c, token, json: { ...delivered, fulfilment_method: 'Collection' } }), studio, 'POST');
  await recorded(await api('/demo/staff/studio/orders', { config: c, token, json: { ...delivered, delivery: { address: '' } } }), studio, 'POST');
  await recorded(await api('/demo/staff/studio/orders', { config: c, token, json: { ...delivered, delivery: { address: 'x', latitude: 5 } } }), studio, 'POST');
  const deliveryOrder = await api('/demo/staff/studio/orders', { config: c, token, json: delivered });
  await recorded(deliveryOrder, studio, 'POST');
  await recorded(await api('/demo/staff/studio/orders', { config: c, token, json: delivered }), studio, 'POST');
  const ref = (await deliveryOrder.clone().json() as { reference: string }).reference;
  await recorded(await api('/demo/staff/orders/' + ref, { config: c, token }), SHOW);
  await recorded(await api('/demo/staff/orders/' + (await made.clone().json() as { reference: string }).reference, { config: c, token }), SHOW);
  await recorded(await api('/demo/staff/orders', { config: c, token: reception.token }), '/api/demo/staff/orders');
  await recorded(await api('/demo/staff/orders', { config: c, token, query: { customer: String(other) } }), '/api/demo/staff/orders');
  expect(await orderRow(ref)).toMatchObject({ delivery_address: '12 Oxford Street' });
  // Several responses are byte-for-byte the recorded Laravel shapes, not only compatible with them.
  expect(matched.size).toBeGreaterThanOrEqual(10);
});
