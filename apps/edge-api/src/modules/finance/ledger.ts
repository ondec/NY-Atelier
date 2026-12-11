// Finance ledger: one place for all money in and out.
// Till sales and tailor pay are read from their own tables; everything else is a finance_entries row.
// Recurring bills are reminders: paying one records an expense entry and moves the bill to its next due date.
import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { queueReceipt } from '../../mail/receipt';
import { ApiError,ValidationError } from '../../http/errors';
import type { InputBag } from '../../http/laravel-input';
import { validateOrThrow,type RuleSet } from '../../http/laravel-validator';

export const INCOME_CATEGORIES=[
 {id:'rtw',label:'Ready-to-Wear',auto:true},
 {id:'bespoke',label:'Atelier & bespoke',auto:false},
 {id:'other',label:'Other income',auto:false},
] as const;
export const EXPENSE_CATEGORIES=[
 {id:'payroll',label:'Tailor salaries',auto:true},
 {id:'rent',label:'Rent',auto:false},
 {id:'utilities',label:'Utilities',auto:false},
 {id:'materials',label:'Fabric & materials',auto:false},
 {id:'production',label:'Outsourced production',auto:false},
 {id:'staff',label:'Other staff costs',auto:false},
 {id:'marketing',label:'Marketing',auto:false},
 {id:'delivery',label:'Transport & delivery',auto:false},
 {id:'equipment',label:'Equipment & repairs',auto:false},
 {id:'fees',label:'Bank & payment fees',auto:false},
 {id:'taxes',label:'Taxes & licences',auto:false},
 {id:'other',label:'Other expenses',auto:false},
] as const;
export const METHODS=['cash','mobile-money','card','bank-transfer'] as const;
export const FREQUENCIES=['weekly','monthly','quarterly','yearly'] as const;
const MAX_MINOR=1_000_000_000;
const manual=(direction:'in'|'out')=>(direction==='in'?INCOME_CATEGORIES:EXPENSE_CATEGORIES).filter(c=>!c.auto).map(c=>c.id);
export type Actor={id:number;name:string};
const missing=()=>new ApiError(404,'Not Found');
const conflict=(message='This record changed. Refresh it before continuing.')=>new ApiError(409,message);
const today=()=>isoUtc(Date.now()).slice(0,10);
const now=()=>isoUtc(Date.now());
const text=(v:unknown)=>v===undefined||v===null||String(v).trim()===''?null:String(v).trim();

// Every row of money, from every source, with one shape. Voided entries carry voided_at.
const LEDGER=`SELECT 'sale-'||s.id id,'sale' source,'in' direction,'rtw' category,'Till sale '||o.reference description,c.name counterparty,s.total_minor amount_minor,DATE(s.created_at) occurred_on,s.payment_method method,o.reference reference,o.reference order_reference,NULL note,NULL bill_id,NULL recorded_by,s.created_at created_at,NULL voided_at,NULL void_reason,NULL version
 FROM studio_sales s JOIN orders o ON o.id=s.order_id LEFT JOIN customers c ON c.id=o.customer_id
 UNION ALL SELECT 'salary-'||p.id,'salary','out','payroll',b.label,NULL,p.amount_minor,p.paid_on,LOWER(REPLACE(p.method,' ','-')),p.reference,NULL,NULL,NULL,p.recorded_by,p.created_at,NULL,NULL,NULL
 FROM salary_payments p JOIN salary_batches b ON b.id=p.batch_id
 UNION ALL SELECT 'entry-'||e.id,'entry',e.direction,e.category,e.description,COALESCE(e.counterparty,c.name),e.amount_minor,e.occurred_on,e.method,e.reference,o.reference,e.note,e.bill_id,e.recorded_by,e.created_at,e.voided_at,e.void_reason,e.version
 FROM finance_entries e LEFT JOIN orders o ON o.id=e.order_id LEFT JOIN customers c ON c.id=o.customer_id`;

