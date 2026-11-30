// Queue consumers for order messages: the customer's order update (OrderUpdateMail or the SMS gateway) and the
// courier "ready for pick-up" alert (StaffOrderAlertMail). Laravel sends these during the request; here they
// are sent from the queue, so a failure retries instead of being lost.
import type { CourierReadyNotification, Env, OrderUpdateNotification } from '../env';
import { isoUtc } from '../db/dates';
import { publicUrl } from '../http/public-url';
import { findOrderById } from '../modules/orders/service';
import { describe, phpFormat, store, dateOnly, type Loaded } from '../modules/orders/workflow';
import { isNoticeRecipient } from './address';
import { MailDeliveryError, sendGraphMail } from './graph';
import type { MailMessage } from './types';

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const paragraphs = (value: string) => escape(value).replace(/\n/g, '<br>');

/** The order's progress for the email: every customer stage, ticked when done, the current one marked, the rest to come. */
export function timeline(loaded: Loaded) {
  const described = describe(loaded, false, false, null) as { steps: { label: string; is_current: boolean; state: string; recorded_at: string | null; note?: string | null }[] };
  return described.steps.map(step => ({
    label: step.label,
    state: step.is_current ? 'current' : step.state === 'recorded' || step.state === 'unrecorded' ? 'done' : step.state === 'skipped' ? 'skipped' : 'upcoming',
    date: step.recorded_at ? phpFormat(step.recorded_at, 'j M') : null,
    note: step.note ?? null,
  }));
}
/** When a delivery order should arrive, until it is delivered: "Expected delivery: Tue 2 – Thu 3 Dec". */
export function expectedDelivery(loaded: Loaded): string | null {
  const o = loaded.order;
  if (o.fulfilment_method !== 'Delivery' || !o.delivery_due_by || o.completed_at || o.status === 'cancelled') return null;
  const by = dateOnly(o.delivery_due_by)!, from = dateOnly(o.delivery_due_from);
  if (!from || from === by) return 'Expected delivery: ' + phpFormat(by, 'D j M');
  return 'Expected delivery: ' + phpFormat(from, from.slice(0, 7) === by.slice(0, 7) ? 'D j' : 'D j M') + ' – ' + phpFormat(by, 'D j M');
}
type Event = { id: number; order_id: number; title: string; explanation: string | null; stage_key: string | null; action_type: string | null; external_channel: string | null; external_status: string | null; external_delivered_at: string | null };
export function updateMessage(env: Env, event: Event, loaded: Loaded): string {
  let message = event.action_type === 'notify' ? event.explanation ?? '' : event.title + (event.explanation ? ' · ' + event.explanation : '');
  if (event.stage_key === 'ready_collection') {
    // Tell the customer which store to collect from.
    const s = store(env, loaded.order);
    message += ` · Collect from ${s.name}, ${s.address} (${s.plus_code}). Directions: ${s.map}`;
  }
  return message;
}
export function orderUpdateMail(to: string, reference: string, update: string, instructions: string | null, steps: ReturnType<typeof timeline>, expected: string | null): MailMessage {
  const marks: Record<string, string> = { done: '✓', current: '●', skipped: '–', upcoming: ' ' };
  const lines = steps.map(step => `${marks[step.state]} ${step.label}${step.state === 'current' ? ' (now)' : ''}${step.note ?? step.date ? ' · ' + (step.note ?? step.date) : ''}`);
  const text = [`Order ${reference}`, 'An update on your order', update, expected, instructions ? 'Handover information\n' + instructions : null,
    steps.length ? 'Your order so far\n' + lines.join('\n') : null, 'Open the NY Atelier app to see your order and its progress at any time.', 'With care, NY Atelier'].filter(Boolean).join('\n\n');
  const rows = steps.map(step => `<tr><td>${step.state === 'done' ? '&#10003;' : step.state === 'current' ? '&#9679;' : step.state === 'skipped' ? '&#8211;' : '&nbsp;'}</td><td>${escape(step.label)}${step.state === 'current' ? ' <strong>Now</strong>' : ''}${step.note ?? step.date ? '<br>' + escape(step.note ?? step.date ?? '') : ''}</td></tr>`).join('');
  const html = `<main><p>Order ${escape(reference)}</p><h1>An update on your order</h1><p>${paragraphs(update)}</p>${expected ? `<p><strong>${escape(expected)}</strong></p>` : ''}`
    + (instructions ? `<div><p><strong>Handover information</strong></p><p>${paragraphs(instructions)}</p></div>` : '')
    + (steps.length ? `<table role="presentation"><tr><td colspan="2">Your order so far</td></tr>${rows}</table>` : '')
    + '<p>Open the NY Atelier app to see your order and its progress at any time.</p><p>With care, NY Atelier</p></main>';
  return { to, subject: `NY Atelier · Order ${reference} update`, text, html };
}

