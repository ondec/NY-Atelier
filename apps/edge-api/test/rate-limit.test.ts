import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/env';
import { registerErrors } from '../src/http/errors';
import { ExactLimiter, limit, throttle } from '../src/http/rate-limit';
import { requireAuth } from '../src/http/auth';
import { signInStaff } from './helpers';

function app(exact = true) {
  const app = new Hono<AppEnv>();
  registerErrors(app);
  app.get('/orders/:reference', throttle('orders', 5, 60, { exact }), c => c.json({ ok: true }));
  app.get('/other', throttle('other', 5, 60, { exact }), c => c.json({ ok: true }));
  return app;
}

describe('per-route throttling', () => {
  it('groups parameter values under one route while keeping routes and IPs separate', async () => {
    const api = app();
    const ip = { 'CF-Connecting-IP': '192.0.2.1' };
    for (let i = 0; i < 5; i++) expect((await api.request(`/orders/${i}`, { headers: ip }, env)).status).toBe(200);
    const denied = await api.request('/orders/last', { headers: ip }, env);
    expect(denied.status).toBe(429);
    expect(await denied.json()).toEqual({ message: 'Too Many Attempts.' });
    expect(Number(denied.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await api.request('/other', { headers: ip }, env)).status).toBe(200);
    expect((await api.request('/orders/new', { headers: { 'CF-Connecting-IP': '192.0.2.2' } }, env)).status).toBe(200);
  });

  it('uses authenticated identity rather than IP and keeps methods separate', async () => {
    const api = new Hono<AppEnv>(); registerErrors(api);
    api.use('*', requireAuth('staff'));
    api.get('/orders', throttle('orders', 5, 60, { exact: true }), c => c.json({ ok: true }));
    api.post('/orders', throttle('orders', 5, 60, { exact: true }), c => c.json({ ok: true }));
    const staff = await signInStaff('owner');
    for (let i=0;i<5;i++) await api.request('/orders', { headers: staff.headers }, env);
    expect((await api.request('/orders', { headers: { ...staff.headers, 'CF-Connecting-IP': '192.0.2.4' } }, env)).status).toBe(429);
    expect((await api.request('/orders', { method: 'POST', headers: staff.headers }, env)).status).toBe(200);
  });

  it('passes the route key to the configured approximate binding', async () => {
    const limiter = { limit: vi.fn().mockResolvedValue({ success: false }) };
    const response = await app(false).request('/orders/1', {}, { ...env, RATE_LIMIT_5: limiter });
    expect(response.status).toBe(429);
    expect(limiter.limit).toHaveBeenCalledOnce();
    expect(limiter.limit.mock.calls[0][0].key).toEqual(expect.any(String));
  });

  it('supports the single named helper and caller-supplied security keys', async () => {
    const api = new Hono<AppEnv>(); registerErrors(api);
    api.get('/', async c => { await limit(c, 'customer-password:hashed-identity', 1, 900, { exact: true, key: 'customer-password:hashed-identity' }); return c.json({ ok: true }); });
    expect((await api.request('/', {}, env)).status).toBe(200);
    const denied = await api.request('/', {}, env);
    expect(denied.status).toBe(429);
    expect(Number(denied.headers.get('Retry-After'))).toBeGreaterThan(850);
  });

  it('does not trust caller-supplied forwarded-for headers', async () => {
    const api=app();
    for(let i=0;i<5;i++) await api.request('/other', { headers: { 'X-Forwarded-For': `192.0.2.${i}` } }, env);
    expect((await api.request('/other', { headers: { 'X-Forwarded-For': '192.0.2.99' } }, env)).status).toBe(429);
  });
});

describe('exact global counters', () => {
  it('allows exactly the configured number of concurrent attempts', async () => {
    const limiter=new ExactLimiter(env.DB);
    const key=crypto.randomUUID();
    const results=await Promise.all(Array.from({ length: 20 },()=>limiter.consume(key,5,60)));
    expect(results.filter(r=>r.success)).toHaveLength(5);
    expect(results.filter(r=>!r.success)).toHaveLength(15);
  });

  it('expires from the first hit, keeps the original timer and resets on clear', async () => {
    let now=Date.parse('2026-11-29T12:00:00Z');
    const limiter=new ExactLimiter(env.DB,()=>now); const key=crypto.randomUUID();
    expect(await limiter.hit(key,900)).toBe(1);
    now+=100_000; expect(await limiter.hit(key,900)).toBe(2);
    expect(await limiter.tooManyAttempts(key,2)).toBe(true);
    expect(await limiter.availableIn(key)).toBe(800);
    now+=800_000; expect(await limiter.tooManyAttempts(key,2)).toBe(false);
    expect(await limiter.hit(key,900)).toBe(1);
    await limiter.clear(key); expect(await limiter.availableIn(key)).toBe(0);
  });
});
