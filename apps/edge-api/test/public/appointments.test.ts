import { env } from 'cloudflare:test';
import { describe,expect,it,vi } from 'vitest';
import app from '../../src/index';
import { appointmentMail,queueAppointmentNotice,replyToken } from '../../src/modules/public/notice';
import { renderAppointment } from '../../src/mail/appointment';
import { consumeNotifications } from '../../src/notify/consumer';
import { jsonRequest,proposedAppointment,testKey } from './helpers';

describe('AppointmentEmailTest',()=>{
  it('a website guest is emailed suggested times and picks one from the link',async()=>{
    const id=await proposedAppointment();const APP_KEY=testKey();const send=vi.fn().mockResolvedValue(undefined);
    const config={...env,APP_KEY,NY_CUSTOMER_WEBSITE_URL:'https://site.example.test',NOTIFY:{send,sendBatch:vi.fn(),metrics:vi.fn()}};
    await queueAppointmentNotice(config,id,'options');expect(send).toHaveBeenCalledOnce();
    const job=send.mock.calls[0][0];expect(Object.keys(job).sort()).toEqual(['consultationId','id','kind','type','version']);const options={mail:(await appointmentMail(config,job))!};expect(options.mail.to).toBe('efua@example.test');expect(options.mail.subject).toBe('NY Atelier · Please choose a time');expect(options.mail.text).toContain('Hello Efua, your');expect(options.mail.text).toContain('14:00');expect(options.mail.text).toContain('16:00');
    const token=await replyToken(id,APP_KEY);const wrong=await app.request(`/api/consultations/${id}/view`,jsonRequest({token:'0'.repeat(64)}),config);expect(wrong.status).toBe(404);
    const response=await app.request(`/api/consultations/${id}/reply`,jsonRequest({token,action:'accept',option:1,version:2}),config);expect(response.status).toBe(200);const body=await response.json();expect(body).toMatchObject({status:'confirmed',confirmedTime:'16:00',options:[]});
    expect(send).toHaveBeenCalledTimes(2);expect((await appointmentMail(config,send.mock.calls[1][0]))!.text).toContain('16:00');
    expect((await app.request(`/api/consultations/${id}/reply`,jsonRequest({token,action:'decline',version:3}),config)).status).toBe(409);
  });
  it('none suit sends it back to the team and confirming emails the guest',async()=>{
    const id=await proposedAppointment();const APP_KEY=testKey();const send=vi.fn().mockResolvedValue(undefined);const config={...env,APP_KEY,NOTIFY:{send,sendBatch:vi.fn(),metrics:vi.fn()}};
    const response=await app.request(`/api/consultations/${id}/reply`,jsonRequest({token:await replyToken(id,APP_KEY),action:'decline',version:2}),config);
    expect((await response.json() as {status:string}).status).toBe('awaiting-confirmation');expect(send).not.toHaveBeenCalled();
    // Staff confirm belongs to M9; seed its resulting state and exercise the shared M1 notice.
    await env.DB.prepare("UPDATE consultations SET status='confirmed',confirmedDate=preferredDate,confirmedTime=preferredTime,version=4 WHERE id=?").bind(id).run();
    await queueAppointmentNotice(config,id,'confirmed');expect((await appointmentMail(config,send.mock.calls[0][0]))!.subject).toBe('NY Atelier · Your appointment is confirmed');
  });
  it('uses account recipient details first and skips addresses PHP would not deliver to',async()=>{
    const id=await proposedAppointment();const APP_KEY=testKey();const send=vi.fn().mockResolvedValue(undefined);const config={...env,APP_KEY,NOTIFY:{send,sendBatch:vi.fn(),metrics:vi.fn()}};
    await env.DB.prepare("INSERT INTO customers (id,name,email) VALUES (99,'New customer','account@example.test')").run();
    await env.DB.prepare('UPDATE consultations SET customer_id=99 WHERE id=?').bind(id).run();
    await queueAppointmentNotice(config,id,'options');expect((await appointmentMail(config,send.mock.calls[0][0]))!.to).toBe('account@example.test');expect((await appointmentMail(config,send.mock.calls[0][0]))!.text).not.toContain('Hello New');
    send.mockClear();await env.DB.prepare('UPDATE consultations SET customer_id=NULL,contact_email=? WHERE id=?').bind('a@localhost',id).run();
    await queueAppointmentNotice(config,id,'options');expect(send).not.toHaveBeenCalled();
  });
  it('keeps an accepted appointment even if enqueueing mail fails',async()=>{
    const id=await proposedAppointment();const APP_KEY=testKey();const config={...env,APP_KEY,NOTIFY:{send:vi.fn().mockRejectedValue(new Error('unavailable')),sendBatch:vi.fn(),metrics:vi.fn()}};
    expect((await app.request(`/api/consultations/${id}/reply`,jsonRequest({token:await replyToken(id,APP_KEY),action:'accept',option:0,version:2}),config)).status).toBe(200);
  });
  it('escapes user text and includes the same appointment words in both email formats',()=>{
    const mail=renderAppointment({kind:'confirmed',name:'<Guest>',purpose:'A <script> & jacket',meeting:'In person',when:'Friday 25 December · 11:00',options:[],link:'https://site.example.test/appointment/reply?id=x&token=placeholder'});
    expect(mail.html).not.toContain('<script>');expect(mail.html).toContain('&lt;script&gt;');expect(mail.text).toContain('A <script> & jacket');expect(mail.html).toContain('View appointment');expect(mail.text).toContain('With care, NY Atelier');
  });
  it('acknowledges accepted Graph mail and retries provider throttling without exposing provider errors',async()=>{
    const secret=testKey();const calls: {url:string;body:string}[]=[];let throttled=false;
    const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
      const url=String(input);calls.push({url,body:String(init?.body??'')});
      if(url.includes('/oauth2/')) return Response.json({access_token:secret,expires_in:3600});
      return throttled?new Response(null,{status:429,headers:{'Retry-After':'42'}}):new Response(null,{status:202});
    });
    vi.stubGlobal('fetch',fetcher);
    try {
      const ack=vi.fn(),retry=vi.fn();const consultationId=await proposedAppointment();const body={type:'appointment.email' as const,id:'test-job',consultationId,version:2,kind:'options' as const};
      const message={id:'test-job',timestamp:new Date(),attempts:1,body,ack,retry};
      const batch={queue:'ny-notify',metadata:{metrics:{backlogCount:0,backlogBytes:0}},messages:[message],ackAll:vi.fn(),retryAll:vi.fn()};
      const config={...env,APP_KEY:testKey(),MICROSOFT_GRAPH_TENANT_ID:'tenant',MICROSOFT_GRAPH_CLIENT_ID:'client',MICROSOFT_GRAPH_CLIENT_SECRET:secret,MICROSOFT_GRAPH_SENDER:'mail@example.test'};
      await consumeNotifications(batch,config);expect(ack).toHaveBeenCalledOnce();expect(retry).not.toHaveBeenCalled();expect(calls.some(c=>c.url.endsWith('/users/mail%40example.test/sendMail'))).toBe(true);
      ack.mockClear();throttled=true;await consumeNotifications(batch,config);expect(ack).not.toHaveBeenCalled();expect(retry).toHaveBeenCalledWith({delaySeconds:42});
    } finally {vi.unstubAllGlobals();}
  });
});
