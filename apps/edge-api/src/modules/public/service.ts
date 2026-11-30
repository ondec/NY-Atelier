import type { Env } from '../../env';
import { ApiError,ValidationError } from '../../http/errors';
import { isoUtc } from '../../db/dates';
import { parseRecord,phpTruthy,type AppointmentRow,type CatalogueSource,type ProductRow,type VariantRow,type JsonRecord } from './data';
import { replyToken,queueAppointmentNotice } from './notice';

export async function catalogueSource(db: D1Database): Promise<CatalogueSource | null> {
  // All reads share one D1 batch snapshot, including its revision (no interactive transaction).
  const results=await db.batch([
    db.prepare('SELECT revision,payload FROM studio_catalogues WHERE id=1'),
    db.prepare('SELECT id,name,price_minor,offer_price_minor,payload FROM catalogue_products ORDER BY sort_order,rowid'),
    db.prepare('SELECT s.product_id,c.colour,c.fabric,s.size,s.quantity,s.stock_verified,c.payload AS visual FROM catalogue_stock s JOIN catalogue_colours c ON c.id=s.colour_id ORDER BY s.sort_order,s.rowid'),
    db.prepare('SELECT payload FROM catalogue_collections ORDER BY sort_order,rowid'),
  ]);
  const row=results[0].results[0] as {revision:number;payload:string}|undefined;if(!row)return null;
  return {revision:Number(row.revision),metadata:parseRecord(row.payload),products:results[1].results as ProductRow[],variants:results[2].results as VariantRow[],collections:(results[3].results as {payload:string}[]).map(c=>parseRecord(c.payload))};
}
export async function sizeChartSource(db: D1Database) {
  const result=await db.batch([db.prepare('SELECT payload FROM size_chart_publications WHERE id=1'),db.prepare('SELECT payload FROM catalogue_collections ORDER BY sort_order,rowid')]);
  return {payload:(result[0].results[0] as {payload:string}|undefined)?.payload??null,collections:(result[1].results as {payload:string}[]).map(c=>parseRecord(c.payload))};
}
export type BookingData={id:string;name:string;email:string;phone:string;method:string;purpose:string;preferredDate:string;preferredTime:string;notes:string|null};
function requireFuture(date:string,time:string,field:string) {
  if(`${date} ${time}`<=isoUtc().slice(0,16).replace('T',' ')) throw new ValidationError({[field]:['Choose a future time in Accra.']});
}
export async function storeBooking(env: Env,data:BookingData):Promise<201|200> {
  requireFuture(data.preferredDate,data.preferredTime,'preferredDate');
  const fields={source:'website',contact_name:data.name.trim(),contact_email:data.email.trim(),contact_phone:data.phone.trim(),method:data.method,purpose:data.purpose.trim(),preferredDate:data.preferredDate,preferredTime:data.preferredTime,notes:phpTruthy(data.notes?.trim())?data.notes!.trim():null};
  const keys=Object.keys(fields),now=isoUtc();
  const inserted=await env.DB.prepare(`INSERT INTO consultations (id,${keys.map(k=>'"'+k+'"').join(',')},status,version,created_at,updated_at) VALUES (?,${keys.map(()=>'?').join(',')},'awaiting-confirmation',1,?,?) ON CONFLICT(id) DO NOTHING RETURNING id`)
    .bind(data.id,...Object.values(fields),now,now).first();
  if(inserted)return 201;
  const row=await env.DB.prepare('SELECT * FROM consultations WHERE id=?').bind(data.id).first<JsonRecord>();
  if(!row || Object.entries(fields).some(([key,value])=>row[key]!==value))throw new ApiError(409,'This request could not be submitted. Refresh and try again.');
  return 200;
}
export async function appointmentWithToken(env:Env,id:string,value:unknown):Promise<AppointmentRow> {
  const row=await env.DB.prepare('SELECT * FROM consultations WHERE id=?').bind(id).first<AppointmentRow>();
  const invalid=()=>new ApiError(404,'This link is not valid. Please contact the atelier.');
  if(!row || typeof value!=='string' || !/^[a-f0-9]{64}$/.test(value))throw invalid();
  if(!env.APP_KEY)throw new ApiError(503,'Service Unavailable');
  const expected=await replyToken(id,env.APP_KEY);let mismatch=0;
  for(let i=0;i<64;i++)mismatch|=expected.charCodeAt(i)^value.charCodeAt(i);
  if(mismatch!==0)throw invalid();return row;
}
export async function answerAppointment(env:Env,row:AppointmentRow,data:{action:'accept'|'decline';version:number;option?:number}):Promise<AppointmentRow> {
  const conflict=()=>new ApiError(409,'The request changed. Refresh and try again.');
  if(row.version!==data.version || row.status!=='awaiting-customer')throw conflict();
  let changes:{status:string;confirmedDate:string|null;confirmedTime:string|null;options:string|null};
  if(data.action==='decline')changes={status:'awaiting-confirmation',confirmedDate:row.confirmedDate,confirmedTime:row.confirmedTime,options:null};
  else {
    const options=row.options?JSON.parse(row.options):[];const option=options[data.option??-1] as {date:string;time:string}|undefined;
    if(!option)throw new ApiError(422,'Choose one of the proposed times.');
    requireFuture(option.date,option.time,'time');
    changes={status:'confirmed',confirmedDate:option.date,confirmedTime:option.time,options:row.options};
  }
  const nonce=crypto.randomUUID();
  const result=await env.DB.batch([
    env.DB.prepare("UPDATE consultations SET status=?,confirmedDate=?,confirmedTime=?,options=?,version=version+1,updated_at=?,update_nonce=? WHERE id=? AND version=? AND status='awaiting-customer'")
      .bind(changes.status,changes.confirmedDate,changes.confirmedTime,changes.options,isoUtc(),nonce,row.id,data.version),
    env.DB.prepare('SELECT * FROM consultations WHERE id=? AND update_nonce=?').bind(row.id,nonce),
  ]);
  const updated=result[1].results[0] as AppointmentRow|undefined;
  if(!updated)throw conflict();
  if(data.action==='accept')await queueAppointmentNotice(env,row.id,'confirmed',updated.version);
  return updated;
}
