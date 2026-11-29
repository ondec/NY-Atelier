import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../src/env';
import { requireAuth } from '../src/http/auth';
import { registerErrors } from '../src/http/errors';
import { requirePermission } from '../src/http/permissions';
import { PERMISSIONS } from '../../../packages/shared/permissions';
import { signInCustomer, signInStaff } from './helpers';

function api() {
  const app=new Hono<AppEnv>(); registerErrors(app);
  app.get('/staff',requireAuth('staff'),requirePermission('studio'),c=>c.json({ id:c.get('principal').id }));
  return app;
}

describe('Sanctum compatibility',()=>{
  it('rejects expired, revoked and orphaned tokens',async()=>{
    const app=api();
    const staff=await signInStaff('owner');
    await env.DB.prepare('UPDATE personal_access_tokens SET expires_at=? WHERE id=?').bind('2020-01-01T00:00:00Z',staff.tokenId).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(401);
    await env.DB.prepare('UPDATE personal_access_tokens SET expires_at=NULL WHERE id=?').bind(staff.tokenId).run();
    await env.DB.prepare('DELETE FROM users WHERE id=?').bind(staff.id).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(401);
    await env.DB.prepare('DELETE FROM personal_access_tokens WHERE id=?').bind(staff.tokenId).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(401);
  });

  it('requires both staff account type and ability, including wildcard tokens',async()=>{
    const app=api();const staff=await signInStaff('owner');
    await env.DB.prepare('UPDATE personal_access_tokens SET abilities=? WHERE id=?').bind('["customer"]',staff.tokenId).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(403);
    await env.DB.prepare('UPDATE personal_access_tokens SET abilities=? WHERE id=?').bind('["*"]',staff.tokenId).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(200);
    const customer=await signInCustomer();
    await env.DB.prepare('UPDATE personal_access_tokens SET abilities=? WHERE id=?').bind('["*"]',customer.tokenId).run();
    expect((await app.request('/staff',{ headers:customer.headers },env)).status).toBe(403);
  });

  it('denies inactive staff and unknown roles',async()=>{
    const app=api();const staff=await signInStaff('owner');
    await env.DB.prepare('UPDATE users SET staff_active=0 WHERE id=?').bind(staff.id).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(403);
    await env.DB.prepare("UPDATE users SET staff_active=1,staff_role='unknown' WHERE id=?").bind(staff.id).run();
    expect((await app.request('/staff',{ headers:staff.headers },env)).status).toBe(403);
  });

  it('reads legacy Laravel expiry as UTC and writes canonical ISO last_used_at',async()=>{
    const staff=await signInStaff('owner');
    await env.DB.prepare('UPDATE personal_access_tokens SET expires_at=? WHERE id=?').bind('2999-01-01 00:00:00',staff.tokenId).run();
    expect((await api().request('/staff',{ headers:staff.headers },env)).status).toBe(200);
    const row=await env.DB.prepare('SELECT last_used_at FROM personal_access_tokens WHERE id=?').bind(staff.tokenId).first<{last_used_at:string}>();
    expect(row!.last_used_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    await env.DB.prepare('UPDATE personal_access_tokens SET expires_at=? WHERE id=?').bind('2000-01-01 00:00:00',staff.tokenId).run();
    expect((await api().request('/staff',{ headers:staff.headers },env)).status).toBe(401);
  });

  it('retains Sanctum legacy unprefixed token support and updates last_used_at',async()=>{
    const staff=await signInStaff('owner');
    const secret=staff.headers.Authorization.split('|')[1];
    expect((await api().request('/staff',{ headers:{ Authorization:`Bearer ${secret}` } },env)).status).toBe(200);
    const row=await env.DB.prepare('SELECT last_used_at FROM personal_access_tokens WHERE id=?').bind(staff.tokenId).first<{last_used_at:string}>();
    expect(Date.parse(row!.last_used_at)).toBeGreaterThan(0);
  });

  it.each(['Bearer |secret','Bearer invalid|secret','Bearer 1|','Basic anything',''])('rejects malformed credentials: %s',async value=>{
    expect((await api().request('/staff',{ headers:{ Authorization:value } },env)).status).toBe(401);
  });
});

describe('StaffAccess permission matrix',()=>{
  for(const [role,permissions] of Object.entries(PERMISSIONS)) {
    it(`enforces all permissions for ${role}`,async()=>{
      const staff=await signInStaff(role as keyof typeof PERMISSIONS);
      for(const permission of new Set(Object.values(PERMISSIONS).flat())) {
        const app=new Hono<AppEnv>();registerErrors(app);
        app.get('/',requireAuth('staff'),requirePermission(permission),c=>c.json({ ok:true }));
        const status=(await app.request('/',{ headers:staff.headers },env)).status;
        expect(status).toBe((permissions as readonly string[]).includes(permission)?200:403);
      }
    });
  }
});
