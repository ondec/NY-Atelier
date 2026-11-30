import type { CustomerAlertNotification,CustomerCodeNotification,Env } from '../env';
import { parseUtcTimestamp } from '../db/dates';
import { requirePublicHttpsUrl } from '../http/public-url';
import { ApiError } from '../http/errors';
import { isNoticeRecipient } from './address';
import { openDelivery } from '../modules/customers/crypto';
const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export async function customerMail(env:Env,job:CustomerCodeNotification|CustomerAlertNotification){
 if(job.type==='customer.sign-in-code'){
  const row=await env.DB.prepare('SELECT * FROM customer_sign_in_challenges WHERE id=?').bind(job.challengeId).first<{destination:string;channel:string;expires_at:string;consumed_at:string|null;delivery_payload:string|null}>();
  if(!row||row.consumed_at||parseUtcTimestamp(row.expires_at)<Date.now()||!row.delivery_payload)return null;
  if(row.channel!=='email'||!isNoticeRecipient(row.destination))return null;
  const secrets=await openDelivery(env,job.challengeId,row.delivery_payload);
  let base=env.CUSTOMER_SIGN_IN_PAGE??((env.APP_ENV==='local'||env.APP_ENV==='test')?'http://localhost/api/customer/auth/link':null);
  if(!base)throw new ApiError(503,'Service Unavailable');
  if(env.APP_ENV!=='local'&&env.APP_ENV!=='test')base=requirePublicHttpsUrl(base);
  const link=base+'?'+new URLSearchParams({challenge:job.challengeId,token:secrets.token!});
  const text=`Your sign-in code\n\nTap the button on the phone that has the NY Atelier app, or enter this code in the app.\n\n${secrets.code}\n\nSign in: ${link}\n\nThe link and code work once and expire in 15 minutes. Never share this code with anyone, including NY Atelier staff. If you didn’t ask to sign in, you can ignore this email.\n\nWith care, NY Atelier`;
  return {to:row.destination,subject:'NY Atelier · Your sign-in code is '+secrets.code,text,html:`<h1>Your sign-in code</h1><p>Tap the button on the phone that has the NY Atelier app, or enter this code in the app.</p><p><strong>${secrets.code}</strong></p><p><a href="${escape(link)}">Sign in</a></p><p>The link and code work once and expire in 15 minutes. Never share this code with anyone, including NY Atelier staff. If you didn’t ask to sign in, you can ignore this email.</p><p>With care, NY Atelier</p>`};
 }
 const row=await env.DB.prepare("SELECT c.email,e.channel FROM customer_auth_events e JOIN customers c ON c.id=e.customer_id WHERE e.id=? AND e.type='fallback_sign_in'").bind(job.eventId).first<{email:string|null;channel:string}>();if(!row?.email||!isNoticeRecipient(row.email))return null;
 const method=row.channel==='phone'?'with a one-time phone code':row.channel==='password'?'with your email and password':'with a one-time email code';const text=`New sign-in to your account\n\nSomeone signed in to your NY Atelier account ${method}.\n\nIf this was you, there’s nothing to do. If it wasn’t, contact NY Atelier straight away.\n\nWith care, NY Atelier`;
 return {to:row.email,subject:'NY Atelier · New sign-in to your account',text,html:'<h1>New sign-in to your account</h1><p>'+escape(text)+'</p>'};
}
