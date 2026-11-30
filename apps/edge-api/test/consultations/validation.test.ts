import { afterEach,describe,expect,it,vi } from 'vitest';
import fixtures from '../fixtures/consultations-validation.json';
import { api,config,seed,staffToken } from './helpers';
afterEach(()=>vi.useRealTimers());
describe('M9 exact Laravel validation responses',()=>{
 it.each(fixtures)('$name',async fixture=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));const c=config(),s=await staffToken(c);await seed({id:'22222222-2222-4222-8222-222222222222',preferredDate:'2026-12-10'});const response=await api(fixture.route,{config:c,token:s.token,method:fixture.method,json:fixture.input});expect(response.status).toBe(422);expect(await response.json()).toEqual(fixture.body);});
});
