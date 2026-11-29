import { env } from 'cloudflare:test';
import { expect } from 'vitest';
import contracts from '../fixtures/public-contract-shapes.json';

export type RecordValue = Record<string, unknown>;
export function record(value: unknown): RecordValue { return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}; }
export function rows(value: unknown): RecordValue[] { return Array.isArray(value) ? value.map(record) : []; }
export function jsonRequest(body: unknown): RequestInit { return { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '2001:db8:'+Array.from(crypto.getRandomValues(new Uint16Array(6)),n=>n.toString(16)).join(':') }, body: JSON.stringify(body) }; }
export function futureDate() { return new Date(Date.now()+15*86_400_000).toISOString().slice(0,10); }
export function requestData() { return { id: crypto.randomUUID(),name:'Website Visitor',email:'visitor@example.test',phone:'+233 20 000 0000',method:'virtual',purpose:'Bespoke tailoring',preferredDate:futureDate(),preferredTime:'10:00',notes:'A jacket for an event.' }; }
export function testKey() { return `base64:${btoa(crypto.randomUUID()+crypto.randomUUID())}`; }

// Test-only adapter from Laravel fixtures into the new normalized storage (no production write API).
export async function seedCatalogue(payload: RecordValue, revision=12) {
  await env.DB.batch(['catalogue_stock','catalogue_colours','catalogue_products','catalogue_collections','studio_catalogues'].map(t=>env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare('INSERT INTO studio_catalogues (id,revision,payload) VALUES (1,?,?)').bind(revision,JSON.stringify({ heroes:payload.heroes??{} })).run();
  const inventory=record(payload.inventory);const products=rows(inventory.products);const ids=new Set(products.map(p=>p.id));
  for (const [i,p] of products.entries()) {
    const { price,offerPrice,...meta }=p;
    await env.DB.prepare('INSERT INTO catalogue_products (id,name,price_minor,offer_price_minor,payload,sort_order) VALUES (?,?,?,?,?,?)')
      .bind(p.id,p.name,Math.round(Number(price)*100),offerPrice==null?null:Math.round(Number(offerPrice)*100),JSON.stringify(meta),i).run();
  }
  const colours=new Set<string>();
  for (const [i,v] of rows(inventory.variants).entries()) {
    if(!ids.has(v.productId)) continue;
    const colour=String(v.colour??'').trim(),fabric=String(v.fabric??'').trim();
    const key=JSON.stringify([v.productId,colour.toLowerCase(),fabric.toLowerCase()]);
    if(!colours.has(key)) {
      await env.DB.prepare('INSERT INTO catalogue_colours (id,product_id,colour,fabric,payload) VALUES (?,?,?,?,?)')
        .bind(key,v.productId,colour,fabric,JSON.stringify(record(inventory.visuals)[key]??{})).run();colours.add(key);
    }
    await env.DB.prepare('INSERT INTO catalogue_stock (id,product_id,colour_id,size,sku,quantity,stock_verified,reorder_at,sort_order) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(v.id,v.productId,key,String(v.size),String(v.sku??''),Math.max(0,Number(v.quantity??0)),v.stockVerified===false?0:1,Number(v.reorderAt??0),i).run();
  }
  for (const [i,c] of rows(payload.collections).entries()) await env.DB.prepare('INSERT INTO catalogue_collections (id,payload,sort_order) VALUES (?,?,?)').bind(c.id,JSON.stringify(c),i).run();
}
export async function proposedAppointment(id=crypto.randomUUID()) {
  await env.DB.prepare('INSERT INTO consultations (id,method,purpose,preferredDate,preferredTime,status,options,version,contact_name,contact_email) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id,'in-person','Bespoke tailoring',futureDate(),'11:00','awaiting-customer',JSON.stringify([{ date:futureDate(),time:'14:00' },{ date:futureDate(),time:'16:00' }]),2,'Efua Guest','efua@example.test').run();return id;
}
export function scrub(value: unknown): unknown {
  if(typeof value==='string') return '<redacted>';
  if(typeof value==='number') return 0;
  if(Array.isArray(value)) return value.map(scrub);
  if(value && typeof value==='object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,scrub(v)]));
  return value;
}
export async function assertRecorded(response: Response, route: string, method='GET') {
  const candidates=contracts.filter(c=>c.route===route && c.method===method && c.status===response.status);
  expect(candidates.length).toBeGreaterThan(0);
  const body=scrub(await response.clone().json());
  expect(candidates.map(c=>c.body)).toContainEqual(body);
}
