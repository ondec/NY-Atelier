// Deliveries (DeliveryController, DeliverySettingsController). The order desk assigns delivery orders to couriers and
// sets delivery areas and shops; a courier sees only their own deliveries (who, where, what), plans a route, starts
// it, and confirms each one delivered or moves it to another day. Couriers never see prices, payments or measurements.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpIntval, phpTruthy, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import { sendNotice } from '../orders/notice';
import { CHANGED, name, saveOrder } from '../orders/production';
import { findOrder, isUnique, loadOrders, ORDER_NOT_FOUND, record } from '../orders/service';
import { canDispatch, date, dateOnly, phpFormat, serialize, stageConfig, store, type Loaded, type OrderRow, type Viewer } from '../orders/workflow';
import { plan, planWithPickup, type Point, type Stop } from './planner';

const notFound = (model: string, id?: unknown) => new ApiError(404, `No query results for model [App\\Models\\${model}]${id === undefined ? '' : ' ' + id}.`);

// ---------------------------------------------------------------- the order desk

/** GET /couriers: active courier accounts the order desk can assign. */
export async function couriers(env: Env) {
  return { couriers: (await env.DB.prepare("SELECT id,name FROM users WHERE staff_role='courier' AND staff_active=1 ORDER BY name").all<{ id: number; name: string }>()).results };
}

/** PATCH /orders/{reference}/courier */
export async function assign(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  await validateOrThrow([['courier_id', ['present', 'nullable', 'integer']]], { data: input });
  const { order } = await findOrder(env, reference, false);
  if (order.fulfilment_method !== 'Delivery') throw new ApiError(422, 'Only delivery orders can be given to a courier. Set the handover to delivery first.');
  if (order.completed_at !== null) throw new ApiError(422, 'This order is already closed.');
  if (!canDispatch(viewer, order)) throw new ApiError(403, 'The operations manager arranges delivery for this order.');
  const wanted = phpTruthy(input.courier_id) ? phpIntval(input.courier_id) : null;
  const courier = wanted === null ? null : await env.DB.prepare("SELECT id,name FROM users WHERE id=? AND staff_role='courier' AND staff_active=1").bind(wanted).first<{ id: number; name: string }>();
  if (wanted !== null && !courier) throw new ApiError(422, 'Choose an active delivery courier.');
  const ids = await saveOrder(env, order, {
    assigned_courier_id: courier?.id ?? null, courier_assigned_at: courier ? isoUtc() : null, courier_name: courier?.name ?? order.courier_name ?? null,
    workflow_version: Number(order.workflow_version) + 1,
  }, [{ title: courier ? 'Courier assigned' : 'Courier removed', action_type: 'note',
    explanation: (courier ? `${courier.name} will deliver this order.` : 'No courier assigned.') + ` (${await name(env, viewer)})` }], { where: 'completed_at IS NULL' });
  if (!ids) throw new ApiError(409, CHANGED);
  return { order: serialize(env, await findOrder(env, reference), true, viewer.can('orders.manage'), viewer) };
}

type Zone = { id: number; name: string; min_days: number; max_days: number; active: number; sort_order: number };
type StartPoint = { id: number; name: string; address: string | null; latitude: number; longitude: number; active: number };
const zonePayload = (zone: Zone) => ({
  id: zone.id, name: zone.name, min_days: zone.min_days, max_days: zone.max_days, active: zone.active === 1,
  label: (zone.min_days === zone.max_days ? String(zone.max_days) : `${zone.min_days}–${zone.max_days}`) + ' ' + (zone.max_days === 1 ? 'day' : 'days'),
});
const pointPayload = (point: StartPoint) => ({ id: point.id, name: point.name, address: point.address, latitude: point.latitude, longitude: point.longitude, active: point.active === 1 });

