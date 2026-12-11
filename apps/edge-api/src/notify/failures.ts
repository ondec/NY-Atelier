import type { AppointmentNotification,CourierReadyNotification,CustomerAlertNotification,CustomerCodeNotification,Env,OrderUpdateNotification,PaymentReceiptNotification,SaleReceiptNotification,StaffAlertNotification,StaffNotification } from '../env';
import { isoUtc } from '../db/dates';
import { isNoticeRecipient } from '../mail/address';
import { sendGraphMail } from '../mail/graph';

export async function recordNotificationFailure(env:Env,id:string,job?:AppointmentNotification|CustomerCodeNotification|CustomerAlertNotification|StaffNotification|OrderUpdateNotification|CourierReadyNotification|StaffAlertNotification|PaymentReceiptNotification|SaleReceiptNotification):Promise<void> {
  const appointment=job?.type==='appointment.email'?job:null;
  const reference=job?.type==='order.payment-receipt'?job.entryId:job?.type==='sale.receipt'?job.saleId:job?.type==='order.update'||job?.type==='order.courier-ready'||job?.type==='order.staff-alert'?String(job.eventId):job?.type==='customer.sign-in-code'?job.challengeId:job?.type==='customer.sign-in-alert'?String(job.eventId):job?.type==='staff.invitation'||job?.type==='staff.password-reset'?job.deliveryId:appointment?.consultationId??null;
  await env.DB.prepare('INSERT INTO notification_failures (id,consultation_id,version,kind,failed_at,job_type,reference_id) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
    .bind(id,appointment?.consultationId??null,appointment?.version??null,appointment?.kind??null,isoUtc(),job?.type??null,reference).run();
}
export async function alertNotificationFailure(env:Env,id:string):Promise<boolean> {
  const row=await env.DB.prepare('SELECT * FROM notification_failures WHERE id=?').bind(id).first<{id:string;consultation_id:string|null;version:number|null;kind:string|null;reference_id:string|null;job_type:string|null;alerted_at:string|null}>();
  if(!row || row.alerted_at)return true;
  try {
    const to=env.NOTIFICATION_ALERT_EMAIL;
    if(!to || !isNoticeRecipient(to))throw new Error('Staff alert mailbox unavailable');
    const text=`${row.job_type==='operations.backup'?'A scheduled D1 backup failed.':'An NY Atelier notification could not be delivered.'} Contact the operator with the failure reference below.\nFailure reference: ${row.id}\nJob: ${row.job_type??'unrecognized job'}\nReference: ${row.reference_id??row.consultation_id??'unknown'}\nVersion: ${row.version??'unknown'}\nKind: ${row.kind??'unknown'}`;
    const escaped=text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
    await sendGraphMail(env,{to,subject:'NY Atelier · Notification delivery failed',text,html:'<pre>'+escaped+'</pre>'});
    await env.DB.prepare('UPDATE notification_failures SET alerted_at=? WHERE id=?').bind(isoUtc(),id).run();
    return true;
  } catch {
    // No provider errors, addresses, message bodies or customer values in logs.
    console.error('Notification delivery failure recorded; staff alert pending.');
    return false;
  }
}
export async function alertNotificationFailures(env:Env):Promise<void> {
  const rows=await env.DB.prepare('SELECT id FROM notification_failures WHERE alerted_at IS NULL ORDER BY failed_at LIMIT 100').all<{id:string}>();
  for(const row of rows.results)if(!await alertNotificationFailure(env,row.id))break;
}
