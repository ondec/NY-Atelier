// OrderCustomerNotice and OrderAlerts::readyForCourier on the Worker. The request claims the update and hands it
// to the queue; the consumer (mail/order.ts) sends the email or SMS. As in M3, "submitted" means the queue
// accepted it: a later delivery failure retries, then the dead-letter queue marks the update "failed".
import type { Env, StaffAlertKind } from '../../env';
import { isoUtc } from '../../db/dates';
import { envFlag } from '../../http/laravel-input';
import { isNoticeRecipient } from '../../mail/address';
import { delivers } from '../staff/service';
import type { EventRow } from './workflow';

const IN_FLIGHT = "('submitted','submitting')";
/** Email needs order emails switched on and a delivering mailer; SMS needs the gateway endpoint and token. */
export function channelReady(env: Env, channel: 'email' | 'sms' | null): boolean {
  if (channel === 'email') {
    try { return envFlag(env.ORDER_UPDATE_EMAIL_ENABLED) && delivers(env); } catch { return false; }
  }
  return channel === 'sms' && !!env.ORDER_UPDATE_SMS_ENDPOINT && !!env.ORDER_UPDATE_SMS_TOKEN;
}

/** Claims a customer update and queues it. Nothing happens for events without a customer notice. */
export async function sendNotice(env: Env, eventId: number): Promise<void> {
  const event = await env.DB.prepare(`SELECT e.id,e.order_id,e.notified_at,e.external_status,c.email,c.phone FROM order_events e
    JOIN orders o ON o.id=e.order_id JOIN customers c ON c.id=o.customer_id WHERE e.id=?`).bind(eventId)
    .first<{ id: number; order_id: number; notified_at: string | null; external_status: string | null; email: string | null; phone: string | null }>();
  if (!event || !event.notified_at || ['submitted', 'submitting'].includes(event.external_status ?? '')) return;
  const now = isoUtc();
  const newer = 'EXISTS (SELECT 1 FROM order_events n WHERE n.order_id=order_events.order_id AND n.id>order_events.id AND n.notified_at IS NOT NULL)';
  // A newer customer update replaces this one (e.g. the order moved on before this was sent).
  const superseded = await env.DB.prepare(`UPDATE order_events SET external_status='superseded', updated_at=? WHERE id=? AND ${newer}
    AND (external_status IS NULL OR external_status NOT IN ${IN_FLIGHT})`).bind(now, event.id).run();
  if (superseded.meta.changes > 0) return;
  const channel = event.email ? 'email' : event.phone ? 'sms' : null;
  const configured = channelReady(env, channel);
  const status = !channel ? 'no_contact' : !configured ? 'not_connected' : 'submitting';
  const claimed = await env.DB.prepare(`UPDATE order_events SET external_channel=?, external_status=?, updated_at=? WHERE id=? AND external_status NOT IN ${IN_FLIGHT} AND NOT ${newer}`)
    .bind(channel, status, now, event.id).run();
  if (claimed.meta.changes !== 1 || !configured) return;
  let queued = true;
  try { await env.NOTIFY.send({ type: 'order.update', id: 'order-event-' + event.id, eventId: event.id }); } catch { queued = false; }
  await env.DB.prepare("UPDATE order_events SET external_status=?, updated_at=? WHERE id=? AND external_status='submitting'").bind(queued ? 'submitted' : 'failed', isoUtc(), event.id).run();
}

/** Packaged for delivery and no courier yet: tell each active courier it is ready to collect from the store. */
export async function notifyCouriers(env: Env, event: EventRow): Promise<void> {
  const order = await env.DB.prepare('SELECT fulfilment_method,assigned_courier_id FROM orders WHERE id=?').bind(event.order_id).first<{ fulfilment_method: string | null; assigned_courier_id: number | null }>();
  if (!order || order.fulfilment_method !== 'Delivery' || order.assigned_courier_id !== null) return;
  try { if (!delivers(env)) return; } catch { return; }
  const couriers = await env.DB.prepare("SELECT id,email FROM users WHERE staff_role='courier' AND staff_active=1 AND email IS NOT NULL ORDER BY id").all<{ id: number; email: string }>();
  const jobs = couriers.results.filter(user => isNoticeRecipient(user.email))
    .map(user => ({ body: { type: 'order.courier-ready' as const, id: `order-courier-${event.id}-${user.id}`, eventId: event.id, userId: user.id } }));
  if (!jobs.length) return;
  // Laravel logs and carries on when this email fails; the order update itself has already been saved.
  try { await env.NOTIFY.sendBatch(jobs); } catch { console.error('Courier ready-for-pick-up alerts could not be queued.'); }
}

/**
 * OrderAlerts' production hand-off emails: production managers for a new order in production, otherwise the store's
 * front desk. Queued one per recipient after the change is saved; like Laravel, a failure here never fails the request.
 */
export async function queueStaffAlert(env: Env, kind: StaffAlertKind, eventId: number): Promise<void> {
  try { if (!delivers(env)) return; } catch { return; }
  const recipients: (number | null)[] = kind === 'sent_to_production'
    ? (await env.DB.prepare("SELECT id,email FROM users WHERE staff_role='production' AND staff_active=1 AND email IS NOT NULL ORDER BY id").all<{ id: number; email: string }>())
      .results.filter(user => isNoticeRecipient(user.email)).map(user => user.id)
    : [null];
  const jobs = recipients.map(userId => ({ body: { type: 'order.staff-alert' as const, id: `order-alert-${eventId}-${userId ?? 'desk'}`, kind, eventId, userId } }));
  if (!jobs.length) return;
  try { await env.NOTIFY.sendBatch(jobs); } catch { console.error('Order alert emails could not be queued.'); }
}