/** GET /delivery-settings */
export async function settings(env: Env) {
  const [zones, points] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM delivery_zones ORDER BY sort_order, name'),
    env.DB.prepare('SELECT * FROM delivery_start_points ORDER BY sort_order, name'),
  ]);
  return { zones: (zones.results as Zone[]).map(zonePayload), start_points: (points.results as StartPoint[]).map(pointPayload) };
}
/** Laravel's implicit route binding for {zone} and {point}: an unknown id is a 404 before anything else. */
export async function findZone(env: Env, id: string) {
  const zone = await env.DB.prepare('SELECT * FROM delivery_zones WHERE id=?').bind(Number(id)).first<Zone>();
  if (!zone) throw notFound('DeliveryZone', id);
  return zone;
}
export async function findPoint(env: Env, id: string) {
  const point = await env.DB.prepare('SELECT * FROM delivery_start_points WHERE id=?').bind(Number(id)).first<StartPoint>();
  if (!point) throw notFound('DeliveryStartPoint', id);
  return point;
}
const TAKEN = 'The name has already been taken.';
const active = (input: InputBag, current: number | undefined) => Object.hasOwn(input, 'active') && input.active !== null ? (phpTruthy(input.active) ? 1 : 0) : current ?? 1;

/** POST /delivery-settings/zones and PATCH /delivery-settings/zones/{zone} */
export async function saveZone(env: Env, input: InputBag, zone: Zone | null) {
  const rules: RuleSet = [
    ['name', ['required', 'string', 'max:80', { name: 'unique', message: TAKEN,
      check: async (value: unknown) => !await env.DB.prepare('SELECT 1 FROM delivery_zones WHERE name=? AND id IS NOT ?').bind(String(value), zone?.id ?? null).first() }]],
    ['min_days', ['required', 'integer', 'min:0', 'max:60']],
    ['max_days', ['required', 'integer', 'min:0', 'max:60', 'gte:min_days']],
    ['active', ['sometimes', 'boolean']],
  ];
  await validateOrThrow(rules, { data: input });
  const now = isoUtc(), values = [String(input.name).trim(), phpIntval(input.min_days), phpIntval(input.max_days), active(input, zone?.active)];
  try {
    const saved = zone
      ? await env.DB.prepare('UPDATE delivery_zones SET name=?, min_days=?, max_days=?, active=?, updated_at=? WHERE id=? RETURNING *').bind(...values, now, zone.id).first<Zone>()
      : await env.DB.prepare('INSERT INTO delivery_zones (name,min_days,max_days,active,sort_order,created_at,updated_at) SELECT ?,?,?,?,COALESCE(MAX(sort_order),0)+1,?,? FROM delivery_zones RETURNING *').bind(...values, now, now).first<Zone>();
    return { body: { zone: zonePayload(saved!) }, status: zone ? 200 as const : 201 as const };
  } catch (error) {
    if (isUnique(error, 'delivery_zones.name')) throw new ValidationError({ name: [TAKEN] });
    throw error;
  }
}
/** POST /delivery-settings/start-points and PATCH /delivery-settings/start-points/{point} */
export async function saveStartPoint(env: Env, input: InputBag, point: StartPoint | null) {
  const rules: RuleSet = [
    ['name', ['required', 'string', 'max:80']], ['address', ['nullable', 'string', 'max:255']],
    ['latitude', ['required', 'numeric', 'between:-90,90']], ['longitude', ['required', 'numeric', 'between:-180,180']], ['active', ['sometimes', 'boolean']],
  ];
  await validateOrThrow(rules, { data: input });
  const address = typeof input.address === 'string' && input.address.trim() !== '' ? input.address.trim() : null;
  const round6 = (value: unknown) => Math.round(Number(value) * 1e6) / 1e6;
  const now = isoUtc(), values = [String(input.name).trim(), address, round6(input.latitude), round6(input.longitude), active(input, point?.active)];
  const saved = point
    ? await env.DB.prepare('UPDATE delivery_start_points SET name=?, address=?, latitude=?, longitude=?, active=?, updated_at=? WHERE id=? RETURNING *').bind(...values, now, point.id).first<StartPoint>()
    : await env.DB.prepare('INSERT INTO delivery_start_points (name,address,latitude,longitude,active,sort_order,created_at,updated_at) SELECT ?,?,?,?,?,COALESCE(MAX(sort_order),0)+1,?,? FROM delivery_start_points RETURNING *').bind(...values, now, now).first<StartPoint>();
  return { body: { start_point: pointPayload(saved!) }, status: point ? 200 as const : 201 as const };
}

