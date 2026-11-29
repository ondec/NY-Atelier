import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { AppEnv } from '../src/env';
import { requireAuth } from '../src/http/auth';
import { requirePermission } from '../src/http/permissions';
import { registerErrors } from '../src/http/errors';

it('accepts an unchanged bearer token issued by the installed Laravel Sanctum',async()=>{
  const fixture=env.LARAVEL_SANCTUM_FIXTURE;
  await env.DB.prepare('INSERT INTO users (id,name,email,password,staff_role,staff_active) VALUES (?,?,?,?,?,?)')
    .bind(fixture.user.id,'Interop staff','interop@example.test','unused',fixture.user.staff_role,Number(fixture.user.staff_active)).run();
  const t=fixture.token;
  await env.DB.prepare('INSERT INTO personal_access_tokens (id,tokenable_type,tokenable_id,name,token,abilities,expires_at) VALUES (?,?,?,?,?,?,?)')
    .bind(t.id,t.tokenable_type,t.tokenable_id,'interop',t.token,JSON.stringify(t.abilities),t.expires_at).run();
  const app=new Hono<AppEnv>();registerErrors(app);
  app.get('/',requireAuth('staff'),requirePermission('finances'),c=>c.json({ ok:true }));
  const response=await app.request('/',{ headers:{ Authorization:`Bearer ${fixture.bearer}` } },env);
  // Status-only assertion prevents a runner diff from exposing the generated bearer token.
  expect(response.status).toBe(200);
});
