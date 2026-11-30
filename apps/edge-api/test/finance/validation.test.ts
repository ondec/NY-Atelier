import { env } from 'cloudflare:test';
import { afterEach,describe,expect,it,vi } from 'vitest';
import fixtures from '../fixtures/finance-validation.json';
import { api,config,staffToken } from './helpers';
afterEach(()=>vi.useRealTimers());
describe('M10 exact Laravel validation responses',()=>{
 it.each(fixtures)('$name',async fixture=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));const c=config(),s=await staffToken(c);await env.DB.prepare("INSERT INTO salary_batches (id,label,period_start,period_end,prepared_by,status,entries) VALUES (?,'Validation batch','2026-11-02','2026-11-06','Test preparer','approved',?)").bind('22222222-2222-4222-8222-222222222222',JSON.stringify([{id:'33333333-3333-4333-8333-333333333333',name:'Test tailor',lines:[{description:'Shirts',quantity:4,amount_minor:50000,order_reference:null}],adjustment_minor:-5000,adjustment_reason:'Agreed advance'}])).run();const p=(fixture.input as Record<string,unknown>).period;const query:Record<string,string>=Array.isArray(p)?{'period[]':String(p[0])}:{period:p===null?'':String(p)};const response=await api(fixture.route,{config:c,token:s.token,method:fixture.method,...(fixture.method==='GET'?{query}:{json:fixture.input})});expect(response.status).toBe(422);expect(await response.json()).toEqual(fixture.body);});
});