/** PATCH /orders/{reference}/delivery-zone: the area fixes the promised dates, counted from the day the order was placed. */
export async function setOrderZone(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  await validateOrThrow([['zone_id', ['present', 'nullable', 'integer', { name: 'exists', message: 'The selected :attribute is invalid.',
    check: async (value: unknown) => !!await env.DB.prepare('SELECT 1 FROM delivery_zones WHERE id=? AND active=1').bind(phpIntval(value)).first() }]]], { data: input });
  const { order } = await findOrder(env, reference, false);
  if (order.fulfilment_method !== 'Delivery') throw new ApiError(422, 'Only delivery orders have a delivery area.');
  if (order.completed_at !== null) throw new ApiError(422, 'This order is already closed.');
  const zone = phpTruthy(input.zone_id) ? await env.DB.prepare('SELECT * FROM delivery_zones WHERE id=?').bind(phpIntval(input.zone_id)).first<Zone>() : null;
  const placed = Date.parse(String(order.created_at).slice(0, 10) + 'T00:00:00Z');
  const day = (days: number) => new Date(placed + days * 86_400_000).toISOString().slice(0, 10);
  const from = zone ? day(zone.min_days) : null, by = zone ? day(zone.max_days) : null;
  const ids = await saveOrder(env, order, {
    delivery_zone_id: zone?.id ?? null, delivery_due_from: from && from + ' 00:00:00', delivery_due_by: by && by + ' 00:00:00', workflow_version: Number(order.workflow_version) + 1,
  }, [{ title: 'Delivery area set', action_type: 'note', explanation: (zone ? `${zone.name}: delivery by ${phpFormat(by!, 'j M Y')}` : 'Delivery area removed') + ` (${await name(env, viewer)})` }]);
  if (!ids) throw new ApiError(409, CHANGED);
  return { delivery_promise: zone ? { zone_id: zone.id, area: zone.name, from, by } : null };
}

// ---------------------------------------------------------------- the courier

function delivery(env: Env, loaded: Loaded, viewerId: number) {
  const o = loaded.order;
  return {
    reference: o.reference, category: o.category, stage: o.workflow_stage, status: o.status,
    can_deliver: o.workflow_stage === 'out_for_delivery' && o.assigned_courier_id === viewerId,
    ready: o.workflow_stage === 'packaged',
    claimable: o.assigned_courier_id === null && o.workflow_stage === 'packaged',
    zone: o._zone_name ?? null, due_from: dateOnly(o.delivery_due_from), due_by: dateOnly(o.delivery_due_by),
    courier: o._courier_id !== null ? { id: o._courier_id, name: o._courier_name } : null,
    delivered_at: date(o.completed_at),
    customer: { name: o._customer_name, phone: o._customer_phone },
    recipient_name: o.delivery_recipient_name, phone: o.delivery_phone, address: o.delivery_address, area: o.delivery_area, gps_code: o.delivery_gps_code,
    directions: o.delivery_directions, latitude: o.delivery_latitude, longitude: o.delivery_longitude, instructions: o.handover_instructions,
    pickup_from: store(env, o),
    garments: loaded.items.map(item => item.garment_name),
  };
}
const one = async (env: Env, id: number) => (await loadOrders(env, 'SELECT ?', [id], 'o.id', false))[0]!;

/** GET /deliveries: open deliveries plus those delivered in the last week; the order desk sees every one. */
export async function index(env: Env, viewer: Viewer) {
  const board = viewer.can('orders.manage');
  const recent = isoUtc(Date.now() - 7 * 86_400_000);
  const scope = board ? "fulfilment_method='Delivery'"
    // Packaged delivery orders no courier has taken yet: any courier may pick them up.
    : "(assigned_courier_id=? OR (assigned_courier_id IS NULL AND fulfilment_method='Delivery' AND workflow_stage='packaged' AND completed_at IS NULL))";
  const orders = await loadOrders(env, `SELECT id FROM orders WHERE ${scope} AND (completed_at IS NULL OR julianday(completed_at) >= julianday(?))`, board ? [recent] : [viewer.id, recent],
    'o.completed_at IS NOT NULL, o.delivery_due_by IS NULL, o.delivery_due_by, o.courier_assigned_at, o.id', false);
  const points = await env.DB.prepare('SELECT * FROM delivery_start_points WHERE active=1 ORDER BY sort_order, name').all<StartPoint>();
  return { board, start_points: points.results.map(pointPayload), deliveries: orders.map(order => delivery(env, order, viewer.id)) };
}

