import type { Env,StaffNotification } from '../env';
import { isoUtc,parseUtcTimestamp } from '../db/dates';
import { publicUrl } from '../http/public-url';
import { isNoticeRecipient } from './address';
import { openDelivery } from '../modules/customers/crypto';
import { knownRole } from '../modules/staff/serialize';
import { ROLE_LABELS } from '../../../../packages/shared/permissions';
import { block,brand,layout } from './layout';
export async function staffMail(env:Env,job:StaffNotification){
 const kind=job.type==='staff.invitation'?'invitation':'password-reset';
 const row=await env.DB.prepare(`SELECT d.*,u.name,u.email,u.staff_role,u.staff_active,u.staff_deactivated_at FROM staff_mail_deliveries d JOIN users u ON u.id=d.user_id WHERE d.id=? AND d.kind=?`).bind(job.deliveryId,kind).first<{user_id:number;token_hash:string;payload:string;expires_at:string;destination:string;name:string;email:string;staff_role:string|null;staff_active:number;staff_deactivated_at:string|null}>();
 if(!row||row.staff_deactivated_at!==null||parseUtcTimestamp(row.expires_at)<=Date.now()||!knownRole(row.staff_role)||!isNoticeRecipient(row.email))return null;
 if(kind==='invitation'&&row.staff_active||kind==='password-reset'&&!row.staff_active)return null;
 const table=kind==='invitation'?'staff_activation_tokens':'staff_password_resets';
 const proof=await env.DB.prepare(`SELECT hash FROM ${table} WHERE user_id=? AND hash=? AND julianday(expires_at)>julianday(?)`).bind(row.user_id,row.token_hash,isoUtc()).first();if(!proof)return null;
 const {token}=await openDelivery(env,job.deliveryId,row.payload),base=publicUrl(env,'NY_STAFF_PORTAL_URL');
 const encodedEmail=encodeURIComponent(row.email).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 const url=kind==='invitation'?base+'/staff/activate#token='+token:base+'/staff/reset-password?next='+row.destination+'#token='+token+'&email='+encodedEmail;
 const subject=kind==='invitation'?'Set up your NY Atelier staff account':'Reset your NY Atelier staff password';
 const title=kind==='invitation'?'Welcome to NY Atelier, '+row.name+'.':'Reset your password';
 const detail=kind==='invitation'?`You’ve been given a staff account with ${ROLE_LABELS[row.staff_role]} access. Choose your own password to finish setting it up.`:`We received a request to reset the staff password for ${row.email}.`;
 const button=kind==='invitation'?'Set up my account':'Choose a new password';
 const expires=new Date(parseUtcTimestamp(row.expires_at)).toLocaleString('en-GB',{timeZone:'Africa/Accra'});
 const note=kind==='invitation'?`This link works once and expires ${expires} (Accra). If it has expired, ask the owner for a new invitation. If you weren’t expecting this email, you can ignore it and no account will be activated.`:'This link works once and expires in 60 minutes. If you didn’t ask for a reset, ignore this email: your password won’t change. After resetting, sign in again on each device with your new password.';
 const body=kind==='invitation'
  ?block.kicker('Your staff account')+block.title(title)+block.html(`You’ve been given a staff account with ${block.strong(ROLE_LABELS[row.staff_role])} access. Choose your own password to finish setting it up.`)+block.button(url,button)
   +block.details([['Access',ROLE_LABELS[row.staff_role]],['Link expires',expires+' (Accra)']])+block.note('This link works once. If it has expired, ask the owner for a new invitation. If you weren’t expecting this email, you can ignore it and no account will be activated.')
  :block.kicker('Staff account security')+block.title(title)+block.html(`We received a request to reset the staff password for ${block.strong(row.email)}. Choose a new password with the button below.`)+block.button(url,button)
   +block.note('This link works once and expires in 60 minutes. If you didn’t ask for a reset, ignore this email: your password won’t change.')+block.text('After resetting, sign in again on each device with your new password.');
 return {to:row.email,subject,text:`NY ATELIER\n\n${title}\n\n${detail}\n\n${button}\n${url}\n\n${note}\n\nWith care, NY Atelier`,html:layout(brand(env),body+block.signature())};
}