const dateRule=['required','date_format:Y-m-d'];
async function range(input:InputBag){
 await validateOrThrow([['period',['sometimes','in:today,week,month,30days,quarter,year,custom']],['from',['required_if:period,custom','date_format:Y-m-d']],['to',['required_if:period,custom','date_format:Y-m-d','after_or_equal:from']]],{data:input});
 const period=String(input.period??'month'),t=today(),d=new Date(t+'T00:00:00Z');
 let from=t,to=t;
 if(period==='week'){const back=(d.getUTCDay()+6)%7;from=isoUtc(d.getTime()-back*86400000).slice(0,10);}
 else if(period==='month')from=t.slice(0,7)+'-01';
 else if(period==='30days')from=isoUtc(d.getTime()-29*86400000).slice(0,10);
 else if(period==='quarter')from=t.slice(0,4)+'-'+String(Math.floor(d.getUTCMonth()/3)*3+1).padStart(2,'0')+'-01';
 else if(period==='year')from=t.slice(0,4)+'-01-01';
 else if(period==='custom'){from=String(input.from);to=String(input.to);}
 const days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
 if(days>3660)throw new ValidationError({to:['Choose a range of ten years or less.']});
 return {period,from,to,days};
}
function shift(date:string,frequency:string,times=1){
 const d=new Date(date+'T00:00:00Z');
 if(frequency==='weekly'){d.setUTCDate(d.getUTCDate()+7*times);return isoUtc(d.getTime()).slice(0,10);}
 const months=(frequency==='monthly'?1:frequency==='quarterly'?3:12)*times,day=d.getUTCDate();
 d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 d.setUTCDate(Math.min(day,last));return isoUtc(d.getTime()).slice(0,10);
}
const label=(direction:string,id:string)=>((direction==='in'?INCOME_CATEGORIES:EXPENSE_CATEGORIES) as readonly {id:string;label:string}[]).find(c=>c.id===id)?.label??id;