/** POST /deliveries/{reference}/delivered */
export async function delivered(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  await validateOrThrow([['request_id', ['required', 'uuid']], ['note', ['required', 'string', 'min:3', 'max:1000']]], { data: input });
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference=? AND assigned_courier_id=?').bind(reference, viewer.id).first<OrderRow>();
  if (!order) throw new ApiError(404, ORDER_NOT_FOUND);
  if (order.workflow_stage !== 'out_for_delivery' && order.workflow_stage !== 'delivered') throw new ApiError(422, 'This order hasn’t been sent out for delivery yet.');
  const { event } = await record(env, viewer, reference, { request_id: input.request_id, version: order.workflow_version, action: 'advance', stage: 'delivered',
    note: String(input.note).trim() + ' (delivered by ' + await name(env, viewer) + ')' }, { productionDesk: false });
  await sendNotice(env, event.id);
  return { delivery: delivery(env, await one(env, order.id), viewer.id) };
}

/** POST /deliveries/{reference}/claim: a courier takes a packaged delivery order no one has yet. */
export async function claim(env: Env, viewer: Viewer, reference: string) {
  const { order } = await findOrder(env, reference, false);
  if (order.fulfilment_method !== 'Delivery' || order.workflow_stage !== 'packaged' || order.completed_at !== null) throw new ApiError(422, 'This order isn’t waiting for a courier.');
  const taken = () => new ApiError(409, 'Another courier has already taken this order.');
  if (order.assigned_courier_id !== null && order.assigned_courier_id !== viewer.id) throw taken();
  if (order.assigned_courier_id === null) {
    const courier = await name(env, viewer);
    const ids = await saveOrder(env, order, { assigned_courier_id: viewer.id, courier_assigned_at: isoUtc(), courier_name: courier, workflow_version: Number(order.workflow_version) + 1 },
      [{ title: 'Courier on the way', action_type: 'note', explanation: `${courier} is collecting this order for delivery.` }], { where: 'assigned_courier_id IS NULL' });
    if (!ids) {
      const now = await env.DB.prepare('SELECT assigned_courier_id FROM orders WHERE id=?').bind(order.id).first<{ assigned_courier_id: number | null }>();
      if (now?.assigned_courier_id !== viewer.id) throw taken();
    }
  }
  return { delivery: delivery(env, await one(env, order.id), viewer.id) };
}

const REFERENCES: RuleSet = [['references', ['required', 'array', 'min:1', 'max:60']], ['references.*', ['required', 'string', 'distinct', 'max:40']]];
/** The courier's own open orders, in the order the courier listed them; any other reference is a 404. */
async function courierOrders(env: Env, viewer: Viewer, references: string[]): Promise<OrderRow[]> {
  const rows = (await env.DB.prepare(`SELECT * FROM orders WHERE reference IN (${references.map(() => '?').join(',')}) AND assigned_courier_id=? AND completed_at IS NULL`)
    .bind(...references, viewer.id).all<OrderRow>()).results;
  if (rows.length !== references.length) throw new ApiError(404, 'One of these deliveries isn’t yours or is already closed. Reload and try again.');
  return rows.sort((a, b) => references.indexOf(a.reference) - references.indexOf(b.reference));
}
const list = (value: unknown) => value && typeof value === 'object' ? Object.values(value as Record<string, unknown>).map(String) : [];

