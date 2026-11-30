// A port of Laravel's OrderWorkflow, OrderLocation and OrderProduction read side: the stages an order moves
// through, who may move it, and the order as staff and customers see it. Pure functions over loaded rows.
import type { Env } from '../../env';
import type { Permission } from '../../../../../packages/shared/permissions';
import { offerings, orderWorkflows as config } from '../../../../../packages/shared/order-workflows';
import { apiDate } from '../customers/service';

export type Row = Record<string, unknown>;
/** An order row with the joined names the serializer needs (see service.ts loadOrders). */
export type OrderRow = Row & {
  id: number; reference: string; category: string; status: string; workflow_stage: string | null; workflow_version: number;
  fulfilment_method: string | null; completed_at: string | null; customer_id: number;
  _customer_name: string; _customer_email: string | null; _customer_phone: string | null;
  _tailor_id: number | null; _tailor_name: string | null; _courier_id: number | null; _courier_name: string | null; _sent_by_name: string | null; _zone_name: string | null;
};
export type ItemRow = Row & { id: number; garment_name: string; wearer_name: string | null; status: string; completed_at: string | null; expected_completion_date: string | null };
export type EventRow = Row & {
  id: number; order_id: number; title: string; explanation: string | null; occurred_at: string; stage_key: string | null; action_type: string | null;
  client_visible: number | boolean; notified_at: string | null; external_channel: string | null; external_status: string | null;
};
export type Loaded = { order: OrderRow; items: ItemRow[]; events: EventRow[]; attachments: Row[] };
/** The signed-in staff member, for the checks Laravel makes with request()->user(). */
export type Viewer = { id: number; role: string | null; location: string | null; can: (permission: Permission) => boolean };
/** Where the request came from. NY Production (M6) passes productionDesk: true. */
export type Desk = { productionDesk: boolean };
export const OFFICE_DESK: Desk = { productionDesk: false };
/** Laravel's request()->is('api/demo/staff/production/*'). */
export const PRODUCTION_DESK: Desk = { productionDesk: true };

type StageKey = keyof typeof config.stages;
type StageConfig = { label: string; action: string; help: string; auto?: boolean; terminal?: boolean; note_required?: boolean; optional?: boolean };
export type Step = StageConfig & { key: string; phase: 'Preparation' | 'Handover'; in_production: boolean; notify: boolean };
export type DescribedStep = Omit<Step, 'action'> & { action: string | null; is_current: boolean; recorded_at: string | null; state: string; note?: string | null };

export const RECEPTION_STEPS = ['packaged', 'ready_collection', 'collected'];
export const PRODUCTION_CATEGORIES = ['Custom', 'Alterations'];
const CREATED_STEPS = ['advance', 'skip', 'created'];

