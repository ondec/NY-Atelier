import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import fixtures from '../fixtures/customer-records-validation.json';
import { call,config,customer,staffToken } from './helpers';

// Recorded with Laravel's clock at 2026-11-30 12:00 UTC (Accra).
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));});
afterEach(()=>vi.useRealTimers());

describe('Customer records validation matches production Laravel responses',()=>{
 it.each(fixtures)('$name',async fixture=>{
  const c=config(),s=await staffToken(c),taken=await customer({name:'Validation customer',email:'taken@example.test',account_reference:'NY-TAKEN'});
  const path=fixture.route.replace('/demo/staff/customers','').replace('{customer}',String(taken.id));
  const input=fixture.input as Record<string,unknown>;
  const response=fixture.method==='GET'?await call(path,{config:c,token:s.token,query:Object.fromEntries(Object.entries(input).map(([k,v])=>Array.isArray(v)?[k+'[]',String(v[0])]:[k,String(v)]))})
   :fixture.method==='FORM'?await call(path,{config:c,token:s.token,form:new URLSearchParams(input as Record<string,string>)})
   :await call(path,{config:c,token:s.token,method:fixture.method,json:input});
  expect(response.status).toBe(422);expect(await response.json()).toEqual(fixture.body);
 });
});
