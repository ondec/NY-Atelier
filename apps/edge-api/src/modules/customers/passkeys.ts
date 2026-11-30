import type { Env } from '../../env';
import { ApiError,ValidationError } from '../../http/errors';
import { isoUtc } from '../../db/dates';
import { requirePublicHttpsUrl } from '../../http/public-url';
import { base64url,bytes,equal,hmac,signingKey,unbase64 } from './crypto';
import { apiDate,customer,profile,record,session } from './service';

type Options={challenge:string;user?:{id:string;name:string;displayName:string};[key:string]:unknown};
type Credential={publicKeyCredentialId:string;credentialPublicKey:string;userHandle:string;counter:number;transports?:string[];backupEligible?:boolean;backupStatus?:boolean;[key:string]:unknown};
type Passkey={id:number;user_id:number;credential_id:string;credential:string;version:number};
const invalid=(message:string)=>new ValidationError({credential:[message]});
function settings(env:Env){
 const local=env.APP_ENV==='local'||env.APP_ENV==='test';
 const rp=(env.CUSTOMER_PASSKEY_RP_ID??(local?'thenyatelier.com':'')).trim();
 const origins=(env.CUSTOMER_PASSKEY_ORIGINS??(local?'https://thenyatelier.com':'')).split(',').map(v=>v.trim()).filter(Boolean);
 if(!rp||!origins.length)throw new ApiError(503,'Service Unavailable');
 if(!local){
  if(!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(rp)||rp.toLowerCase()==='localhost'||rp.toLowerCase().endsWith('.localhost'))throw new ApiError(503,'Service Unavailable');
  for(const origin of origins){
   // Android's native app origin is an explicit signing-certificate hash.
   if(/^android:apk-key-hash:[A-Za-z0-9_-]{43}=?$/.test(origin))continue;
   const parsed=new URL(requirePublicHttpsUrl(origin));
   if(parsed.origin!==origin||!(parsed.hostname===rp||parsed.hostname.endsWith('.'+rp)))throw new ApiError(503,'Service Unavailable');
  }
 }
 return {rp,origins};
}
async function ceremony(env:Env,purpose:string,options:Options){const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO customer_passkey_ceremonies (id,purpose,options,expires_at) VALUES (?,?,?,?)').bind(id,purpose,JSON.stringify(options),isoUtc(Date.now()+5*60000)).run();return {ceremonyId:id,options};}
async function pull(env:Env,purpose:string,id:string):Promise<Options>{const row=await env.DB.prepare('DELETE FROM customer_passkey_ceremonies WHERE id=? AND purpose=? AND expires_at>? RETURNING options').bind(id,purpose,isoUtc()).first<{options:string}>();if(!row)throw invalid('This passkey request expired. Try again.');return JSON.parse(row.options) as Options;}
export async function loginOptions(env:Env){const {rp}=settings(env);return ceremony(env,'login',{challenge:base64url(crypto.getRandomValues(new Uint8Array(32))),timeout:60000,rpId:rp,allowCredentials:[],userVerification:'required'});}
export async function registrationOptions(env:Env,id:number){
 const {rp}=settings(env);
 const c=await customer(env,id),handle=await hmac(env,'customers|'+id,env.PASSKEYS_USER_HANDLE_SECRET??signingKey(env));
 const filled=(value:string|null)=>value!==null&&value.trim()!=='';
 const username=[c.email,c.phone].find(filled)??'customer-'+id,displayName=[c.name,c.email,c.phone].find(filled)??'NY Atelier customer';
 const rows=await env.DB.prepare('SELECT credential_id FROM passkeys WHERE user_id=?').bind(id).all<{credential_id:string}>();
 return ceremony(env,'register:'+id,{rp:{name:rp,id:rp},user:{id:base64url(bytes(handle)),name:username,displayName},challenge:base64url(crypto.getRandomValues(new Uint8Array(32))),pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],timeout:60000,attestation:'none',authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},excludeCredentials:rows.results.map(row=>({type:'public-key',id:row.credential_id}))});
}
function response(value:Record<string,unknown>){
 try{const r=value.response as Record<string,unknown>;if(typeof r.clientDataJSON!=='string')throw Error();const parsed=JSON.parse(new TextDecoder().decode(unbase64(r.clientDataJSON))) as unknown;if(!parsed||typeof parsed!=='object')throw Error();if(typeof value.id!=='string'||typeof value.rawId!=='string'||!equal(value.id,value.rawId))throw Error();return r;}catch{throw invalid('That passkey response could not be read. Please try again.');}
}
export async function store(env:Env,id:number,data:{ceremonyId:string;credential:Record<string,unknown>;name:string|null},ip:string|null){
 const {rp,origins}=settings(env);
 const options=await pull(env,'register:'+id,data.ceremonyId);response(data.credential);
 // Literal lazy import keeps ordinary customer requests independent of verifier initialization.
 const {verifyRegistrationResponse}=await import('@simplewebauthn/server');
 try{
  const result=await verifyRegistrationResponse({response:data.credential as unknown as Parameters<typeof verifyRegistrationResponse>[0]['response'],expectedChallenge:options.challenge,expectedOrigin:origins,expectedRPID:rp,requireUserVerification:true,supportedAlgorithmIDs:[-7,-257]});
  if(!result.verified||!result.registrationInfo)throw Error();const info=result.registrationInfo;if(info.fmt!=='none')throw Error();
  const credential:Credential={publicKeyCredentialId:info.credential.id,type:'public-key',transports:info.credential.transports??[],attestationType:'none',trustPath:[],aaguid:info.aaguid,credentialPublicKey:base64url(info.credential.publicKey),userHandle:options.user!.id,counter:info.credential.counter,backupEligible:info.credentialDeviceType==='multiDevice',backupStatus:info.credentialBackedUp,uvInitialized:true};
  const now=isoUtc();const row=await env.DB.prepare('INSERT INTO passkeys (user_id,name,credential_id,credential,created_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(credential_id) DO NOTHING RETURNING id').bind(id,data.name?.trim()||'This phone',info.credential.id,JSON.stringify(credential),now,now).first<{id:number}>();
  if(!row)throw invalid('Unable to register this passkey.');await record(env,id,'passkey_added','passkey',{passkeyId:row.id},ip);return {customer:await profile(env,id)};
 }catch(e){if(e instanceof ValidationError)throw e;throw invalid('We could not save that passkey. Please try again.');}
}
export async function login(env:Env,data:{ceremonyId:string;credential:Record<string,unknown>},ip:string|null){
 const {rp,origins}=settings(env);
 const options=await pull(env,'login',data.ceremonyId),r=response(data.credential);
 const row=await env.DB.prepare('SELECT * FROM passkeys WHERE credential_id=?').bind(data.credential.rawId).first<Passkey>();
 if(!row)throw invalid('Passkey not recognized. It may have been removed from your account.');
 const source=JSON.parse(row.credential) as Credential;
 if(r.userHandle!=null&&(typeof r.userHandle!=='string'||!equal(base64url(unbase64(r.userHandle)),source.userHandle)))throw invalid('This passkey can no longer be used. Please remove it from your account and register a new one.');
 const {verifyAuthenticationResponse}=await import('@simplewebauthn/server');
 try{
  const result=await verifyAuthenticationResponse({response:data.credential as unknown as Parameters<typeof verifyAuthenticationResponse>[0]['response'],expectedChallenge:options.challenge,expectedOrigin:origins,expectedRPID:rp,requireUserVerification:true,credential:{id:row.credential_id,publicKey:unbase64(source.credentialPublicKey),counter:source.counter}});
  if(!result.verified)throw Error();const info=result.authenticationInfo,eligible=info.credentialDeviceType==='multiDevice';
  if(source.backupEligible!==undefined&&source.backupEligible!==eligible)throw Error();
  const next={...source,counter:info.newCounter,backupEligible:eligible,backupStatus:info.credentialBackedUp,uvInitialized:true};const now=isoUtc();
  const changed=await env.DB.prepare('UPDATE passkeys SET credential=?,last_used_at=?,updated_at=?,version=version+1 WHERE id=? AND version=? RETURNING id').bind(JSON.stringify(next),now,now,row.id,row.version).first();if(!changed)throw invalid('Unable to verify passkey. Please try again.');
  await env.DB.prepare('UPDATE customers SET last_signed_in_at=?,updated_at=? WHERE id=?').bind(now,now,row.user_id).run();await record(env,row.user_id,'signed_in','passkey',{passkeyId:row.id},ip);return session(env,row.user_id,'passkey');
 }catch(e){if(e instanceof ValidationError)throw e;throw invalid('Unable to verify passkey. Please try again.');}
}
export async function list(env:Env,id:number){const rows=await env.DB.prepare('SELECT id,name,created_at,last_used_at FROM passkeys WHERE user_id=? ORDER BY id DESC').bind(id).all<{id:number;name:string;created_at:string|null;last_used_at:string|null}>();return {passkeys:rows.results.map(row=>({id:row.id,name:row.name,createdAt:apiDate(row.created_at),lastUsedAt:apiDate(row.last_used_at)}))};}
export async function destroy(env:Env,id:number,passkeyId:number,ip:string|null){const row=await env.DB.prepare('DELETE FROM passkeys WHERE id=? AND user_id=? RETURNING id').bind(passkeyId,id).first();if(!row)throw new ApiError(404,'No query results for model [Laravel\\Passkeys\\Passkey].');await record(env,id,'passkey_removed','passkey',{passkeyId},ip);return {customer:await profile(env,id)};}
