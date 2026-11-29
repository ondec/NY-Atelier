import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../src/env';
import { abort, registerErrors, ValidationError } from '../src/http/errors';
import { validate, validateData } from '../src/http/validate';
import missingRoutes from './fixtures/laravel-not-found.json';

describe('Laravel error rendering',()=>{
  it.each(missingRoutes)('matches the recorded Laravel 404 for $method $path', async fixture => {
    const app = new Hono<AppEnv>(); registerErrors(app);
    const response = await app.request(fixture.path, { method: fixture.method }, env);
    expect(response.status).toBe(fixture.status);
    expect(await response.json()).toEqual(fixture.body);
  });

  it('keeps explicit abort messages and hides unexpected errors',async()=>{
    const app=new Hono<AppEnv>();registerErrors(app);
    app.get('/abort',()=>abort(409,'Prices or stock changed.'));
    app.get('/error',()=>{throw new Error('provider-private-content');});
    const response=await app.request('/abort',{},env);
    expect(response.status).toBe(409);expect(await response.json()).toEqual({ message:'Prices or stock changed.' });
    const unexpected=await app.request('/error',{},env);
    expect(unexpected.status).toBe(500);expect(await unexpected.json()).toEqual({ message:'Server Error' });
  });

  it('treats malformed JSON as missing input like Laravel',async()=>{
    const app=new Hono<AppEnv>();registerErrors(app);
    app.post('/',async c=>c.json(await validate(c,z.object({ name:z.string({ error:'The name field is required.' }) }))));
    const response=await app.request('/',{ method:'POST',headers:{ 'Content-Type':'application/json' },body:'{' },env);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ message:'The name field is required.',errors:{ name:['The name field is required.'] } });
  });

  it('summarizes multiple messages exactly like ValidationException',()=>{
    expect(new ValidationError({ name:['The name field is required.'],email:['The email field is required.'] }).message)
      .toBe('The name field is required. (and 1 more error)');
    expect(new ValidationError({ name:['One.','Two.'],email:['Three.'] }).message).toBe('One. (and 2 more errors)');
  });

  it('uses dotted paths for nested validation errors',()=>{
    const schema=z.object({ lines:z.array(z.object({ quantity:z.number({ error:'The quantity field must be a number.' }) })) });
    try { validateData(schema,{ lines:[{ quantity:'invalid' }] });throw new Error('Expected validation failure'); }
    catch(error) { expect(error).toBeInstanceOf(ValidationError);expect((error as ValidationError).errors).toEqual({ 'lines.0.quantity':['The quantity field must be a number.'] }); }
  });

  it('trims strings and converts empty strings to null like Laravel global middleware',()=>{
    const schema=z.object({ name:z.string(), notes:z.null(), password:z.string() });
    expect(validateData(schema,{ name:'  Mk  ',notes:' ',password:'  preserve whitespace  ' })).toEqual({ name:'Mk',notes:null,password:'  preserve whitespace  ' });
  });
});
