import { env } from 'cloudflare:test';
import { afterEach,describe,expect,it,vi } from 'vitest';
import app from '../../src/index';
import fixtures from '../fixtures/public-validation.json';
import { jsonRequest,proposedAppointment,testKey } from './helpers';
import { replyToken } from '../../src/modules/public/notice';
afterEach(()=>vi.restoreAllMocks());

describe('Laravel public validation contracts',()=>{
  it.each(fixtures)('$name',async fixture=>{
    vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-10T12:00:00Z'));
    const APP_KEY=testKey();let input: Record<string,unknown>={...fixture.input};
    if(fixture.route.endsWith('/reply')) {
      const id='12345678-1234-1234-1234-123456789abc';await proposedAppointment(id);input={...input,token:await replyToken(id,APP_KEY)};
    }
    const response=await app.request(fixture.route,jsonRequest(input),{...env,APP_KEY});expect(response.status).toBe(fixture.status);expect(await response.json()).toEqual(fixture.body);
  });
});