/** POST /deliveries/route: a road route through the chosen stops; stops without a map pin are returned separately. */
export async function route(env: Env, viewer: Viewer, input: InputBag) {
  await validateOrThrow([
    ['start.latitude', ['required', 'numeric', 'between:-90,90']], ['start.longitude', ['required', 'numeric', 'between:-180,180']],
    ...REFERENCES,
    ['pickup_point_id', ['nullable', 'integer']], ['pickup_references', ['nullable', 'array', 'max:60']], ['pickup_references.*', ['string', 'distinct', 'max:40']],
    ['finish_point_id', ['nullable', 'integer']],
  ], { data: input });
  const references = list(input.references);
  const orders = await courierOrders(env, viewer, references);
  const mapped = orders.filter(o => o.delivery_latitude !== null && o.delivery_longitude !== null), unmapped = orders.filter(o => !mapped.includes(o));
  const shop = async (id: unknown) => {
    if (!phpTruthy(id)) return null;
    const point = await env.DB.prepare('SELECT * FROM delivery_start_points WHERE id=? AND active=1').bind(phpIntval(id)).first<StartPoint>();
    if (!point) throw notFound('DeliveryStartPoint', phpIntval(id));
    return point;
  };
  const pickup = await shop(input.pickup_point_id), finish = await shop(input.finish_point_id);
  const at = (point: StartPoint | null): Point | null => point ? { latitude: point.latitude, longitude: point.longitude } : null;
  const stop = (o: OrderRow): Stop => ({ key: o.reference, latitude: Number(o.delivery_latitude), longitude: Number(o.delivery_longitude) });
  const begin = input.start as Record<string, unknown>;
  const start: Point = { latitude: Number(begin.latitude), longitude: Number(begin.longitude) };
  const waiting = list(input.pickup_references);
  if (waiting.some(reference => !references.includes(reference))) throw new ApiError(422, 'Orders to pick up must be part of the route.');
  const result = pickup
    ? await planWithPickup(env, start, mapped.filter(o => !waiting.includes(o.reference)).map(stop), at(pickup)!, mapped.filter(o => waiting.includes(o.reference)).map(stop), at(finish))
    : await plan(env, start, mapped.map(stop), at(finish));
  return { route: { ...result, unmapped: unmapped.map(o => o.reference), pickup: pickup && pointPayload(pickup), finish: finish && pointPayload(finish) } };
}

/** POST /deliveries/start: every chosen packaged order goes Out for delivery, and each customer is told. */
export async function start(env: Env, viewer: Viewer, input: InputBag) {
  await validateOrThrow(REFERENCES, { data: input });
  const courier = await name(env, viewer), first = courier.includes(' ') ? courier.slice(0, courier.indexOf(' ')) : courier;
  const started: string[] = [];
  for (const order of await courierOrders(env, viewer, list(input.references))) {
    if (order.workflow_stage !== 'packaged') continue;
    const { event } = await record(env, viewer, order.reference, { request_id: crypto.randomUUID(), version: order.workflow_version, action: 'advance', stage: 'out_for_delivery',
      note: `Your delivery is coming today. ${first} will bring it to the agreed address.` }, { productionDesk: false });
    await sendNotice(env, event.id);
    started.push(order.reference);
  }
  return { started };
}

/** POST /deliveries/{reference}/postpone: back to Packaged for a later route, with a new day if one was agreed. */
export async function postpone(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  await validateOrThrow([['reason', ['required', 'string', 'min:3', 'max:500']], ['new_date', ['nullable', 'date_format:Y-m-d', 'after:today', 'before:+90 days']]], { data: input });
  const order = await env.DB.prepare('SELECT * FROM orders WHERE reference=? AND assigned_courier_id=? AND completed_at IS NULL').bind(reference, viewer.id).first<OrderRow>();
  if (!order) throw new ApiError(404, ORDER_NOT_FOUND);
  if (order.workflow_stage !== 'out_for_delivery') throw new ApiError(422, 'Only a delivery that is on the way can be moved to another day.');
  const day = typeof input.new_date === 'string' && input.new_date.trim() !== '' ? input.new_date : null;
  const ids = await saveOrder(env, order, {
    workflow_stage: 'packaged', status: stageConfig('packaged')?.label ?? 'Packaged',
    delivery_due_from: day ? day + ' 00:00:00' : order.delivery_due_from ?? null, delivery_due_by: day ? day + ' 00:00:00' : order.delivery_due_by ?? null,
    workflow_version: Number(order.workflow_version) + 1,
  }, [
    { title: 'Delivery not today', action_type: 'note', explanation: `${String(input.reason).trim()} (${await name(env, viewer)})` },
    { title: 'Delivery moved', action_type: 'notify', stage_key: 'packaged', client_visible: 1, notified: true,
      explanation: day ? `Your delivery has been moved to ${phpFormat(day, 'l j F')}. We’ll let you know when it’s on the way.` : 'Your delivery won’t come today. The team will arrange a new day with you.' },
  ], { where: "workflow_stage='out_for_delivery' AND completed_at IS NULL" });
  if (!ids) throw new ApiError(409, CHANGED);
  await sendNotice(env, ids[1]);
  return { postponed: reference };
}
