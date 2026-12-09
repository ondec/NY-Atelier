import { env } from 'cloudflare:test';
import { exports as workerExports } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../src/env';
import { CLIENT_IP_HEADER, forwardClientRequest, isClientIP } from '../../../packages/shared/api-client';
import { registerErrors } from '../src/http/errors';
import { rateIdentity, routeKey } from '../src/http/rate-limit';
import { trustedBindingRequest } from '../src/http/client-ip';

function keys() {
  const app = new Hono<AppEnv>(); registerErrors(app);
  app.get('/', c => c.json({ key: routeKey(c, 'api/customer/auth/start') }));
  return app;
}

describe('rate-limit identity', () => {
  it('groups IPv6 visitors by /64 and keeps IPv4 (including mapped) per address', () => {
    expect(rateIdentity('192.0.2.10')).toBe('192.0.2.10');
    expect(rateIdentity('2001:db8:aa:bb::1')).toBe('2001:db8:aa:bb::/64');
    expect(rateIdentity('2001:0DB8:00AA:00BB:1234:5678:9abc:def0')).toBe('2001:db8:aa:bb::/64');
    expect(rateIdentity('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(rateIdentity('::1')).toBe('0:0:0:0::/64');
    expect(rateIdentity('::ffff:192.0.2.10')).toBe('192.0.2.10');
    expect(rateIdentity('::ffff:c000:20b')).toBe('192.0.2.11');
    expect(rateIdentity('2001:db8:aa:bc::1')).not.toBe(rateIdentity('2001:db8:aa:bb::1'));
  });
  it('keeps a customer and the staff member with the same id in separate buckets', async () => {
    const keyFor = async (kind: 'staff' | 'customer') => {
      const app = new Hono<AppEnv>();
      app.use(async (c, next) => { c.set('principal', { id: 7, kind } as AppEnv['Variables']['principal']); await next(); });
      app.get('/', c => c.json({ key: routeKey(c, 'api/staff/auth/two-factor/disable') }));
      return (await (await app.request('/', {}, { ...env, APP_ENV: 'production' })).json() as { key: string }).key;
    };
    expect(await keyFor('staff')).toBe('user:7|GET,HEAD api/staff/auth/two-factor/disable');
    expect(await keyFor('customer')).toBe('customer:7|GET,HEAD api/staff/auth/two-factor/disable');
  });
});

describe('trusted service-binding client IP', () => {
  it('fails closed in staging and production when the visitor address is missing', async () => {
    for (const APP_ENV of ['staging', 'production'] as const) {
      const response = await keys().request('/', { headers: { [CLIENT_IP_HEADER]: '192.0.2.1', 'X-Forwarded-For': '192.0.2.1' } }, { ...env, APP_ENV });
      expect(response.status).toBe(503);
    }
  });
  it('ignores spoofed forwarded headers on the public API', async () => {
    const response = await keys().request('/', { headers: { 'CF-Connecting-IP': '192.0.2.10', [CLIENT_IP_HEADER]: '192.0.2.99' } }, { ...env, APP_ENV: 'production' });
    expect((await response.json() as { key: string }).key).toContain('ip:192.0.2.10|');
  });
  it('overwrites incoming forwarded headers at our caller and keeps visitors in separate buckets', async () => {
    const keysSeen: string[] = [];
    for (const ip of ['192.0.2.10', '192.0.2.11']) {
      const source = new Request('https://site.example.test/', { headers: { 'CF-Connecting-IP': ip, [CLIENT_IP_HEADER]: '192.0.2.99' } });
      const upstream = forwardClientRequest(source, new Request('https://api.example.test/', { headers: { [CLIENT_IP_HEADER]: '192.0.2.99', 'CF-Connecting-IP': '192.0.2.99' } }));
      const trusted = trustedBindingRequest(upstream);
      expect(trusted).not.toBeNull();
      const response = await keys().fetch(trusted!, { ...env, APP_ENV: 'production' });
      keysSeen.push((await response.json() as { key: string }).key);
    }
    expect(new Set(keysSeen).size).toBe(2);
    expect(keysSeen[0]).toContain('192.0.2.10');
  });
  it('rejects caller forwarding without a platform client IP', () => {
    expect(() => forwardClientRequest(new Request('https://site.example.test/'), new Request('https://api.example.test/'))).toThrow('Client identity unavailable.');
    expect(trustedBindingRequest(new Request('https://api.example.test/', { headers: { 'CF-Connecting-IP': '192.0.2.1' } }))).toBeNull();
  });
  it('exposes forwarded-IP handling only through the named entrypoint', async () => {
    const internal = workerExports.InternalApi;
    const missing = await internal.fetch(new Request('https://api.example.test/healthz'));
    expect(missing.status).toBe(503);
    const response = await internal.fetch(new Request('https://api.example.test/healthz', { headers: { [CLIENT_IP_HEADER]: '2001:db8::1' } }));
    expect(response.status).toBe(200);
  });
  it.each(['', 'local', '999.1.1.1', '192.0.2.1,192.0.2.2', ' 192.0.2.1', '[::1]', '::bad::ip'])('rejects invalid addresses: %s', value => {
    expect(isClientIP(value)).toBe(false);
  });
  it.each(['192.0.2.1', '2001:db8::1', '::ffff:192.0.2.1'])('accepts IPv4/IPv6: %s', value => {
    expect(isClientIP(value)).toBe(true);
  });
});
