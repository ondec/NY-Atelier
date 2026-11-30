import { env } from 'cloudflare:test';
import { describe,expect,it,vi } from 'vitest';
import app from '../../src/index';
import { assertRecorded,jsonRequest,proposedAppointment,requestData,testKey } from './helpers';
import { replyToken } from '../../src/modules/public/notice';
import { signInStaff,signInCustomer } from '../helpers';

describe('PublicConsultationTest',()=>{
  it('website request is visible in office without claiming an existing customer account',async()=>{
    await env.DB.prepare('INSERT INTO customers (name,email) VALUES (?,?)').bind('Account Owner','visitor@example.test').run();
    const data=requestData();const response=await app.request('/api/consultations',jsonRequest(data),env);
    expect(response.status).toBe(201);expect(await response.clone().json()).toEqual({id:data.id,status:'received'});await assertRecorded(response,'/api/consultations','POST');
    const row=await env.DB.prepare('SELECT * FROM consultations WHERE id=?').bind(data.id).first();
    expect(row).toMatchObject({source:'website',customer_id:null,contact_name:data.name,contact_email:data.email,contact_phone:data.phone,status:'awaiting-confirmation'});
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM customers').first<{count:number}>())!.count).toBe(1);
  });
  it('retry is idempotent and cannot overwrite an existing booking',async()=>{
    const data=requestData();expect((await app.request('/api/consultations',jsonRequest(data),env)).status).toBe(201);
    const retry=await app.request('/api/consultations',jsonRequest(data),env);expect(retry.status).toBe(200);await assertRecorded(retry,'/api/consultations','POST');
    const conflict=await app.request('/api/consultations',jsonRequest({...data,name:'Changed Visitor'}),env);expect(conflict.status).toBe(409);await assertRecorded(conflict,'/api/consultations','POST');
  });
  it('canonicalizes a zero note to null and allows an omitted-note retry like Laravel',async()=>{
    const data={...requestData(),notes:'0'};
    expect((await app.request('/api/consultations',jsonRequest(data),env)).status).toBe(201);
    const row=await env.DB.prepare('SELECT notes FROM consultations WHERE id=?').bind(data.id).first<{notes:string|null}>();expect(row!.notes).toBeNull();
    const {notes:_notes,...withoutNote}=data;expect((await app.request('/api/consultations',jsonRequest(withoutNote),env)).status).toBe(200);
  });
  it('invalid or past requests do not enter the office queue',async()=>{
    const data=requestData();const invalid=await app.request('/api/consultations',jsonRequest({...data,email:'not-an-email'}),env);expect(invalid.status).toBe(422);await assertRecorded(invalid,'/api/consultations','POST');
    const past=await app.request('/api/consultations',jsonRequest({...data,preferredDate:'2000-01-01'}),env);expect(past.status).toBe(422);expect((await past.json() as {errors:{preferredDate:string[]}}).errors.preferredDate).toEqual(['Choose a future time in Accra.']);
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM consultations').first<{count:number}>())!.count).toBe(0);
  });
  it('website request cannot use the demo customer reply endpoint',async()=>{
    const c={...env,NY_DEMO_API_ENABLED:'true'},staff=await signInStaff(),data=requestData();
    expect((await app.request('/api/consultations',jsonRequest(data),c)).status).toBe(201);
    const init=jsonRequest({action:'propose',version:1,options:[{date:data.preferredDate,time:'12:00'},{date:data.preferredDate,time:'14:00'}]});init.method='PATCH';init.headers={...init.headers,...staff.headers};
    expect((await app.request(`/api/demo/consultations/${data.id}/staff`,init,c)).status).toBe(200);
    const answer=jsonRequest({action:'decline',version:2});answer.method='PATCH';
    expect((await app.request(`/api/demo/consultations/${data.id}/customer`,answer,c)).status).toBe(404);
    const linked=await proposedAppointment(),customer=await signInCustomer();await env.DB.prepare('UPDATE consultations SET customer_id=? WHERE id=?').bind(customer.id,linked).run();
    expect((await app.request(`/api/demo/consultations/${linked}/customer`,answer,c)).status).toBe(200);
    expect((await env.DB.prepare('SELECT status,version FROM consultations WHERE id=?').bind(data.id).first())).toMatchObject({status:'awaiting-customer',version:2});
  });
  it('public route limits run before booking writes and token handling',async()=>{
    const denied={...env,RATE_LIMIT_5:{limit:vi.fn().mockResolvedValue({success:false})}};
    const response=await app.request('/api/consultations',jsonRequest(requestData()),denied);expect(response.status).toBe(429);expect(response.headers.get('Retry-After')).toBe('60');
    const id=await proposedAppointment();const APP_KEY=testKey();
    for(let i=0;i<11;i++) {
      const options=jsonRequest({token:'0'.repeat(64),action:'decline',version:2});options.headers={...options.headers,'CF-Connecting-IP':'192.0.2.60'};
      expect((await app.request(`/api/consultations/${id}/reply`,options,{...env,APP_KEY})).status).toBe(i<10?404:429);
    }
  });
  it('two identical concurrent submissions create exactly one booking',async()=>{
    const data=requestData();const results=await Promise.all([app.request('/api/consultations',jsonRequest(data),env),app.request('/api/consultations',jsonRequest(data),env)]);expect(results.map(r=>r.status).sort()).toEqual([200,201]);
  });
  it('reply tokens are private, UUID constrained, and cannot be used on another appointment',async()=>{
    const APP_KEY=testKey();const id=await proposedAppointment();const token=await replyToken(id,APP_KEY);const config={...env,APP_KEY};
    expect((await app.request('/api/consultations/not-a-uuid/view',jsonRequest({token}),config)).status).toBe(404);
    const other=await proposedAppointment();expect((await app.request(`/api/consultations/${other}/view`,jsonRequest({token}),config)).status).toBe(404);
    const good=await app.request(`/api/consultations/${id}/view`,jsonRequest({token}),config);expect(good.status).toBe(200);await assertRecorded(good,'/api/consultations/{id}/view','POST');expect(await good.json()).not.toHaveProperty('contact_email');
  });
  it('refuses a past proposed time without changing the appointment',async()=>{
    const id=await proposedAppointment();await env.DB.prepare('UPDATE consultations SET options=? WHERE id=?').bind(JSON.stringify([{date:'2000-01-01',time:'10:00'}]),id).run();
    const APP_KEY=testKey();const response=await app.request(`/api/consultations/${id}/reply`,jsonRequest({token:await replyToken(id,APP_KEY),action:'accept',option:0,version:2}),{...env,APP_KEY});
    expect(response.status).toBe(422);expect(await response.json()).toEqual({message:'Choose a future time in Accra.',errors:{time:['Choose a future time in Accra.']}});
    expect((await env.DB.prepare('SELECT version FROM consultations WHERE id=?').bind(id).first<{version:number}>())!.version).toBe(2);
  });
  it('concurrent answers admit one version and do not enqueue duplicate confirmations',async()=>{
    const APP_KEY=testKey();const id=await proposedAppointment();const token=await replyToken(id,APP_KEY);
    const send=vi.fn().mockResolvedValue(undefined);const config={...env,APP_KEY,NOTIFY:{send,sendBatch:vi.fn(),metrics:vi.fn()}};const input={token,action:'accept',option:1,version:2};
    const responses=await Promise.all([app.request(`/api/consultations/${id}/reply`,jsonRequest(input),config),app.request(`/api/consultations/${id}/reply`,jsonRequest(input),config)]);expect(responses.map(r=>r.status).sort()).toEqual([200,409]);expect(send).toHaveBeenCalledOnce();
  });
});
