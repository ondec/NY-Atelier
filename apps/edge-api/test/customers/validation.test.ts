import { describe,expect,it } from 'vitest';
import fixtures from '../fixtures/customer-validation.json';
import { request } from './helpers';
describe('Customer validation matches Laravel',()=>{
 it.each(fixtures)('$name',async fixture=>{const response=await request(fixture.route,fixture.input);expect(response.status).toBe(fixture.status);expect(await response.json()).toEqual(fixture.body);});
});
