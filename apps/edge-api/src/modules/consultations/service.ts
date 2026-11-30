import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError,ValidationError } from '../../http/errors';
import { envFlag,type InputBag } from '../../http/laravel-input';
import { validateOrThrow,type RuleSet } from '../../http/laravel-validator';
import type { Viewer } from '../orders/workflow';
import { DEMO_CUSTOMER_NAME } from '../records/service';
import type { AppointmentRow } from '../public/data';
import { answerAppointment } from '../public/service';
import { queueAppointmentNotice } from '../public/notice';
import { present,selection } from './serialize';

export const bookingRules:RuleSet=[['id',['required','uuid']],['method',['required','in:in-person,virtual']],['purpose',['required','string','max:150']],['preferredDate',['required','date_format:Y-m-d']],['preferredTime',['required','date_format:H:i']],['notes',['nullable','string','max:1000']]];
export const staffRules:RuleSet=[['action',['required','in:confirm,propose']],['version',['required','integer','min:1']],['options',['required_if:action,propose','array','min:2','max:3']],['options.*',['required','array:date,time']],['options.*.date',['required','date_format:Y-m-d']],['options.*.time',['required','date_format:H:i']]];
export const replyRules:RuleSet=[['action',['required','in:accept,decline']],['version',['required','integer','min:1']],['option',['required_if:action,accept','integer','min:0','max:2']]];
const missing=()=>new ApiError(404,'Not Found');
const conflict=()=>new ApiError(409,'The request changed. Refresh and try again.');
function demoOnly(env:Env){if(!envFlag(env.NY_DEMO_API_ENABLED))throw missing();}
function future(date:string,time:string){if(`${date} ${time}`<=isoUtc().slice(0,16).replace('T',' '))throw new ValidationError({time:['Choose a future time in Accra.']});}
export async function one(env:Env,id:string){const row=await env.DB.prepare(selection+' WHERE c.id=?').bind(id).first<Record<string,unknown>>();if(!row)throw missing();return present(row);}
export async function index(env:Env,who?:Viewer){
 const all=who?.can('consultations')??false;
 if(!all)demoOnly(env);
 const rows=all?await env.DB.prepare(selection+' ORDER BY julianday(c.created_at) DESC,c.id DESC').all<Record<string,unknown>>():await env.DB.prepare(selection+' WHERE c.customer_id=(SELECT id FROM customers WHERE name=? ORDER BY id LIMIT 1) ORDER BY julianday(c.created_at) DESC,c.id DESC').bind(DEMO_CUSTOMER_NAME).all<Record<string,unknown>>();
 return rows.results.map(present);
}
export async function create(env:Env,data:InputBag){
 demoOnly(env);await validateOrThrow(bookingRules,{data});const id=String(data.id);
 if(await env.DB.prepare('SELECT id FROM consultations WHERE id=?').bind(id).first())return {status:200 as const,body:await one(env,id)};
 future(String(data.preferredDate),String(data.preferredTime));
 const now=isoUtc(),nonce=crypto.randomUUID();
 const result=await env.DB.batch([
  env.DB.prepare(`INSERT INTO consultations (id,method,purpose,preferredDate,preferredTime,notes,status,created_at,updated_at,update_nonce) VALUES (?,?,?,?,?,?,'awaiting-confirmation',?,?,?) ON CONFLICT(id) DO NOTHING`).bind(id,data.method,data.purpose,data.preferredDate,data.preferredTime,data.notes??null,now,now,nonce),
  env.DB.prepare('INSERT INTO customers (name,created_at,updated_at) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM customers WHERE name=?) AND EXISTS (SELECT 1 FROM consultations WHERE id=? AND update_nonce=?)').bind(DEMO_CUSTOMER_NAME,now,now,DEMO_CUSTOMER_NAME,id,nonce),
  env.DB.prepare('UPDATE consultations SET customer_id=(SELECT id FROM customers WHERE name=? ORDER BY id LIMIT 1) WHERE id=? AND update_nonce=?').bind(DEMO_CUSTOMER_NAME,id,nonce),
  env.DB.prepare('SELECT id FROM consultations WHERE id=? AND update_nonce=?').bind(id,nonce),
 ]);
 return {status:result[3].results.length?201 as const:200 as const,body:await one(env,id)};
}
async function current(env:Env,id:string,version:unknown,status:string){const row=await env.DB.prepare('SELECT * FROM consultations WHERE id=?').bind(id).first<AppointmentRow>();if(!row)throw missing();if(row.version!==Number(version)||row.status!==status)throw conflict();return row;}
export async function staffUpdate(env:Env,who:Viewer,id:string,data:InputBag){
 if(!who.can('consultations'))throw new ApiError(403,'This action is unauthorized.');
 await validateOrThrow(staffRules,{data});const row=await current(env,id,data.version,'awaiting-confirmation');
 let changes:Record<string,unknown>,kind:'confirmed'|'options';
 if(data.action==='confirm'){future(row.preferredDate,row.preferredTime);changes={status:'confirmed',confirmedDate:row.preferredDate,confirmedTime:row.preferredTime};kind='confirmed';}
 else{
  const options=Object.values(data.options as Record<string,{date:string;time:string}>);
  if(new Set(options.map(o=>o.date+' '+o.time)).size!==options.length)throw new ValidationError({options:['Choose different dates or times for each option.']});
  for(const option of options)future(option.date,option.time);
  changes={status:'awaiting-customer',options:JSON.stringify(options)};kind='options';
 }
 const nonce=crypto.randomUUID(),keys=Object.keys(changes);
 const result=await env.DB.batch([
  env.DB.prepare(`UPDATE consultations SET ${keys.map(k=>'"'+k+'"=?').join(',')},version=version+1,updated_at=?,update_nonce=? WHERE id=? AND version=? AND status=?`).bind(...Object.values(changes),isoUtc(),nonce,id,row.version,row.status),
  env.DB.prepare(selection+' WHERE c.id=? AND c.update_nonce=?').bind(id,nonce),
 ]);
 const changed=result[1].results[0] as Record<string,unknown>|undefined;if(!changed)throw conflict();
 await queueAppointmentNotice(env,id,kind,row.version+1);return present(changed);
}
export async function customerReply(env:Env,id:string,data:InputBag){
 demoOnly(env);await validateOrThrow(replyRules,{data});const row=await current(env,id,data.version,'awaiting-customer');if(row.customer_id===null)throw missing();
 await answerAppointment(env,row,{action:data.action as 'accept'|'decline',version:Number(data.version),...(data.option===undefined?{}:{option:Number(data.option)})});return one(env,id);
}