export async function summary(env:Env,input:InputBag){
 const {period,from,to,days}=await range(input),span=days,prevTo=isoUtc(Date.parse(from)-86400000).slice(0,10),prevFrom=isoUtc(Date.parse(from)-span*86400000).slice(0,10);
 const grain=days<=62?'day':'month',bucket=grain==='day'?'occurred_on':"SUBSTR(occurred_on,1,7)||'-01'";
 const live=`WITH ledger AS (${LEDGER}) SELECT * FROM ledger WHERE voided_at IS NULL`,t=today(),soon=isoUtc(Date.parse(t)+14*86400000).slice(0,10);
 const r=await env.DB.batch([
  env.DB.prepare(`SELECT ${bucket} bucket,direction,SUM(amount_minor) total,COUNT(*) count FROM (${live}) WHERE occurred_on>=? AND occurred_on<=? GROUP BY bucket,direction`).bind(from,to),
  env.DB.prepare(`SELECT direction,category,SUM(amount_minor) total,COUNT(*) count FROM (${live}) WHERE occurred_on>=? AND occurred_on<=? GROUP BY direction,category`).bind(from,to),
  env.DB.prepare(`SELECT method,SUM(amount_minor) total,COUNT(*) count FROM (${live}) WHERE direction='in' AND occurred_on>=? AND occurred_on<=? GROUP BY method`).bind(from,to),
  env.DB.prepare(`SELECT direction,SUM(amount_minor) total FROM (${live}) WHERE occurred_on>=? AND occurred_on<=? GROUP BY direction`).bind(prevFrom,prevTo),
  env.DB.prepare(`SELECT * FROM (${live}) WHERE occurred_on>=? AND occurred_on<=? ORDER BY occurred_on DESC,created_at DESC,id DESC LIMIT 8`).bind(from,to),
  env.DB.prepare('SELECT id,name,category,payee,amount_minor,frequency,next_due_on FROM finance_bills WHERE active=1 AND next_due_on<=? ORDER BY next_due_on,name LIMIT 12').bind(soon),
  env.DB.prepare("SELECT COUNT(*) count,COALESCE(SUM(amount_minor),0) total FROM finance_bills WHERE active=1 AND next_due_on<?").bind(t),
 ]);
 const rows=(i:number)=>r[i].results as Record<string,unknown>[],num=(v:unknown)=>Number(v??0);
 const totals={in:0,out:0,count_in:0,count_out:0};for(const row of rows(1)){if(row.direction==='in'){totals.in+=num(row.total);totals.count_in+=num(row.count);}else{totals.out+=num(row.total);totals.count_out+=num(row.count);}}
 const prev={in:0,out:0};for(const row of rows(3))prev[row.direction==='in'?'in':'out']=num(row.total);
 const map=new Map<string,{in:number;out:number}>();for(const row of rows(0)){const b=map.get(String(row.bucket))??{in:0,out:0};b[row.direction==='in'?'in':'out']+=num(row.total);map.set(String(row.bucket),b);}
 const series=[];let running=0;
 for(let at=Date.parse(grain==='day'?from:from.slice(0,7)+'-01');at<=Date.parse(to);){const date=isoUtc(at).slice(0,10),b=map.get(date)??{in:0,out:0};running+=b.in-b.out;series.push({date,in_minor:b.in,out_minor:b.out,net_minor:b.in-b.out,cumulative_minor:running});if(grain==='day')at+=86400000;else{const d=new Date(at);d.setUTCMonth(d.getUTCMonth()+1);at=d.getTime();}}
 const categories=(direction:'in'|'out')=>(direction==='in'?INCOME_CATEGORIES:EXPENSE_CATEGORIES).map(c=>{const row=rows(1).find(x=>x.direction===direction&&x.category===c.id);return {id:c.id,label:c.label,total_minor:num(row?.total),count:num(row?.count)};});
 const overdue=rows(6)[0]??{};
 return {period,from,to,grain,currency:'GHS',in_minor:totals.in,out_minor:totals.out,net_minor:totals.in-totals.out,in_count:totals.count_in,out_count:totals.count_out,
  previous:{from:prevFrom,to:prevTo,in_minor:prev.in,out_minor:prev.out,net_minor:prev.in-prev.out},series,income:categories('in'),expenses:categories('out'),
  methods:METHODS.map(id=>{const row=rows(2).find(x=>x.method===id);return {id,total_minor:num(row?.total),count:num(row?.count)};}),
  recent:rows(4).map(shape),bills_due:rows(5).map(b=>({...b,amount_minor:num(b.amount_minor),overdue:String(b.next_due_on)<t})),bills_overdue:{count:num(overdue.count),total_minor:num(overdue.total)},updated_at:now().replace(/\.\d{3}Z$/,'+00:00')};
}
function shape(row:Record<string,unknown>){return {id:String(row.id),source:row.source,direction:row.direction,category:row.category,category_label:label(String(row.direction),String(row.category)),description:row.description,counterparty:row.counterparty??null,amount_minor:Number(row.amount_minor),occurred_on:row.occurred_on,method:row.method,reference:row.reference??null,order_reference:row.order_reference??null,note:row.note??null,bill_id:row.bill_id??null,recorded_by:row.recorded_by??null,created_at:row.created_at,voided:row.voided_at!==null&&row.voided_at!==undefined,void_reason:row.void_reason??null,version:row.version===null||row.version===undefined?null:Number(row.version),editable:row.source==='entry'&&!row.voided_at};}

