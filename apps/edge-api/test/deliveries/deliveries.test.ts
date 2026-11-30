import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/env';
import { phpFormat } from '../../src/modules/orders/workflow';
import { api, config, customer, events, insert, json, now, orderRow, staffToken } from '../orders/helpers';

// DeliveryTest and ReceptionPackagingTest (couriers and dispatch).
afterEach(() => vi.restoreAllMocks());
const courier = (c: Env, email = 'courier@example.test') => staffToken(c, 'courier', { email, name: 'Kofi Courier' });
async function make(stage = 'out_for_delivery', method = 'Delivery', extra: Record<string, unknown> = {}) {
  const client = await customer({ name: 'Ama Owusu', phone: '+233200000001' });
  const reference = 'NY-RTW-' + crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
  const id = await insert('orders', { reference, customer_id: client, category: 'Ready-to-Wear', source: 'studio', status: 'Out for delivery', workflow_stage: stage, workflow_version: 1,
    payment_status: 'Paid', fulfilment_method: method, fulfilment_status: 'To be arranged', delivery_address: '12 Ring Road, Osu', delivery_phone: '+233200000002', created_at: now(), updated_at: now(), ...extra });
  await insert('order_items', { order_id: id, garment_name: 'Ember Pocket · Size M', status: 'Packaged', sort_order: 0, completed_at: now(), created_at: now(), updated_at: now() });
  return { id, reference };
}
type Delivery = Record<string, unknown> & { reference: string; can_deliver: boolean; ready: boolean; claimable: boolean };
type Board = { board: boolean; deliveries: Delivery[]; start_points: unknown[] };
const board = async (c: Env, token: string) => json<Board>(await api('/demo/staff/deliveries', { config: c, token }));
const osrm = (...answers: (Response | (() => Response))[]) => {
  const queue = [...answers];
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    if (!String(input instanceof Request ? input.url : input).startsWith('https://router.project-osrm.org/')) throw new Error('unexpected fetch');
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    return typeof next === 'function' ? next() : next.clone();
  });
};

