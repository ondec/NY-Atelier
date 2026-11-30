import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { ApiError,ValidationError } from '../../http/errors';
import { phpJson,phpTruthy,type InputBag } from '../../http/laravel-input';
import { validateOrThrow,type RuleSet } from '../../http/laravel-validator';
import { dates,entries,entryTotal,serialize,type Entry } from './serialize';
const missing=()=>new ApiError(404,'Not Found');
const conflict=()=>new ApiError(409,'This batch changed. Refresh it before continuing.');
export const baseRules:RuleSet=[['request_id',['required','uuid']],['version',['required','integer','min:1']],['action',['required','in:save,submit,approve,return,reopen,payment']],['actor',['required','string','max:150']],['note',['nullable','string','max:1000','required_if:action,return,reopen']]];
export const paymentRules=():RuleSet=>[['entry_id',['required','uuid']],['amount_minor',['required','integer','min:1','max:100000000']],['paid_on',['required','date_format:Y-m-d','before_or_equal:'+isoUtc().slice(0,10)]],['method',['required','in:Cash,Mobile money,Bank transfer']],['reference',['required','string','max:150']]];
export function batchRules(env:Env,input:InputBag):RuleSet{
 // A valid sheet can link 5,000 lines. Validate references in bounded chunks,
 // rather than spending one D1 query on every wildcard rule invocation.
 let known:Promise<Set<string>>|undefined;
 const objects=(value:unknown)=>value&&typeof value==='object'?Object.values(value):[];
 const exists=async(value:unknown)=>{
  if(!known)known=(async()=>{const refs=[...new Set(objects(input.entries).flatMap(entry=>objects((entry as InputBag)?.lines).map(line=>(line as InputBag)?.order_reference)).filter((r):r is string=>typeof r==='string'))];const statements:D1PreparedStatement[]=[];for(let i=0;i<refs.length;i+=90){const chunk=refs.slice(i,i+90);statements.push(env.DB.prepare(`SELECT reference FROM orders WHERE reference IN (${chunk.map(()=>'?').join(',')})`).bind(...chunk));}const rows=statements.length?await env.DB.batch(statements):[];return new Set(rows.flatMap(r=>(r.results as {reference:string}[]).map(o=>o.reference)));})();
  return (await known).has(String(value));
 };
 return [
 ['label',['required','string','max:100']],['period_start',['required','date_format:Y-m-d']],['period_end',['required','date_format:Y-m-d','after_or_equal:period_start']],['prepared_by',['required','string','max:150']],['entries',['required','array','min:1','max:100']],['entries.*',['required','array:id,name,lines,adjustment_minor,adjustment_reason']],['entries.*.id',['required','uuid','distinct']],['entries.*.name',['required','string','max:150']],['entries.*.lines',['required','array','min:1','max:50']],['entries.*.lines.*',['required','array:description,quantity,amount_minor,order_reference']],['entries.*.lines.*.description',['required','string','max:300']],['entries.*.lines.*.quantity',['nullable','integer','min:0','max:10000']],['entries.*.lines.*.amount_minor',['required','integer','min:0','max:100000000']],['entries.*.lines.*.order_reference',['nullable','string',{name:'exists',message:'The selected :attribute is invalid.',check:exists}]],['entries.*.adjustment_minor',['required','integer','min:-100000000','max:100000000']],['entries.*.adjustment_reason',['nullable','string','max:500']],
];}
function mapArray(value:unknown,fn:(row:InputBag)=>unknown):unknown {if(Array.isArray(value))return value.map(v=>fn(v as InputBag));return phpJson(Object.fromEntries(Object.entries(value as InputBag).map(([k,v])=>[k,fn(v as InputBag)])));}
export async function batchInput(env:Env,input:InputBag){
 await validateOrThrow(batchRules(env,input),{data:input});
 const normalized=mapArray(input.entries,entry=>({...entry,name:String(entry.name).trim(),adjustment_minor:Number(entry.adjustment_minor),lines:mapArray(entry.lines,line=>({...line,amount_minor:Number(line.amount_minor),quantity:line.quantity==null?null:Number(line.quantity),order_reference:line.order_reference??null}))})) as Entry[]|Record<string,Entry>;
 const names=new Set<string>();for(const [i,entry] of Object.entries(normalized)){const name=entry.name.toLowerCase();if(names.has(name))throw new ValidationError({['entries.'+i+'.name']:['Use one row per tailor and add work lines to their breakdown.']});names.add(name);if(entryTotal(entry)<=0||(entry.adjustment_minor!==0&&!phpTruthy(entry.adjustment_reason)))throw new ValidationError({['entries.'+i+'.adjustment_minor']:['Each tailor needs a positive payable amount and a reason for any adjustment.']});}
 return {label:input.label,period_start:input.period_start,period_end:input.period_end,prepared_by:input.prepared_by,entries:normalized};
}
export async function index(env:Env){const results=await env.DB.batch([env.DB.prepare('SELECT * FROM salary_batches ORDER BY julianday(created_at) DESC,id DESC'),env.DB.prepare('SELECT * FROM salary_payments ORDER BY julianday(created_at),rowid')]);return {batches:(results[0].results as InputBag[]).map(batch=>serialize(batch,(results[1].results as InputBag[]).filter(p=>p.batch_id===batch.id)))};}
export async function detail(env:Env,id:string){const result=await env.DB.batch([env.DB.prepare('SELECT * FROM salary_batches WHERE id=?').bind(id),env.DB.prepare('SELECT * FROM salary_payments WHERE batch_id=? ORDER BY julianday(created_at),rowid').bind(id),env.DB.prepare('SELECT id,action,actor,note,created_at FROM salary_events WHERE batch_id=? ORDER BY id DESC').bind(id)]);const row=result[0].results[0] as InputBag|undefined;if(!row)throw missing();return {...serialize(row,result[1].results as InputBag[]),events:(result[2].results as InputBag[]).map(dates)};}
export async function create(env:Env,input:InputBag){
 const data=await batchInput(env,input);await validateOrThrow([['request_id',['required','uuid']]],{data:input});const id=String(input.request_id),nonce=crypto.randomUUID(),now=isoUtc();
 await env.DB.batch([
  env.DB.prepare("INSERT INTO salary_batches (id,label,period_start,period_end,prepared_by,entries,status,version,created_at,updated_at,update_nonce) VALUES (?,?,?,?,?,?,'draft',1,?,?,?) ON CONFLICT(id) DO NOTHING").bind(id,data.label,data.period_start,data.period_end,data.prepared_by,JSON.stringify(data.entries),now,now,nonce),
  env.DB.prepare("INSERT INTO salary_events (batch_id,request_id,action,actor,note,snapshot,created_at) SELECT ?,?,'created',?,NULL,?,? WHERE EXISTS (SELECT 1 FROM salary_batches WHERE id=? AND update_nonce=?)").bind(id,id,data.prepared_by,JSON.stringify(data),now,id,nonce),
 ]);return detail(env,id);
}
async function replay(env:Env,id:string,requestId:string){const duplicate=await env.DB.prepare('SELECT batch_id FROM salary_events WHERE request_id=?').bind(requestId).first<{batch_id:string}>();if(!duplicate)return false;if(duplicate.batch_id!==id)throw new ApiError(409,'This request belongs to a different batch.');return true;}
function requireState(ok:boolean,message:string){if(!ok)throw new ApiError(422,message);}
export async function update(env:Env,id:string,input:InputBag){
 await validateOrThrow(baseRules,{data:input});const batch=await env.DB.prepare('SELECT * FROM salary_batches WHERE id=?').bind(id).first<InputBag>();if(!batch)throw missing();
 const requestId=String(input.request_id);if(await replay(env,id,requestId))return detail(env,id);if(batch.version!==Number(input.version))throw conflict();
 const oldEntries=entries(String(batch.entries)),action=String(input.action),changes:InputBag={},now=isoUtc();let snapshot:unknown=null,payment:InputBag|null=null;
 if(action==='save'){requireState(['draft','returned'].includes(String(batch.status)),'Only draft or returned batches can be edited.');const data=await batchInput(env,input);Object.assign(changes,data,{entries:JSON.stringify(data.entries)});snapshot={before:oldEntries,after:data.entries,period_start:data.period_start,period_end:data.period_end,label:data.label};}
 else if(action==='submit'){requireState(['draft','returned'].includes(String(batch.status)),'This batch is already submitted.');changes.status='submitted';}
 else if(action==='approve'||action==='return'){requireState(batch.status==='submitted','Submit this batch for review first.');changes.status=action==='approve'?'approved':'returned';if(action==='approve'){changes.approved_by=input.actor;changes.approved_at=now;}}
 else if(action==='reopen'){const paid=await env.DB.prepare('SELECT 1 FROM salary_payments WHERE batch_id=?').bind(id).first();requireState(batch.status==='approved'&&!paid,'Only approved batches without payments can be reopened.');Object.assign(changes,{status:'returned',approved_by:null,approved_at:null});}
 else{
  requireState(batch.status==='approved','Approve this batch before recording a payment.');await validateOrThrow(paymentRules(),{data:input});const entry=Object.values(oldEntries).find(e=>e.id===input.entry_id);requireState(!!entry,'Choose a tailor in this batch.');
  const paid=await env.DB.prepare('SELECT COALESCE(SUM(amount_minor),0) paid FROM salary_payments WHERE batch_id=? AND entry_id=?').bind(id,entry!.id).first<{paid:number}>();requireState(Number(input.amount_minor)<=entryTotal(entry!)-Number(paid!.paid),'The payment exceeds this tailor’s remaining balance.');
  payment={id:requestId,batch_id:id,entry_id:input.entry_id,amount_minor:Number(input.amount_minor),paid_on:input.paid_on,method:input.method,reference:input.reference,recorded_by:input.actor,created_at:now};
 }
 const nonce=crypto.randomUUID();Object.assign(changes,{version:Number(batch.version)+1,updated_at:now,update_nonce:nonce});
 const clauses=Object.keys(changes).map(k=>'"'+k+'"=?').join(','),guard='EXISTS (SELECT 1 FROM salary_batches WHERE id=? AND update_nonce=?)';
 const statements=[env.DB.prepare(`UPDATE salary_batches SET ${clauses} WHERE id=? AND version=? AND status=? AND NOT EXISTS (SELECT 1 FROM salary_events WHERE request_id=?)`).bind(...Object.values(changes),id,batch.version,batch.status,requestId)];
 if(payment)statements.push(env.DB.prepare(`INSERT INTO salary_payments (${Object.keys(payment).map(k=>'"'+k+'"').join(',')}) SELECT ${Object.keys(payment).map(()=>'?').join(',')} WHERE ${guard}`).bind(...Object.values(payment),id,nonce));
 statements.push(env.DB.prepare(`INSERT INTO salary_events (batch_id,request_id,action,actor,note,snapshot,created_at) SELECT ?,?,?,?,?,?,? WHERE ${guard}`).bind(id,requestId,action,input.actor,input.note??null,snapshot===null?null:JSON.stringify(snapshot),now,id,nonce),env.DB.prepare('SELECT id FROM salary_batches WHERE id=? AND update_nonce=?').bind(id,nonce));
 const result=await env.DB.batch(statements);if(!result[result.length-1].results.length&&!await replay(env,id,requestId))throw conflict();return detail(env,id);
}
