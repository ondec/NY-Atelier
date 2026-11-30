import type { Env } from '../../env';
import { ApiError,ValidationError } from '../../http/errors';
import { isoUtc,parseUtcTimestamp } from '../../db/dates';
import { answerAppointment } from '../public/service';
import type { AppointmentRow } from '../public/data';
const selection='SELECT c.*,o.reference AS order_reference,COALESCE(u.name,c.contact_name) AS customer_name,COALESCE(u.email,c.contact_email) AS customer_email,COALESCE(u.phone,c.contact_phone) AS customer_phone FROM consultations c LEFT JOIN customers u ON u.id=c.customer_id LEFT JOIN orders o ON o.consultation_id=c.id';
function present(row:Record<string,unknown>){const result={...row,options:row.options?JSON.parse(String(row.options)):[]};for(const key of ['created_at','updated_at'])if(result[key as keyof typeof result])Object.assign(result,{[key]:isoUtc(parseUtcTimestamp(String(row[key]))).replace('T',' ').replace(/\.\d{3}Z$/,'')});return result;}
export async function mine(env:Env,id:number){const rows=await env.DB.prepare(selection+' WHERE c.customer_id=? ORDER BY c.created_at DESC,c.id DESC').bind(id).all<Record<string,unknown>>();return rows.results.map(present);}
async function one(env:Env,id:string){const row=await env.DB.prepare(selection+' WHERE c.id=?').bind(id).first<Record<string,unknown>>();if(!row)throw new ApiError(404,'Not Found');return present(row);}
type Booking={id:string;method:string;purpose:string;preferredDate:string;preferredTime:string;notes:string|null};
export async function book(env:Env,id:number,data:Booking){
 const existing=await env.DB.prepare('SELECT customer_id FROM consultations WHERE id=?').bind(data.id).first<{customer_id:number}>();
 if(!existing&&`${data.preferredDate} ${data.preferredTime}`<=isoUtc().slice(0,16).replace('T',' '))throw new ValidationError({time:['Choose a future time in Accra.']});
 const now=isoUtc();const inserted=existing?null:await env.DB.prepare("INSERT INTO consultations (id,customer_id,source,method,purpose,preferredDate,preferredTime,notes,status,created_at,updated_at) VALUES (?,?,'app',?,?,?,?,?,'awaiting-confirmation',?,?) ON CONFLICT(id) DO NOTHING RETURNING id").bind(data.id,id,data.method,data.purpose,data.preferredDate,data.preferredTime,data.notes,now,now).first();
 const owner=existing??await env.DB.prepare('SELECT customer_id FROM consultations WHERE id=?').bind(data.id).first<{customer_id:number}>();
 if(owner?.customer_id!==id)throw new ApiError(409,'This request could not be saved. Try again.');return {status:inserted?201 as const:200 as const,body:await one(env,data.id)};
}
export async function reply(env:Env,customerId:number,id:string,data:{action:'accept'|'decline';version:number;option?:number}){
 const row=await env.DB.prepare('SELECT * FROM consultations WHERE id=? AND customer_id=?').bind(id,customerId).first<AppointmentRow>();if(!row)throw new ApiError(404,'Not Found');
 await answerAppointment(env,row,data);return one(env,id);
}
