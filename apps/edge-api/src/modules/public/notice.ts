import type { Env } from '../../env';
import { isNoticeRecipient } from '../../mail/address';
import { renderAppointment } from '../../mail/appointment';
import { phpTruthy,type AppointmentRow } from './data';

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
export async function queueAppointmentNotice(env:Env,id:string,kind:'confirmed'|'options'):Promise<void> {
  try {
    const row=await env.DB.prepare('SELECT c.*,COALESCE(u.email,c.contact_email) AS email,COALESCE(u.name,c.contact_name) AS name FROM consultations c LEFT JOIN customers u ON u.id=c.customer_id WHERE c.id=?').bind(id).first<AppointmentRow & {email:string|null;name:string|null}>();
    if(!row?.email || !isNoticeRecipient(row.email))return;
    if(!env.APP_KEY)throw new Error('Appointment signing is unavailable');
    const first=(row.name??'').split(' ')[0].trim();
    const link=(phpTruthy(env.NY_CUSTOMER_WEBSITE_URL)?env.NY_CUSTOMER_WEBSITE_URL!:'http://localhost:5173').replace(/\/+$/,'')+'/appointment/reply?'+new URLSearchParams({id,token:await replyToken(id,env.APP_KEY)});
    const mail={to:row.email,...renderAppointment({kind,name:first!==''&&first!=='New'?first:null,purpose:row.purpose,meeting:row.method==='virtual'?'Video call':'In person',
      when:kind==='confirmed'?readable(row.confirmedDate!,row.confirmedTime!):null,
      options:kind==='options'?(row.options?JSON.parse(row.options):[]).map((o:{date:string;time:string})=>readable(o.date,o.time)):[],link})};
    await env.NOTIFY.send({type:'appointment.email',id:`appointment-${id}-${row.version}-${kind}`,mail});
  } catch {
    // As in Laravel, notification problems cannot roll back an already recorded appointment.
    // Never log an exception, recipient, reply URL, key or message body.
    console.warn('Appointment notification could not be queued.');
  }
}
