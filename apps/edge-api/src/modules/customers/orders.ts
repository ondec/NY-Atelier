import type { Env } from '../../env';
import { orderWorkflows as config,offerings } from '../../../../../packages/shared/order-workflows';
import { apiDate } from './service';
type Row=Record<string,unknown>;
type Step={key:string;label:string;action?:string|null;help:string;auto?:boolean;terminal?:boolean;note_required?:boolean;phase:string;in_production:boolean;notify?:boolean;is_current?:boolean;recorded_at?:string|null;state?:string;note?:string|null};
const str=(value:unknown)=>value==null?null:String(value);
const date=(value:unknown)=>apiDate(str(value));
const dateOnly=(value:unknown)=>value==null?null:String(value).slice(0,10);
function workflow(order:Row,events:Row[]){
 const category=String(order.category),method=String(order.fulfilment_method);
 const prep:readonly string[]=config.preparation[category as keyof typeof config.preparation]??['received'];
 const production:readonly string[]=config.production[category as keyof typeof config.production]??[];
 const handover:readonly string[]=config.handover[method as keyof typeof config.handover]??[];
 const steps:Step[]=[...prep,...handover].map(key=>({key,...config.stages[key as keyof typeof config.stages],phase:prep.includes(key)?'Preparation':'Handover',in_production:production.includes(key),notify:(config.customer_notify as readonly string[]).includes(key),help:config.customer_help[key as keyof typeof config.customer_help]??config.stages[key as keyof typeof config.stages].help}));
 const known=Object.entries(config.stages).find(([,v])=>v.label===order.status)?.[0];
 const legacy:Record<string,string>={'Order received':'received',Collected:'collected',Delivered:'delivered',Cancelled:'cancelled',Canceled:'cancelled',Preparing:'received'};
 const productionStatuses=['Your outfit is being made','Adjustments in progress','Final checks','Final checks complete'];
 const current=String(order.workflow_stage||legacy[String(order.status)]||(productionStatuses.includes(String(order.status))?(category==='Ready-to-Wear'?'received':'in_production'):known||(order.completed_at?(method==='Delivery'?'delivered':'collected'):'received')));
 const index=steps.findIndex(s=>s.key===current),closed=order.completed_at!==null||current==='cancelled';
 const described=steps.map((step,position)=>{const event=events.find(e=>(e.stage_key===step.key&&['advance','skip','created'].includes(String(e.action_type)))||(e.stage_key===null&&e.title===step.label));const reached=index<0||position<=index;
 const moved=step.key==='out_for_delivery'&&!reached&&order.delivery_due_by&&events.some(e=>e.title==='Delivery moved');
 const movedDate=order.delivery_due_by?new Date(dateOnly(order.delivery_due_by)+'T00:00:00Z'):null;
 const note=moved&&movedDate?'Moved to '+new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(movedDate)+' '+movedDate.getUTCDate()+' '+new Intl.DateTimeFormat('en-GB',{month:'short',timeZone:'UTC'}).format(movedDate):null;
 return {...step,is_current:step.key===current,recorded_at:reached&&event?date(event.occurred_at):null,state:event&&reached?(event.action_type==='skip'?'skipped':'recorded'):reached?'unrecorded':'upcoming',note};});
 const grouped:Step[]=[];let groupIndex=-1;
 for(const step of described){if(!(config.production_customer_group as readonly string[]).includes(step.key)){grouped.push(step);continue;}
 if(groupIndex<0){groupIndex=grouped.length;grouped.push({key:'production',...config.production_customer_step,action:null,phase:'Preparation',in_production:true,is_current:false,recorded_at:step.recorded_at,state:step.state});}
 grouped[groupIndex].is_current=grouped[groupIndex].is_current||step.is_current;grouped[groupIndex].recorded_at??=step.recorded_at;
 }
 const position=grouped.findIndex(s=>s.is_current);
 return {version:order.workflow_version,current:(config.production_customer_group as readonly string[]).includes(current)?'production':current,closed,legacy:order.workflow_stage===null,steps:grouped,next:closed||position<0?null:grouped[position+1]??null,can_manage:false,can_advance:false,advance_blocked:null,can_cancel:false,can_edit_handover:false,can_change_method:false,can_mark_items:false};
}
function serialize(env:Env,o:Row,items:Row[],events:Row[]){
 const location=String(o.store??(o.category==='Ready-to-Wear'?'rtw_store':'atelier'));const store=config.stores[location as keyof typeof config.stores];
 const stage=o.workflow_stage,done=o.completed_at!==null;
 const reception=done?null:stage==='packaged'?'ready':(o.category==='Ready-to-Wear'?stage==='received':o.handed_to_front_desk_at!==null&&stage==='production_done')?'to_package':null;
 const delivery=o.fulfilment_method==='Delivery'&&['packaged','out_for_delivery','delivered'].includes(String(stage));
 const key=stage==='delivered'?'delivered':stage==='out_for_delivery'?'out':o.assigned_courier_id?'collecting':'waiting';
 const label={delivered:'Delivered',out:'Out for delivery',collecting:'Courier on the way to collect',waiting:'Waiting for courier'}[key];
 const fields=['reference','category','original_category','source','status','consultation_id','expected_completion_date','date_change_explanation','fulfilment_method','fulfilment_status','handover_instructions','courier_name','tracking_reference','payment_status','client_action'];
 return {reception,store:{key:location,...store,email:(location==='atelier'?env.NY_ATELIER_FRONT_DESK_EMAIL:env.NY_RTW_FRONT_DESK_EMAIL)??null},delivery_status:delivery?{key,label,courier:o.assigned_courier_id?o.assigned_courier_name??o.courier_name:null,at:date(o.completed_at)}:null,
 delivery_promise:o.fulfilment_method==='Delivery'&&o.delivery_due_by?{zone_id:o.delivery_zone_id,area:o.zone_name??null,from:dateOnly(o.delivery_due_from),by:dateOnly(o.delivery_due_by)}:null,
 ...Object.fromEntries(fields.map(f=>[f,o[f]])),expected_completion_date:dateOnly(o.expected_completion_date),customer_name:o.customer_name,service_offering:offerings[String(o.service_offering) as keyof typeof offerings]??null,
 completed_at:date(o.completed_at),is_complete:done,item_count:items.length,completed_item_count:items.filter(i=>i.completed_at!==null).length,
 items:items.map(i=>({id:i.id,garment_name:i.garment_name,wearer_name:i.wearer_name,status:i.status,is_ready:i.completed_at!==null,expected_completion_date:dateOnly(i.expected_completion_date)})),workflow:workflow(o,events),
 timeline:events.filter(e=>e.client_visible===1).map(e=>({id:e.id,title:e.title,explanation:e.explanation,occurred_at:date(e.occurred_at),stage_key:e.stage_key,action_type:e.action_type,notified_at:date(e.notified_at)}))};
}
export async function orders(env:Env,id:number){
 const ids='SELECT id FROM orders WHERE customer_id=? ORDER BY completed_at IS NOT NULL,created_at DESC,id DESC LIMIT 50';
 const out=await env.DB.batch([
 env.DB.prepare('SELECT o.*,c.name AS customer_name,u.name AS assigned_courier_name,z.name AS zone_name FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=o.assigned_courier_id LEFT JOIN delivery_zones z ON z.id=o.delivery_zone_id WHERE o.id IN ('+ids+') ORDER BY o.completed_at IS NOT NULL,o.created_at DESC,o.id DESC').bind(id),
 env.DB.prepare('SELECT * FROM order_items WHERE order_id IN ('+ids+') ORDER BY sort_order,id').bind(id),env.DB.prepare('SELECT * FROM order_events WHERE order_id IN ('+ids+') ORDER BY occurred_at DESC,id DESC').bind(id)]);
 return {orders:(out[0].results as Row[]).map(o=>serialize(env,o,(out[1].results as Row[]).filter(i=>i.order_id===o.id),(out[2].results as Row[]).filter(e=>e.order_id===o.id)))};
}
