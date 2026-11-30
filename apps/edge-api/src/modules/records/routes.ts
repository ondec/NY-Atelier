import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { laravelInput } from '../../http/laravel-input';
import { allows } from '../../http/permissions';
import { throttleRoute } from '../../http/route-limits';
import { UUID_PATTERN } from '../public/validation';
import { staff } from '../staff/service';
import { respond } from './media';
import * as records from './service';

const BASE = '/api/demo/staff/customers';
const noStore: MiddlewareHandler<AppEnv> = async (c, next) => { c.header('Cache-Control', 'no-store, private'); await next(); };
// Laravel's whereNumber and whereUuid: other values are an unknown route (404) before any other check.
const UUID = new RegExp('^' + UUID_PATTERN + '$');
const numeric = (...names: string[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (names.some(name => !(name === 'attachment' ? UUID : /^\d+$/).test(c.req.param(name) ?? ''))) return c.notFound();
  await next();
};
// Laravel order: Sanctum, then the route throttle, then model binding (404), then the staff.customers gate (403).
async function gate(c: Context<AppEnv>) {
  if (!allows(c.get('principal'), 'customers')) throw new ApiError(403, 'This action is unauthorized.');
  await staff(c.env, c.get('principal'));
}
async function customer(c: Context<AppEnv>) {
  const row = await records.findCustomer(c.env, c.req.param('customer')!);
  await gate(c);
  return row;
}
// A Worker holds the whole upload in memory, so refuse bodies that could not pass the 60 MB total anyway.
function uploadSize(c: Context<AppEnv>) {
  if (Number(c.req.header('Content-Length') ?? 0) > records.MAX_UPLOAD_BYTES + 1024 * 1024) throw new ApiError(422, 'Keep the photos and videos under 60 MB in total.');
}

export function registerRecordRoutes(app: Hono<AppEnv>) {
  app.get(BASE, noStore, requireAuth(), async c => { await gate(c); return c.json(await records.directory(c.env, await laravelInput(c))); });
  app.post(BASE, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/customers'), async c => {
    await gate(c);
    const result = await records.save(c.env, null, await laravelInput(c));
    return c.json(result.body, result.status);
  });
  app.get(`${BASE}/:customer`, numeric('customer'), noStore, requireAuth(), async c => c.json(await records.record(c.env, await customer(c))));
  app.patch(`${BASE}/:customer`, numeric('customer'), noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/customers/{customer}'), async c => {
    const result = await records.save(c.env, await customer(c), await laravelInput(c));
    return c.json(result.body, result.status);
  });
  app.post(`${BASE}/:customer/measurements`, numeric('customer'), noStore, requireAuth(), throttleRoute('POST /api/demo/staff/customers/{customer}/measurements'), async c => {
    const row = await customer(c);
    uploadSize(c);
    return c.json(await records.measure(c.env, row, await laravelInput(c)), 201);
  });
  app.get(`${BASE}/:customer/measurements/:measurement/attachments/:attachment`, numeric('customer', 'measurement', 'attachment'), requireAuth(), async c => {
    const file = await records.attachmentFile(c.env, await customer(c), c.req.param('measurement'), c.req.param('attachment'));
    return respond(c.env, file.path, file.mime_type, c.req.header('Range'));
  });

  const methods: [string, string[], MiddlewareHandler<AppEnv>][] = [
    [BASE, ['GET', 'HEAD', 'POST'], numeric()],
    [`${BASE}/:customer`, ['GET', 'HEAD', 'PATCH'], numeric('customer')],
    [`${BASE}/:customer/measurements`, ['POST'], numeric('customer')],
    [`${BASE}/:customer/measurements/:measurement/attachments/:attachment`, ['GET', 'HEAD'], numeric('customer', 'measurement', 'attachment')],
  ];
  for (const [path, allowed, guard] of methods) {
    app.all(path, guard, (c): never => {
      throw new ApiError(405, `The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '')}. Supported methods: ${allowed.join(', ')}.`, { Allow: allowed.join(', ') });
    });
  }
}
