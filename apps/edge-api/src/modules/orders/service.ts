// Orders on D1: the lists, the options for a new order, creating one, and recording workflow updates.
// D1 has no row locks, so every write is one atomic batch tied to its order row by a version or a nonce.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { sha256 } from '../../http/auth';
import { ApiError, ValidationError } from '../../http/errors';
import { envFlag, phpBoolean, phpIntval, phpJsonEncode, phpTruthy, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import { offerings, orderWorkflows as config } from '../../../../../packages/shared/order-workflows';
import { DEMO_CUSTOMER_NAME } from '../records/service';
import { notifyCouriers, sendNotice } from './notice';
import {
  advanceBlock, canHandOver, currentNotice, describe, notice, serialize, OFFICE_DESK,
  RECEPTION_STEPS, type Desk, type EventRow, type ItemRow, type Loaded, type OrderRow, type Row, type Step, type Viewer,
} from './workflow';

export { ORDER_SELECT };
export const ORDER_NOT_FOUND = 'No query results for model [App\\Models\\Order].';
const ORDER_SELECT = `SELECT o.*, c.name AS _customer_name, c.email AS _customer_email, c.phone AS _customer_phone,
  t.id AS _tailor_id, t.name AS _tailor_name, cr.id AS _courier_id, cr.name AS _courier_name, sb.name AS _sent_by_name, z.name AS _zone_name
  FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN users t ON t.id=o.assigned_tailor_id LEFT JOIN users cr ON cr.id=o.assigned_courier_id
  LEFT JOIN users sb ON sb.id=o.sent_to_production_by_id LEFT JOIN delivery_zones z ON z.id=o.delivery_zone_id`;

/**
 * Loads orders with their items, events (newest first) and, for staff, inspiration files, in one batch.
 * `ids` is a query returning order ids; `order` sorts the orders.
 */
export async function loadOrders(env: Env, ids: string, binds: unknown[], order: string, attachments: boolean): Promise<Loaded[]> {
  const statements = [
    env.DB.prepare(`${ORDER_SELECT} WHERE o.id IN (${ids}) ORDER BY ${order}`).bind(...binds),
    env.DB.prepare(`SELECT * FROM order_items WHERE order_id IN (${ids}) ORDER BY sort_order, id`).bind(...binds),
    env.DB.prepare(`SELECT * FROM order_events WHERE order_id IN (${ids}) ORDER BY julianday(occurred_at) DESC, id DESC`).bind(...binds),
    ...(attachments ? [env.DB.prepare(`SELECT id,order_id,name,mime_type,size FROM order_attachments WHERE order_id IN (${ids}) ORDER BY created_at, name`).bind(...binds)] : []),
  ];
  const [orders, items, events, files] = await env.DB.batch(statements);
  const group = <T extends Row>(rows: T[]) => {
    const map = new Map<number, T[]>();
    for (const row of rows) { const id = Number(row.order_id); map.set(id, [...(map.get(id) ?? []), row]); }
    return map;
  };
  const byItems = group(items.results as ItemRow[]), byEvents = group(events.results as EventRow[]), byFiles = group((files?.results ?? []) as Row[]);
  return (orders.results as OrderRow[]).map(o => ({ order: o, items: byItems.get(o.id) ?? [], events: byEvents.get(o.id) ?? [], attachments: byFiles.get(o.id) ?? [] }));
}
export async function findOrder(env: Env, reference: string, attachments = true): Promise<Loaded> {
  const [loaded] = await loadOrders(env, 'SELECT id FROM orders WHERE reference=?', [reference], 'o.id', attachments);
  if (!loaded) throw new ApiError(404, ORDER_NOT_FOUND);
  return loaded;
}
export async function findOrderById(env: Env, id: number): Promise<Loaded | null> {
  return (await loadOrders(env, 'SELECT id FROM orders WHERE id=?', [id], 'o.id', false))[0] ?? null;
}
export const demoCustomerId = async (env: Env) =>
  (await env.DB.prepare('SELECT id FROM customers WHERE name=? ORDER BY id LIMIT 1').bind(DEMO_CUSTOMER_NAME).first<{ id: number }>())?.id ?? null;

/** GET /api/demo/orders: the demo customer's orders as the customer app shows them. Only in demo mode. */
export async function demoOrders(env: Env) {
  if (!envFlag(env.NY_DEMO_API_ENABLED)) throw new ApiError(404, '');
  const loaded = await loadOrders(env, 'SELECT id FROM orders WHERE customer_id IS ?', [await demoCustomerId(env)], 'o.completed_at IS NOT NULL, o.reference', false);
  return { demo: true, orders: loaded.map(order => serialize(env, order, false)) };
}
/** GET /api/demo/staff/orders. Order managers get the staff view; other order readers see the customer view. */
export async function staffOrders(env: Env, viewer: Viewer, input: InputBag) {
  const manage = viewer.can('orders.manage');
  const filter = phpTruthy(typeof input.customer === 'string' ? input.customer.trim() : input.customer) || input.customer === 0;
  const loaded = filter
    ? await loadOrders(env, 'SELECT id FROM orders WHERE customer_id=?', [phpIntval(input.customer)], 'o.completed_at IS NOT NULL, o.reference', manage)
    : await loadOrders(env, 'SELECT id FROM orders', [], 'o.completed_at IS NOT NULL, o.reference', manage);
  return { demo: true, orders: loaded.map(order => serialize(env, order, manage, manage, viewer)) };
}
export async function show(env: Env, viewer: Viewer, reference: string) {
  return { order: serialize(env, await findOrder(env, reference), true, viewer.can('orders.manage'), viewer) };
}
/** GET /api/demo/staff/orders/options: what the new-order form needs (customers are searched separately). */
export async function options(env: Env) {
  const [count, demo, consultations] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS count FROM customers'),
    env.DB.prepare('SELECT id FROM customers WHERE name=? ORDER BY id LIMIT 1').bind(DEMO_CUSTOMER_NAME),
    env.DB.prepare(`SELECT id,purpose,"confirmedDate","confirmedTime" FROM consultations c WHERE status='confirmed'
      AND NOT EXISTS (SELECT 1 FROM orders WHERE orders.consultation_id=c.id) ORDER BY "confirmedDate" DESC`),
  ]);
  return {
    customer_count: (count.results[0] as { count: number }).count,
    demo_customer_id: (demo.results[0] as { id: number } | undefined)?.id ?? null,
    offerings, consultations: consultations.results,
  };
}

