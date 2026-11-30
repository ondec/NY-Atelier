// OrderAlerts' staff emails for the production hand-offs (StaffOrderAlertMail) and ProductionBrief, the full
// brief in the production manager's "New in production" email. Like NY Production it leaves out prices and payments.
// Laravel sends these during the request; here the request queues one job per recipient and this builds the email.
import type { Env, StaffAlertKind, StaffAlertNotification } from '../env';
import { publicUrl, requirePublicHttpsUrl } from '../http/public-url';
import { offerings } from '../../../../packages/shared/order-workflows';
import { findOrderById } from '../modules/orders/service';
import { dateOnly, phpFormat, storeKey, type Loaded } from '../modules/orders/workflow';
import { MEASUREMENTS, TEMPLATES } from '../modules/records/fittings';
import { isNoticeRecipient } from './address';
import type { MailMessage } from './types';

export type Section = { title: string; rows?: [string, string][]; text?: string };
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Laravel's filled(): null and blank text are empty; "0" and 0 are filled. */
const filled = (value: unknown) => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '');
const rows = (entries: [string, unknown][]): [string, string][] => entries.filter(([, value]) => filled(value)).map(([key, value]) => [key, String(value)]);
const label = (key: string) => (MEASUREMENTS as Record<string, string>)[key] ?? key;
const lookup = <T>(record: Record<string, T>, key: unknown): T | undefined => typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;

