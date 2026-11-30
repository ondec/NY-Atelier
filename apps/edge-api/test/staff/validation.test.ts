import { describe,expect,it } from 'vitest';
import fixtures from '../fixtures/staff-validation.json';
import { sha256 } from '../../src/http/auth';
import { config,owner,password,request } from './helpers';
describe('Staff validation matches production Laravel responses',()=>{
 it.each(fixtures)('$name',async fixture=>{const c=config(),o=await owner(c),secret=password(),proof=await sha256(password());const input=Object.fromEntries(Object.entries(fixture.input).map(([k,v])=>[k,v==='@generated-password'?secret:v==='@generated-token'?proof:v]));const response=await request(fixture.route,input,{config:c,token:o.token,method:fixture.method});expect(response.status).toBe(422);expect(await response.json()).toEqual(fixture.body);});
});
