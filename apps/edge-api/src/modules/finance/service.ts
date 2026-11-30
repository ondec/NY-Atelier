import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { validateOrThrow } from '../../http/laravel-validator';
import type { InputBag } from '../../http/laravel-input';
import { entries,entryTotal } from './serialize';
type Daily={day:string;total:number;count:number};
const day=86400000;
export async function report(env:Env,input:InputBag,kind:'owner'|'finance'){
 await validateOrThrow([['period',kind==='owner'?['sometimes','in:month,30days,year']:['sometimes','string','in:month,30days,year']]],{data:input});
 const period=String(input.period??(kind==='owner'?'month':'year')),now=Date.now(),today=isoUtc(now).slice(0,10),midnight=Date.parse(today+'T00:00:00Z');
 const from=period==='30days'?isoUtc(midnight-29*day).slice(0,10):period==='year'?today.slice(0,4)+'-01-01':today.slice(0,7)+'-01';
 const start=Date.parse(from+'T00:00:00Z'),end=midnight+day,previous=start-(end-start),range='julianday(s.created_at)>=julianday(?) AND julianday(s.created_at)<julianday(?)';
 const result=await env.DB.batch([
  env.DB.prepare(`SELECT DATE(s.created_at) day,SUM(total_minor) total,COUNT(*) count FROM studio_sales s WHERE ${range} GROUP BY DATE(s.created_at) ORDER BY day`).bind(isoUtc(start),isoUtc(end)),
  env.DB.prepare('SELECT paid_on day,SUM(amount_minor) total,COUNT(*) count FROM salary_payments WHERE paid_on>=? AND paid_on<=? GROUP BY paid_on ORDER BY paid_on').bind(from,today),
  ...(kind==='owner'?[
  env.DB.prepare(`SELECT COALESCE(SUM(total_minor),0) total,COUNT(*) count FROM studio_sales s WHERE ${range}`).bind(isoUtc(previous),isoUtc(start)),
  env.DB.prepare("SELECT id,entries FROM salary_batches WHERE status='approved'"),
  env.DB.prepare('SELECT batch_id,SUM(amount_minor) paid FROM salary_payments GROUP BY batch_id'),
  env.DB.prepare("SELECT COUNT(*) count FROM salary_batches WHERE status='submitted'"),
  ]:[
  env.DB.prepare(`SELECT s.id,s.created_at,s.total_minor,o.reference FROM studio_sales s JOIN orders o ON o.id=s.order_id WHERE ${range} ORDER BY julianday(s.created_at) DESC,s.id DESC LIMIT 6`).bind(isoUtc(start),isoUtc(end)),
  env.DB.prepare('SELECT p.id,p.paid_on,p.amount_minor,b.label FROM salary_payments p JOIN salary_batches b ON b.id=p.batch_id WHERE p.paid_on>=? AND p.paid_on<=? ORDER BY p.paid_on DESC,p.id DESC LIMIT 6').bind(from,today),
  env.DB.prepare(`SELECT payment_method id,SUM(total_minor) total_minor FROM studio_sales s WHERE ${range} GROUP BY payment_method ORDER BY payment_method`).bind(isoUtc(start),isoUtc(end)),
  ]),
 ]);
 const income=result[0].results as Daily[],expenses=result[1].results as Daily[],total=income.reduce((s,r)=>s+Number(r.total),0),count=income.reduce((s,r)=>s+Number(r.count),0),spent=expenses.reduce((s,r)=>s+Number(r.total),0);
 const buckets=new Map<string,{received_minor:number;spent_minor:number}>();for(const [field,rows] of [['received_minor',income],['spent_minor',expenses]] as const)for(const row of rows){const key=period==='year'?row.day.slice(0,7)+'-01':row.day;const b=buckets.get(key)??{received_minor:0,spent_minor:0};b[field]+=Number(row.total);buckets.set(key,b);}
 const series:Record<string,unknown>[]=[],base={period,from,to:today};let cumulative=0;
 for(let at=start;at<end;){const date=isoUtc(at).slice(0,10),b=buckets.get(date)??{received_minor:0,spent_minor:0};cumulative+=b.received_minor-b.spent_minor;series.push(kind==='owner'?{date,total_minor:b.received_minor}:{date,...b,net_minor:b.received_minor-b.spent_minor,cumulative_minor:cumulative});if(period==='year'){const d=new Date(at);d.setUTCMonth(d.getUTCMonth()+1);at=d.getTime();}else at+=day;}
 const updated_at=isoUtc(now).replace(/\.\d{3}Z$/,'+00:00');
 if(kind==='owner'){
  const paid=new Map((result[4].results as {batch_id:string;paid:number}[]).map(r=>[r.batch_id,Number(r.paid)]));
  const outstanding=(result[3].results as {id:string;entries:string}[]).reduce((sum,b)=>sum+Math.max(0,Object.values(entries(b.entries)).reduce((s,e)=>s+entryTotal(e),0)-(paid.get(b.id)??0)),0),prev=result[2].results[0] as {total:number;count:number};
  const average=count?Math.sign(total/count)*Math.round(Math.abs(total/count)):null;
  return {...base,previous_from:isoUtc(previous).slice(0,10),previous_to:isoUtc(start-day).slice(0,10),sales_minor:total,sales_count:count,previous_sales_minor:Number(prev.total),previous_sales_count:Number(prev.count),average_sale_minor:average,series,payroll_paid_minor:spent,payroll_outstanding_minor:outstanding,salary_approvals:Number((result[5].results[0] as {count:number}).count),scope:'Studio receipts and recorded tailor payroll only. Other expenses and profit are not included.',updated_at};
 }
 const recent=[...(result[2].results as {id:string;created_at:string;total_minor:number;reference:string}[]).map(r=>({id:'sale-'+r.id,date:r.created_at.slice(0,10),label:r.reference,category:'Ready-to-Wear',direction:'in',amount_minor:Number(r.total_minor),register:'sales'})),...(result[3].results as {id:string;paid_on:string;amount_minor:number;label:string}[]).map(r=>({id:'salary-'+r.id,date:r.paid_on,label:r.label,category:'Tailor salaries',direction:'out',amount_minor:Number(r.amount_minor),register:'salaries'}))].sort((a,b)=>a.date===b.date?(a.id===b.id?0:a.id>b.id?-1:1):a.date>b.date?-1:1).slice(0,6);
 return {...base,currency:'GHS',received_minor:total,spent_minor:spent,net_minor:total-spent,received_count:count,spent_count:expenses.reduce((s,r)=>s+Number(r.count),0),series,income_sources:[{id:'rtw',label:'Ready-to-Wear',total_minor:total,connected:true},...(['bespoke','alterations','other'] as const).map((id,i)=>({id,label:['Atelier & bespoke','Alterations','Other income'][i],total_minor:null,connected:false}))],expense_categories:[{id:'payroll',label:'Tailor salaries',total_minor:spent,connected:true}],payment_methods:result[4].results,recent_activity:recent,scope:'Includes confirmed Studio receipts and recorded tailor salary payments. Other income, business expenses and bank balances are not connected yet.',updated_at};
}
