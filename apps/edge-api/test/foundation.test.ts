import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { z } from 'zod';
import worker from '../src/index';
import { registerErrors } from '../src/http/errors';
import { requireAuth } from '../src/http/auth';
import { requirePermission } from '../src/http/permissions';
import { validate } from '../src/http/validate';
import { signInCustomer, signInStaff } from './helpers';
import type { AppEnv } from '../src/env';

function protectedApp() {
  const app = new Hono<AppEnv>();
  registerErrors(app);
  app.get('/staff', requireAuth('staff'), requirePermission('finances'), c => c.json({ id: c.get('principal').id }));
  app.get('/customer', requireAuth('customer'), c => c.json({ id: c.get('principal').id }));
  return app;
}

describe('M0 Foundation', () => {
  it('serves healthz', async () => {
    const response = await worker.request('/healthz', {}, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('returns Laravel unauthenticated errors', async () => {
    const response = await protectedApp().request('/staff', {}, env);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: 'Unauthenticated.' });
  });

  it('accepts a SHA-256 Sanctum staff token', async () => {
    const staff = await signInStaff('owner');
    const response = await protectedApp().request('/staff', { headers: staff.headers }, env);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: staff.id });
  });

  it('rejects a token with the wrong secret', async () => {
    const staff = await signInStaff('owner');
    const response = await protectedApp().request('/staff', {
      headers: { Authorization: `${staff.headers.Authorization}tampered` },
    }, env);
    expect(response.status).toBe(401);
  });

  it('enforces permissions on staff roles', async () => {
    const staff = await signInStaff('records');
    const response = await protectedApp().request('/staff', { headers: staff.headers }, env);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: 'This action is unauthorized.' });
  });

  it('accepts customer tokens only on customer routes', async () => {
    const customer = await signInCustomer();
    const app = protectedApp();
    expect((await app.request('/customer', { headers: customer.headers }, env)).status).toBe(200);
    expect((await app.request('/staff', { headers: customer.headers }, env)).status).toBe(403);
  });

  it('returns Laravel validation errors', async () => {
    const app = new Hono<AppEnv>();
    registerErrors(app);
    app.post('/validate', async c => {
      const value = await validate(c, z.object({ name: z.string({ error: 'The name field is required.' }) }));
      return c.json(value);
    });
    const response = await app.request('/validate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }, env);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: 'The name field is required.', errors: { name: ['The name field is required.'] },
    });
  });
});
