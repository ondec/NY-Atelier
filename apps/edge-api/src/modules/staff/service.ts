import type { Env,Principal,StaffNotification } from '../../env';
import { sha256,tokenCan } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { ExactLimiter } from '../../http/rate-limit';
import { isoUtc,parseUtcTimestamp } from '../../db/dates';
import { publicUrl } from '../../http/public-url';
import { canAssign,isTeamRole,permissionsFor,ROLE_LABELS,TEAM_ROLES } from '../../../../../packages/shared/permissions';
import { dummyHash,equal,passwordHash,passwordMatches,randomHex,rejectLeakedPassword,sealDelivery,signingKey } from '../customers/crypto';
import { recordNotificationFailure } from '../../notify/failures';
import { apiDate,knownRole,members,profile,type StaffUser } from './serialize';
import { challenge as twoStepChallenge,enabled as twoStepEnabled } from './two-factor';

export const REQUEST_MESSAGE='If this email belongs to an active staff account, a password reset link will arrive shortly. Check your inbox and spam folder.';
export const INVALID_MESSAGE='This password reset link is invalid or expired. Request a new link.';
const invalidSetup=()=>new ApiError(422,'This account setup link is invalid or expired. Ask for a new one.');
const invalidReset=()=>new ApiError(422,INVALID_MESSAGE);
// Per-email sign-in limit across all networks: 10 attempts in 15 minutes (plan §5).
export const STAFF_EMAIL_LIMIT=10,STAFF_EMAIL_WINDOW=900;
export const staffEmailKey=(emailHash:string)=>'staff-login-email:'+emailHash;
export const userType='App\\Models\\User';
const roles=Object.keys(ROLE_LABELS).map(r=>"'"+r+"'").join(',');
const invitable=TEAM_ROLES.map(r=>"'"+r+"'").join(',');
export function delivers(env:Env){const driver=env.MAIL_MAILER??(['local','test'].includes(env.APP_ENV)?'array':'microsoft-graph');if(!['array','log','microsoft-graph'].includes(driver))throw new ApiError(503,'Service Unavailable');return driver==='microsoft-graph';}
function invitationExpiry(env:Env){const hours=env.NY_STAFF_INVITATION_HOURS===undefined?72:Number(env.NY_STAFF_INVITATION_HOURS);if(!Number.isSafeInteger(hours)||hours<1||!Number.isFinite(Date.now()+hours*3600000)||hours*3600000>8e15-Date.now())throw new ApiError(503,'Service Unavailable');return isoUtc(Date.now()+hours*3600000);}
export async function user(env:Env,id:number){return env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first<StaffUser>();}
export async function staff(env:Env,p:Principal){const u=p.kind==='staff'?await user(env,p.id):null;if(!u||!u.staff_active||!knownRole(u.staff_role)||!tokenCan(p,'staff'))throw new ApiError(403,'Sign in with your staff account.');return u;}
async function teamStaff(env:Env,p:Principal){const actor=await staff(env,p);if(!permissionsFor(actor.staff_role).includes('team'))throw new ApiError(403,'This action is unauthorized.');return actor;}
const marker=(nonce:string)=>({sql:'EXISTS (SELECT 1 FROM users WHERE staff_mutation_nonce=?)',args:[nonce]});
export type Guard={sql:string;args:unknown[]};
function actorGuard(actor:StaffUser,p:Principal):Guard{return {sql:`EXISTS (SELECT 1 FROM users a JOIN personal_access_tokens s ON s.tokenable_id=a.id AND s.tokenable_type=? WHERE a.id=? AND a.staff_auth_version=? AND a.staff_active=1 AND s.id=? AND (s.expires_at IS NULL OR julianday(s.expires_at)>=julianday(?)))`,args:[userType,actor.id,actor.staff_auth_version,p.tokenId,isoUtc()]};}
async function mutation(env:Env,u:StaffUser,set:string,values:unknown[],guard:Guard,dependents:(g:Guard)=>D1PreparedStatement[]){
 const nonce=crypto.randomUUID(),g=marker(nonce);
 // The first guarded write claims this exact account state. Every dependent write is
 // tied to its nonce in the same atomic batch; no read/await/write transaction.
 return env.DB.batch([env.DB.prepare(`UPDATE users SET ${set},staff_auth_version=staff_auth_version+1,staff_mutation_nonce=? WHERE id=? AND staff_auth_version=? AND (${guard.sql})`).bind(...values,nonce,u.id,u.staff_auth_version,...guard.args),...dependents(g),env.DB.prepare('SELECT id FROM users WHERE staff_mutation_nonce=?').bind(nonce)]);
}
const succeeded=(batch:D1Result[])=>batch[batch.length-1].results.length>0;
export function session(env:Env,u:StaffUser,hash:string,guard:Guard){const now=isoUtc();return env.DB.prepare(`INSERT INTO personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities,expires_at,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE ${guard.sql} RETURNING id`).bind(userType,u.id,'NY staff session',hash,'["staff"]',isoUtc(Date.now()+8*3600000),now,now,...guard.args);}
export function sessionBody(u:StaffUser,id:number,secret:string){return {token:id+'|'+secret,staff:profile(u),expiresIn:28800};}
export async function login(env:Env,email:string,password:string,ip:string|null,bearer?:string){
 const limiter=new ExactLimiter(env.DB),key='staff-login:'+await sha256(email.toLowerCase()+'|'+(ip??''));
 if(!(await limiter.consume(key,5,60)).success)throw new ApiError(429,'Too many sign-in attempts. Please try again in a minute.');
 // Deliberate addition to Laravel (plan §5): an exact, global limit per email across every network.
 // Every attempt is admitted atomically before bcrypt; success clears it, so it counts failures in practice.
 const perEmail=await limiter.consume(staffEmailKey(await sha256(email.trim().toLowerCase())),STAFF_EMAIL_LIMIT,STAFF_EMAIL_WINDOW);
 if(!perEmail.success)throw new ApiError(429,'Too many sign-in attempts. Please try again in a minute.',{'Retry-After':String(perEmail.retryAfter)});
 const u=await env.DB.prepare('SELECT * FROM users WHERE LOWER(email)=? ORDER BY id LIMIT 1').bind(email.toLowerCase()).first<StaffUser>();
 const denied=()=>new ApiError(401,'The email or password is incorrect, or staff access is unavailable.');
 const usable=Boolean(u&&u.staff_active&&knownRole(u.staff_role)&&typeof u.password==='string'&&u.password.startsWith('$2'));
 // Unknown, inactive and invited accounts still pay one real bcrypt check, so timing reveals nothing.
 const correct=await passwordMatches(password,usable?u!.password:await dummyHash(env));
 if(!u||!usable||!correct)throw denied();
 // Two-step accounts get a short-lived challenge here; the session is issued only after the code (two-factor.ts).
 if(await twoStepEnabled(env,u.id))return twoStepChallenge(env,u);
 const secret=randomHex(),hash=await sha256(secret),guard={sql:'EXISTS (SELECT 1 FROM users WHERE id=? AND staff_auth_version=? AND password=? AND staff_active=1)',args:[u.id,u.staff_auth_version,u.password]};
 const statements=[session(env,u,hash,guard)];
 if(bearer){const pipe=bearer.indexOf('|'),validId=pipe<0||/^\d+$/.test(bearer.slice(0,pipe));if(validId){const oldHash=await sha256(pipe<0?bearer:bearer.slice(pipe+1));statements.push(env.DB.prepare(`DELETE FROM personal_access_tokens WHERE token=? ${pipe<0?'':'AND id=?'} AND EXISTS (SELECT 1 FROM personal_access_tokens WHERE token=?)`).bind(oldHash,...(pipe<0?[]:[bearer.slice(0,pipe)]),hash));}}
 const result=await env.DB.batch(statements),row=result[0].results[0] as {id:number}|undefined;if(!row)throw denied();await limiter.clear(key);await limiter.clear(staffEmailKey(await sha256(email.trim().toLowerCase())));return sessionBody(u,row.id,secret);
}
async function activation(env:Env,token:string){const hash=await sha256(token),row=await env.DB.prepare('SELECT user_id,expires_at FROM staff_activation_tokens WHERE hash=?').bind(hash).first<{user_id:number;expires_at:string}>();if(!row||parseUtcTimestamp(row.expires_at)<=Date.now())throw invalidSetup();const u=await user(env,row.user_id);if(!u)throw new ApiError(404,'No query results for model [App\\Models\\User].');if(!knownRole(u.staff_role)||u.staff_active||u.staff_deactivated_at!==null)throw new ApiError(422,'This setup link is no longer available.');return {u,hash};}
export async function preview(env:Env,token:string){const {u}=await activation(env,token);return {name:u.name,email:u.email,role:u.staff_role};}
export async function activate(env:Env,token:string,password:string){
 const {u,hash}=await activation(env,token);await rejectLeakedPassword(env,password);const newHash=await passwordHash(env,password),secret=randomHex(),sessionHash=await sha256(secret),now=isoUtc();
 const result=await mutation(env,u,'password=?,staff_active=1,email_verified_at=?,updated_at=?',[newHash,now,now],{sql:'staff_active=0 AND staff_deactivated_at IS NULL AND EXISTS (SELECT 1 FROM staff_activation_tokens WHERE user_id=users.id AND hash=? AND julianday(expires_at)>julianday(?))',args:[hash,now]},g=>[
  env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND ${g.sql}`).bind(userType,u.id,...g.args),
  env.DB.prepare(`DELETE FROM staff_activation_tokens WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args),
  env.DB.prepare(`DELETE FROM staff_mail_deliveries WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args),session(env,u,sessionHash,g)]);
 if(!succeeded(result))throw invalidSetup();const issued=result[result.length-2].results[0] as {id:number};return sessionBody((await user(env,u.id))!,issued.id,secret);
}
async function payload(env:Env,token:string){
 const id=crypto.randomUUID(),hash=await sha256(token);return {id,hash,sealed:delivers(env)?await sealDelivery(env,id,{code:'',token}):null};
}
function deliveryStatement(env:Env,p:{id:string;hash:string;sealed:string|null},userId:number,kind:string,expires:string,g:Guard,destination='office'){
 return env.DB.prepare(`INSERT INTO staff_mail_deliveries (id,user_id,kind,token_hash,payload,destination,expires_at) SELECT ?,?,?,?,?,?,? WHERE ${g.sql}`).bind(p.id,userId,kind,p.hash,p.sealed!,destination,expires,...g.args);
}
async function enqueue(env:Env,job:StaffNotification){try{await env.NOTIFY.send(job);return true;}catch{await recordNotificationFailure(env,await sha256(job.id),job);return false;}}
export async function forgot(env:Env,email:string,destination:string){
 if(!delivers(env))return;
 // Misconfigured deployment settings fail closed for every address, before lookup.
 publicUrl(env,'NY_STAFF_PORTAL_URL');signingKey(env);
 try {
 const u=await env.DB.prepare(`SELECT * FROM users WHERE LOWER(email)=? AND staff_active=1 AND staff_deactivated_at IS NULL AND staff_role IN (${roles}) ORDER BY id LIMIT 1`).bind(email.toLowerCase()).first<StaffUser>();if(!u)return;
 const token=randomHex(),now=isoUtc(),expires=isoUtc(Date.now()+3600000),p=await payload(env,token);
 const result=await mutation(env,u,'updated_at=?',[now],{sql:`staff_active=1 AND staff_deactivated_at IS NULL AND staff_role IN (${roles}) AND NOT EXISTS (SELECT 1 FROM staff_password_resets WHERE user_id=users.id AND julianday(created_at)>julianday(?))`,args:[isoUtc(Date.now()-60000)]},g=>[
 env.DB.prepare(`DELETE FROM staff_mail_deliveries WHERE user_id=? AND kind='password-reset' AND ${g.sql}`).bind(u.id,...g.args),
 env.DB.prepare(`INSERT INTO staff_password_resets (user_id,hash,created_at,expires_at) SELECT ?,?,?,? WHERE ${g.sql} ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash,created_at=excluded.created_at,expires_at=excluded.expires_at`).bind(u.id,p.hash,now,expires,...g.args),deliveryStatement(env,p,u.id,'password-reset',expires,g,destination)]);
 if(succeeded(result))await enqueue(env,{type:'staff.password-reset',id:'staff-reset-'+p.id,deliveryId:p.id});
 }catch{ /* Keep recovery generic; never log an address or provider failure. */ }
}
export async function reset(env:Env,email:string,token:string,password:string){
 const u=await env.DB.prepare(`SELECT * FROM users WHERE LOWER(email)=? AND staff_active=1 AND staff_deactivated_at IS NULL AND staff_role IN (${roles}) ORDER BY id LIMIT 1`).bind(email.toLowerCase()).first<StaffUser>();if(!u)throw invalidReset();
 const proof=await env.DB.prepare('SELECT hash,expires_at FROM staff_password_resets WHERE user_id=?').bind(u.id).first<{hash:string;expires_at:string}>(),hash=await sha256(token);if(!proof||parseUtcTimestamp(proof.expires_at)<=Date.now()||!equal(hash,proof.hash))throw invalidReset();
 await rejectLeakedPassword(env,password);
 const newHash=await passwordHash(env,password),now=isoUtc();
 const result=await mutation(env,u,'password=?,remember_token=?,updated_at=?',[newHash,randomHex(30),now],{sql:`staff_active=1 AND staff_deactivated_at IS NULL AND staff_role IN (${roles}) AND EXISTS (SELECT 1 FROM staff_password_resets WHERE user_id=users.id AND hash=? AND julianday(expires_at)>julianday(?))`,args:[hash,now]},g=>[
 env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND ${g.sql}`).bind(userType,u.id,...g.args),env.DB.prepare(`DELETE FROM staff_activation_tokens WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args),env.DB.prepare(`DELETE FROM staff_password_resets WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args),env.DB.prepare(`DELETE FROM staff_mail_deliveries WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args)]);
 if(!succeeded(result))throw invalidReset();
 // A completed reset proves the owner has the mailbox, so lift any sign-in lock on this email.
 await new ExactLimiter(env.DB).clear(staffEmailKey(await sha256(email.trim().toLowerCase())));
 return {message:'Your password has been reset. Sign in with your new password.'};
}

export async function directory(env:Env,p:Principal){const actor=await teamStaff(env,p);return {members:await members(env,actor),emailDelivery:delivers(env),invitableRoles:TEAM_ROLES.filter(r=>canAssign(actor.staff_role,r)).map(id=>({id,label:ROLE_LABELS[id]}))};}
async function target(env:Env,id:number){return env.DB.prepare('SELECT u.* FROM staff_members m JOIN users u ON u.id=m.user_id WHERE m.id=?').bind(id).first<StaffUser>();}
export async function change(env:Env,p:Principal,memberId:number,action:'role'|'deactivate'|'reactivate',role?:string,location?:string|null){
 const actor=await teamStaff(env,p);if(role&&!canAssign(actor.staff_role,role))throw new ApiError(403,'You can only assign roles with no more access than your own.');const u=await target(env,memberId);
 if(!u)throw new ApiError(404,'This team member has no staff account.');if(u.id===actor.id)throw new ApiError(409,'You can’t change your own access.');if(!isTeamRole(u.staff_role))throw new ApiError(409,'This account can’t be changed from NY Office.');if(!canAssign(actor.staff_role,u.staff_role))throw new ApiError(403,'You can’t change an account with more access than your own.');
 if(action==='deactivate'&&u.staff_deactivated_at!==null)throw new ApiError(409,'This account is already deactivated.');if(action==='reactivate'&&u.staff_deactivated_at===null)throw new ApiError(409,'This account is not deactivated.');
 const now=isoUtc(),set=action==='role'?'staff_role=?,staff_location=?,updated_at=?':action==='deactivate'?'email_verified_at=CASE WHEN staff_active=1 AND email_verified_at IS NULL THEN ? ELSE email_verified_at END,staff_active=0,staff_deactivated_at=?,updated_at=?':'staff_deactivated_at=NULL,staff_active=CASE WHEN email_verified_at IS NOT NULL THEN 1 ELSE 0 END,updated_at=?';
 const values=action==='role'?[role,role==='receptionist'?(location??u.staff_location??'atelier'):null,now]:action==='deactivate'?[now,now,now]:[now];
 const result=await mutation(env,u,set,values,actorGuard(actor,p),g=>action==='role'?[env.DB.prepare(`UPDATE staff_members SET job_title=?,updated_at=? WHERE user_id=? AND ${g.sql}`).bind(ROLE_LABELS[role as keyof typeof ROLE_LABELS],now,u.id,...g.args)]:action==='deactivate'?[
 env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND ${g.sql}`).bind(userType,u.id,...g.args),...['staff_activation_tokens','staff_password_resets','staff_mail_deliveries'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args))]:[]);
 if(!succeeded(result))throw new ApiError(409,'This account changed. Refresh and try again.');return {member:(await members(env,actor)).find(m=>m.user_id===u.id)!};
}
export async function invite(env:Env,p:Principal,data:{name:string;email:string;role:string;location:string|null}){
 const actor=await teamStaff(env,p);if(!canAssign(actor.staff_role,data.role))throw new ApiError(403,'You can only invite roles with no more access than your own.');
 const email=data.email.toLowerCase().trim(),existing=await env.DB.prepare('SELECT * FROM users WHERE LOWER(email)=? ORDER BY id LIMIT 1').bind(email).first<StaffUser>();
 if(existing&&!existing.staff_active&&isTeamRole(existing.staff_role)&&!canAssign(actor.staff_role,existing.staff_role))throw new ApiError(403,'You can’t change this account.');
 if(existing?.staff_deactivated_at!==null&&existing)throw new ApiError(409,'This person’s account is deactivated. Reactivate it from Team instead.');if(existing?.staff_active)throw new ApiError(409,'Someone with this email already has an active staff account. Their access was not changed.');if(existing&&!isTeamRole(existing.staff_role))throw new ApiError(409,'This email belongs to another kind of account. No access was changed.');
 const base=publicUrl(env,'NY_STAFF_PORTAL_URL');if(delivers(env))signingKey(env);
 if(await env.DB.prepare('SELECT 1 FROM staff_members WHERE name=? AND (user_id IS NULL OR user_id<>?)').bind(data.name,existing?.id??0).first())throw new ApiError(409,`Someone on Team is already called ${data.name}. Use a different name, or remove the old entry from Team first.`);
 const token=randomHex(),hash=await sha256(token),expires=invitationExpiry(env),now=isoUtc(),nonce=crypto.randomUUID(),g=marker(nonce),a=actorGuard(actor,p),id=crypto.randomUUID(),sealed=delivers(env)?await sealDelivery(env,id,{code:'',token}):null;
 const statements:D1PreparedStatement[]=[];
 if(!existing)statements.push(env.DB.prepare(`INSERT INTO users (name,email,password,staff_role,staff_active,created_at,updated_at) SELECT ?,?,'!',?,0,?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE LOWER(email)=?) AND ${a.sql}`).bind(data.name,email,data.role,now,now,email,...a.args));
 statements.push(env.DB.prepare(`UPDATE users SET name=?,staff_role=?,staff_location=?,staff_auth_version=staff_auth_version+1,staff_mutation_nonce=?,updated_at=? WHERE LOWER(email)=? AND staff_auth_version=? AND staff_active=0 AND staff_deactivated_at IS NULL AND staff_role IN (${invitable}) AND ${a.sql}`).bind(data.name,data.role,data.role==='receptionist'?(data.location??existing?.staff_location??'atelier'):null,nonce,now,email,existing?.staff_auth_version??0,...a.args));
 statements.push(env.DB.prepare(`INSERT INTO staff_members (user_id,name,job_title,salary_eligible,sort_order,created_at,updated_at) SELECT id,name,?,0,200,?,? FROM users WHERE staff_mutation_nonce=? ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,job_title=excluded.job_title,updated_at=excluded.updated_at`).bind(ROLE_LABELS[data.role as keyof typeof ROLE_LABELS],now,now,nonce));
 statements.push(env.DB.prepare(`INSERT INTO staff_activation_tokens (user_id,hash,expires_at) SELECT id,?,? FROM users WHERE staff_mutation_nonce=? ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash,expires_at=excluded.expires_at`).bind(hash,expires,nonce));
 statements.push(env.DB.prepare(`DELETE FROM staff_mail_deliveries WHERE kind='invitation' AND user_id IN (SELECT id FROM users WHERE staff_mutation_nonce=?)`).bind(nonce));
 if(sealed)statements.push(env.DB.prepare('INSERT INTO staff_mail_deliveries (id,user_id,kind,token_hash,payload,expires_at) SELECT ?,id,?,?,?,? FROM users WHERE staff_mutation_nonce=?').bind(id,'invitation',hash,sealed,expires,nonce));
 statements.push(env.DB.prepare('SELECT id FROM users WHERE staff_mutation_nonce=?').bind(...g.args));const results=await env.DB.batch(statements);if(!succeeded(results))throw new ApiError(409,'This account changed. Refresh and try again.');const userId=(results[results.length-1].results[0] as {id:number}).id;
 return invitationResult(env,actor,userId,token,id,expires,base);
}
export async function resend(env:Env,p:Principal,memberId:number){
 const actor=await teamStaff(env,p),u=await target(env,memberId);if(u&&isTeamRole(u.staff_role)&&!canAssign(actor.staff_role,u.staff_role))throw new ApiError(403,'You can’t change this account.');
 if(!u)throw new ApiError(404,'This team member has no staff account to invite.');if(u.staff_active)throw new ApiError(409,'This account is already active. Their access was not changed.');if(u.staff_deactivated_at!==null)throw new ApiError(409,'Reactivate this account before sending a new invitation.');if(!isTeamRole(u.staff_role))throw new ApiError(409,'This account cannot be invited from NY Office.');
 const base=publicUrl(env,'NY_STAFF_PORTAL_URL');if(delivers(env))signingKey(env);const token=randomHex(),expires=invitationExpiry(env),padded=await payload(env,token);
 const result=await mutation(env,u,'updated_at=?',[isoUtc()],actorGuard(actor,p),g=>[env.DB.prepare(`INSERT INTO staff_activation_tokens (user_id,hash,expires_at) SELECT ?,?,? WHERE ${g.sql} ON CONFLICT(user_id) DO UPDATE SET hash=excluded.hash,expires_at=excluded.expires_at`).bind(u.id,padded.hash,expires,...g.args),env.DB.prepare(`DELETE FROM staff_mail_deliveries WHERE user_id=? AND kind='invitation' AND ${g.sql}`).bind(u.id,...g.args),...(padded.sealed?[deliveryStatement(env,padded,u.id,'invitation',expires,g)]:[])]);
 if(!succeeded(result))throw new ApiError(409,'This account changed. Refresh and try again.');return invitationResult(env,actor,u.id,token,padded.id,expires,base);
}
async function invitationResult(env:Env,actor:StaffUser,userId:number,token:string,deliveryId:string,expires:string,base:string){let delivery='not_configured';if(delivers(env))delivery=await enqueue(env,{type:'staff.invitation',id:'staff-invitation-'+deliveryId,deliveryId})?'sent':'failed';return {member:(await members(env,actor)).find(m=>m.user_id===userId)!,delivery,setupUrl:delivery==='sent'?null:base+'/staff/activate#token='+token,expiresAt:apiDate(expires)};}

