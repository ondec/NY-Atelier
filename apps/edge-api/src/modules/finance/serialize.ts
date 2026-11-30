import { isoUtc,parseUtcTimestamp } from '../../db/dates';
export type Entry=Record<string,unknown>&{id:string;name:string;lines:Record<string,unknown>[]|Record<string,Record<string,unknown>>;adjustment_minor:number};
export const entries=(value:string)=>JSON.parse(value) as Entry[]|Record<string,Entry>;
export const entryTotal=(entry:Entry)=>Object.values(entry.lines).reduce((sum,line)=>sum+Number(line.amount_minor),0)+Number(entry.adjustment_minor??0);
export function dates(row:Record<string,unknown>){const {update_nonce:_nonce,...result}=row;for(const key of ['created_at','updated_at','approved_at'])if(typeof result[key]==='string')result[key]=isoUtc(parseUtcTimestamp(result[key])).replace('T',' ').replace(/\.\d{3}Z$/,'');return result;}
export function serialize(batch:Record<string,unknown>,payments:Record<string,unknown>[]){const parsed=entries(String(batch.entries)),total=Object.values(parsed).reduce((sum,entry)=>sum+entryTotal(entry),0),paid=payments.reduce((sum,p)=>sum+Number(p.amount_minor),0);return {...dates(batch),entries:parsed,total_minor:total,paid_minor:paid,payment_status:paid===0?'Unpaid':paid===total?'Paid':'Part-paid',payments:payments.map(dates)};}