// ---------------------------------------------------------------- workflow updates

const STAGE_KEYS = Object.keys(config.stages).join(',');
export const WORKFLOW_RULES: RuleSet = [
  ['request_id', ['required', 'uuid']], ['version', ['required', 'integer', 'min:1']],
  ['action', ['required', 'in:advance,skip,item_ready,handover,cancel,notify,note']],
  ['stage', ['required_if:action,advance,skip', 'nullable', 'string', 'in:' + STAGE_KEYS]],
  ['note', ['nullable', 'string', 'max:1000']], ['notify', ['sometimes', 'boolean']], ['client_visible', ['sometimes', 'boolean']],
  ['item_id', ['required_if:action,item_ready', 'integer']], ['ready', ['sometimes', 'boolean']],
  ['fulfilment_method', ['required_if:action,handover', 'nullable', 'in:Collection,Delivery']],
  ['handover_instructions', ['nullable', 'string', 'max:1000']], ['courier_name', ['nullable', 'string', 'max:150']], ['tracking_reference', ['nullable', 'string', 'max:150']],
];
/** Laravel's validated(): the ruled keys present in the input, in rule order. */
export function validated(rules: RuleSet, input: InputBag): InputBag {
  const data: InputBag = {};
  for (const [key] of rules) if (!key.includes('.') && Object.hasOwn(input, key)) data[key] = input[key];
  return data;
}
export const fail = (field: string, message: string): never => { throw new ValidationError({ [field]: [message] }); };
export const isUnique = (error: unknown, column: string) => error instanceof Error && error.message.includes('UNIQUE constraint failed: ' + column);

type Recorded = { event: EventRow; created: boolean };
async function existingAction(env: Env, orderId: number, requestId: string, hash: string): Promise<EventRow | null> {
  const existing = await env.DB.prepare('SELECT * FROM order_events WHERE action_key=?').bind(requestId).first<EventRow>();
  if (existing && (existing.order_id !== orderId || existing.request_hash !== hash)) throw new ApiError(409, 'This update identifier was already used for a different action.');
  return existing;
}

