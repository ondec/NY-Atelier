import { env } from 'cloudflare:test';
import { afterEach,describe,expect,it,vi } from 'vitest';
import app from '../../src/index';
import { isNoticeRecipient } from '../../src/mail/address';
import fixtures from '../fixtures/public-email-validation.json';
import { jsonRequest } from './helpers';

afterEach(()=>vi.restoreAllMocks());
describe('Laravel email edge contracts',()=>{
  it.each(fixtures)('$name',async fixture=>{
    vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-10T12:00:00Z'));
    const response=await app.request(fixture.route,jsonRequest(fixture.input),env);
    expect(response.status).toBe(fixture.status);
    expect(await response.json()).toEqual(fixture.body);
    expect(isNoticeRecipient(fixture.input.email)).toBe(fixture.notice);
  });
});