// Removing a deactivated member takes them off Team for good: their sign-in email, password, sessions and two-step
// data are erased (the email can be invited again), while their name stays on the orders and payments they handled.
export async function remove(env:Env,p:Principal,memberId:number){
 const actor=await teamStaff(env,p),u=await target(env,memberId);
 if(!u)throw new ApiError(404,'This team member has no staff account.');if(u.id===actor.id)throw new ApiError(409,'You can’t change your own access.');if(!isTeamRole(u.staff_role))throw new ApiError(409,'This account can’t be changed from NY Office.');if(!canAssign(actor.staff_role,u.staff_role))throw new ApiError(403,'You can’t change an account with more access than your own.');
 if(u.staff_deactivated_at===null)throw new ApiError(409,'Deactivate this account before removing it.');
 const now=isoUtc(),result=await mutation(env,u,"email=?,password='!',remember_token=NULL,email_verified_at=NULL,staff_active=0,updated_at=?",[`removed-${u.id}@removed.invalid`,now],{sql:`staff_deactivated_at IS NOT NULL AND ${actorGuard(actor,p).sql}`,args:actorGuard(actor,p).args},g=>[
  env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND ${g.sql}`).bind(userType,u.id,...g.args),
  ...['staff_activation_tokens','staff_password_resets','staff_mail_deliveries','staff_recovery_codes','staff_sign_in_challenges','staff_two_factor','staff_members'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args))]);
 if(!succeeded(result))throw new ApiError(409,'This account changed. Refresh and try again.');return {removed:true};
}

// A manager can turn off two-step sign-in for someone who lost their phone and recovery codes. It signs them out
// everywhere; they sign in with their password and can set two-step up again. Same authority rules as other changes.
export async function resetTwoStep(env:Env,p:Principal,memberId:number){
 const actor=await teamStaff(env,p),u=await target(env,memberId);
 if(!u)throw new ApiError(404,'This team member has no staff account.');if(u.id===actor.id)throw new ApiError(409,'Turn off your own two-step sign-in from your account menu.');if(!isTeamRole(u.staff_role))throw new ApiError(409,'This account can’t be changed from NY Office.');if(!canAssign(actor.staff_role,u.staff_role))throw new ApiError(403,'You can’t change an account with more access than your own.');
 if(!await env.DB.prepare('SELECT 1 FROM staff_two_factor WHERE user_id=?').bind(u.id).first())throw new ApiError(409,'Two-step sign-in is already off for this account.');
 const result=await mutation(env,u,'updated_at=?',[isoUtc()],actorGuard(actor,p),g=>[
  env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND ${g.sql}`).bind(userType,u.id,...g.args),
  ...['staff_recovery_codes','staff_sign_in_challenges','staff_two_factor'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE user_id=? AND ${g.sql}`).bind(u.id,...g.args))]);
 if(!succeeded(result))throw new ApiError(409,'This account changed. Refresh and try again.');return {member:(await members(env,actor)).find(m=>m.user_id===u.id)!};
}
