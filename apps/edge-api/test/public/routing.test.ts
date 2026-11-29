import { env } from 'cloudflare:test';
import { expect,it } from 'vitest';
import app from '../../src/index';
import fixtures from '../fixtures/public-routing.json';
it.each(fixtures)('matches Laravel routing for $method $path',async fixture=>{
  const response=await app.request(fixture.path,{method:fixture.method},env);
  expect(response.status).toBe(fixture.status);expect(await response.json()).toEqual(fixture.body);expect(response.headers.get('Allow')).toBe(fixture.allow);
});
