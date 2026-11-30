import { env } from 'cloudflare:test';
import type { Env } from '../../src/env';
import { envFlag } from '../../src/http/laravel-input';
import { DEMO_CUSTOMER_NAME } from '../../src/modules/records/service';
import { api as orderApi,customer,config as orderConfig,demoCustomer,now } from '../orders/helpers';
export { json,staffToken,queued,drain,graphBody } from '../orders/helpers';
export const config=(extra:Partial<Env>={})=>orderConfig(extra);
export const future=(offset=5)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
export const booking=(extra:Record<string,unknown>={})=>({id:crypto.randomUUID(),method:'virtual',purpose:'Couture Experience',preferredDate:future(),preferredTime:'10:00',...extra});
export const api=(path:string,options:Parameters<typeof orderApi>[1]={})=>orderApi(path,{...options,headers:{'CF-Connecting-IP':'2001:db8:'+Array.from(crypto.getRandomValues(new Uint16Array(6)),v=>v.toString(16)).join(':'),...options.headers}});
export async function seed(fields:Record<string,unknown>={}){const data={...booking(),status:'awaiting-confirmation',created_at:now(),updated_at:now(),...fields};await env.DB.prepare(`INSERT INTO consultations (${Object.keys(data).map(k=>'"'+k+'"').join(',')}) VALUES (${Object.keys(data).map(()=>'?').join(',')})`).bind(...Object.values(data)).run();return data.id;}
export const row=(id:string)=>env.DB.prepare('SELECT * FROM consultations WHERE id=?').bind(id).first<Record<string,unknown>>();
export const staffAction=(c:Env,token:string,id:string,data:Record<string,unknown>)=>api('/demo/consultations/'+id+'/staff',{config:c,token,method:'PATCH',json:data});
export const reply=(c:Env,id:string,data:Record<string,unknown>)=>api('/demo/consultations/'+id+'/customer',{config:c,method:'PATCH',json:data});
// DemoConsultationSeeder is reference test data, not a production seed endpoint.
export async function samples(c:Env){if(!envFlag(c.NY_DEMO_API_ENABLED))return;const existing=await env.DB.prepare('SELECT id FROM customers WHERE name=? ORDER BY id LIMIT 1').bind(DEMO_CUSTOMER_NAME).first<{id:number}>();const id=existing?.id??await demoCustomer();for(let i=0;i<6;i++){const status=i===1||i===5?'confirmed':i===2?'awaiting-customer':'awaiting-confirmation',data=booking({id:'c0115a00-0000-4000-8000-'+String(i+1).padStart(12,'0')});await env.DB.prepare('INSERT INTO consultations (id,customer_id,method,purpose,preferredDate,preferredTime,status,confirmedDate,confirmedTime,options,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(data.id,id,data.method,data.purpose,data.preferredDate,data.preferredTime,status,status==='confirmed'?data.preferredDate:null,status==='confirmed'?data.preferredTime:null,status==='awaiting-customer'?JSON.stringify([{date:future(),time:'12:00'},{date:future(),time:'14:00'}]):null,new Date(Date.now()-i*3600000).toISOString(),now()).run();}}
export const otherCustomer=()=>customer();
