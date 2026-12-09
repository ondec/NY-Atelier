import type { Env } from '../../env';
import { ApiError,ValidationError } from '../../http/errors';
import { ExactLimiter } from '../../http/rate-limit';
import { sha256 } from '../../http/auth';
import { isoUtc,parseUtcTimestamp } from '../../db/dates';
import { isNoticeRecipient } from '../../mail/address';
import { recordNotificationFailure } from '../../notify/failures';
import { dummyHash,equal,hmac,needsRehash,passwordHash,passwordMatches,randomHex,randomCode,rejectLeakedPassword,sealDelivery,signingKey } from './crypto';

export type Customer={id:number;name:string;email:string|null;phone:string|null;password:string|null;email_verified_at:string|null;phone_verified_at:string|null;first_signed_in_at:string|null};
type Challenge={id:string;channel:string;destination:string;code_hash:string;link_hash:string|null;attempts:number;expires_at:string;consumed_at:string|null;password_hash:string|null};
export function apiDate(value:string|null){return value===null?null:new Date(parseUtcTimestamp(value)).toISOString().replace(/\.\d{3}Z$/,'+00:00');}
export function normalizePhone(value:string|null):string|null{
 if(value===null)return null;const raw=value.trim(),digits=raw.replace(/\D/g,'');let result:string;
 if(!digits)return null;
 if(raw.startsWith('+'))result=digits;else if(digits.startsWith('00'))result=digits.slice(2);else if(digits.startsWith('0')&&digits.length===10)result='233'+digits.slice(1);else if(digits.startsWith('233')&&digits.length===12)result=digits;else if(digits.length===9)result='233'+digits;else return null;
 return result.length>=8&&result.length<=15?'+'+result:null;
}
export function normalizeDestination(channel:string,value:string){if(channel==='phone')return normalizePhone(value);const email=value.trim().toLowerCase();return isNoticeRecipient(email)&&new TextEncoder().encode(email).length<=254?email:null;}
const error=(field:string,message:string)=>new ValidationError({[field]:[message]});
export async function customer(env:Env,id:number){const row=await env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(id).first<Customer>();if(!row)throw new ApiError(401,'Please sign in again.');return row;}
export async function profile(env:Env,id:number){
 const c=await customer(env,id);const result=await env.DB.batch([env.DB.prepare('SELECT 1 FROM passkeys WHERE user_id=? LIMIT 1').bind(id),env.DB.prepare('SELECT 1 FROM orders WHERE customer_id=? LIMIT 1').bind(id)]);
 const required=c.first_signed_in_at?isoUtc(parseUtcTimestamp(c.first_signed_in_at)+30*86400000):null;
 return {id:c.id,name:c.name,email:c.email,phone:c.phone,emailVerified:c.email_verified_at!==null,phoneVerified:c.phone_verified_at!==null,hasPassword:Boolean(c.password?.trim()),firstSignedInAt:apiDate(c.first_signed_in_at),passkey:{status:result[0].results.length?'enrolled':required&&parseUtcTimestamp(required)<Date.now()?'required':result[1].results.length?'offer':'not_yet',requiredFrom:apiDate(required)}};
}
export function eventStatement(env:Env,id:number|null,type:string,channel:string|null,details:unknown=[],ip:string|null=null){return env.DB.prepare('INSERT INTO customer_auth_events (customer_id,type,channel,details,ip,created_at,updated_at) VALUES (?,?,?,?,?,?,?) RETURNING id').bind(id,type,channel,JSON.stringify(details),ip,isoUtc(),isoUtc());}
export async function record(env:Env,id:number|null,type:string,channel:string|null,details:unknown=[],ip:string|null=null){return eventStatement(env,id,type,channel,details,ip).first<{id:number}>();}
export async function session(env:Env,id:number,channel:string,expectedPassword?:string|null){
 const secret=randomHex(),now=isoUtc(),expires=isoUtc(Date.now()+60*86400000);
 const row=await env.DB.prepare('INSERT INTO personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities,created_at,updated_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM customers WHERE id=?'+(expectedPassword===undefined?'':' AND password IS ?')+') RETURNING id').bind('App\\Models\\Customer',id,'NY customer · '+channel,await sha256(secret),JSON.stringify(['customer','channel:'+channel]),now,now,expires,id,...(expectedPassword===undefined?[]:[expectedPassword])).first<{id:number}>();
 if(!row)throw new ApiError(401,'Please sign in again.');
 return {token:row!.id+'|'+secret,expiresAt:apiDate(expires),customer:await profile(env,id)};
}
async function fallback(env:Env,id:number,channel:string,ip:string|null){
 if(!(await env.DB.prepare('SELECT 1 FROM passkeys WHERE user_id=? LIMIT 1').bind(id).first()))return;
 const entry=await record(env,id,'fallback_sign_in',channel,[],ip);
 const job={type:'customer.sign-in-alert' as const,id:'customer-alert-'+entry!.id,eventId:entry!.id};
 try{await env.NOTIFY.send(job);}catch{try{await recordNotificationFailure(env,await sha256(job.id),job);}catch{/* Sign-in remains successful if recording an alert also fails. */}console.warn('Customer security alert could not be queued.');}
}
export async function start(env:Env,channel:string,destination:string,ip:string|null,password:string|null=null){
 if(password!==null&&channel!=='email')throw error('password','Passwords can only be used with an email address.');
 const normalized=normalizeDestination(channel,destination);if(!normalized)throw error('destination',channel==='phone'?'Enter a valid phone number.':'Enter a valid email address.');
 const admission=await new ExactLimiter(env.DB).consume('customer-sign-in:'+await sha256(normalized),5,900);
 if(!admission.success)throw error('destination','Too many codes were requested. Please wait a few minutes and try again.');
 signingKey(env);
 // No SMS provider at launch. The array driver is confined to isolated tests, never a logging backdoor.
 if(channel==='phone' && !(env.APP_ENV==='test'&&env.CUSTOMER_SMS_DRIVER==='array'))throw new ApiError(503,'Service Unavailable');
 const id=crypto.randomUUID(),code=randomCode(),token=channel==='email'?randomHex():null;
 if(password!==null)await rejectLeakedPassword(env,password);
 const now=isoUtc(),expires=isoUtc(Date.now()+15*60000),hash=password!==null?await passwordHash(env,password):null;
 await env.DB.batch([
  env.DB.prepare('UPDATE customer_sign_in_challenges SET consumed_at=?,delivery_payload=NULL WHERE destination=? AND consumed_at IS NULL').bind(now,normalized),
  env.DB.prepare('INSERT INTO customer_sign_in_challenges (id,channel,destination,code_hash,link_hash,password_hash,expires_at,ip,created_at,updated_at,delivery_payload) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id,channel,normalized,await hmac(env,id+'|code|'+code),token?await hmac(env,id+'|link|'+token):null,hash,expires,ip,now,now,await sealDelivery(env,id,{code,token})),
 ]);
 if(channel==='email'){const job={type:'customer.sign-in-code' as const,id:'customer-code-'+id,challengeId:id};try{await env.NOTIFY.send(job);}catch{await recordNotificationFailure(env,await sha256(job.id),job);throw new ApiError(503,'Service Unavailable');}}
 const at=normalized.indexOf('@');const mask=channel==='phone'?normalized.slice(0,4)+'•'.repeat(Math.max(0,normalized.length-7))+normalized.slice(-3):Array.from(normalized.slice(0,at))[0]+'•'.repeat(Math.max(1,Array.from(normalized.slice(0,at)).length-1))+normalized.slice(at);
 // The password is bound to this client: verify() installs it only when the same binding comes back, so a
 // stranger who starts a sign-in for someone else's email cannot plant a password via the owner's emailed link.
 return {challengeId:id,channel,destination:mask,expiresAt:apiDate(expires),...(hash?{passwordBinding:await passwordBinding(env,id)}:{})};
}
const passwordBinding=(env:Env,challengeId:string)=>hmac(env,challengeId+'|password-binding');
export async function verify(env:Env,data:{challengeId:string;code:string|null;token:string|null;name:string|null;passwordBinding?:string|null},ip:string|null){
 const found=await env.DB.prepare('SELECT * FROM customer_sign_in_challenges WHERE id=?').bind(data.challengeId).first<Challenge>();
 // A start-time password applies only for the client that started this challenge (see start()).
 const bound=found?.password_hash!=null&&typeof data.passwordBinding==='string'&&equal(await passwordBinding(env,found.id),data.passwordBinding);
 const row=found?{...found,password_hash:bound?found.password_hash:null}:null;
 const expired=()=>error('code','This code has expired or was already used. Request a new one.');
 const locked=()=>error('code','Too many incorrect attempts. Request a new code.');
 if(!row||row.consumed_at||parseUtcTimestamp(row.expires_at)<Date.now())throw expired();
 if(row.attempts>=5)throw locked();
 const matches=data.code!==null?equal(row.code_hash,await hmac(env,row.id+'|code|'+data.code)):data.token!==null&&row.link_hash!==null&&equal(row.link_hash,await hmac(env,row.id+'|link|'+data.token));
 const now=isoUtc();
 if(!matches){
  const changed=await env.DB.prepare('UPDATE customer_sign_in_challenges SET attempts=attempts+1 WHERE id=? AND consumed_at IS NULL AND expires_at>=? AND attempts<5 RETURNING attempts').bind(row.id,now).first<{attempts:number}>();
  if(!changed)throw locked();const left=5-changed.attempts;throw error('code',left>0?`That code is not right. You have ${left} more ${left===1?'try':'tries'}.`:'Too many incorrect attempts. Request a new code.');
 }
 // A nonce assigned by the conditional claim gates EVERY write in this atomic D1 batch.
 // Losers cannot create/update a customer, revoke sessions or insert events.
 const nonce=randomHex(),name=data.name?.trim()||'New customer',email=row.channel==='email'?row.destination:null,phone=row.channel==='phone'?row.destination:null;
 const owner=`SELECT id FROM customers WHERE ${row.channel==='email'?'LOWER(email)':'phone_e164'}=? ORDER BY id LIMIT 1`;
 const guard='EXISTS (SELECT 1 FROM customer_sign_in_challenges WHERE id=? AND verification_nonce=?)';
 const proof=()=>[row.id,nonce];
 const out=await env.DB.batch([
  env.DB.prepare('UPDATE customer_sign_in_challenges SET consumed_at=?,updated_at=?,verification_nonce=?,delivery_payload=NULL WHERE id=? AND consumed_at IS NULL AND attempts<5 AND expires_at>=? RETURNING id').bind(now,now,nonce,row.id,now),
  env.DB.prepare(`INSERT INTO customers (name,email,phone,phone_e164,created_at,updated_at) SELECT ?,?,?,?,?,? WHERE ${guard} AND NOT EXISTS (${owner})`).bind(name,email,phone,phone,now,now,...proof(),row.destination),
  env.DB.prepare(`INSERT INTO customer_auth_events (customer_id,type,channel,details,ip,created_at,updated_at) SELECT id,CASE WHEN password IS NULL OR password='' THEN 'password_added' ELSE 'password_changed' END,'email','[]',?,?,? FROM customers WHERE id=(${owner}) AND ${guard} AND ? IS NOT NULL`).bind(ip,now,now,row.destination,...proof(),row.password_hash),
  env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id IN (SELECT id FROM customers WHERE id=(${owner}) AND password IS NOT NULL AND password<>'') AND ${guard} AND ? IS NOT NULL`).bind('App\\Models\\Customer',row.destination,...proof(),row.password_hash),
  env.DB.prepare(`UPDATE customers SET name=CASE WHEN trim(name)='' AND ? IS NOT NULL THEN ? ELSE name END,password=COALESCE(?,password),password_changed_at=CASE WHEN ? IS NOT NULL THEN ? ELSE password_changed_at END,${row.channel==='email'?'email_verified_at':'phone_verified_at'}=?,first_signed_in_at=COALESCE(first_signed_in_at,?),last_signed_in_at=?,updated_at=? WHERE id=(${owner}) AND ${guard}`).bind(data.name,data.name?.trim()??null,row.password_hash,row.password_hash,now,now,now,now,now,row.destination,...proof()),
  env.DB.prepare(`INSERT INTO customer_auth_events (customer_id,type,channel,details,ip,created_at,updated_at) SELECT id,'signed_in',?,?,?,?,? FROM customers WHERE id=(${owner}) AND ${guard}`).bind(row.channel,JSON.stringify({method:data.code!==null?'code':'link'}),ip,now,now,row.destination,...proof()),
  env.DB.prepare(`SELECT * FROM customers WHERE id=(${owner}) AND ${guard}`).bind(row.destination,...proof()),
 ]);
 if(!out[0].results.length)throw expired();const c=out.at(-1)!.results[0] as Customer;
 await fallback(env,c.id,row.channel,ip);return session(env,c.id,row.channel,c.password);
}
export async function login(env:Env,email:string,password:string,ip:string|null){
 const normalized=normalizeDestination('email',email),key='customer-password:'+await sha256(normalized??'');const limiter=new ExactLimiter(env.DB);
 if(!(await limiter.consume(key,8,900)).success)throw error('password','Too many attempts. Wait a few minutes, or sign in with an email code.');
 const c=normalized?await env.DB.prepare("SELECT * FROM customers WHERE LOWER(email)=? AND password IS NOT NULL ORDER BY id LIMIT 1").bind(normalized).first<Customer>():null;
 const candidate=c?.password??await dummyHash(env);const correct=await passwordMatches(password,candidate);
 if(!c||!correct){await record(env,c?.id??null,'password_failed','email',[],ip);throw error('password','That email and password do not match.');}
 await limiter.clear(key);const hash=needsRehash(env,c.password!)?await passwordHash(env,password):c.password;
 const now=isoUtc();const updated=await env.DB.prepare('UPDATE customers SET password=?,first_signed_in_at=COALESCE(first_signed_in_at,?),last_signed_in_at=?,updated_at=? WHERE id=? AND password=? RETURNING id').bind(hash,now,now,now,c.id,c.password).first();
 if(!updated)throw error('password','That email and password do not match.');
 await record(env,c.id,'signed_in','email',{method:'password'},ip);await fallback(env,c.id,'password',ip);return session(env,c.id,'password',hash);
}
export async function changePassword(env:Env,id:number,tokenId:number,current:string|null,password:string,ip:string|null){
 const c=await customer(env,id);
 if(c.password && (current===null||!await passwordMatches(current,c.password)))throw error('currentPassword','Your current password is not right.');
 if(!c.email?.trim()||c.email_verified_at===null)throw error('password','Confirm your email address first, then add a password.');
 await rejectLeakedPassword(env,password);
 const hash=await passwordHash(env,password),now=isoUtc();
 // The freshly salted hash gates dependent writes in this atomic batch.
 const results=await env.DB.batch([
  env.DB.prepare('UPDATE customers SET password=?,password_changed_at=?,updated_at=? WHERE id=? AND password IS ? RETURNING id').bind(hash,now,now,id,c.password),
  env.DB.prepare("DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND id<>? AND EXISTS (SELECT 1 FROM customers WHERE id=? AND password=?) AND ?=1").bind('App\\Models\\Customer',id,tokenId,id,hash,c.password?1:0),
  env.DB.prepare('INSERT INTO customer_auth_events (customer_id,type,channel,details,ip,created_at,updated_at) SELECT ?,?,\'email\',\'[]\',?,?,? WHERE EXISTS (SELECT 1 FROM customers WHERE id=? AND password=?)').bind(id,c.password?'password_changed':'password_added',ip,now,now,id,hash),
 ]);
 if(!results[0].results.length)throw new ApiError(409,'The account changed. Refresh and try again.');return {customer:await profile(env,id)};
}
