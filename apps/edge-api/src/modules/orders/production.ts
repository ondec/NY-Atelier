// The front desk's side of production (OrderProductionController, FrontDeskController) and the writes NY Production
// shares with it. D1 has no row locks, so each change is one batch guarded by the version the request read.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError, ValidationError } from '../../http/errors';
import { phpIntval, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import { queueStaffAlert, sendNotice } from './notice';
import { findOrder, loadOrders, validated } from './service';
import { canPrepare, date, missing, serialize, stage, stageConfig, steps, storeKey, type Loaded, type OrderRow, type Viewer } from './workflow';

export const CHANGED = 'This order has changed. Refresh it before updating.';
export type NewEvent = { title: string; stage_key?: string | null; action_type: string; explanation?: string | null; client_visible?: number; notified?: boolean };

/** OrderWorkflow::autoAdvance on a copy of the order: each key moves it on only if it is the next step. */
export function autoAdvance(order: OrderRow, keys: string[]): { order: OrderRow; events: NewEvent[] } {
  let current = { ...order };
  const events: NewEvent[] = [];
  for (const key of keys) {
    const list = steps(current), index = list.findIndex(step => step.key === stage(current)), next = index < 0 ? null : list[index + 1] ?? null;
    if (current.completed_at !== null || !next || next.key !== key) continue;
    current = { ...current, workflow_stage: key, status: next.label, workflow_version: Number(current.workflow_version) + 1 };
    events.push({ title: next.label, stage_key: key, action_type: 'advance', client_visible: 1, notified: next.notify });
  }
  return { order: current, events };
}

/**
 * Saves order changes, garment statuses and new history in one batch. The order row must still have the version (and
 * any extra condition) the request read; otherwise nothing is written and null is returned.
 */
export async function saveOrder(env: Env, order: OrderRow, changes: Record<string, unknown>, events: NewEvent[],
  options: { itemStatus?: string | null; where?: string; binds?: unknown[]; extra?: D1PreparedStatement[] | ((guard: string, binds: unknown[]) => D1PreparedStatement[]) } = {}): Promise<number[] | null> {
  const now = isoUtc(), nonce = crypto.randomUUID();
  const columns = Object.keys(changes);
  const guard = 'EXISTS (SELECT 1 FROM orders WHERE id=? AND update_nonce=?)', guardBinds = [order.id, nonce];
  const extra = typeof options.extra === 'function' ? options.extra(guard, guardBinds) : options.extra ?? [];
  const results = await env.DB.batch([
    env.DB.prepare(`UPDATE orders SET ${columns.map(c => `"${c}"=?, `).join('')}updated_at=?, update_nonce=? WHERE id=? AND workflow_version=?${options.where ? ' AND ' + options.where : ''}`)
      .bind(...columns.map(c => changes[c]), now, nonce, order.id, order.workflow_version, ...(options.binds ?? [])),
    ...(options.itemStatus ? [env.DB.prepare(`UPDATE order_items SET status=?, updated_at=? WHERE order_id=? AND completed_at IS NULL AND ${guard}`).bind(options.itemStatus, now, order.id, ...guardBinds)] : []),
    ...extra,
    ...events.map(event => env.DB.prepare(`INSERT INTO order_events (order_id,title,stage_key,action_type,explanation,occurred_at,notified_at,external_status,client_visible,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} RETURNING id`).bind(order.id, event.title, event.stage_key ?? null, event.action_type, event.explanation ?? null, now,
      event.notified ? now : null, event.notified ? 'pending' : null, event.client_visible ?? 0, now, now, ...guardBinds)),
  ]);
  if (results[0].meta.changes !== 1) return null;
  return results.slice(results.length - events.length).map(result => (result.results[0] as { id: number }).id);
}
/** OrderInspiration::moveFromFitting, as batch statements guarded like the rest of the save. */
const moveFromFitting = (env: Env, orderId: number, measurementId: number) => (guard: string, binds: unknown[]) => [
  env.DB.prepare(`INSERT INTO order_attachments (id,order_id,path,name,mime_type,size,created_at,updated_at)
    SELECT id,?,path,name,mime_type,size,created_at,? FROM fitting_attachments WHERE measurement_id=? AND ${guard}`).bind(orderId, isoUtc(), measurementId, ...binds),
  env.DB.prepare(`DELETE FROM fitting_attachments WHERE measurement_id=? AND ${guard}`).bind(measurementId, ...binds),
];

const fresh = async (env: Env, viewer: Viewer, reference: string) => ({ order: serialize(env, await findOrder(env, reference), true, viewer.can('orders.manage'), viewer) });
const sendNotices = async (env: Env, ids: number[], events: NewEvent[]) => { for (const [index, id] of ids.entries()) if (events[index].notified) await sendNotice(env, id); };

/** PATCH /orders/{reference}/brief: specifications and the linked fitting, before the order goes to production. */
export async function brief(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  const loaded = await findOrder(env, reference, false);
  if (!canPrepare(viewer, loaded.order)) throw new ApiError(403, 'This order is already in production or you can’t change it.');
  const rules: RuleSet = [
    ['specifications', ['sometimes', 'nullable', 'string', 'max:3000']],
    ['measurement_id', ['sometimes', 'nullable', 'integer', { name: 'exists', message: 'The selected :attribute is invalid.',
      check: async (value: unknown) => !!await env.DB.prepare('SELECT 1 FROM customer_measurements WHERE id=? AND customer_id=?').bind(phpIntval(value), loaded.order.customer_id).first() }]],
  ];
  await validateOrThrow(rules, { data: input });
  const data = validated(rules, input);
  const order = loaded.order, changes: Record<string, unknown> = {};
  if (Object.hasOwn(data, 'specifications')) changes.specifications = typeof data.specifications === 'string' && data.specifications.trim() !== '' ? data.specifications.trim() : null;
  const measurement = Object.hasOwn(data, 'measurement_id') && data.measurement_id !== null ? phpIntval(data.measurement_id) : null;
  const linked = measurement !== null && measurement !== 0 && measurement !== order.measurement_id;
  if (Object.hasOwn(data, 'measurement_id')) changes.measurement_id = measurement;
  // Linking the fitting confirms the measurements.
  const advanced = linked ? autoAdvance({ ...order, ...changes }, ['measurements']) : { order, events: [] };
  if (advanced.events.length) Object.assign(changes, { workflow_stage: advanced.order.workflow_stage, status: advanced.order.status, workflow_version: advanced.order.workflow_version });
  const ids = await saveOrder(env, order, changes, advanced.events, {
    where: 'sent_to_production_at IS NULL', itemStatus: advanced.events.length ? String(advanced.order.status) : null,
    extra: linked ? moveFromFitting(env, order.id, measurement!) : [],
  });
  if (!ids) throw new ApiError(409, CHANGED);
  await sendNotices(env, ids, advanced.events);
  return fresh(env, viewer, reference);
}

/** POST /orders/{reference}/send-to-production: approves the design (or the alteration assessment) and starts production. */
export async function send(env: Env, viewer: Viewer, reference: string) {
  const { order } = await findOrder(env, reference, false);
  if (!canPrepare(viewer, order)) throw new ApiError(403, 'This order is already in production or you can’t send it.');
  const needed = missing(order);
  if (needed.length) throw new ValidationError({ production: needed });
  const returned = order.returned_from_production_at !== null && order.returned_from_production_at !== undefined;
  const now = isoUtc();
  const sent: NewEvent = { title: returned ? 'Sent back to production' : 'Sent to production', explanation: `By ${await name(env, viewer)}.`, action_type: 'production' };
  const advanced = autoAdvance(order, order.category === 'Alterations' ? ['assessment', 'in_production'] : ['measurements', 'design', 'in_production']);
  const events = [sent, ...advanced.events];
  const ids = await saveOrder(env, order, {
    sent_to_production_at: now, sent_to_production_by_id: viewer.id, returned_from_production_at: null, production_return_reason: null,
    workflow_stage: advanced.order.workflow_stage, status: advanced.order.status, workflow_version: advanced.order.workflow_version,
  }, events, { where: 'sent_to_production_at IS NULL', itemStatus: advanced.events.length ? String(advanced.order.status) : null });
  if (!ids) {
    // Someone else sent it (or changed it) first.
    const now = await findOrder(env, reference, false);
    if (!canPrepare(viewer, now.order)) throw new ApiError(403, 'This order is already in production or you can’t send it.');
    throw new ApiError(409, CHANGED);
  }
  await sendNotices(env, ids, events);
  await queueStaffAlert(env, 'sent_to_production', ids[0]);
  return fresh(env, viewer, reference);
}
export const name = async (env: Env, viewer: Viewer) =>
  (await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(viewer.id).first<{ name: string }>())?.name ?? '';

/** POST /orders/{reference}/needs-alteration: a Ready-to-Wear purchase that needs adjusting becomes an alteration. */
export async function needsAlteration(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  const rules: RuleSet = [['specifications', ['required', 'string', 'min:3', 'max:3000']]];
  await validateOrThrow(rules, { data: input });
  const specifications = String(input.specifications).trim();
  const { order } = await findOrder(env, reference, false);
  if (order.category !== 'Ready-to-Wear' || order.completed_at !== null) throw new ApiError(422, 'Only a Ready-to-Wear order that hasn’t been handed over can become an alteration.');
  if (['ready_collection', 'out_for_delivery'].includes(String(order.workflow_stage))) throw new ApiError(422, 'This order is already out for handover. Bring it back before changing it.');
  const ids = await saveOrder(env, order, {
    category: 'Alterations', original_category: 'Ready-to-Wear', created_by_id: order.created_by_id ?? viewer.id, specifications,
    workflow_stage: 'received', status: 'Order created', fulfilment_status: 'To be arranged', workflow_version: Number(order.workflow_version) + 1,
  }, [{ title: 'Changed to an alteration', explanation: `${specifications} (${await name(env, viewer)})`, action_type: 'note' }], {
    where: "category='Ready-to-Wear' AND completed_at IS NULL",
    // Every garment starts the Alterations journey again.
    extra: (guard, binds) => [env.DB.prepare(`UPDATE order_items SET status='Order created', completed_at=NULL, updated_at=? WHERE order_id=? AND ${guard}`).bind(isoUtc(), order.id, ...binds)],
  });
  if (!ids) throw new ApiError(409, CHANGED);
  return fresh(env, viewer, reference);
}

// ---------------------------------------------------------------- front-desk notifications

function alert(loaded: Loaded, kind: string, at: unknown, reason: unknown = null) {
  const o = loaded.order;
  return {
    reference: o.reference, kind, category: o.category, store: storeKey(o), customer_id: o.customer_id, customer_name: o._customer_name,
    garments: loaded.items.map(item => item.garment_name), fulfilment_method: o.fulfilment_method, reason, arrived_at: at ? date(at) : null,
  };
}
/** GET /front-desk/alerts: orders production has packed, returned or handed over to package, and recent deliveries. */
export async function alerts(env: Env, viewer: Viewer) {
  const list = (where: string, binds: unknown[] = []) => loadOrders(env, `SELECT id FROM orders WHERE ${where}`, binds, 'o.id', false);
  const workroom = "category IN ('Custom','Alterations') AND completed_at IS NULL";
  const twoDaysAgo = isoUtc(Date.now() - 2 * 86_400_000);
  const [packed, returned, toPackage, delivered, seen] = await Promise.all([
    list(`${workroom} AND workflow_stage='packaged' AND sent_to_production_at IS NOT NULL`),
    list(`${workroom} AND sent_to_production_at IS NULL AND returned_from_production_at IS NOT NULL`),
    list("workflow_stage='production_done' AND handed_to_front_desk_at IS NOT NULL AND completed_at IS NULL"),
    list("workflow_stage='delivered' AND julianday(completed_at) >= julianday(?)", [twoDaysAgo]),
    env.DB.prepare('SELECT front_desk_seen_at FROM users WHERE id=?').bind(viewer.id).first<{ front_desk_seen_at: string | null }>(),
  ]);
  const latest = (loaded: Loaded) => loaded.events.filter(event => event.stage_key === 'packaged').map(event => String(event.occurred_at))
    .sort((a, b) => Date.parse(b.replace(' ', 'T') + 'Z') - Date.parse(a.replace(' ', 'T') + 'Z'))[0] ?? loaded.order.updated_at;
  const all = [
    ...packed.map(o => alert(o, 'packed', latest(o))),
    ...returned.map(o => alert(o, 'returned', o.order.returned_from_production_at, o.order.production_return_reason)),
    ...toPackage.map(o => alert(o, 'to_package', o.order.handed_to_front_desk_at)),
    ...delivered.map(o => alert(o, 'delivered', o.order.completed_at)),
  ];
  const time = (value: string | null) => value === null ? -Infinity : Date.parse(value);
  return { alerts: all.sort((a, b) => time(b.arrived_at) - time(a.arrived_at)), seen_at: date(seen?.front_desk_seen_at ?? null) };
}
/** POST /front-desk/seen and /production/seen: notifications that arrived before now are no longer new. */
export async function markSeen(env: Env, viewer: Viewer, column: 'front_desk_seen_at' | 'production_seen_at') {
  const now = isoUtc();
  await env.DB.prepare(`UPDATE users SET ${column}=?, updated_at=? WHERE id=?`).bind(now, now, viewer.id).run();
  return { seen_at: date(now) };
}
export const stageLabel = (key: string) => stageConfig(key)?.label ?? null;
