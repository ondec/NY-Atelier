// Staff two-step sign-in: a 6-digit code from an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30 s, 6 digits)
// after the password, with ten single-use recovery codes. Secrets are sealed with AES-GCM under a key derived
// from APP_KEY; recovery codes and sign-in challenges are stored only as hashes. A code is accepted once
// (its time step must be newer than the last one used), and each sign-in challenge allows five tries in five minutes.
import type { Env,Principal } from '../../env';
import { sha256 } from '../../http/auth';
import { ApiError,ValidationError } from '../../http/errors';
import { ExactLimiter } from '../../http/rate-limit';
import { isoUtc } from '../../db/dates';
import { base64url,bytes,equal,hmac,passwordMatches,randomHex,signingKey,unbase64 } from '../customers/crypto';
import type { StaffUser } from './serialize';
import { session,sessionBody,staff,staffEmailKey,user,userType } from './service';

const STEP=30,WINDOW=1,CHALLENGE_SECONDS=300,CHALLENGE_TRIES=5,RECOVERY_CODES=10,ISSUER='NY Atelier';
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',RECOVERY_ALPHABET='abcdefghjkmnpqrstuvwxyz23456789';

export function base32(data:Uint8Array){let bits=0,value=0,out='';for(const b of data){value=(value<<8)|b;bits+=8;while(bits>=5){out+=B32[(value>>>(bits-5))&31];bits-=5;}value&=(1<<bits)-1;}if(bits>0)out+=B32[(value<<(5-bits))&31];return out;}
export async function totp(secret:Uint8Array,step:number){
 const counter=new Uint8Array(8);let n=step;for(let i=7;i>=0;i--){counter[i]=n%256;n=Math.floor(n/256);}
 const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const mac=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter)),o=mac[19]&15;
 return String((((mac[o]&127)<<24)|(mac[o+1]<<16)|(mac[o+2]<<8)|mac[o+3])%1000000).padStart(6,'0');
}
/** The newest time step (after lastStep) whose code matches, or null. One step either side allows for clock drift. */
export async function matchingStep(secret:Uint8Array,code:string,lastStep:number,now=Date.now()){
 const current=Math.floor(now/1000/STEP);let found:number|null=null;
 for(let step=current-WINDOW;step<=current+WINDOW;step++)if(step>lastStep&&equal(await totp(secret,step),code))found=step;
 return found;
}
async function sealKey(env:Env){const key=await crypto.subtle.digest('SHA-256',bytes('ny-staff-two-factor|'+signingKey(env)));return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);}
async function seal(env:Env,userId:number,secret:Uint8Array){const iv=crypto.getRandomValues(new Uint8Array(12));const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes('staff:'+userId)},await sealKey(env),secret);return base64url(iv)+'.'+base64url(new Uint8Array(sealed));}
async function unseal(env:Env,userId:number,value:string){const [iv,cipher]=value.split('.');return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(iv),additionalData:bytes('staff:'+userId)},await sealKey(env),unbase64(cipher)));}
const recoveryHash=(env:Env,userId:number,code:string)=>hmac(env,'staff-recovery|'+userId+'|'+code.toLowerCase().replace(/[^a-z0-9]/g,''));
function recoveryCode(){const pick=()=>{let v:number;do{v=crypto.getRandomValues(new Uint8Array(1))[0];}while(v>=248);return RECOVERY_ALPHABET[v%31];};return Array.from({length:10},pick).join('').replace(/^(.{5})/,'$1-');}

type Row={user_id:number;secret:string;confirmed_at:string|null;last_step:number};
const row=(env:Env,userId:number)=>env.DB.prepare('SELECT user_id,secret,confirmed_at,last_step FROM staff_two_factor WHERE user_id=?').bind(userId).first<Row>();
export async function enabled(env:Env,userId:number){return Boolean((await row(env,userId))?.confirmed_at);}
const wrongCode=()=>new ValidationError({code:['That code isn’t right. Check your authenticator app and try again.']});
const wrongPassword=()=>new ValidationError({password:['Your password isn’t right.']});

