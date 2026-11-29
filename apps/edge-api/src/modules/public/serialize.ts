import { sha256 } from '../../http/auth';
import { isoUtc } from '../../db/dates';
import { groupKey,isRecord,list,parseRecord,phpTruthy,record,type AppointmentRow,type CatalogueSource,type JsonRecord } from './data';

type Photo = { src: string; alt: string };
function photos(gallery: unknown, photo: unknown, portal: string): Photo[] {
  const urls = [...new Set([...list(gallery),photo].filter((url):url is string=>typeof url==='string' && ((url.startsWith('/') && !url.startsWith('//')) || url.startsWith('https://'))))];
  return urls.map(url=>({src:url.startsWith('/')?portal+url:url,alt:''}));
}
function videoUrl(value: unknown, portal: string): string | null {
  if(typeof value!=='string' || new TextEncoder().encode(value).length>2000) return null;
  let url=value;
  if(/^\/[A-Za-z0-9/_.-]+$/.test(url) && !url.includes('..')) url=portal+url;
  else if(!url.startsWith('https://')) return null;
  // Match PHP parse_url's path check, preserving the original URL and its query.
  try { new URL(url); } catch { return null; }
  const path=url.match(/^https?:\/\/[^/?#]+(\/[^?#]*)?(?:[?#]|$)/)?.[1]??'';
  return /\.(mp4|webm)$/i.test(path)?url:null;
}
function featuredOn(collection: JsonRecord) {
  const flags=collection.featuredOn;
  if(!isRecord(flags) && !Array.isArray(flags)) return {website:false,rtw:collection.featured===true,app:collection.featured===true};
  const value=record(flags);return {website:value.website===true,rtw:value.rtw===true,app:value.app===true};
}
function story(collection: JsonRecord, portal: string) {
  const chapters=Array.isArray(collection.story)?collection.story:isRecord(collection.story)?[collection.story]:[];
  return chapters.slice(0,3).filter(isRecord).flatMap(chapter=>{
    const text=typeof chapter.text==='string'?chapter.text.trim():'';
    const images=photos(chapter.photos,null,portal).slice(0,6);
    if(text==='' && images.length===0) return [];
    const title=typeof chapter.title==='string'?chapter.title.trim():'';
    return [{title:title||null,text,photos:images}];
  });
}
function heroes(value: unknown, portal: string): JsonRecord | [] {
  const output:JsonRecord={};const source=record(value);
  for(const site of ['website','rtw','services']) {
    const hero=record(source[site]);if(hero.use!=='custom') continue;
    const style=hero.style==='video'?'video':'photos';
    const media=list(hero.media).slice(0,8).flatMap(url=>{
      if(typeof url==='string' && /^site:\/[A-Za-z0-9/_.-]+\.(jpe?g|png|webp|avif|mp4|webm)$/i.test(url) && !url.includes('..')) return [url];
      const item=style==='video'?videoUrl(url,portal):photos([url],null,portal)[0]?.src;return item?[item]:[];
    });
    if(media.length===0) continue;
    const text=(key:string)=>typeof hero[key]==='string' && (hero[key] as string).trim()!==''?(hero[key] as string).trim():null;
    const label=text('buttonLabel'),to=text('buttonTo');
    output[site]={style,media,eyebrow:text('eyebrow'),title:text('title'),text:text('text'),button:phpTruthy(label)&&phpTruthy(to)&&/^(services|rtw|appointment|featured|collection:[A-Za-z0-9_-]+)$/.test(to!)?{label,to}:null};
  }
  return Object.keys(output).length?output:[];
}
export async function serializeCatalogue(source: CatalogueSource, portalUrl: string, today=isoUtc().slice(0,10)) {
  const portal=portalUrl.replace(/\/+$/,'');
  type Colour={id:string;name:string;fabric:string|null;swatch:string|null;group:unknown;photos:Photo[];sizes:{label:string;availability:string}[]};
  const products=new Map<string,{id:string;name:string;description:unknown;type:unknown;section:unknown;priceMinor:number;offerPriceMinor:number|null;isNew:boolean;sizing:unknown[];photos:Photo[];colours:Colour[]}>();
  for(const row of source.products) {
    const product=parseRecord(row.payload);const until=product.newUntil;
    products.set(row.id,{id:row.id,name:row.name,description:product.description??null,type:product.type??'Other',section:typeof product.section==='string' && ['men','women','accessories'].includes(product.section)?product.section:null,
      priceMinor:row.price_minor,offerPriceMinor:row.offer_price_minor!==null && row.offer_price_minor>0 && row.offer_price_minor<row.price_minor?row.offer_price_minor:null,
      isNew:product.isNew===true && (typeof until!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || until>=today),
      sizing:list(product.sizing).filter(v=>v==='shirt'||v==='trousers'),photos:photos(product.gallery,product.photo,portal),colours:[]});
  }
  const groups=new Map<string,{productId:string;colour:Colour;sizes:Map<string,number>}>();
  for(const variant of source.variants) {
    if(!products.has(variant.product_id)) continue;
    const colour=variant.colour.trim(),fabric=variant.fabric.trim(),key=groupKey(variant.product_id,colour,fabric);
    let group=groups.get(key);
    if(!group) {
      const visual=parseRecord(variant.visual);
      group={productId:variant.product_id,colour:{id:(await sha256(key)).slice(0,16),name:[colour,fabric].filter(phpTruthy).join(' · ')||'Edition',fabric:phpTruthy(fabric)?fabric:null,
        swatch:typeof visual.swatch==='string' && /^#[0-9a-fA-F]{6}$/.test(visual.swatch)?visual.swatch:null,
        group:typeof visual.group==='string' && ['black','blue','light','brown'].includes(visual.group)?visual.group:null,photos:photos(visual.gallery,visual.photo,portal),sizes:[]},sizes:new Map()};
      groups.set(key,group);
    }
    const size=String(variant.size),available=variant.stock_verified?Math.max(0,Math.trunc(variant.quantity)):0;
    group.sizes.set(size,(group.sizes.get(size)??0)+available);
  }
  for(const group of groups.values()) {
    group.colour.sizes=[...group.sizes].map(([label,quantity])=>({label,availability:quantity===0?'sold_out':quantity<=2?'low':'in_stock'}));
    products.get(group.productId)!.colours.push(group.colour);
  }
  const collections=source.collections.filter(c=>c.id!=null && c.title!=null).map(collection=>{
    const images=photos(collection.photos,null,portal);
    return {id:collection.id,title:collection.title,copy:collection.description??null,cover:images[0]??null,photos:images,featuredOn:featuredOn(collection),heroVideo:collection.heroMode==='video'?videoUrl(collection.heroVideo,portal):null,
      story:story(collection,portal),order:Number.isSafeInteger(collection.order)?Number(collection.order):Infinity,productIds:list(collection.productIds).filter(id=>typeof id==='string' && products.has(id))};
  }).sort((a,b)=>a.order-b.order);
  const taken=new Set<string>();
  const ordered=collections.map(entry=>{
    for(const site of ['website','rtw','app'] as const) {entry.featuredOn[site]=entry.featuredOn[site] && !taken.has(site);if(entry.featuredOn[site])taken.add(site);}
    const {order:_order,...result}=entry;return result;
  });
  return {revision:source.revision,currency:'GHS',products:[...products.values()],collections:ordered,heroes:heroes(source.metadata.heroes,portal),promotions:[]};
}
export function serializeAppointment(row: AppointmentRow) {
  return {id:row.id,version:Number(row.version),status:row.status,purpose:row.purpose,method:row.method,
    preferredDate:row.preferredDate,preferredTime:row.preferredTime,confirmedDate:row.confirmedDate,confirmedTime:row.confirmedTime,
    options:row.status==='awaiting-customer'?Object.values(row.options?JSON.parse(row.options):[]):[]};
}
export function serializeSizeCharts(payload: string | null, collections: JsonRecord[]) {
  const parsed:unknown=payload===null?null:JSON.parse(payload);
  const publication=isRecord(parsed)?parsed:{version:'1.0',revision:0,charts:[],products:{},collections:{}};
  const products=new Map(collections.map(c=>[String(c.id??''),list(c.productIds).map(id=>String(id).replace(/^shop-/,''))]));
  for(const [key,assignment] of Object.entries(record(publication.collections))) {
    const id=key.replace(/:(men|women)$/,'');if(products.has(id) && isRecord(assignment)) assignment.productIds=products.get(id);
  }
  return publication;
}
