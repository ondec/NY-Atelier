import { env } from 'cloudflare:test';
import { expect,vi } from 'vitest';
import app from '../../src/index';
import { sha256 } from '../../src/http/auth';
import { openDelivery } from '../../src/modules/customers/crypto';
import { jsonRequest,testKey } from '../public/helpers';
import type { Env } from '../../src/env';

export function config(){return {...env,APP_KEY:testKey(),CUSTOMER_SMS_DRIVER:'array',NOTIFY:{send:vi.fn().mockResolvedValue(undefined),sendBatch:vi.fn(),metrics:vi.fn()}};}
export function password(){return crypto.randomUUID()+'x9';}
export async function request(path:string,body?:unknown,options:{config?:Env;token?:string;method?:string}={}){
  const init=jsonRequest(body??{});init.method=options.method??(body===undefined?'GET':'POST');
  if(init.method==='GET')delete init.body;
  if(options.token)init.headers={...init.headers,Authorization:'Bearer '+options.token};
  return app.request('/api'+path,init,options.config??config());
}
export async function seedCustomer(fields:Record<string,unknown>={}){
  const values={name:'Ama Owusu',email:crypto.randomUUID()+'@example.test',...fields};
  const row=await env.DB.prepare(`INSERT INTO customers (${Object.keys(values).join(',')}) VALUES (${Object.keys(values).map(()=>'?').join(',')}) RETURNING *`).bind(...Object.values(values)).first();return row!;
}
export async function token(id:number,channel='email'){
  const secret=crypto.randomUUID()+crypto.randomUUID();
  const row=await env.DB.prepare('INSERT INTO personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities) VALUES (?,?,?,?,?) RETURNING id')
    .bind('App\\Models\\Customer',id,'test',await sha256(secret),JSON.stringify(['customer','channel:'+channel])).first<{id:number}>();return row!.id+'|'+secret;
}
export async function start(c:Env,email='Ama@Example.test',extra:Record<string,unknown>={}){
  const response=await request('/customer/auth/start',{channel:'email',destination:email,...extra},{config:c});expect(response.status).toBe(201);
  const challenge=await response.json() as {challengeId:string;destination:string;passwordBinding?:string};
  const row=await env.DB.prepare('SELECT delivery_payload FROM customer_sign_in_challenges WHERE id=?').bind(challenge.challengeId).first<{delivery_payload:string}>();
  const delivery=await openDelivery(c,challenge.challengeId,row!.delivery_payload);return {challenge,...delivery};
}
export async function account(c:Env,secret?:string){
  const begun=await start(c,'ama@example.test',secret?{password:secret}:{});
  const response=await request('/customer/auth/verify',{challengeId:begun.challenge.challengeId,code:begun.code,name:'Ama Owusu',passwordBinding:begun.challenge.passwordBinding},{config:c});expect(response.status).toBe(200);
  return response.json() as Promise<{token:string;customer:{id:number;name:string;hasPassword:boolean;passkey:{status:string}}}>;
}
export const garbage={id:'abc',rawId:'abc',type:'public-key',response:{clientDataJSON:'not-json'}};