/** Consumes a fresh authenticator code or an unused recovery code. Each can be used once. */
async function consume(env:Env,u:{id:number},r:Row,code:string){
 const trimmed=code.replace(/\s/g,'');
 if(/^\d{6}$/.test(trimmed)){
  const step=await matchingStep(await unseal(env,u.id,r.secret),trimmed,r.last_step);if(step===null)return false;
  const updated=await env.DB.prepare('UPDATE staff_two_factor SET last_step=?,updated_at=? WHERE user_id=? AND last_step<? AND confirmed_at IS NOT NULL RETURNING user_id').bind(step,isoUtc(),u.id,step).first();
  return Boolean(updated);
 }
 if(!/^[a-z0-9]{5}-?[a-z0-9]{5}$/i.test(trimmed))return false;
 const used=await env.DB.prepare('UPDATE staff_recovery_codes SET used_at=? WHERE user_id=? AND hash=? AND used_at IS NULL RETURNING id').bind(isoUtc(),u.id,await recoveryHash(env,u.id,trimmed)).first();
 return Boolean(used);
}

export async function status(env:Env,p:Principal){
 const u=await staff(env,p),r=await row(env,u.id);
 const left=r?.confirmed_at?(await env.DB.prepare('SELECT COUNT(*) n FROM staff_recovery_codes WHERE user_id=? AND used_at IS NULL').bind(u.id).first<{n:number}>())!.n:0;
 return {enabled:Boolean(r?.confirmed_at),recoveryCodesLeft:left};
}
export async function begin(env:Env,p:Principal,password:string){
 const u=await staff(env,p);if(!await passwordMatches(password,u.password))throw wrongPassword();
 const secret=crypto.getRandomValues(new Uint8Array(20)),now=isoUtc();
 const stored=await env.DB.prepare('INSERT INTO staff_two_factor (user_id,secret,confirmed_at,last_step,created_at,updated_at) VALUES (?,?,NULL,0,?,?) ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,last_step=0,updated_at=excluded.updated_at WHERE staff_two_factor.confirmed_at IS NULL RETURNING user_id').bind(u.id,await seal(env,u.id,secret),now,now).first();
 if(!stored)throw new ApiError(409,'Two-step sign-in is already on.');
 const key=base32(secret),label=encodeURIComponent(ISSUER+':'+u.email);
 return {secret:key,uri:`otpauth://totp/${label}?secret=${key}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=${STEP}`};
}
export async function confirm(env:Env,p:Principal,code:string){
 const u=await staff(env,p),r=await row(env,u.id);
 if(!r)throw new ApiError(409,'Start setting up two-step sign-in again.');if(r.confirmed_at)throw new ApiError(409,'Two-step sign-in is already on.');
 const step=/^\d{6}$/.test(code.trim())?await matchingStep(await unseal(env,u.id,r.secret),code.trim(),0):null;if(step===null)throw wrongCode();
 const now=isoUtc(),codes=Array.from({length:RECOVERY_CODES},recoveryCode),hashes=await Promise.all(codes.map(c=>recoveryHash(env,u.id,c)));
 // The guarded confirm claims this exact pending secret; every dependent write checks it in the same atomic batch.
 const claimed='EXISTS (SELECT 1 FROM staff_two_factor WHERE user_id=? AND confirmed_at=? AND secret=?)',args=[u.id,now,r.secret];
 const result=await env.DB.batch([
  env.DB.prepare('UPDATE staff_two_factor SET confirmed_at=?,last_step=?,updated_at=? WHERE user_id=? AND confirmed_at IS NULL AND secret=?').bind(now,step,now,u.id,r.secret),
  env.DB.prepare(`DELETE FROM staff_recovery_codes WHERE user_id=? AND ${claimed}`).bind(u.id,...args),
  ...hashes.map(hash=>env.DB.prepare(`INSERT INTO staff_recovery_codes (user_id,hash) SELECT ?,? WHERE ${claimed}`).bind(u.id,hash,...args)),
  // Other devices must sign in again with the new second step; this session stays.
  env.DB.prepare(`DELETE FROM personal_access_tokens WHERE tokenable_type=? AND tokenable_id=? AND id<>? AND ${claimed}`).bind(userType,u.id,p.tokenId,...args),
  env.DB.prepare(`SELECT 1 AS ok WHERE ${claimed}`).bind(...args)]);
 if(!result[result.length-1].results.length)throw new ApiError(409,'Two-step sign-in changed. Refresh and try again.');
 return {enabled:true,recoveryCodes:codes};
}
export async function disable(env:Env,p:Principal,password:string,code:string){
 const u=await staff(env,p),r=await row(env,u.id);if(!r?.confirmed_at)throw new ApiError(409,'Two-step sign-in is already off.');
 if(!await passwordMatches(password,u.password))throw wrongPassword();if(!await consume(env,u,r,code))throw wrongCode();
 await env.DB.batch([env.DB.prepare('DELETE FROM staff_recovery_codes WHERE user_id=?').bind(u.id),env.DB.prepare('DELETE FROM staff_two_factor WHERE user_id=?').bind(u.id),env.DB.prepare('DELETE FROM staff_sign_in_challenges WHERE user_id=?').bind(u.id)]);
 return {enabled:false,recoveryCodesLeft:0};
}

