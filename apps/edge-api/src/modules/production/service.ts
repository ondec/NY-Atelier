// NY Production (ProductionController). Production managers see every custom and alteration order sent to them,
// assign tailors, record the workroom steps and hand the order back; tailors see only their own. No prices or payments.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError } from '../../http/errors';
import { phpJson, phpIntval, type InputBag } from '../../http/laravel-input';
import { validateOrThrow, type RuleSet } from '../../http/laravel-validator';
import { offerings } from '../../../../../packages/shared/order-workflows';
import { MEASUREMENTS, PIECES, TEMPLATES } from '../records/fittings';
import { notifyCouriers, queueStaffAlert, sendNotice } from '../orders/notice';
import { CHANGED, name, saveOrder, stageLabel } from '../orders/production';
import { loadOrders, ORDER_NOT_FOUND, record, validated, WORKFLOW_RULES } from '../orders/service';
import { date, dateOnly, isFinished, isMade, notice, serialize, PRODUCTION_DESK, type EventRow, type Loaded, type Viewer } from '../orders/workflow';

const VISIBLE = "category IN ('Custom','Alterations') AND sent_to_production_at IS NOT NULL";
const visible = (viewer: Viewer) => viewer.can('production.manage') ? { where: VISIBLE, binds: [] as unknown[] } : { where: `${VISIBLE} AND assigned_tailor_id=?`, binds: [viewer.id] as unknown[] };
const lookup = <T>(record: Record<string, T>, key: unknown): T | undefined => typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;

async function find(env: Env, viewer: Viewer, reference: string): Promise<Loaded> {
  const { where, binds } = visible(viewer);
  const [loaded] = await loadOrders(env, `SELECT id FROM orders WHERE ${where} AND reference=?`, [...binds, reference], 'o.id', true);
  if (!loaded) throw new ApiError(404, ORDER_NOT_FOUND);
  return loaded;
}
const tailors = async (env: Env) =>
  (await env.DB.prepare("SELECT id,name FROM users WHERE staff_role='tailor' AND staff_active=1 ORDER BY name").all<{ id: number; name: string }>()).results;

/** GET /production */
export async function index(env: Env, viewer: Viewer) {
  const manage = viewer.can('production.manage');
  const { where, binds } = visible(viewer);
  const orders = await loadOrders(env, `SELECT id FROM orders WHERE ${where}`, binds,
    "o.completed_at IS NOT NULL OR o.workflow_stage NOT IN ('in_production','production_done'), o.expected_completion_date IS NULL, o.expected_completion_date, o.id DESC", false);
  const [counts, seen] = await env.DB.batch([
    env.DB.prepare(`SELECT order_id, COUNT(*) AS total FROM order_attachments WHERE order_id IN (SELECT id FROM orders WHERE ${where}) GROUP BY order_id`).bind(...binds),
    env.DB.prepare('SELECT production_seen_at FROM users WHERE id=?').bind(viewer.id),
  ]);
  const files = new Map((counts.results as { order_id: number; total: number }[]).map(row => [row.order_id, row.total]));
  return {
    orders: orders.map(({ order: o, items }) => ({
      reference: o.reference, category: o.category, customer_name: o._customer_name, service_offering: lookup(offerings as Record<string, string>, o.service_offering) ?? null,
      status: o.status, expected_completion_date: dateOnly(o.expected_completion_date), is_complete: isFinished(o), fulfilment_method: o.fulfilment_method,
      created_at: date(o.created_at), items: items.map(item => ({ garment_name: item.garment_name, wearer_name: item.wearer_name })),
      assigned_tailor: o._tailor_id !== null ? { id: o._tailor_id, name: o._tailor_name } : null,
      has_fitting: o.measurement_id !== null, inspiration_count: files.get(o.id) ?? 0,
      arrived_at: date(manage ? o.sent_to_production_at : o.assigned_at),
    })),
    tailors: manage ? await tailors(env) : [],
    can_manage: manage,
    seen_at: date((seen.results[0] as { production_seen_at: string | null } | undefined)?.production_seen_at ?? null),
  };
}

type Fitting = { id: number; measured_on: string; notes: string | null; garment_type: string | null; recorded_unit: string; values: string; additional_measurements: string | null; pieces: string | null };
async function detail(env: Env, loaded: Loaded, viewer: Viewer) {
  const manage = viewer.can('production.manage');
  // Production works without prices or payments.
  const { payment_status: _payment, ...order } = serialize(env, loaded, true, manage, viewer, PRODUCTION_DESK);
  const o = loaded.order;
  const [customer, fitting] = await env.DB.batch([
    env.DB.prepare('SELECT account_reference FROM customers WHERE id=?').bind(o.customer_id),
    env.DB.prepare('SELECT id,measured_on,notes,garment_type,recorded_unit,"values",additional_measurements,pieces FROM customer_measurements WHERE id IS ?').bind(o.measurement_id ?? null),
  ]);
  const f = fitting.results[0] as Fitting | undefined;
  return {
    order,
    customer: { name: o._customer_name, phone: o._customer_phone, email: o._customer_email, account_reference: (customer.results[0] as { account_reference: string | null } | undefined)?.account_reference ?? null },
    fitting: o.measurement_id && f ? {
      id: f.id, measured_on: f.measured_on, notes: f.notes, garment_type: f.garment_type, unit: 'cm', recorded_unit: f.recorded_unit,
      values: phpJson(JSON.parse(f.values)), additional_measurements: phpJson(JSON.parse(f.additional_measurements ?? '[]')), pieces: phpJson(JSON.parse(f.pieces ?? '[]')),
      attachments: [],
    } : null,
    fields: MEASUREMENTS, templates: TEMPLATES, pieces: PIECES,
    tailors: manage ? await tailors(env) : [],
    can_manage: manage,
  };
}