const lookup = <T>(table: Record<string, T>, key: unknown): T | undefined => typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
export const preparation = (category: unknown): readonly string[] => lookup<readonly string[]>(config.preparation, category) ?? [];
export const productionStages = (category: unknown): readonly string[] => lookup<readonly string[]>(config.production, category) ?? [];
const handover = (method: unknown): readonly string[] => lookup<readonly string[]>(config.handover, method) ?? [];
export const stageConfig = (key: string): StageConfig | undefined => lookup<StageConfig>(config.stages, key);
export const isStage = (key: string): key is StageKey => stageConfig(key) !== undefined;
export const date = (value: unknown) => apiDate(value == null ? null : String(value));
/** Laravel's date cast then toDateString(). */
export const dateOnly = (value: unknown) => value == null ? null : String(value).slice(0, 10);
/** PHP truthiness for a database string: null, "" and "0" are false. */
const filledText = (value: unknown) => value !== null && value !== undefined && value !== '' && value !== '0';
const blank = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** PHP date() for the few patterns orders use ("D j M", "j M", "D j", "j F Y", "j F Y, H:i"), in UTC (Accra). */
export function phpFormat(value: string | number, pattern: string): string {
  const at = new Date(typeof value === 'number' ? value : (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00:00Z' : value.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? '' : 'Z')));
  return pattern.replace(/[DljMFYHi]/g, token => ({
    D: DAYS[at.getUTCDay()], l: FULL_DAYS[at.getUTCDay()], j: String(at.getUTCDate()), M: MONTHS[at.getUTCMonth()].slice(0, 3), F: MONTHS[at.getUTCMonth()], Y: String(at.getUTCFullYear()),
    H: String(at.getUTCHours()).padStart(2, '0'), i: String(at.getUTCMinutes()).padStart(2, '0'),
  })[token]!);
}

export function stage(order: OrderRow): string {
  if (filledText(order.workflow_stage)) return String(order.workflow_stage);
  const known = Object.entries(config.stages).find(([, value]) => value.label === order.status)?.[0];
  if (order.status === 'Order received') return 'received';
  switch (order.status) {
    case 'Collected': return 'collected';
    case 'Delivered': return 'delivered';
    case 'Cancelled': case 'Canceled': return 'cancelled';
    case 'Preparing': return 'received';
    case 'Your outfit is being made': case 'Adjustments in progress': case 'Final checks': case 'Final checks complete':
      return order.category === 'Ready-to-Wear' ? 'received' : 'in_production';
    default: return known || (order.completed_at ? (order.fulfilment_method === 'Delivery' ? 'delivered' : 'collected') : 'received');
  }
}

export function steps(order: OrderRow): Step[] {
  const prep = lookup<readonly string[]>(config.preparation, order.category) ?? ['received'];
  return [...prep, ...handover(order.fulfilment_method)].map(key => ({
    key, ...stageConfig(key)!,
    phase: preparation(order.category).includes(key) ? 'Preparation' : 'Handover',
    in_production: productionStages(order.category).includes(key),
    notify: (config.customer_notify as readonly string[]).includes(key),
  }));
}

export const storeKey = (order: OrderRow) => order.store !== null && order.store !== undefined ? String(order.store) : order.category === 'Ready-to-Wear' ? 'rtw_store' : 'atelier';
export function store(env: Env, order: OrderRow) {
  const key = storeKey(order);
  const details = lookup<Row>(config.stores, key) ?? {};
  const email = key === 'atelier' ? env.NY_ATELIER_FRONT_DESK_EMAIL : key === 'rtw_store' ? env.NY_RTW_FRONT_DESK_EMAIL : undefined;
  return { key, ...details, email: email ?? null } as { key: string; name: string; address: string; plus_code: string; map: string; email: string | null };
}
export function canHandOver(viewer: Viewer | null, order: OrderRow): boolean {
  if (!viewer) return false;
  if (viewer.can('orders.manage')) return true;
  return viewer.role === 'receptionist' && viewer.location !== null && viewer.location === storeKey(order);
}
export function canDispatch(viewer: Viewer | null, order: OrderRow): boolean {
  if (!viewer) return false;
  if (['owner', 'manager', 'operations'].includes(viewer.role ?? '')) return true;
  return viewer.role === 'receptionist' && viewer.location === 'rtw_store' && storeKey(order) === 'rtw_store';
}

/** Why the viewer may not move the order to next, or null if they may (OrderWorkflow::advanceBlock). */
export function advanceBlock(order: OrderRow, next: Step, viewer: Viewer | null, desk: Desk): string | null {
  if (next.auto) {
    return next.key === 'measurements'
      ? 'This step moves on its own when the customer’s fitting is linked to the order.'
      : 'This step moves on its own when the front desk sends the order to production.';
  }
  if (next.key === 'packaged' && order.handed_to_front_desk_at !== null && order.handed_to_front_desk_at !== undefined) {
    return desk.productionDesk ? 'Reception packs this order now.' : null;
  }
  if (!next.in_production) return desk.productionDesk ? 'The front desk records this step.' : null;
  if (order.sent_to_production_at === null || order.sent_to_production_at === undefined) return 'Send the order to production first.';
  return viewer?.can('production.manage') ? null : 'The production manager records this step in NY Production.';
}

export function receptionTask(order: OrderRow): string | null {
  if (order.completed_at !== null) return null;
  if (order.workflow_stage === 'packaged') return 'ready';
  const toPackage = order.category === 'Ready-to-Wear' ? order.workflow_stage === 'received' : order.handed_to_front_desk_at !== null && order.workflow_stage === 'production_done';
  return toPackage ? 'to_package' : null;
}
export function deliveryStatus(order: OrderRow) {
  if (order.fulfilment_method !== 'Delivery' || !['packaged', 'out_for_delivery', 'delivered'].includes(String(order.workflow_stage))) return null;
  const courier = order._courier_name ?? order.courier_name;
  const [key, label] = order.workflow_stage === 'delivered' ? ['delivered', 'Delivered'] : order.workflow_stage === 'out_for_delivery' ? ['out', 'Out for delivery']
    : order.assigned_courier_id ? ['collecting', 'Courier on the way to collect'] : ['waiting', 'Waiting for courier'];
  return { key, label, courier: order.assigned_courier_id ? courier : null, at: date(order.completed_at) };
}

export function currentNotice(loaded: Loaded): EventRow | undefined {
  const current = stage(loaded.order);
  const stageEvent = loaded.events.find(e => e.stage_key === current && CREATED_STEPS.includes(String(e.action_type)));
  return loaded.events.find(e => e.stage_key === current && e.notified_at !== null && (!stageEvent || e.id >= stageEvent.id));
}
export const notice = (event: EventRow) => ({ in_app: date(event.notified_at), channel: event.external_channel, status: event.external_status });

export type Described = ReturnType<typeof describeSteps> & Row;
function describeSteps(loaded: Loaded, staff: boolean) {
  const { order, events } = loaded;
  let all: Step[] = steps(order);
  if (!staff) all = all.map(step => ({ ...step, help: lookup<string>(config.customer_help, step.key) ?? step.help }));
  const current = stage(order);
  const index = all.findIndex(step => step.key === current);
  const closed = order.completed_at !== null || current === 'cancelled';
  const described: DescribedStep[] = all.map((step, position) => {
    const event = events.find(e => (e.stage_key === step.key && CREATED_STEPS.includes(String(e.action_type))) || (e.stage_key === null && e.title === step.label));
    // A stage after the current one is upcoming even if it was recorded before (e.g. a delivery moved to another day).
    const reached = index < 0 || position <= index;
    const moved = step.key === 'out_for_delivery' && !reached && filledText(order.delivery_due_by) && events.some(e => e.title === 'Delivery moved');
    return {
      ...step, is_current: step.key === current, recorded_at: reached && event ? date(event.occurred_at) : null,
      state: event && reached ? (event.action_type === 'skip' ? 'skipped' : 'recorded') : reached ? 'unrecorded' : 'upcoming',
      note: moved ? 'Moved to ' + phpFormat(dateOnly(order.delivery_due_by)!, 'D j M') : null,
    };
  });
  return { all, current, index, closed, described };
}

/** OrderWorkflow::describe. staff adds notification detail; manage is whether the viewer may update the order. */
export function describe(loaded: Loaded, staff: boolean, manage: boolean, viewer: Viewer | null, desk: Desk = OFFICE_DESK) {
  const { order, events } = loaded;
  const { all, current, index, closed, described } = describeSteps(loaded, staff);
  const latest = events.find(e => e.notified_at !== null);
  const next = !closed && index >= 0 ? all[index + 1] ?? null : null;
  const blocked = next ? advanceBlock(order, next, viewer, desk) : null;
  // Reception records the hand-over steps (packaged, ready for collection, collected) for its own store.
  const reception = !manage && staff && next !== null && RECEPTION_STEPS.includes(next.key) && canHandOver(viewer, order);
  const result = {
    version: order.workflow_version, current, closed, legacy: order.workflow_stage === null,
    steps: described as (DescribedStep | Row)[], next: next as Step | Row | null,
    can_manage: manage,
    can_advance: (manage || reception) && next !== null && blocked === null,
    advance_blocked: (manage || reception) && next !== null ? blocked : null,
    can_cancel: manage && !closed && current !== 'out_for_delivery',
    can_edit_handover: manage && !closed,
    can_change_method: manage && !closed && current !== 'out_for_delivery',
    can_mark_items: manage && !closed && preparation(order.category).includes(current) && current !== 'packaged',
    ...(staff ? {
      notification_route: order._customer_email ? 'email' : order._customer_phone ? 'sms' : 'no_contact',
      latest_notification: latest ? notice(latest) : null,
      current_notification: (() => { const event = currentNotice(loaded); return event ? notice(event) : null; })(),
    } : {}),
  };
  return staff ? result : forCustomer(result);
}

/** Customers see In production and Production done as one "In production" step. */
function forCustomer<T extends { steps: (DescribedStep | Row)[]; current: string; closed: boolean; next: unknown }>(described: T): T {
  const grouped = config.production_customer_group as readonly string[];
  const result: Row[] = [];
  let group: number | null = null;
  for (const step of described.steps as DescribedStep[]) {
    if (!grouped.includes(step.key)) { result.push(step); continue; }
    if (group === null) {
      group = result.length;
      result.push({ key: 'production', ...config.production_customer_step, action: null, phase: 'Preparation', in_production: true, is_current: false, recorded_at: step.recorded_at, state: step.state });
    }
    result[group].is_current = result[group].is_current || step.is_current;
    result[group].recorded_at ??= step.recorded_at;
  }
  const position = result.findIndex(step => step.is_current === true);
  return { ...described, steps: result, current: grouped.includes(described.current) ? 'production' : described.current, next: described.closed || position < 0 ? null : result[position + 1] ?? null };
}

/** OrderProduction: whether the order is with the workroom and who may send it there. */
export function isFinished(order: OrderRow): boolean {
  if (order.completed_at !== null) return true;
  return order.workflow_stage === 'packaged' || !preparation(order.category).includes(String(order.workflow_stage));
}
export function isMade(order: OrderRow): boolean {
  if (isFinished(order)) return true;
  const prep = preparation(order.category), current = prep.indexOf(String(order.workflow_stage)), done = prep.indexOf('production_done');
  return current >= 0 && done >= 0 && current >= done;
}
export function missing(order: OrderRow): string[] {
  const result: string[] = [];
  if (order.category === 'Custom' && !order.measurement_id) result.push('Link the customer’s fitting.');
  if (blank(order.specifications)) result.push(order.category === 'Alterations' ? 'Describe the alterations for production.' : 'Write the specifications for production.');
  return result;
}
export function canPrepare(viewer: Viewer, order: OrderRow): boolean {
  return PRODUCTION_CATEGORIES.includes(order.category) && order.completed_at === null && (order.sent_to_production_at ?? null) === null
    && (viewer.can('sales') || viewer.can('orders.manage') || (order.created_by_id !== null && order.created_by_id !== undefined && order.created_by_id === viewer.id));
}
function production(order: OrderRow, viewer: Viewer | null) {
  if (!PRODUCTION_CATEGORIES.includes(order.category)) return null;
  const prepare = viewer !== null && canPrepare(viewer, order);
  const sent = order.sent_to_production_at ?? null;
  return {
    sent_at: date(sent), sent_by: order._sent_by_name ?? null, returned_at: date(order.returned_from_production_at ?? null),
    return_reason: order.production_return_reason ?? null, finished: sent !== null && isMade(order),
    missing: sent ? [] : missing(order), can_prepare: prepare, can_send: prepare && missing(order).length === 0,
  };
}
/** OrderInspiration: who may change and who may see an order's photos and videos. */
export function canChangeInspiration(viewer: Viewer, order: OrderRow): boolean {
  return viewer.can('orders.manage') || viewer.can('production.manage') || (order.category === 'Alterations' && viewer.can('alterations.create')) || canPrepare(viewer, order);
}
export function canViewInspiration(viewer: Viewer, order: OrderRow): boolean {
  return viewer.can('orders.read') || viewer.can('production.manage') || (viewer.can('production') && order.assigned_tailor_id === viewer.id);
}

const visible = (event: EventRow) => event.client_visible === 1 || event.client_visible === true;
/** OrderWorkflow::serialize. staff adds internal detail (delivery, specifications, inspiration, private notes). */
export function serialize(env: Env, loaded: Loaded, staff: boolean, manage: boolean = staff, viewer: Viewer | null = null, desk: Desk = OFFICE_DESK) {
  const { order: o, items, events } = loaded;
  return {
    ...(staff ? {
      measurement_id: o.measurement_id, customer_id: o.customer_id,
      delivery: o.fulfilment_method === 'Delivery' && filledText(o.delivery_address) ? {
        recipient_name: o.delivery_recipient_name, phone: o.delivery_phone, address: o.delivery_address, area: o.delivery_area,
        gps_code: o.delivery_gps_code, directions: o.delivery_directions, latitude: o.delivery_latitude, longitude: o.delivery_longitude,
      } : null,
      specifications: o.specifications,
      assigned_tailor: o._tailor_id !== null ? { id: o._tailor_id, name: o._tailor_name } : null,
      assigned_at: date(o.assigned_at),
      assigned_courier: o._courier_id !== null ? { id: o._courier_id, name: o._courier_name } : null,
      production: production(o, viewer),
      can_dispatch: canDispatch(viewer, o),
      attachments: loaded.attachments.map(file => ({ id: file.id, name: file.name, mime_type: file.mime_type, size: file.size })),
    } : {}),
    reception: receptionTask(o),
    store: store(env, o),
    delivery_status: deliveryStatus(o),
    delivery_promise: o.fulfilment_method === 'Delivery' && filledText(o.delivery_due_by)
      ? { zone_id: o.delivery_zone_id, area: o._zone_name ?? null, from: dateOnly(o.delivery_due_from), by: dateOnly(o.delivery_due_by) } : null,
    reference: o.reference, category: o.category, original_category: o.original_category, customer_name: o._customer_name,
    source: o.source, status: o.status, service_offering: lookup<string>(offerings, o.service_offering) ?? null,
    consultation_id: o.consultation_id, expected_completion_date: dateOnly(o.expected_completion_date),
    date_change_explanation: o.date_change_explanation, fulfilment_method: o.fulfilment_method, fulfilment_status: o.fulfilment_status,
    handover_instructions: o.handover_instructions, courier_name: o.courier_name, tracking_reference: o.tracking_reference,
    payment_status: o.payment_status, client_action: o.client_action,
    completed_at: date(o.completed_at), is_complete: o.completed_at !== null, item_count: items.length,
    completed_item_count: items.filter(item => item.completed_at !== null).length,
    items: items.map(item => ({ id: item.id, garment_name: item.garment_name, wearer_name: item.wearer_name, status: item.status, is_ready: item.completed_at !== null, expected_completion_date: dateOnly(item.expected_completion_date) })),
    workflow: describe(loaded, staff, manage, viewer, desk),
    timeline: events.filter(event => staff || visible(event)).map(event => ({
      id: event.id, title: event.title, explanation: event.explanation, occurred_at: date(event.occurred_at),
      stage_key: event.stage_key, action_type: event.action_type, notified_at: date(event.notified_at),
      ...(staff ? { client_visible: visible(event), notification: event.notified_at ? notice(event) : null } : {}),
    })),
  };
}