/** After a correct password: a short-lived, hashed challenge instead of a session. */
export async function challenge(env:Env,u:StaffUser){
 const secret=randomHex(),now=isoUtc();
 await env.DB.batch([
  env.DB.prepare('DELETE FROM staff_sign_in_challenges WHERE user_id=? AND expires_at<=?').bind(u.id,now),
  env.DB.prepare('INSERT INTO staff_sign_in_challenges (hash,user_id,auth_version,attempts,expires_at) VALUES (?,?,?,0,?)').bind(await sha256(secret),u.id,u.staff_auth_version,isoUtc(Date.now()+CHALLENGE_SECONDS*1000))]);
 return {twoFactor:true,challenge:secret,expiresIn:CHALLENGE_SECONDS};
}
const expired=()=>new ApiError(422,'This sign-in has expired. Enter your email and password again.');
export async function complete(env:Env,secret:string,code:string,bearer?:string){
 const hash=await sha256(secret);
 const claim=await env.DB.prepare('UPDATE staff_sign_in_challenges SET attempts=attempts+1 WHERE hash=? AND attempts<? AND expires_at>? RETURNING user_id,auth_version').bind(hash,CHALLENGE_TRIES,isoUtc()).first<{user_id:number;auth_version:number}>();
 if(!claim)throw expired();
 const u=await user(env,claim.user_id),r=u?await row(env,u.id):null;
 if(!u||!u.staff_active||u.staff_auth_version!==claim.auth_version||!r?.confirmed_at)throw expired();
 if(!await consume(env,u,r,code))throw wrongCode();
 const token=randomHex(),tokenHash=await sha256(token);
 const guard={sql:'EXISTS (SELECT 1 FROM users WHERE id=? AND staff_auth_version=? AND staff_active=1) AND EXISTS (SELECT 1 FROM staff_sign_in_challenges WHERE hash=?)',args:[u.id,claim.auth_version,hash]};
 const statements=[session(env,u,tokenHash,guard),env.DB.prepare('DELETE FROM staff_sign_in_challenges WHERE hash=?').bind(hash)];
 if(bearer){const pipe=bearer.indexOf('|'),validId=pipe<0||/^\d+$/.test(bearer.slice(0,pipe));if(validId){const old=await sha256(pipe<0?bearer:bearer.slice(pipe+1));statements.push(env.DB.prepare(`DELETE FROM personal_access_tokens WHERE token=? ${pipe<0?'':'AND id=?'} AND EXISTS (SELECT 1 FROM personal_access_tokens WHERE token=?)`).bind(old,...(pipe<0?[]:[bearer.slice(0,pipe)]),tokenHash));}}
 const result=await env.DB.batch(statements),issued=result[0].results[0] as {id:number}|undefined;if(!issued)throw expired();
 await new ExactLimiter(env.DB).clear(staffEmailKey(await sha256(u.email.trim().toLowerCase())));
 return sessionBody(u,issued.id,token);
}
