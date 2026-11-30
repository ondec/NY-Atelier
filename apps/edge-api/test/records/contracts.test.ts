import { env } from 'cloudflare:test';
import { expect,it } from 'vitest';
import shapes from '../fixtures/customer-records-contract-shapes.json';
import { scrub } from '../public/helpers';
import { call,config,customer,fitting,staffToken } from './helpers';

async function recorded(response:Response,route:string,method:string){
 const candidates=shapes.filter(s=>s.route==='/api/demo/staff/customers'+route&&s.method===method&&s.status===response.status);
 expect(candidates.length).toBeGreaterThan(0);expect(candidates.map(c=>c.body)).toContainEqual(scrub(await response.clone().json()));
}
it('matches recorded directory, record, save, duplicate, fitting and missing-file shapes',async()=>{
 const c=config(),{token}=await staffToken(c,'owner');
 await recorded(await call('',{config:c,token,query:{q:'nobody'}}),'','GET');
 const created=await call('',{config:c,token,json:{name:'Shape client',email:'shape@example.test'}});await recorded(created,'','POST');
 const id=(await created.clone().json() as {id:number}).id;
 await recorded(await call('',{config:c,token}),'','GET');
 await recorded(await call(`/${id}`,{config:c,token,method:'PATCH',json:{name:'Shape client B',email:'shape@example.test'}}),'/{customer}','PATCH');
 const old=await call(`/${id}/measurements`,{config:c,token,json:fitting({measured_on:'2026-01-05',values:{waist:82,height:172}})});await recorded(old,'/{customer}/measurements','POST');
 await call(`/${id}/measurements`,{config:c,token,json:fitting({measured_on:'2026-02-07',values:{waist:85.5}})});
 await env.DB.prepare('INSERT INTO orders (customer_id,reference,category,status,measurement_id) VALUES (?,?,?,?,?)').bind(id,'CUS-1','Custom','Order created',(await old.json() as {id:number}).id).run();
 await recorded(await call(`/${id}`,{config:c,token}),'/{customer}','GET');
 await recorded(await call('',{config:c,token,json:{name:'Copy',email:'shape@example.test'}}),'','POST');
 await customer({name:'Phone client',email:null,phone:'024 123 4567',phone_e164:'+233241234567'});
 await recorded(await call('',{config:c,token,json:{name:'Copy',phone:'+233 24 123 4567'}}),'','POST');
 await recorded(await call(`/${id}/measurements/1/attachments/${crypto.randomUUID()}`,{config:c,token}),'/{customer}/measurements/{measurement}/attachments/{attachment}','GET');
});