/** OrderWorkflow::record: one guarded batch moves the order, its garments and its history together, or not at all. */
export async function record(env: Env, viewer: Viewer, reference: string, data: InputBag, desk: Desk): Promise<Recorded> {
  const loaded = await findOrder(env, reference, false);
  const order = loaded.order;
  const hash = await sha256(phpJsonEncode(data));
  const requestId = String(data.request_id);
  const existing = await existingAction(env, order.id, requestId, hash);
  if (existing) return { event: existing, created: false };
  // PHP compares with ===, so only a JSON number equal to the stored version passes.
  if (typeof data.version !== 'number' || data.version !== order.workflow_version) throw new ApiError(409, 'This order has changed. Refresh it before updating.');

  const state = describe(loaded, true, true, viewer, desk) as ReturnType<typeof describe> & { next: Step | null };
  const now = isoUtc(), nonce = crypto.randomUUID();
  const action = String(data.action);
  const note = typeof data.note === 'string' ? data.note.trim() : '';
  const hasNote = phpTruthy(note);
  const changes: Record<string, unknown> = {};
  const itemStatements: { sql: string; binds: unknown[] }[] = [];
  const event: Record<string, unknown> = {
    action_key: requestId, request_hash: hash, action_type: action, occurred_at: now, client_visible: 1, explanation: hasNote ? note : null,
    title: null, stage_key: null, order_item_id: null, notified_at: null, external_status: null,
  };
  let items = loaded.items;

  if (action === 'advance' || action === 'skip') {
    if (state.closed) throw new ApiError(422, 'Closed orders cannot move to another stage.');
    const next = state.next;
    if (!next || next.key !== (data.stage ?? null)) fail('stage', 'Choose the next stage in this order’s workflow.');
    if (action === 'skip' && (!next!.optional || !hasNote)) fail('note', 'Only an optional fitting may be skipped. Record why it is not required.');
    if (next!.note_required && !hasNote) fail('note', 'Record the recipient and handover confirmation.');
    if (next!.key === 'packaged' && order.category === 'Ready-to-Wear') {
      // Ready-to-Wear pieces need no workroom check: packing them is the check.
      items = items.map(item => item.completed_at === null ? { ...item, completed_at: now, status: 'Final checks complete' } : item);
      itemStatements.push({ sql: "UPDATE order_items SET completed_at=?, status='Final checks complete', updated_at=? WHERE order_id=? AND completed_at IS NULL", binds: [now, now, order.id] });
    }
    if (next!.key === 'packaged' && (items.length === 0 || items.some(item => item.completed_at === null))) fail('stage', 'Every garment must be marked ready before packaging.');
    const blocked = advanceBlock(order, next!, viewer, desk);
    if (blocked) throw new ApiError(403, blocked);
    if (next!.key === 'out_for_delivery' && !phpTruthy(order.delivery_address) && !phpTruthy(order.handover_instructions)) {
      fail('handover_instructions', 'Add the delivery address in Handover before sending it out for delivery.');
    }
    const status = action === 'skip' ? 'Fitting not required' : next!.label;
    changes.workflow_stage = next!.key;
    changes.status = status;
    if (next!.phase === 'Handover' || next!.key === 'packaged') changes.fulfilment_status = status;
    if (next!.terminal) {
      changes.completed_at = now;
      changes.client_action = null;
      itemStatements.push({ sql: 'UPDATE order_items SET status=?, updated_at=? WHERE order_id=?', binds: [status, now, order.id] });
    } else if (next!.phase === 'Preparation' && next!.key !== 'packaged') {
      itemStatements.push({ sql: 'UPDATE order_items SET status=?, updated_at=? WHERE order_id=? AND completed_at IS NULL', binds: [status, now, order.id] });
    }
    event.title = status;
    event.stage_key = next!.key;
  } else if (action === 'item_ready') {
    if (!state.can_mark_items) throw new ApiError(422, 'Garment readiness can only change before packaging.');
    const item = items.find(row => row.id === phpIntval(data.item_id ?? 0));
    if (!item) throw new ApiError(404, 'No query results for model [App\\Models\\OrderItem].');
    const ready = Object.hasOwn(data, 'ready') && data.ready !== null ? phpTruthy(data.ready) : true;
    if (!ready && !hasNote) fail('note', 'Explain the further work required for this garment.');
    itemStatements.push({ sql: 'UPDATE order_items SET status=?, completed_at=?, updated_at=? WHERE id=? AND order_id=?', binds: [ready ? 'Final checks complete' : 'Final quality check', ready ? now : null, now, item.id, order.id] });
    event.order_item_id = item.id;
    event.title = ready ? 'Garment ready' : 'Garment needs further work';
    event.explanation = item.garment_name + (hasNote ? ' · ' + note : '');
  } else if (action === 'handover') {
    if (!state.can_edit_handover) throw new ApiError(422, 'Handover is already complete.');
    const method = (data.fulfilment_method ?? null) as string | null;
    if (!phpTruthy(method)) fail('fulfilment_method', 'Choose collection or delivery.');
    if (method !== order.fulfilment_method) {
      if (!state.can_change_method) throw new ApiError(422, 'The courier handover has started. The fulfilment method cannot be changed.');
      if (phpTruthy(order.fulfilment_method) && !hasNote) fail('note', 'Explain the change to collection or delivery.');
      if (state.current === 'ready_collection') Object.assign(changes, { workflow_stage: 'packaged', status: 'Packaged', fulfilment_status: 'Packaged' });
    }
    if (method === 'Delivery' && state.current === 'out_for_delivery' && !phpTruthy(data.handover_instructions) && !phpTruthy(order.delivery_address)) {
      fail('handover_instructions', 'Keep the agreed delivery address and instructions while delivery is in progress.');
    }
    const instructions = (data.handover_instructions ?? null) as string | null;
    const courier = method === 'Delivery' ? (data.courier_name ?? null) as string | null : null;
    const tracking = method === 'Delivery' ? (data.tracking_reference ?? null) as string | null : null;
    Object.assign(changes, { fulfilment_method: method, handover_instructions: instructions, courier_name: courier, tracking_reference: tracking });
    event.title = 'Handover arrangements updated';
    event.explanation = [method, instructions, phpTruthy(courier) ? 'Courier: ' + courier : null, phpTruthy(tracking) ? 'Tracking: ' + tracking : null, note].filter(phpTruthy).join('\n');
  } else if (action === 'cancel') {
    if (!state.can_cancel) throw new ApiError(422, 'This order cannot be cancelled at its current stage.');
    if (!hasNote) fail('note', 'Record the reason for cancellation.');
    Object.assign(changes, { workflow_stage: 'cancelled', status: 'Cancelled', completed_at: now, fulfilment_status: 'Cancelled', client_action: null });
    event.title = 'Cancelled';
    event.stage_key = 'cancelled';
  } else if (action === 'notify') {
    const previous = currentNotice(loaded);
    if (previous) return { event: previous, created: false };
    event.title = 'Customer update issued';
    event.stage_key = state.current;
    event.explanation = order.status + (hasNote ? ' · ' + note : '');
  } else {
    if (!hasNote) fail('note', 'Enter the update to record.');
    event.title = 'Order note';
    event.client_visible = Object.hasOwn(data, 'client_visible') && data.client_visible !== null ? (phpTruthy(data.client_visible) ? 1 : 0) : 1;
  }
  const mainStage = (action === 'advance' || action === 'skip') && (config.customer_notify as readonly string[]).includes(String(event.stage_key));
  if (action === 'notify' || mainStage || (phpTruthy(data.notify ?? false) && event.client_visible === 1)) {
    event.notified_at = now;
    event.external_status = 'pending';
  }

  const columns = Object.keys(changes);
  const guard = 'EXISTS (SELECT 1 FROM orders WHERE id=? AND update_nonce=?)';
  const eventColumns = ['order_id', ...Object.keys(event), 'created_at', 'updated_at'];
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET ${columns.map(c => `"${c}"=?, `).join('')}workflow_version=workflow_version+1, updated_at=?, update_nonce=? WHERE id=? AND workflow_version=?`)
        .bind(...columns.map(c => changes[c]), now, nonce, order.id, order.workflow_version),
      ...itemStatements.map(s => env.DB.prepare(`${s.sql} AND ${guard}`).bind(...s.binds, order.id, nonce)),
      env.DB.prepare(`INSERT INTO order_events (${eventColumns.join(',')}) SELECT ${eventColumns.map(() => '?').join(',')} WHERE ${guard} RETURNING *`)
        .bind(order.id, ...Object.values(event), now, now, order.id, nonce),
    ]);
    const created = results[results.length - 1].results[0] as EventRow | undefined;
    if (created) return { event: created, created: true };
  } catch (error) {
    if (!isUnique(error, 'order_events.action_key')) throw error;
  }
  // Another request moved the order first, or this same request was recorded concurrently.
  const raced = await existingAction(env, order.id, requestId, hash);
  if (raced) return { event: raced, created: false };
  throw new ApiError(409, 'This order has changed. Refresh it before updating.');
}

/** PATCH /api/demo/staff/orders/{reference}/workflow, after the route's permission checks. */
export async function update(env: Env, viewer: Viewer, reference: string, input: InputBag, desk: Desk = OFFICE_DESK) {
  const manage = viewer.can('orders.manage');
  if (!manage && !(viewer.role === 'receptionist' && viewer.location !== null)) throw new ApiError(403, 'You can’t update this order.');
  await validateOrThrow(WORKFLOW_RULES, { data: input });
  const data = validated(WORKFLOW_RULES, input);
  if (!manage) {
    // Reception: only the hand-over steps, only for its own store's orders.
    const { order } = await findOrder(env, reference, false);
    if (!(data.action === 'advance' && RECEPTION_STEPS.includes(String(data.stage ?? '')) && canHandOver(viewer, order))) {
      throw new ApiError(403, 'Reception records packing, pick-up and collection for its own store. Ask operations for anything else.');
    }
  }
  const { event, created } = await record(env, viewer, reference, data, desk);
  if (created && event.stage_key === 'packaged' && event.action_type === 'advance') await notifyCouriers(env, event);
  await sendNotice(env, event.id);
  const fresh = await env.DB.prepare('SELECT * FROM order_events WHERE id=?').bind(event.id).first<EventRow>();
  const order = await findOrder(env, reference);
  return {
    order: serialize(env, order, true, manage, viewer, desk),
    notification: fresh?.notified_at ? notice(fresh) : null,
  };
}

// ---------------------------------------------------------------- creating orders

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const PREFIXES: Record<string, string> = { Custom: 'CUS', Alterations: 'ALT', 'Ready-to-Wear': 'RTW' };
/** ShortReference::random: uniform characters without look-alikes. */
export function randomCode(length: number): string {
  const out: string[] = [];
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 248 && out.length < length) out.push(ALPHABET[byte % 31]); // 248 = 8 × 31, so no character is favoured.
    }
  }
  return out.join('');
}
/** ShortReference::forOrder: CUS-4K7P, growing to 5 characters after a run of clashes. */
export async function shortReference(env: Env, category: string): Promise<string> {
  const prefix = PREFIXES[category] ?? 'ORD';
  for (let attempt = 0; attempt < 40; attempt++) {
    const code = prefix + '-' + randomCode(attempt < 20 ? 4 : 5);
    if (!await env.DB.prepare('SELECT 1 FROM orders WHERE reference=?').bind(code).first()) return code;
  }
  return prefix + '-' + randomCode(8);
}

const exists = (env: Env, sql: string, extra: () => unknown[] = () => []) => ({
  name: 'exists', message: 'The selected :attribute is invalid.',
  check: async (value: unknown) => !!await env.DB.prepare(sql).bind(phpIntval(value), ...extra()).first(),
});
export function createRules(env: Env, input: InputBag): RuleSet {
  return [
    ['request_id', ['required', 'uuid']],
    ['category', ['required', 'in:Custom,Alterations']],
    ['customer_id', ['required', 'integer', exists(env, 'SELECT 1 FROM customers WHERE id=?')]],
    ['service_offering', ['required_if:category,Custom', 'prohibited_unless:category,Custom', 'nullable', 'in:' + Object.keys(offerings).join(',')]],
    ['consultation_id', ['nullable', 'uuid', 'prohibited_unless:category,Custom']],
    ['measurement_id', ['nullable', 'integer', exists(env, 'SELECT 1 FROM customer_measurements WHERE id=? AND customer_id=?', () => [phpIntval(input.customer_id)])]],
    ['expected_completion_date', ['nullable', 'date_format:Y-m-d']],
    ['fulfilment_method', ['nullable', 'in:Collection,Delivery']],
    ['delivery', ['nullable', 'array:recipient_name,phone,address,area,gps_code,directions,latitude,longitude', 'prohibited_unless:fulfilment_method,Delivery']],
    ['delivery.recipient_name', ['nullable', 'string', 'max:100']],
    ['delivery.phone', ['nullable', 'string', 'max:30', 'regex:/^[0-9+()\\-\\s]{7,30}$/']],
    ['delivery.address', ['required_with:delivery', 'string', 'max:255']],
    ['delivery.area', ['nullable', 'string', 'max:100']],
    ['delivery.gps_code', ['nullable', 'string', 'max:20', 'regex:/^[A-Za-z]{2}-?\\d{3,4}-?\\d{4}$/']],
    ['delivery.directions', ['nullable', 'string', 'max:1000']],
    ['delivery.latitude', ['nullable', 'required_with:delivery.longitude', 'numeric', 'between:-90,90']],
    ['delivery.longitude', ['nullable', 'required_with:delivery.latitude', 'numeric', 'between:-180,180']],
    ['notes', ['nullable', 'string', 'max:1000']],
    ['specifications', ['nullable', 'string', 'max:3000']],
    ['items', ['required', 'array', 'list', 'min:1', 'max:20']],
    ['items.*', ['required', 'array:garment_name,wearer_name']],
    ['items.*.garment_name', ['required', 'string', 'max:150']],
    ['items.*.wearer_name', ['nullable', 'string', 'max:100']],
  ];
}
/** PHP round($value, 6) for a coordinate. */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
function deliveryColumns(delivery: unknown): Record<string, unknown> {
  if (!phpTruthy(delivery)) return {};
  const d = delivery as Record<string, unknown>;
  // Laravel's filled(): "0" counts as filled; null and blank text do not.
  const text = (key: string) => d[key] !== null && d[key] !== undefined && String(d[key]).trim() !== '' ? String(d[key]).trim() : null;
  const gps = text('gps_code');
  const number = (key: string) => d[key] !== null && d[key] !== undefined ? round6(Number(d[key])) : null;
  return {
    delivery_recipient_name: text('recipient_name'), delivery_phone: text('phone'), delivery_address: text('address'), delivery_area: text('area'),
    delivery_gps_code: gps ? gps.replace(/^([A-Za-z]{2})-?(\d{3,4})-?(\d{4})$/, '$1-$2-$3').toUpperCase() : null,
    delivery_directions: text('directions'), delivery_latitude: number('latitude'), delivery_longitude: number('longitude'),
  };
}

/** POST /api/demo/staff/orders and /studio/orders (DemoStaffOrderController::store). */
export async function create(env: Env, viewer: Viewer, input: InputBag, source: 'office' | 'studio'): Promise<{ body: { reference: string }; status: 200 | 201 }> {
  const rules = createRules(env, input);
  await validateOrThrow(rules, { data: input });
  const data = Object.fromEntries(rules.filter(([key]) => !key.includes('.')).filter(([key]) => Object.hasOwn(input, key)).map(([key]) => [key, input[key]])) as InputBag;
  const category = String(data.category);
  // Custom orders: order managers, or the bespoke atelier's own reception.
  const atelierReception = viewer.role === 'receptionist' && viewer.location === 'atelier';
  if (!(category === 'Custom' && atelierReception) && !viewer.can(category === 'Alterations' ? 'alterations.create' : 'orders.manage')) {
    throw new ApiError(403, 'This action is unauthorized.');
  }
  const consultationId = phpTruthy(data.consultation_id) ? String(data.consultation_id) : null;
  if (consultationId && !phpBoolean(input.consultation_held)) fail('consultation_held', 'Confirm the appointment took place before linking it.');
  if (consultationId && phpIntval(data.customer_id) !== phpIntval(await demoCustomerId(env))) fail('consultation_id', 'Choose the consultation’s customer.');

  const requestId = String(data.request_id);
  // Orders made before short codes used this long code, so a repeated request still finds them.
  const legacy = (category === 'Custom' ? 'NY-CUS-' : 'NY-ALT-') + requestId.replace(/-/g, '').slice(0, 16).toUpperCase();
  const found = () => env.DB.prepare('SELECT reference FROM orders WHERE request_id=? OR reference=? ORDER BY id LIMIT 1').bind(requestId, legacy).first<{ reference: string }>();
  const existing = await found();
  if (existing) return { body: { reference: existing.reference }, status: 200 };
  const confirmed = () => env.DB.prepare("SELECT 1 FROM consultations WHERE id=? AND status='confirmed'").bind(consultationId).first();
  if (consultationId && !await confirmed()) fail('consultation_id', 'Choose a confirmed consultation.');

  const measurementId = data.measurement_id === null || data.measurement_id === undefined ? null : phpIntval(data.measurement_id);
  // A linked fitting confirms the measurements of a custom order straight away.
  const measured = measurementId !== null && category === 'Custom';
  const status = measured ? 'Measurements confirmed' : 'Order created';
  const specifications = typeof data.specifications === 'string' && data.specifications.trim() !== '' ? data.specifications.trim() : null;
  const items = Object.values(data.items as Record<string, Record<string, unknown>>);
  const store = viewer.role === 'receptionist' && viewer.location ? viewer.location : 'atelier';
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = isoUtc(), nonce = crypto.randomUUID();
    const row: Record<string, unknown> = {
      reference: await shortReference(env, category), customer_id: phpIntval(data.customer_id), category, store, source, created_by_id: viewer.id,
      status, workflow_stage: measured ? 'measurements' : 'received', workflow_version: measured ? 2 : 1,
      service_offering: data.service_offering ?? null, consultation_id: consultationId, measurement_id: measurementId,
      expected_completion_date: data.expected_completion_date ?? null, fulfilment_method: data.fulfilment_method ?? null,
      ...deliveryColumns(data.delivery), specifications, request_id: requestId, created_at: now, updated_at: now, update_nonce: nonce,
    };
    const columns = Object.keys(row);
    const owner = 'FROM orders WHERE request_id=? AND update_nonce=?';
    const event = (title: string, stageKey: string, type: string, explanation: unknown, notified: boolean) =>
      env.DB.prepare(`INSERT INTO order_events (order_id,title,stage_key,action_type,explanation,occurred_at,notified_at,external_status,client_visible,created_at,updated_at)
        SELECT id,?,?,?,?,?,?,?,1,?,? ${owner} RETURNING id`).bind(title, stageKey, type, explanation, now, notified ? now : null, notified ? 'pending' : null, now, now, requestId, nonce);
    try {
      const results = await env.DB.batch([
        env.DB.prepare(`INSERT INTO orders (${columns.map(c => `"${c}"`).join(',')}) SELECT ${columns.map(() => '?').join(',')}
          WHERE ? IS NULL OR EXISTS (SELECT 1 FROM consultations WHERE id=? AND status='confirmed')`).bind(...Object.values(row), consultationId, consultationId),
        ...items.map((item, position) => env.DB.prepare(`INSERT INTO order_items (order_id,garment_name,wearer_name,status,sort_order,created_at,updated_at) SELECT id,?,?,?,?,?,? ${owner}`)
          .bind(item.garment_name, item.wearer_name ?? null, status, position, now, now, requestId, nonce)),
        event('Order created', 'received', 'created', data.notes ?? null, true),
        ...(measured ? [event('Measurements confirmed', 'measurements', 'advance', null, false)] : []),
        // Inspiration still saved on the fitting moves to the order (OrderInspiration::moveFromFitting).
        ...(measurementId !== null ? [
          env.DB.prepare(`INSERT INTO order_attachments (id,order_id,path,name,mime_type,size,created_at,updated_at)
            SELECT f.id,o.id,f.path,f.name,f.mime_type,f.size,f.created_at,? FROM fitting_attachments f, orders o WHERE f.measurement_id=? AND o.request_id=? AND o.update_nonce=?`)
            .bind(now, measurementId, requestId, nonce),
          env.DB.prepare(`DELETE FROM fitting_attachments WHERE measurement_id=? AND EXISTS (SELECT 1 ${owner})`).bind(measurementId, requestId, nonce),
        ] : []),
      ]);
      if (results[0].meta.changes === 1) {
        const createdEvent = results[items.length + 1].results[0] as { id: number };
        await sendNotice(env, createdEvent.id);
        return { body: { reference: String(row.reference) }, status: 201 };
      }
      // The consultation stopped being confirmed, unless this same request saved the order meanwhile.
      const saved = await found();
      if (saved) return { body: { reference: saved.reference }, status: 200 };
      fail('consultation_id', 'Choose a confirmed consultation.');
    } catch (error) {
      if (isUnique(error, 'orders.request_id')) { const saved = await found(); if (saved) return { body: { reference: saved.reference }, status: 200 }; }
      if (isUnique(error, 'orders.consultation_id')) throw new ApiError(409, 'This appointment is already linked to an order.');
      if (isUnique(error, 'orders.reference')) continue;
      throw error;
    }
  }
  throw new ApiError(503, 'Service Unavailable');
}