export async function ledger(env:Env,input:InputBag){
 const {period,from,to}=await range(input);
 await validateOrThrow([['direction',['sometimes','in:all,in,out']],['category',['sometimes','string','max:40']],['method',['sometimes','in:all,'+METHODS.join(',')]],['q',['sometimes','nullable','string','max:100']],['page',['sometimes','integer','min:1','max:1000']],['voided',['sometimes','in:0,1']]],{data:input});
 const where=['occurred_on>=?','occurred_on<=?'],args:unknown[]=[from,to];
 if(input.voided!=='1')where.push('voided_at IS NULL');
 if(input.direction&&input.direction!=='all'){where.push('direction=?');args.push(input.direction);}
 if(input.category&&input.category!=='all'){const [dir,cat]=String(input.category).includes(':')?String(input.category).split(':',2):[null,String(input.category)];if(dir){where.push('direction=?');args.push(dir);}where.push('category=?');args.push(cat);}
 if(input.method&&input.method!=='all'){where.push('method=?');args.push(input.method);}
 const q=text(input.q);if(q){where.push("(LOWER(description) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(counterparty,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(reference,'')) LIKE ? ESCAPE '\\')");const like='%'+q.toLowerCase().replace(/[\\%_]/g,m=>'\\'+m)+'%';args.push(like,like,like);}
 const page=Number(input.page??1),size=50,base=`FROM (WITH ledger AS (${LEDGER}) SELECT * FROM ledger) WHERE ${where.join(' AND ')}`;
 const r=await env.DB.batch([
  env.DB.prepare(`SELECT * ${base} ORDER BY occurred_on DESC,created_at DESC,id DESC LIMIT ? OFFSET ?`).bind(...args,size+1,(page-1)*size),
  env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN direction='in' AND voided_at IS NULL THEN amount_minor END),0) in_minor,COALESCE(SUM(CASE WHEN direction='out' AND voided_at IS NULL THEN amount_minor END),0) out_minor,COUNT(*) count ${base}`).bind(...args),
 ]);
 const found=r[0].results as Record<string,unknown>[],t=r[1].results[0] as Record<string,number>;
 return {period,from,to,page,has_more:found.length>size,rows:found.slice(0,size).map(shape),in_minor:Number(t.in_minor),out_minor:Number(t.out_minor),net_minor:Number(t.in_minor)-Number(t.out_minor),count:Number(t.count),categories:{in:INCOME_CATEGORIES,out:EXPENSE_CATEGORIES},methods:METHODS};
}

export async function report(env:Env,input:InputBag){
 await validateOrThrow([['year',['sometimes','integer','min:2000','max:2100']]],{data:input});
 const year=String(input.year??today().slice(0,4));
 const rows=(await env.DB.prepare(`SELECT direction,category,CAST(SUBSTR(occurred_on,6,2) AS INTEGER) month,SUM(amount_minor) total FROM (WITH ledger AS (${LEDGER}) SELECT * FROM ledger WHERE voided_at IS NULL) WHERE SUBSTR(occurred_on,1,4)=? GROUP BY direction,category,month`).bind(year).all()).results as {direction:string;category:string;month:number;total:number}[];
 const line=(direction:'in'|'out',id:string,name:string)=>{const months=Array.from({length:12},(_,i)=>Number(rows.find(r=>r.direction===direction&&r.category===id&&Number(r.month)===i+1)?.total??0));return {id,label:name,months,total_minor:months.reduce((a,b)=>a+b,0)};};
 const income=INCOME_CATEGORIES.map(c=>line('in',c.id,c.label)),expenses=EXPENSE_CATEGORIES.map(c=>line('out',c.id,c.label));
 const sum=(list:{months:number[]}[])=>Array.from({length:12},(_,i)=>list.reduce((a,l)=>a+l.months[i],0));
 const inM=sum(income),outM=sum(expenses);
 return {year:Number(year),currency:'GHS',income,expenses,in_months:inM,out_months:outM,net_months:inM.map((v,i)=>v-outM[i]),in_minor:inM.reduce((a,b)=>a+b,0),out_minor:outM.reduce((a,b)=>a+b,0),net_minor:inM.reduce((a,b)=>a+b,0)-outM.reduce((a,b)=>a+b,0)};
}

// ---- Entries ----
const entryRules=(direction:string):RuleSet=>[
 ['category',['required','in:'+manual(direction==='in'?'in':'out').join(',')]],
 ['description',['required','string','max:150']],['counterparty',['nullable','string','max:150']],
 ['amount_minor',['required','integer','min:1','max:'+MAX_MINOR]],['occurred_on',[...dateRule,'before_or_equal:'+today()]],
 ['method',['required','in:'+METHODS.join(',')]],['reference',['nullable','string','max:100']],['note',['nullable','string','max:500']],
];
async function entryRow(env:Env,id:string){const row=await env.DB.prepare(`SELECT * FROM (WITH ledger AS (${LEDGER}) SELECT * FROM ledger) WHERE id=?`).bind('entry-'+id).first<Record<string,unknown>>();if(!row)throw missing();return shape(row);}
async function orderFor(env:Env,reference:unknown){const order=await env.DB.prepare('SELECT id,category FROM orders WHERE reference=?').bind(String(reference)).first<{id:number;category:string}>();if(!order)throw new ValidationError({order_reference:['Choose an existing order.']});if(order.category==='Ready-to-Wear')throw new ValidationError({order_reference:['Ready-to-Wear orders are paid at the till.']});return order;}
const STATUS_RULE=['nullable','in:Deposit paid,Paid'];

export async function createEntry(env:Env,actor:Actor,input:InputBag){
 await validateOrThrow([['request_id',['required','uuid']],['direction',['required','in:in,out']],['order_reference',['nullable','string','max:40']],['payment_status',STATUS_RULE]],{data:input});
 await validateOrThrow(entryRules(String(input.direction)),{data:input});
 const existing=await env.DB.prepare('SELECT id FROM finance_entries WHERE request_id=?').bind(input.request_id).first<{id:string}>();if(existing)return entryRow(env,existing.id);
 let order:{id:number}|null=null;
 if(text(input.order_reference)){if(input.direction!=='in'||input.category!=='bespoke')throw new ValidationError({order_reference:['Only Atelier & bespoke payments can be linked to an order.']});order=await orderFor(env,input.order_reference);}
 const id=crypto.randomUUID(),at=now(),stmts=[env.DB.prepare('INSERT INTO finance_entries (id,request_id,direction,category,description,counterparty,amount_minor,occurred_on,method,reference,note,order_id,recorded_by,recorded_by_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(id,input.request_id,input.direction,input.category,String(input.description).trim(),text(input.counterparty),Number(input.amount_minor),input.occurred_on,input.method,text(input.reference),text(input.note),order?.id??null,actor.name,actor.id,at,at)];
 if(order&&input.payment_status)stmts.push(env.DB.prepare('UPDATE orders SET payment_status=?,updated_at=? WHERE id=?').bind(input.payment_status,at,order.id));
 await env.DB.batch(stmts);
 if(order&&input.direction==='in')await queueReceipt(env,{type:'order.payment-receipt',id:'payment-receipt-'+id,entryId:id});
 return entryRow(env,id);
}
async function current(env:Env,id:string){const row=await env.DB.prepare('SELECT * FROM finance_entries WHERE id=?').bind(id).first<Record<string,unknown>>();if(!row)throw missing();return row;}
export async function updateEntry(env:Env,id:string,input:InputBag){
 const row=await current(env,id);
 await validateOrThrow([['version',['required','integer','min:1']]],{data:input});
 if(row.voided_at)throw conflict('This record was voided and can no longer be changed.');
 await validateOrThrow(entryRules(String(row.direction)),{data:input});
 if(row.order_id&&input.category!=='bespoke')throw new ValidationError({category:['An order payment stays under Atelier & bespoke.']});
 if(row.bill_id&&input.category!==row.category)throw new ValidationError({category:['A bill payment keeps the bill’s category. Change the bill instead.']});
 const res=await env.DB.prepare('UPDATE finance_entries SET category=?,description=?,counterparty=?,amount_minor=?,occurred_on=?,method=?,reference=?,note=?,version=version+1,updated_at=? WHERE id=? AND version=? AND voided_at IS NULL')
  .bind(input.category,String(input.description).trim(),text(input.counterparty),Number(input.amount_minor),input.occurred_on,input.method,text(input.reference),text(input.note),now(),id,Number(input.version)).run();
 if(!res.meta.changes)throw conflict();
 return entryRow(env,id);
}
export async function voidEntry(env:Env,actor:Actor,id:string,input:InputBag){
 const row=await current(env,id);
 await validateOrThrow([['version',['required','integer','min:1']],['reason',['required','string','max:300']]],{data:input});
 if(row.voided_at)return entryRow(env,id);
 const stmts=[env.DB.prepare('UPDATE finance_entries SET voided_at=?,voided_by=?,void_reason=?,version=version+1,updated_at=? WHERE id=? AND version=? AND voided_at IS NULL').bind(now(),actor.name,String(input.reason).trim(),now(),id,Number(input.version))];
 // Voiding the latest payment of a bill puts the bill back on the date that payment covered.
 if(row.bill_id){const bill=await env.DB.prepare('SELECT frequency FROM finance_bills WHERE id=?').bind(row.bill_id).first<{frequency:string}>();if(bill)stmts.push(env.DB.prepare('UPDATE finance_bills SET next_due_on=?,version=version+1,updated_at=? WHERE id=? AND next_due_on=?').bind(row.bill_due_on,now(),row.bill_id,shift(String(row.bill_due_on),bill.frequency)));}
 const res=await env.DB.batch(stmts);if(!res[0].meta.changes)throw conflict();
 return entryRow(env,id);
}
export async function orderPayments(env:Env,reference:string){
 const order=await env.DB.prepare('SELECT id,category,payment_status FROM orders WHERE reference=?').bind(reference).first<{id:number;category:string;payment_status:string|null}>();if(!order)throw missing();
 const rows=(await env.DB.prepare(`SELECT * FROM (WITH ledger AS (${LEDGER}) SELECT * FROM ledger) WHERE order_reference=? AND source='entry' ORDER BY occurred_on DESC,created_at DESC`).bind(reference).all()).results as Record<string,unknown>[];
 const payments=rows.map(shape);
 return {reference,payment_status:order.payment_status,paid_minor:payments.filter(p=>!p.voided).reduce((s,p)=>s+p.amount_minor,0),payments,recordable:order.category!=='Ready-to-Wear'};
}

// ---- Bills ----
const billRules=(partial=false):RuleSet=>[
 ['name',[partial?'sometimes':'required','string','max:120']],['category',[partial?'sometimes':'required','in:'+manual('out').join(',')]],['payee',['nullable','string','max:150']],
 ['amount_minor',[partial?'sometimes':'required','integer','min:1','max:'+MAX_MINOR]],['frequency',[partial?'sometimes':'required','in:'+FREQUENCIES.join(',')]],
 ['next_due_on',[partial?'sometimes':'required','date_format:Y-m-d']],['note',['nullable','string','max:500']],['active',['sometimes','boolean']],
];
function billShape(b:Record<string,unknown>,last?:Record<string,unknown>|null){const t=today(),due=String(b.next_due_on),active=Boolean(Number(b.active));const days=Math.round((Date.parse(due)-Date.parse(t))/86400000);
 return {id:b.id,name:b.name,category:b.category,category_label:label('out',String(b.category)),payee:b.payee??null,amount_minor:Number(b.amount_minor),frequency:b.frequency,next_due_on:due,active,note:b.note??null,version:Number(b.version),
  status:!active?'paused':days<0?'overdue':days<=7?'due-soon':'upcoming',days_until_due:days,monthly_minor:Math.round(Number(b.amount_minor)*({weekly:52/12,monthly:1,quarterly:1/3,yearly:1/12} as Record<string,number>)[String(b.frequency)]),
  last_paid:last?{occurred_on:last.occurred_on,amount_minor:Number(last.amount_minor),method:last.method}:null};}
export async function bills(env:Env){
 const r=await env.DB.batch([env.DB.prepare('SELECT * FROM finance_bills ORDER BY active DESC,next_due_on,name'),env.DB.prepare('SELECT e.bill_id,e.occurred_on,e.amount_minor,e.method FROM finance_entries e WHERE e.bill_id IS NOT NULL AND e.voided_at IS NULL AND NOT EXISTS (SELECT 1 FROM finance_entries x WHERE x.bill_id=e.bill_id AND x.voided_at IS NULL AND (x.occurred_on>e.occurred_on OR (x.occurred_on=e.occurred_on AND x.created_at>e.created_at)))')]);
 const last=new Map((r[1].results as Record<string,unknown>[]).map(x=>[String(x.bill_id),x]));
 const list=(r[0].results as Record<string,unknown>[]).map(b=>billShape(b,last.get(String(b.id))));
 const live=list.filter(b=>b.active);
 return {bills:list,monthly_minor:live.reduce((s,b)=>s+b.monthly_minor,0),overdue:{count:live.filter(b=>b.status==='overdue').length,total_minor:live.filter(b=>b.status==='overdue').reduce((s,b)=>s+b.amount_minor,0)},due_soon:{count:live.filter(b=>b.status==='due-soon').length,total_minor:live.filter(b=>b.status==='due-soon').reduce((s,b)=>s+b.amount_minor,0)},categories:EXPENSE_CATEGORIES.filter(c=>!c.auto),frequencies:FREQUENCIES,methods:METHODS};
}
async function bill(env:Env,id:string){const b=await env.DB.prepare('SELECT * FROM finance_bills WHERE id=?').bind(id).first<Record<string,unknown>>();if(!b)throw missing();return b;}
export async function createBill(env:Env,actor:Actor,input:InputBag){
 await validateOrThrow(billRules(),{data:input});
 const id=crypto.randomUUID(),at=now();
 await env.DB.prepare('INSERT INTO finance_bills (id,name,category,payee,amount_minor,frequency,next_due_on,active,note,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?,?)').bind(id,String(input.name).trim(),input.category,text(input.payee),Number(input.amount_minor),input.frequency,input.next_due_on,text(input.note),actor.name,at,at).run();
 return billShape(await bill(env,id));
}
export async function updateBill(env:Env,id:string,input:InputBag){
 const b=await bill(env,id);
 await validateOrThrow([['version',['required','integer','min:1']],...billRules(true)],{data:input});
 const v=(k:string)=>input[k]===undefined?b[k]:k==='payee'||k==='note'?text(input[k]):k==='name'?String(input[k]).trim():input[k];
 const active=input.active===undefined?Number(b.active):(input.active===true||input.active==='1'||input.active===1||input.active==='true')?1:0;
 const res=await env.DB.prepare('UPDATE finance_bills SET name=?,category=?,payee=?,amount_minor=?,frequency=?,next_due_on=?,note=?,active=?,version=version+1,updated_at=? WHERE id=? AND version=?')
  .bind(v('name'),v('category'),v('payee'),Number(v('amount_minor')),v('frequency'),v('next_due_on'),v('note'),active,now(),id,Number(input.version)).run();
 if(!res.meta.changes)throw conflict();
 return billShape(await bill(env,id));
}
export async function payBill(env:Env,actor:Actor,id:string,input:InputBag){
 const b=await bill(env,id);
 await validateOrThrow([['request_id',['required','uuid']],['version',['required','integer','min:1']],['amount_minor',['required','integer','min:1','max:'+MAX_MINOR]],['occurred_on',[...dateRule,'before_or_equal:'+today()]],['method',['required','in:'+METHODS.join(',')]],['reference',['nullable','string','max:100']],['note',['nullable','string','max:500']]],{data:input});
 const existing=await env.DB.prepare('SELECT id FROM finance_entries WHERE request_id=?').bind(input.request_id).first<{id:string}>();if(existing)return {bill:billShape(await bill(env,id)),entry:await entryRow(env,existing.id)};
 if(!Number(b.active))throw conflict('This bill is paused. Resume it before recording a payment.');
 const due=String(b.next_due_on),entry=crypto.randomUUID(),at=now();
 // The entry is only written while the bill still waits on this date and version; the unique (bill, due date) index stops double payments.
 const res=await env.DB.batch([
  env.DB.prepare('INSERT INTO finance_entries (id,request_id,direction,category,description,counterparty,amount_minor,occurred_on,method,reference,note,bill_id,bill_due_on,recorded_by,recorded_by_user_id,created_at,updated_at) SELECT ?,?,\'out\',category,name,payee,?,?,?,?,?,id,next_due_on,?,?,?,? FROM finance_bills WHERE id=? AND version=? AND next_due_on=? AND active=1')
   .bind(entry,input.request_id,Number(input.amount_minor),input.occurred_on,input.method,text(input.reference),text(input.note),actor.name,actor.id,at,at,id,Number(input.version),due),
  env.DB.prepare('UPDATE finance_bills SET next_due_on=?,version=version+1,updated_at=? WHERE id=? AND version=? AND next_due_on=?').bind(shift(due,String(b.frequency)),at,id,Number(input.version),due),
 ]).catch(error=>{if(String(error).includes('UNIQUE'))throw conflict('This bill period is already paid.');throw error;});
 if(!res[0].meta.changes)throw conflict();
 return {bill:billShape(await bill(env,id)),entry:await entryRow(env,entry)};
}
export const _test={shift};