/** Sends one customer order update. Returns without sending when it was already sent or no longer applies. */
export async function deliverOrderUpdate(env: Env, job: OrderUpdateNotification): Promise<void> {
  const event = await env.DB.prepare('SELECT * FROM order_events WHERE id=?').bind(job.eventId).first<Event>();
  if (!event || event.external_delivered_at || !['submitted', 'submitting'].includes(event.external_status ?? '')) return;
  const loaded = await findOrderById(env, event.order_id);
  if (!loaded) return;
  const o = loaded.order, message = updateMessage(env, event, loaded), expected = expectedDelivery(loaded);
  if (event.external_channel === 'email') {
    if (!o._customer_email || !isNoticeRecipient(o._customer_email)) return;
    await sendGraphMail(env, orderUpdateMail(o._customer_email, o.reference, message, (o.handover_instructions as string | null) ?? null, timeline(loaded), expected));
  } else if (event.external_channel === 'sms') {
    if (!o._customer_phone || !env.ORDER_UPDATE_SMS_ENDPOINT || !env.ORDER_UPDATE_SMS_TOKEN) throw new MailDeliveryError();
    const text = 'NY Atelier · ' + o.reference + ' · ' + message + (o.handover_instructions ? '\n' + o.handover_instructions : '') + (expected ? '\n' + expected : '');
    const response = await fetch(env.ORDER_UPDATE_SMS_ENDPOINT, {
      method: 'POST', signal: AbortSignal.timeout(4000),
      headers: { Authorization: 'Bearer ' + env.ORDER_UPDATE_SMS_TOKEN, 'Idempotency-Key': 'order-event-' + event.id, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ to: o._customer_phone, message: text }),
    });
    if (!response.ok) throw new MailDeliveryError();
  } else return;
  await env.DB.prepare('UPDATE order_events SET external_delivered_at=?, external_status=?, updated_at=? WHERE id=? AND external_delivered_at IS NULL').bind(isoUtc(), 'submitted', isoUtc(), event.id).run();
}
/** The dead-letter queue gave up on this update: show staff it failed, as Laravel does when sending throws. */
export async function failOrderUpdate(env: Env, job: OrderUpdateNotification): Promise<void> {
  await env.DB.prepare("UPDATE order_events SET external_status='failed', updated_at=? WHERE id=? AND external_delivered_at IS NULL AND external_status IN ('submitted','submitting')").bind(isoUtc(), job.eventId).run();
}

/** OrderAlerts::readyForCourier, one email per active courier. */
export async function courierReadyMail(env: Env, job: CourierReadyNotification): Promise<MailMessage | null> {
  const event = await env.DB.prepare('SELECT order_id FROM order_events WHERE id=?').bind(job.eventId).first<{ order_id: number }>();
  const user = await env.DB.prepare("SELECT email FROM users WHERE id=? AND staff_role='courier' AND staff_active=1").bind(job.userId).first<{ email: string | null }>();
  if (!event || !user?.email || !isNoticeRecipient(user.email)) return null;
  const loaded = await findOrderById(env, event.order_id);
  if (!loaded || loaded.order.fulfilment_method !== 'Delivery' || loaded.order.assigned_courier_id !== null || loaded.order.workflow_stage !== 'packaged') return null;
  const o = loaded.order, s = store(env, o);
  const details: [string, string][] = ([
    ['Order', o.reference], ['Type', o.category], ['Customer', o._customer_name], ['Garments', loaded.items.map(item => item.garment_name).join(', ')],
    ['Expected', o.expected_completion_date ? phpFormat(dateOnly(o.expected_completion_date)!, 'j F Y') : ''], ['Handover', o.fulfilment_method ?? ''],
  ] as [string, string][]).filter(([, value]) => value !== '' && value !== '0');
  const heading = `Waiting at the ${s.name}.`, body = `This order is packed and ready. Collect it from the ${s.name} (${s.address}) and deliver it.`;
  const url = publicUrl(env, 'NY_STAFF_PORTAL_URL') + '/deliveries';
  const text = ['Ready for pick-up', heading, body, details.map(([k, v]) => `${k}: ${v}`).join('\n'), `Open Deliveries\n${url}`, 'With care, NY Atelier'].join('\n\n');
  const html = `<main><p>Ready for pick-up</p><h1>${escape(heading)}</h1><p>${escape(body)}</p><table role="presentation">${details.map(([k, v]) => `<tr><td>${escape(k)}</td><td>${escape(v)}</td></tr>`).join('')}</table><p><a href="${escape(url)}">Open Deliveries</a></p><p>With care, NY Atelier</p></main>`;
  return { to: user.email, subject: `NY Atelier · Ready for pick-up · ${o.reference}`, text, html };
}