export async function show(env: Env, viewer: Viewer, reference: string) {
  return detail(env, await find(env, viewer, reference), viewer);
}

/** PATCH /production/{reference}/tailor: assigning, reassigning or unassigning is recorded in the order's history. */
export async function assign(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  const rules: RuleSet = [['tailor_id', ['present', 'nullable', 'integer', { name: 'exists', message: 'The selected :attribute is invalid.',
    check: async (value: unknown) => !!await env.DB.prepare("SELECT 1 FROM users WHERE id=? AND staff_role='tailor' AND staff_active=1").bind(phpIntval(value)).first() }]]];
  await validateOrThrow(rules, { data: input });
  const tailorId = input.tailor_id === null || input.tailor_id === undefined || phpIntval(input.tailor_id) === 0 ? null : phpIntval(input.tailor_id);
  const loaded = await find(env, viewer, reference);
  if (loaded.order.completed_at !== null) throw new ApiError(422, 'This order is already complete.');
  const o = loaded.order;
  if ((o.assigned_tailor_id ?? null) !== tailorId) {
    const tailor = tailorId === null ? null : await env.DB.prepare('SELECT id,name FROM users WHERE id=?').bind(tailorId).first<{ id: number; name: string }>();
    const previous = o._tailor_name ?? null;
    const ids = await saveOrder(env, o, { assigned_tailor_id: tailor?.id ?? null, assigned_at: tailor ? isoUtc() : null }, [{
      title: tailor ? (previous ? `Reassigned to ${tailor.name}` : `Assigned to ${tailor.name}`) : 'Tailor unassigned',
      explanation: previous ? `Previously with ${previous}.` : null, action_type: 'assignment',
    }], { where: 'assigned_tailor_id IS ?', binds: [o.assigned_tailor_id ?? null] });
    if (!ids) throw new ApiError(409, CHANGED);
  }
  return detail(env, await find(env, viewer, reference), viewer);
}

/** PATCH /production/{reference}/workflow: workroom steps, garment checks and notes; the front desk handles the rest. */
export async function workflow(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  await find(env, viewer, reference);
  await validateOrThrow(WORKFLOW_RULES, { data: input });
  const data = validated(WORKFLOW_RULES, input);
  if (!['advance', 'item_ready', 'note'].includes(String(data.action))) throw new ApiError(403, 'The front desk handles this from NY Office or NY Studio.');
  const { event, created } = await record(env, viewer, reference, data, PRODUCTION_DESK);
  if (created && event.stage_key === 'packaged' && event.action_type === 'advance') await notifyCouriers(env, event);
  await sendNotice(env, event.id);
  // Packed by production: back to the front desk for collection or delivery.
  if (created && event.stage_key === 'packaged' && event.action_type === 'advance') await queueStaffAlert(env, 'back_to_front_desk', event.id);
  const fresh = await env.DB.prepare('SELECT * FROM order_events WHERE id=?').bind(event.id).first<EventRow>();
  return { ...await detail(env, await find(env, viewer, reference), viewer), notification: fresh?.notified_at ? notice(fresh) : null };
}

/** POST /production/{reference}/return: back to the front desk with what needs fixing, until it is sent again. */
export async function sendBack(env: Env, viewer: Viewer, reference: string, input: InputBag) {
  const rules: RuleSet = [['reason', ['required', 'string', 'min:3', 'max:1000']]];
  await validateOrThrow(rules, { data: input });
  const reason = String(input.reason).trim();
  const { order } = await find(env, viewer, reference);
  if (isMade(order)) throw new ApiError(422, 'Production is already finished for this order.');
  // Back to the last front-desk stage, so sending it again approves and starts production afresh.
  const stage = order.category === 'Custom' && order.measurement_id ? 'measurements' : 'received';
  const status = stageLabel(stage);
  const ids = await saveOrder(env, order, {
    sent_to_production_at: null, sent_to_production_by_id: null, returned_from_production_at: isoUtc(), production_return_reason: reason, handed_to_front_desk_at: null,
    workflow_stage: stage, status, workflow_version: Number(order.workflow_version) + 1,
  }, [{ title: 'Returned from production', explanation: `${reason} (${await name(env, viewer)})`, action_type: 'production' }], { itemStatus: status, where: 'sent_to_production_at IS NOT NULL' });
  if (!ids) throw new ApiError(409, CHANGED);
  await queueStaffAlert(env, 'returned', ids[0]);
  return { returned: true };
}

/** POST /production/{reference}/to-reception: a finished order goes to reception unpackaged; reception packs it. */
export async function handToFrontDesk(env: Env, viewer: Viewer, reference: string) {
  const { order, items } = await find(env, viewer, reference);
  if (order.workflow_stage !== 'production_done' || order.completed_at !== null) throw new ApiError(422, 'Mark production done first. A packaged order is already with reception.');
  if (!items.length || items.some(item => item.completed_at === null)) throw new ApiError(422, 'Mark every garment ready before handing it to reception.');
  if (order.handed_to_front_desk_at !== null) throw new ApiError(409, 'This order is already with reception.');
  const ids = await saveOrder(env, order, { handed_to_front_desk_at: isoUtc(), workflow_version: Number(order.workflow_version) + 1 },
    [{ title: 'Sent to reception to package', explanation: `Not packaged (${await name(env, viewer)})`, action_type: 'production' }], { where: 'handed_to_front_desk_at IS NULL' });
  if (!ids) throw new ApiError(409, 'This order is already with reception.');
  await queueStaffAlert(env, 'to_package', ids[0]);
  return { handed: true };
}