describe('Deliveries', () => {
  it('lets the order desk assign a courier, who sees only their deliveries and confirms them', async () => {
    const c = config(), mine = await make(), theirs = await make(), kofi = await courier(c), other = await courier(c, 'other@example.test');
    const { token } = await staffToken(c, 'operations');
    expect((await json<{ couriers: unknown[] }>(await api('/demo/staff/couriers', { config: c, token }))).couriers).toHaveLength(2);
    const assigned = await api(`/demo/staff/orders/${mine.reference}/courier`, { config: c, token, method: 'PATCH', json: { courier_id: kofi.id } });
    expect((await json<{ order: { assigned_courier: unknown } }>(assigned)).order.assigned_courier).toEqual({ id: kofi.id, name: 'Kofi Courier' });
    expect((await api(`/demo/staff/orders/${theirs.reference}/courier`, { config: c, token, method: 'PATCH', json: { courier_id: other.id } })).status).toBe(200);
    const desk = await board(c, token);
    expect([desk.board, desk.deliveries.length, desk.deliveries[0].can_deliver]).toEqual([true, 2, false]);
    expect((await events(mine.id)).at(-1)).toMatchObject({ title: 'Courier assigned', client_visible: 0 });

    const own = await board(c, kofi.token);
    expect([own.board, own.deliveries.map(d => d.reference), own.deliveries[0].address, own.deliveries[0].can_deliver]).toEqual([false, [mine.reference], '12 Ring Road, Osu', true]);
    expect(own.deliveries[0]).not.toHaveProperty('payment_status');
    const deliver = (reference: string, note: string) => api(`/demo/staff/deliveries/${reference}/delivered`, { config: c, token: kofi.token, json: { request_id: crypto.randomUUID(), note } });
    expect((await deliver(theirs.reference, 'Handed over')).status).toBe(404);
    expect((await deliver(mine.reference, '')).status).toBe(422);
    const done = await deliver(mine.reference, 'Handed to Ama at the gate');
    expect((await json<{ delivery: Delivery }>(done)).delivery.stage).toBe('delivered');
    expect((await orderRow(mine.reference))!.completed_at).not.toBeNull();
    expect((await events(mine.id)).find(e => e.stage_key === 'delivered')).toMatchObject({ explanation: 'Handed to Ama at the gate (delivered by Kofi Courier)' });
    // Couriers have no NY Office, NY Studio or NY Production access.
    for (const path of ['/demo/staff/orders', '/demo/staff/customers', '/demo/staff/production']) expect((await api(path, { config: c, token: kofi.token })).status).toBe(403);
  });

  it('gives couriers only delivery orders and refuses to deliver an order not yet sent out', async () => {
    const c = config(), kofi = await courier(c), collection = await make('ready_collection', 'Collection'), packed = await make('packaged');
    const reception = await staffToken(c, 'receptionist');
    const give = (token: string, reference: string, id: unknown) => api(`/demo/staff/orders/${reference}/courier`, { config: c, token, method: 'PATCH', json: { courier_id: id } });
    expect(await json(await give(reception.token, packed.reference, kofi.id))).toEqual({ message: 'The operations manager arranges delivery for this order.' });
    const { token } = await staffToken(c, 'manager');
    expect(await json(await give(token, collection.reference, kofi.id))).toEqual({ message: 'Only delivery orders can be given to a courier. Set the handover to delivery first.' });
    expect(await json(await give(token, packed.reference, 999))).toEqual({ message: 'Choose an active delivery courier.' });
    expect((await give(token, packed.reference, kofi.id)).status).toBe(200);
    expect((await board(c, kofi.token)).deliveries[0].can_deliver).toBe(false);
    const early = await api(`/demo/staff/deliveries/${packed.reference}/delivered`, { config: c, token: kofi.token, json: { request_id: crypto.randomUUID(), note: 'Handed over' } });
    expect(await json(early)).toEqual({ message: 'This order hasn’t been sent out for delivery yet.' });
  });

  it('lets only operations and RTW store reception send orders for delivery', async () => {
    const c = config(), kofi = await courier(c);
    const rtw = await make('packaged', 'Delivery', { status: 'Packaged' }), custom = await make('packaged', 'Delivery', { category: 'Custom', status: 'Packaged' });
    const reception = await staffToken(c, 'receptionist', { staff_location: 'rtw_store' });
    const give = (token: string, reference: string) => api(`/demo/staff/orders/${reference}/courier`, { config: c, token, method: 'PATCH', json: { courier_id: kofi.id } });
    expect((await give(reception.token, rtw.reference)).status).toBe(200);
    expect((await give(reception.token, custom.reference)).status).toBe(403);
    const operations = await staffToken(c, 'operations');
    expect((await give(operations.token, custom.reference)).status).toBe(200);
  });

  it('lets a courier pick up a packaged delivery order no one has taken', async () => {
    const c = config(), order = await make('packaged', 'Delivery', { status: 'Packaged' }), kofi = await courier(c);
    expect((await board(c, kofi.token)).deliveries[0].claimable).toBe(true);
    expect((await api(`/demo/staff/deliveries/${order.reference}/claim`, { config: c, token: kofi.token, method: 'POST' })).status).toBe(200);
    expect((await orderRow(order.reference))!.assigned_courier_id).toBe(kofi.id);
    expect((await api(`/demo/staff/deliveries/${order.reference}/claim`, { config: c, token: kofi.token, method: 'POST' })).status).toBe(200);
    const other = await courier(c, 'other@example.test');
    const taken = await api(`/demo/staff/deliveries/${order.reference}/claim`, { config: c, token: other.token, method: 'POST' });
    expect([taken.status, await json(taken)]).toEqual([409, { message: 'Another courier has already taken this order.' }]);
    expect((await board(c, other.token)).deliveries).toHaveLength(0);
    expect((await events(order.id)).filter(e => e.title === 'Courier on the way')).toHaveLength(1);
  });

  it('sets areas and shops, and an area fixes the promised delivery dates', async () => {
    const c = config(), order = await make('packaged', 'Delivery', { created_at: '2026-11-20T09:30:00.000000Z' });
    const { token } = await staffToken(c, 'operations');
    const zone = (body: Record<string, unknown>) => api('/demo/staff/delivery-settings/zones', { config: c, token, json: body });
    const created = await zone({ name: 'Inside Accra', min_days: 2, max_days: 3 });
    expect(created.status).toBe(201);
    const saved = (await json<{ zone: { id: number; label: string; active: boolean } }>(created)).zone;
    expect([saved.label, saved.active]).toEqual(['2–3 days', true]);
    expect(await json(await zone({ name: 'Inside Accra', min_days: 1, max_days: 1 }))).toEqual({ message: 'The name has already been taken.', errors: { name: ['The name has already been taken.'] } });
    expect(await json(await zone({ name: 'Kumasi', min_days: 5, max_days: 3 }))).toEqual({ message: 'The max days field must be greater than or equal to 5.', errors: { max_days: ['The max days field must be greater than or equal to 5.'] } });
    expect((await api('/demo/staff/delivery-settings/start-points', { config: c, token, json: { name: 'Osu shop', latitude: 5.556, longitude: -0.182 } })).status).toBe(201);
    const listed = await json<{ zones: unknown[]; start_points: unknown[] }>(await api('/demo/staff/delivery-settings', { config: c, token }));
    expect([listed.zones.length, listed.start_points.length]).toEqual([1, 1]);
    const renamed = await api(`/demo/staff/delivery-settings/zones/${saved.id}`, { config: c, token, method: 'PATCH', json: { name: 'Inside Accra', min_days: 1, max_days: 1, active: false } });
    expect((await json<{ zone: { label: string; active: boolean } }>(renamed)).zone).toMatchObject({ label: '1 day', active: false });
    await api(`/demo/staff/delivery-settings/zones/${saved.id}`, { config: c, token, method: 'PATCH', json: { name: 'Inside Accra', min_days: 2, max_days: 3, active: true } });
    expect(await json(await api('/demo/staff/delivery-settings/zones/999', { config: c, token, method: 'PATCH', json: {} }))).toEqual({ message: 'No query results for model [App\\Models\\DeliveryZone] 999.' });

    const promise = await api(`/demo/staff/orders/${order.reference}/delivery-zone`, { config: c, token, method: 'PATCH', json: { zone_id: saved.id } });
    expect(await json(promise)).toEqual({ delivery_promise: { zone_id: saved.id, area: 'Inside Accra', from: '2026-11-22', by: '2026-11-23' } });
    expect((await json<{ order: { delivery_promise: { area: string } } }>(await api(`/demo/staff/orders/${order.reference}`, { config: c, token }))).order.delivery_promise.area).toBe('Inside Accra');
    expect((await events(order.id)).at(-1)!.explanation).toMatch(/^Inside Accra: delivery by 23 Nov 2026 \(/);

    const reception = await staffToken(c, 'receptionist');
    expect((await api('/demo/staff/delivery-settings', { config: c, token: reception.token })).status).toBe(403);
    expect((await api('/demo/staff/delivery-settings/zones', { config: c, token: reception.token, json: { name: 'Tema', min_days: 1, max_days: 2 } })).status).toBe(403);
  });

  it('plans a road route through chosen stops, then starts it', async () => {
    const c = config(), kofi = await courier(c);
    const near = await make('packaged', 'Delivery', { assigned_courier_id: kofi.id, delivery_latitude: 5.56, delivery_longitude: -0.18 });
    const far = await make('packaged', 'Delivery', { assigned_courier_id: kofi.id, delivery_latitude: 5.65, delivery_longitude: -0.10 });
    const unpinned = await make('packaged', 'Delivery', { assigned_courier_id: kofi.id });
    const elses = await make('packaged');
    const fetcher = osrm(Response.json({ code: 'Ok', waypoints: [{ waypoint_index: 0 }, { waypoint_index: 2 }, { waypoint_index: 1 }],
      trips: [{ distance: 15400.4, duration: 1800.2, legs: [{ distance: 9000, duration: 1000 }, { distance: 6400, duration: 800 }], geometry: { coordinates: [[-0.19, 5.55], [-0.10, 5.65], [-0.18, 5.56]] } }] }),
    new Response('down', { status: 503 }));
    expect((await board(c, kofi.token)).deliveries[0].ready).toBe(true);
    const start = { latitude: 5.55, longitude: -0.19 };
    const route = (body: Record<string, unknown>) => api('/demo/staff/deliveries/route', { config: c, token: kofi.token, json: { start, ...body } });
    const planned = (await json<{ route: Record<string, unknown> & { path: unknown[] } }>(await route({ references: [near.reference, far.reference, unpinned.reference] }))).route;
    expect([planned.order, planned.unmapped, planned.distance_m, planned.duration_s, planned.path[0], planned.estimated]).toEqual([[far.reference, near.reference], [unpinned.reference], 15400, 1800, [5.55, -0.19], false]);
    expect(String(fetcher.mock.calls[0][0])).toBe('https://router.project-osrm.org/trip/v1/driving/-0.19,5.55;-0.18,5.56;-0.1,5.65?source=first&roundtrip=false&destination=any&geometries=geojson&overview=full');
    expect((await route({ references: [elses.reference] })).status).toBe(404);
    const estimated = (await json<{ route: Record<string, unknown> }>(await route({ references: [near.reference, far.reference] }))).route;
    expect([estimated.order, estimated.estimated, estimated.distance_m]).toEqual([[near.reference, far.reference], true, null]);
    expect((await route({ references: [near.reference, near.reference] })).status).toBe(422);

    const started = await api('/demo/staff/deliveries/start', { config: c, token: kofi.token, json: { references: [near.reference, far.reference] } });
    expect(await json(started)).toEqual({ started: [near.reference, far.reference] });
    expect((await orderRow(near.reference))!.workflow_stage).toBe('out_for_delivery');
    expect(await json(await api('/demo/staff/deliveries/start', { config: c, token: kofi.token, json: { references: [near.reference] } }))).toEqual({ started: [] });
  });

  it('adds a pick-up at a shop part-way and can finish back at a shop', async () => {
    osrm(new Response('down', { status: 503 }));
    const c = config(), kofi = await courier(c);
    const onBoard = await make('out_for_delivery', 'Delivery', { assigned_courier_id: kofi.id, delivery_latitude: 5.60, delivery_longitude: -0.18 });
    const waiting = await make('packaged', 'Delivery', { assigned_courier_id: kofi.id, delivery_latitude: 5.57, delivery_longitude: -0.17 });
    const shop = await insert('delivery_start_points', { name: 'Osu studio', latitude: 5.556, longitude: -0.182, active: 1, sort_order: 1, created_at: now(), updated_at: now() });
    const route = (start: Record<string, number>, body: Record<string, unknown>) => api('/demo/staff/deliveries/route', { config: c, token: kofi.token, json: { start, ...body } });
    const both = [onBoard.reference, waiting.reference];
    const first = (await json<{ route: { order: string[]; pickup: { name: string }; finish: { name: string } } }>(await route({ latitude: 5.61, longitude: -0.18 },
      { references: both, pickup_point_id: shop, pickup_references: [waiting.reference], finish_point_id: shop }))).route;
    expect([first.order, first.pickup.name, first.finish.name]).toEqual([[onBoard.reference, 'pickup', waiting.reference], 'Osu studio', 'Osu studio']);
    const collect = (await json<{ route: { order: string[] } }>(await route({ latitude: 5.556, longitude: -0.183 }, { references: both, pickup_point_id: shop, pickup_references: [waiting.reference] }))).route;
    expect(collect.order[0]).toBe('pickup');
    const outside = await route({ latitude: 5.61, longitude: -0.18 }, { references: [onBoard.reference], pickup_point_id: shop, pickup_references: [waiting.reference] });
    expect(await json(outside)).toEqual({ message: 'Orders to pick up must be part of the route.' });
    expect(await json(await route({ latitude: 5.61, longitude: -0.18 }, { references: both, pickup_point_id: 999 }))).toEqual({ message: 'No query results for model [App\\Models\\DeliveryStartPoint] 999.' });
  });

  it('tells the customer it is coming today and lets a courier move a delivery to another day', async () => {
    const c = config(), kofi = await courier(c), order = await make('packaged', 'Delivery', { status: 'Packaged' });
    await env.DB.prepare('UPDATE orders SET assigned_courier_id=? WHERE id=?').bind(kofi.id, order.id).run();
    expect((await api('/demo/staff/deliveries/start', { config: c, token: kofi.token, json: { references: [order.reference] } })).status).toBe(200);
    expect((await events(order.id)).find(e => e.stage_key === 'out_for_delivery')).toMatchObject({ client_visible: 1, explanation: 'Your delivery is coming today. Kofi will bring it to the agreed address.' });
    const postpone = (body: Record<string, unknown>) => api(`/demo/staff/deliveries/${order.reference}/postpone`, { config: c, token: kofi.token, json: body });
    expect((await postpone({ reason: 'x' })).status).toBe(422);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    expect(await json(await postpone({ reason: 'Customer travelling', new_date: yesterday }))).toEqual({ message: 'The new date field must be a date after today.', errors: { new_date: ['The new date field must be a date after today.'] } });
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(await json(await postpone({ reason: 'Customer travelling', new_date: later }))).toEqual({ postponed: order.reference });
    const row = await orderRow(order.reference);
    expect([row!.workflow_stage, String(row!.delivery_due_by).slice(0, 10)]).toEqual(['packaged', later]);
    const moved = (await events(order.id)).find(e => e.title === 'Delivery moved')!;
    expect(moved).toMatchObject({ client_visible: 1, action_type: 'notify', explanation: `Your delivery has been moved to ${phpFormat(later, 'l j F')}. We’ll let you know when it’s on the way.` });
    // The customer notice was handled (no email or SMS channel is set up in this test).
    expect((await env.DB.prepare('SELECT external_status FROM order_events WHERE id=?').bind(moved.id).first<{ external_status: string }>())!.external_status).not.toBe('pending');
    expect((await board(c, kofi.token)).deliveries[0].ready).toBe(true);
    expect((await postpone({ reason: 'Again' })).status).toBe(422);
  });

  it('needs a courier or order-desk sign-in', async () => {
    const c = config(), order = await make();
    expect((await api('/demo/staff/deliveries', { config: c })).status).toBe(401);
    const records = await staffToken(c, 'records');
    expect((await api('/demo/staff/deliveries', { config: c, token: records.token })).status).toBe(403);
    const kofi = await courier(c);
    expect((await api('/demo/staff/couriers', { config: c, token: kofi.token })).status).toBe(403);
    expect((await api(`/demo/staff/orders/${order.reference}/delivery-zone`, { config: c, token: kofi.token, method: 'PATCH', json: { zone_id: null } })).status).toBe(403);
    const wrong = await api('/demo/staff/deliveries/route', { config: c, token: kofi.token });
    expect([wrong.status, wrong.headers.get('Allow')]).toEqual([405, 'POST']);
  });
});
