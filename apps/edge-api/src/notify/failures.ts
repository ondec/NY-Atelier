import type { AppointmentNotification,Env } from '../env';
import { isoUtc } from '../db/dates';
import { isNoticeRecipient } from '../mail/address';
import { sendGraphMail } from '../mail/graph';

export async function recordNotificationFailure(env:Env,id:string,job?:AppointmentNotification):Promise<void> {
  await env.DB.prepare('INSERT INTO notification_failures (id,consultation_id,version,kind,failed_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
    .bind(id,job?.consultationId??null,job?.version??null,job?.kind??null,isoUtc()).run();
}
export async function alertNotificationFailure(env:Env,id:string):Promise<boolean> {
  const row=await env.DB.prepare('SELECT * FROM notification_failures WHERE id=?').bind(id).first<{id:string;consultation_id:string|null;version:number|null;kind:string|null;alerted_at:string|null}>();
  if(!row || row.alerted_at)return true;
  try {
    const to=env.NOTIFICATION_ALERT_EMAIL;
    if(!to || !isNoticeRecipient(to))throw new Error('Staff alert mailbox unavailable');
    const text=`A customer notification could not be delivered. Review the appointment in NY Office.\nFailure reference: ${row.id}\nAppointment: ${row.consultation_id??'unrecognized job'}\nVersion: ${row.version??'unknown'}\nKind: ${row.kind??'unknown'}`;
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
