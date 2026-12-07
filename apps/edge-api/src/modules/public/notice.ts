import type { AppointmentNotification,Env } from '../../env';
import { sha256 } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { publicUrl } from '../../http/public-url';
import { isNoticeRecipient } from '../../mail/address';
import { renderAppointment } from '../../mail/appointment';
import { brand } from '../../mail/layout';
import { recordNotificationFailure } from '../../notify/failures';
import type { AppointmentRow } from './data';

export async function replyToken(id:string,key:string):Promise<string> {
  // config('app.key') is the literal Laravel setting, INCLUDING its base64: prefix.
  const hmac=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const bytes=await crypto.subtle.sign('HMAC',hmac,new TextEncoder().encode('consultation-reply|'+id));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export function readable(date:string,time:string):string {
  const value=new Date(`${date}T${time}:00Z`);
  const weekday=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Accra',weekday:'long'}).format(value);
  const month=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Accra',month:'long'}).format(value);
  return `${weekday} ${value.getUTCDate()} ${month} · ${time}`;
}
function noticeRow(env:Env,id:string) {
  return env.DB.prepare('SELECT c.*,COALESCE(u.email,c.contact_email) AS email,COALESCE(u.name,c.contact_name) AS name FROM consultations c LEFT JOIN customers u ON u.id=c.customer_id WHERE c.id=?').bind(id).first<AppointmentRow & {email:string|null;name:string|null}>();
}

// Resolve private content only during delivery, and never send superseded times.
export async function appointmentMail(env:Env,job:AppointmentNotification) {
  const row=await noticeRow(env,job.consultationId);
  if(!row || row.version!==job.version || row.status!==(job.kind==='confirmed'?'confirmed':'awaiting-customer'))return null;
  if(!row.email || !isNoticeRecipient(row.email))return null;
  if(!env.APP_KEY)throw new ApiError(503,'Service Unavailable');
  const website=publicUrl(env,'NY_CUSTOMER_WEBSITE_URL');
  const first=(row.name??'').split(' ')[0].trim();
  const link=website+'/appointment/reply?'+new URLSearchParams({id:row.id,token:await replyToken(row.id,env.APP_KEY)});
  return {to:row.email,...renderAppointment({kind:job.kind,name:first!==''&&first!=='New'?first:null,purpose:row.purpose,meeting:row.method==='virtual'?'Video call':'In person',
    when:job.kind==='confirmed'?readable(row.confirmedDate!,row.confirmedTime!):null,
    options:job.kind==='options'?(row.options?JSON.parse(row.options):[]).map((o:{date:string;time:string})=>readable(o.date,o.time)):[],link},brand(env))};
}
export async function queueAppointmentNotice(env:Env,id:string,kind:'confirmed'|'options',expectedVersion?:number):Promise<void> {
  let job:AppointmentNotification|undefined;
  try {
    const row=await noticeRow(env,id);
    if(expectedVersion!==undefined&&row?.version!==expectedVersion)return;
    if(!row?.email || !isNoticeRecipient(row.email))return;
    job={type:'appointment.email',id:`appointment-${id}-${row.version}-${kind}`,consultationId:id,version:row.version,kind};
    await env.NOTIFY.send(job);
  } catch {
    // Preserve action success; retain enqueue failures for the scheduled staff alert sweep.
    if(job)try{await recordNotificationFailure(env,await sha256(job.id),job);}catch{/* Static log below is the final fallback. */}
    console.warn('Appointment notification could not be queued.');
  }
}
