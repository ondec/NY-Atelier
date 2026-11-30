import { isoUtc,parseUtcTimestamp } from '../../db/dates';
export const selection='SELECT c.*,o.reference AS order_reference,COALESCE(u.name,c.contact_name) AS customer_name,COALESCE(u.email,c.contact_email) AS customer_email,COALESCE(u.phone,c.contact_phone) AS customer_phone FROM consultations c LEFT JOIN customers u ON u.id=c.customer_id LEFT JOIN orders o ON o.consultation_id=c.id';
/** Laravel returns the raw consultation row, joined live contact details and SQL-style UTC dates. */
export function present(row:Record<string,unknown>){
 const {update_nonce:_nonce,...fields}=row;
 const result:Record<string,unknown>={...fields,order_reference:fields.order_reference??null,options:row.options?JSON.parse(String(row.options)):[]};
 for(const key of ['created_at','updated_at'])if(result[key])result[key]=isoUtc(parseUtcTimestamp(String(result[key]))).replace('T',' ').replace(/\.\d{3}Z$/,'');
 return result;
}