/** PHP number_format($value, 2, '.', '') with trailing zeros removed. */
function number(value: number): string {
  const rounded = Math.sign(value) * Math.round(Math.abs(value) * 100 + Number.EPSILON) / 100;
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
/** Measurements are stored in centimetres; show them in the unit the fitting was taken in. */
const measure = (key: string, value: unknown, unit: string) =>
  key === 'weight' ? number(Number(value)) + ' kg' : number(unit === 'in' ? Number(value) / 2.54 : Number(value)) + ' ' + unit;

type Fitting = { id: number; measured_on: string | null; notes: string | null; garment_type: string | null; recorded_unit: string | null; values: string | null; additional_measurements: string | null; pieces: string | null };
const decode = (value: string | null, fallback: unknown) => { try { return JSON.parse(value ?? '') ?? fallback; } catch { return fallback; } };
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

function fittingSections(fitting: Fitting): Section[] {
  const unit = fitting.recorded_unit === 'in' ? 'in' : 'cm';
  const values: Record<string, unknown> = isObject(decode(fitting.values, {})) ? decode(fitting.values, {}) : {};
  const additional: unknown[] = Object.values(isObject(decode(fitting.additional_measurements, [])) ? decode(fitting.additional_measurements, []) : []);
  const pieces: unknown[] = Object.values(isObject(decode(fitting.pieces, [])) ? decode(fitting.pieces, []) : []);
  const template = lookup(TEMPLATES, fitting.garment_type);
  const sections: Section[] = [{ title: 'Fitting', rows: rows([
    ['Fitting', '#' + fitting.id],
    ['Measured on', fitting.measured_on ? phpFormat(dateOnly(fitting.measured_on)!, 'j F Y') : null],
    ['Garment', template?.name ?? fitting.garment_type],
    ['Measured in', unit === 'in' ? 'Inches' : 'Centimetres'],
  ]) }];
  if (filled(fitting.notes)) sections.push({ title: 'Fitting notes', text: String(fitting.notes) });
  // Insertion-ordered groups, as PHP arrays keep their keys in the order they were added.
  const groups = new Map<string, Map<string, string>>();
  const group = (title: string) => { if (!groups.has(title)) groups.set(title, new Map()); return groups.get(title)!; };
  const shown = new Set<string>();
  for (const { title, fields } of template?.groups ?? []) {
    const target = group(title);
    for (const key of fields) if (values[key] !== undefined && values[key] !== null) { target.set(label(key), measure(key, values[key], unit)); shown.add(key); }
  }
  for (const [key, value] of Object.entries(values)) if (!shown.has(key)) group('Measurements').set(label(key), measure(key, value, unit));
  for (const extra of additional) {
    if (isObject(extra) && extra.label != null && extra.value != null) group(filled(extra.group) ? String(extra.group) : 'Other measurements').set(String(extra.label), measure('', extra.value, unit));
  }
  for (const piece of pieces) {
    if (!isObject(piece)) continue;
    for (const [key, value] of Object.entries(isObject(piece.values) ? piece.values : {})) group(piece.title != null ? String(piece.title) : 'Piece').set(label(key), measure(key, value, unit));
  }
  for (const [title, entries] of groups) if (entries.size) sections.push({ title, rows: [...entries] });
  return sections;
}

/** ProductionBrief::sections: the order, customer, garments, specifications, fitting and delivery details. */
export async function productionBrief(env: Env, loaded: Loaded): Promise<Section[]> {
  const o = loaded.order;
  const sections: Section[] = [{ title: 'Order details', rows: rows([
    ['Service', lookup(offerings as Record<string, string>, o.service_offering) ?? null],
    ['Created', o.created_at ? phpFormat(String(o.created_at), 'j F Y') : null],
    ['Sent to production', o.sent_to_production_at ? phpFormat(String(o.sent_to_production_at), 'j F Y, H:i') : null],
    ['Sent by', o._sent_by_name], ['Expected ready', o.expected_completion_date ? phpFormat(dateOnly(o.expected_completion_date)!, 'j F Y') : null],
    ['Handover', o.fulfilment_method], ['Handover notes', o.handover_instructions],
  ]) }];
  const account = await env.DB.prepare('SELECT account_reference FROM customers WHERE id=?').bind(o.customer_id).first<{ account_reference: string | null }>();
  sections.push({ title: 'Customer', rows: rows([['Name', o._customer_name], ['Phone', o._customer_phone], ['Email', o._customer_email], ['Account', account?.account_reference]]) });
  const garments = loaded.items.map((item, index): [string, string] => [index + 1 + '.', item.garment_name + (filled(item.wearer_name) ? ' · for ' + item.wearer_name : '')]);
  if (garments.length) sections.push({ title: 'Garments', rows: garments });
  if (filled(o.specifications)) sections.push({ title: o.category === 'Alterations' ? 'Alterations needed' : 'Specifications', text: String(o.specifications) });
  if (o.measurement_id) {
    const fitting = await env.DB.prepare('SELECT id,measured_on,notes,garment_type,recorded_unit,"values",additional_measurements,pieces FROM customer_measurements WHERE id=?').bind(o.measurement_id).first<Fitting>();
    if (fitting) sections.push(...fittingSections(fitting));
  }
  if (o.fulfilment_method === 'Delivery') {
    const delivery = rows([['Recipient', o.delivery_recipient_name], ['Phone', o.delivery_phone], ['Address', o.delivery_address], ['Area', o.delivery_area],
      ['GPS code', o.delivery_gps_code], ['Directions', o.delivery_directions]]);
    if (delivery.length) sections.push({ title: 'Delivery', rows: delivery });
  }
  return sections;
}

/** config('staff.office_url'): NY Office's own origin, else the staff portal. */
function officeUrl(env: Env): string {
  if (!env.NY_OFFICE_ORIGIN) return publicUrl(env, 'NY_STAFF_PORTAL_URL');
  return env.APP_ENV === 'local' || env.APP_ENV === 'test' ? env.NY_OFFICE_ORIGIN.replace(/\/+$/, '') : requirePublicHttpsUrl(env.NY_OFFICE_ORIGIN);
}
/** The store's own front-desk inbox, else the shared one. */
export function frontDeskEmail(env: Env, loaded: Loaded): string | null {
  const own = storeKey(loaded.order) === 'rtw_store' ? env.NY_RTW_FRONT_DESK_EMAIL : storeKey(loaded.order) === 'atelier' ? env.NY_ATELIER_FRONT_DESK_EMAIL : undefined;
  return own || env.NY_FRONT_DESK_EMAIL || null;
}

const KINDS: Record<StaffAlertKind, (env: Env, loaded: Loaded) => { kicker: string; heading: string; body: string | null; url: string; button: string }> = {
  sent_to_production: (env, { order }) => ({
    kicker: 'New in production', heading: 'A new order is in production.',
    body: 'The front desk has sent this order to production. Everything production needs is below; assign a tailor and get it started.',
    url: officeUrl(env) + '/production?order=' + encodeURIComponent(order.reference), button: 'Open in NY Production',
  }),
  back_to_front_desk: (env, { order }) => ({
    kicker: 'Back from production', heading: 'Packed and ready for handover.',
    body: 'Production has finished and packed this order. Arrange the collection or delivery with the customer.',
    url: publicUrl(env, 'NY_STAFF_PORTAL_URL') + '/showroom?view=fittings&customer=' + order.customer_id, button: 'Open in NY Studio',
  }),
  to_package: env => ({
    kicker: 'To package', heading: 'Ready to package for handover.',
    body: 'Production has finished this order and sent it to reception unpackaged. Package it, then arrange the collection or delivery.',
    url: publicUrl(env, 'NY_STAFF_PORTAL_URL') + '/showroom?view=orders', button: 'Open in NY Studio',
  }),
  returned: (env, { order }) => ({
    kicker: 'Sent back by production', heading: 'Production needs more from the front desk.',
    // Sent again since: the reason is no longer current, so nothing is sent.
    body: filled(order.production_return_reason) && order.sent_to_production_at === null ? 'Production sent this order back: ' + String(order.production_return_reason) : null,
    url: publicUrl(env, 'NY_STAFF_PORTAL_URL') + '/showroom?view=fittings&customer=' + order.customer_id, button: 'Open in NY Studio',
  }),
};

export async function staffAlertMail(env: Env, job: StaffAlertNotification): Promise<MailMessage | null> {
  const event = await env.DB.prepare('SELECT order_id FROM order_events WHERE id=?').bind(job.eventId).first<{ order_id: number }>();
  const loaded = event ? await findOrderById(env, event.order_id) : null;
  if (!loaded) return null;
  const to = job.userId === null
    ? frontDeskEmail(env, loaded)
    : (await env.DB.prepare("SELECT email FROM users WHERE id=? AND staff_role='production' AND staff_active=1").bind(job.userId).first<{ email: string | null }>())?.email ?? null;
  if (!to || !isNoticeRecipient(to)) return null;
  const { kicker, heading, body, url, button } = KINDS[job.kind](env, loaded);
  if (body === null) return null;
  const o = loaded.order;
  const details = rows([
    ['Order', o.reference], ['Type', o.category], ['Customer', o._customer_name], ['Garments', loaded.items.map(item => item.garment_name).join(', ')],
    ['Expected', o.expected_completion_date ? phpFormat(dateOnly(o.expected_completion_date)!, 'j F Y') : null], ['Handover', o.fulfilment_method],
  ]).filter(([, value]) => value !== '0');
  const sections = job.kind === 'sent_to_production' ? await productionBrief(env, loaded) : [];
  const table = (entries: [string, string][]) => `<table role="presentation">${entries.map(([k, v]) => `<tr><td>${escape(k)}</td><td>${escape(v)}</td></tr>`).join('')}</table>`;
  const text = [kicker, heading, body, details.map(([k, v]) => `${k}: ${v}`).join('\n'),
    ...sections.map(s => [s.title, s.text ?? '', (s.rows ?? []).map(([k, v]) => `${k}: ${v}`).join('\n')].filter(Boolean).join('\n')),
    `${button}\n${url}`, 'With care, NY Atelier'].join('\n\n');
  const html = `<main><p>${escape(kicker)}</p><h1>${escape(heading)}</h1><p>${escape(body)}</p>${table(details)}`
    + sections.map(s => `<h2>${escape(s.title)}</h2>${s.text ? `<blockquote>${escape(s.text).replace(/\n/g, '<br>')}</blockquote>` : ''}${s.rows?.length ? table(s.rows) : ''}`).join('')
    + `<p><a href="${escape(url)}">${escape(button)}</a></p><p>With care, NY Atelier</p></main>`;
  return { to, subject: `NY Atelier · ${kicker} · ${o.reference}`, text, html };
}
