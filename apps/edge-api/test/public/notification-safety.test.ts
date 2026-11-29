import { env } from 'cloudflare:test';
import { afterEach,describe,expect,it,vi } from 'vitest';
import app from '../../src/index';
import { appointmentMail,queueAppointmentNotice } from '../../src/modules/public/notice';
import { consumeNotifications } from '../../src/notify/consumer';
import { alertNotificationFailures } from '../../src/notify/failures';
import { proposedAppointment,seedCatalogue,testKey } from './helpers';
import fixtures from '../fixtures/public-catalogue.json';

afterEach(()=>vi.restoreAllMocks());
function job(id:string){return {type:'appointment.email' as const,id:`appointment-${id}-2-options`,consultationId:id,version:2,kind:'options' as const};}
function batch(body:ReturnType<typeof job>,queue='ny-notify-local'){
  const message={id:crypto.randomUUID(),timestamp:new Date(),attempts:6,body,ack:vi.fn(),retry:vi.fn()};
  return {queue,metadata:{metrics:{backlogCount:0,backlogBytes:0}},messages:[message],ackAll:vi.fn(),retryAll:vi.fn()};
}
describe('notification privacy and delivery safety',()=>{
  it('queues references only and renders private content in the consumer',async()=>{
    const id=await proposedAppointment(),send=vi.fn();const config={...env,APP_KEY:testKey(),NOTIFY:{send,sendBatch:vi.fn(),metrics:vi.fn()}};
    await queueAppointmentNotice(config,id,'options');expect(send.mock.calls[0][0]).toEqual(job(id));
    const mail=(await appointmentMail(config,job(id)))!;
    expect(mail.to).toBe('efua@example.test');expect(mail.text).toContain('token=');
    expect(JSON.stringify(send.mock.calls)).not.toContain('efua');expect(JSON.stringify(send.mock.calls)).not.toContain('token=');
  });
  it('acknowledges stale versions without delivering an obsolete appointment',async()=>{
    const id=await proposedAppointment();await env.DB.prepare('UPDATE consultations SET version=3 WHERE id=?').bind(id).run();
    const message=batch(job(id));const fetcher=vi.spyOn(globalThis,'fetch');
    await consumeNotifications(message,{...env,APP_KEY:testKey()});expect(message.messages[0].ack).toHaveBeenCalledOnce();expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['staging','production'] as const)('rejects missing and localhost public URLs in %s',async APP_ENV=>{
    await seedCatalogue(fixtures.photos.input);
    for(const NY_STAFF_PORTAL_URL of [undefined,'http://127.0.0.1:3000','https://localhost','https://localhost.','https://[::1]','https://[::ffff:127.0.0.1]']){
      const response=await app.request('/api/shop/catalogue',{headers:{'CF-Connecting-IP':'192.0.2.77'}}, {...env,APP_ENV,NY_STAFF_PORTAL_URL});
      expect(response.status).toBe(503);expect(await response.json()).toEqual({message:'Service Unavailable'});
    }
    const id=await proposedAppointment();
    for(const NY_CUSTOMER_WEBSITE_URL of [undefined,'http://localhost:5173']){
      await expect(appointmentMail({...env,APP_ENV,APP_KEY:testKey(),NY_CUSTOMER_WEBSITE_URL},job(id))).rejects.toThrow('Service Unavailable');
    }
    const mail=await appointmentMail({...env,APP_ENV,APP_KEY:testKey(),NY_CUSTOMER_WEBSITE_URL:'https://site.example.test'},job(id));
    expect(mail!.text).toContain('https://site.example.test/appointment/reply?');
  });
  it('persists a dead-letter failure and alerts the configured staff mailbox without customer data',async()=>{
    const id=await proposedAppointment();const message=batch(job(id),'ny-notify-dead-local');
    const fetcher=vi.spyOn(globalThis,'fetch').mockImplementation(async input=>String(input).includes('/oauth2/')?Response.json({access_token:testKey()}):new Response(null,{status:202}));
    const config={...env,NOTIFICATION_ALERT_EMAIL:'staff@example.test',MICROSOFT_GRAPH_TENANT_ID:'tenant',MICROSOFT_GRAPH_CLIENT_ID:'client',MICROSOFT_GRAPH_CLIENT_SECRET:testKey(),MICROSOFT_GRAPH_SENDER:'mail@example.test'};
    await consumeNotifications(message,config);expect(message.messages[0].ack).toHaveBeenCalledOnce();
    const row=await env.DB.prepare('SELECT * FROM notification_failures').first();expect(row).toMatchObject({consultation_id:id,version:2,kind:'options'});expect(row!.alerted_at).not.toBeNull();
    const mime=atob(String(fetcher.mock.calls.at(-1)![1]!.body));
    expect(mime).toContain('To: staff@example.test');expect(mime).not.toContain('efua@example.test');expect(mime).not.toContain('token=');
    fetcher.mockClear();await consumeNotifications(message,config);expect(fetcher).not.toHaveBeenCalled();
  });
  it('retains an unalerted failure when Graph is unavailable and retries it from the scheduled sweep',async()=>{
    const id=await proposedAppointment(),message=batch(job(id),'ny-notify-dead-local');
    const config={...env,NOTIFICATION_ALERT_EMAIL:'staff@example.test',MICROSOFT_GRAPH_TENANT_ID:'tenant',MICROSOFT_GRAPH_CLIENT_ID:'client',MICROSOFT_GRAPH_CLIENT_SECRET:testKey(),MICROSOFT_GRAPH_SENDER:'mail@example.test'};
    const fetcher=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(null,{status:503}));vi.spyOn(console,'error').mockImplementation(()=>{});
    await consumeNotifications(message,config);expect(message.messages[0].retry).toHaveBeenCalled();
    expect((await env.DB.prepare('SELECT alerted_at FROM notification_failures').first())!.alerted_at).toBeNull();
    fetcher.mockImplementation(async input=>String(input).includes('/oauth2/')?Response.json({access_token:testKey()}):new Response(null,{status:202}));
    await alertNotificationFailures(config);expect((await env.DB.prepare('SELECT alerted_at FROM notification_failures').first())!.alerted_at).not.toBeNull();
  });
  it('records an enqueue failure without including a recipient or private reply link',async()=>{
    const id=await proposedAppointment();vi.spyOn(console,'warn').mockImplementation(()=>{});
    await queueAppointmentNotice({...env,NOTIFY:{send:vi.fn().mockRejectedValue(new Error('private provider detail')),sendBatch:vi.fn(),metrics:vi.fn()}},id,'options');
    const row=await env.DB.prepare('SELECT * FROM notification_failures').first();expect(row).toMatchObject({consultation_id:id});expect(JSON.stringify(row)).not.toContain('efua');expect(JSON.stringify(row)).not.toContain('token');
  });
});
