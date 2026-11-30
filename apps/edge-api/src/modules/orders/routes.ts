import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { laravelInput } from '../../http/laravel-input';
import { allows } from '../../http/permissions';
import { throttleRoute } from '../../http/route-limits';
import type { Permission } from '../../../../../packages/shared/permissions';
import { UUID_PATTERN } from '../public/validation';
import { MAX_UPLOAD_BYTES } from '../records/service';
import { staff } from '../staff/service';
import * as attachments from './attachments';
import * as production from './production';
import * as orders from './service';
import type { Viewer } from './workflow';

const BASE = '/api/demo/staff';
export const noStore: MiddlewareHandler<AppEnv> = async (c, next) => { c.header('Cache-Control', 'no-store, private'); await next(); };
const UUID = new RegExp('^' + UUID_PATTERN + '$');
const uuidAttachment: MiddlewareHandler<AppEnv> = async (c, next) => { if (!UUID.test(c.req.param('attachment') ?? '')) return c.notFound(); await next(); };
export const unauthorized = () => new ApiError(403, 'This action is unauthorized.');
// Laravel's can: gates: staff.desk is NY Office or NY Studio access; each route then checks its own permission.
const gates = (...permissions: Permission[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const principal = c.get('principal');
  if (!allows(principal, 'office') && !allows(principal, 'studio')) throw unauthorized();
  if (permissions.some(permission => !allows(principal, permission))) throw unauthorized();
  await next();
};
/** StaffAccess::requireStaffToken, then the signed-in member as the workflow checks see them. */
export async function viewer(c: Context<AppEnv>): Promise<Viewer> {
  const principal = c.get('principal');
  const user = await staff(c.env, principal);
  return { id: user.id, role: user.staff_role, location: user.staff_location ?? null, can: permission => allows(principal, permission) };
}
// A Worker holds the whole upload in memory, so refuse bodies that could not pass the 60 MB total anyway.
function uploadSize(c: Context<AppEnv>) {
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_UPLOAD_BYTES + 1024 * 1024) throw new ApiError(422, 'Keep the photos and videos under 60 MB in total.');
}

export function registerOrderRoutes(app: Hono<AppEnv>) {
  app.get('/api/demo/orders', async c => c.json(await orders.demoOrders(c.env)));
  app.get(`${BASE}/orders`, noStore, requireAuth(), gates('orders.read'), async c => c.json(await orders.staffOrders(c.env, await viewer(c), await laravelInput(c))));
  app.get(`${BASE}/orders/options`, noStore, requireAuth(), gates('orders.read'), async c => { await viewer(c); return c.json(await orders.options(c.env)); });
  app.post(`${BASE}/orders`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/orders'), gates('office'), async c => {
    const result = await orders.create(c.env, await viewer(c), await laravelInput(c), 'office');
    return c.json(result.body, result.status);
  });
  app.post(`${BASE}/studio/orders`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/studio/orders'), gates('studio', 'sales'), async c => {
    const result = await orders.create(c.env, await viewer(c), await laravelInput(c), 'studio');
    return c.json(result.body, result.status);
  });
  app.get(`${BASE}/orders/:reference`, noStore, requireAuth(), gates('orders.read'), async c => c.json(await orders.show(c.env, await viewer(c), c.req.param('reference'))));
  app.patch(`${BASE}/orders/:reference/workflow`, noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/orders/{reference}/workflow'), gates('orders.read'), async c => {
    const who = await viewer(c);
    return c.json(await orders.update(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  // The front desk's side of production (OrderProductionController, FrontDeskController).
  app.patch(`${BASE}/orders/:reference/brief`, noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/orders/{reference}/brief'), gates('orders.read'), async c => {
    const who = await viewer(c);
    return c.json(await production.brief(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  app.post(`${BASE}/orders/:reference/send-to-production`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/orders/{reference}/send-to-production'), gates('orders.read'), async c =>
    c.json(await production.send(c.env, await viewer(c), c.req.param('reference'))));
  app.post(`${BASE}/orders/:reference/needs-alteration`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/orders/{reference}/needs-alteration'), gates('alterations.create'), async c => {
    const who = await viewer(c);
    return c.json(await production.needsAlteration(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  app.get(`${BASE}/front-desk/alerts`, noStore, requireAuth(), gates('orders.read'), async c => c.json(await production.alerts(c.env, await viewer(c))));
  app.post(`${BASE}/front-desk/seen`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/front-desk/seen'), gates('orders.read'), async c =>
    c.json(await production.markSeen(c.env, await viewer(c), 'front_desk_seen_at')));

  // Inspiration is shared by Office, Studio and Production, so only a sign-in is required here; the controller decides.
  app.post(`${BASE}/orders/:reference/attachments`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/orders/{reference}/attachments'), async c => {
    const who = await viewer(c);
    uploadSize(c);
    return c.json(await attachments.add(c.env, who, c.req.param('reference'), await laravelInput(c)), 201);
  });
  app.get(`${BASE}/orders/:reference/attachments/:attachment`, uuidAttachment, requireAuth(), async c =>
    attachments.file(c.env, await viewer(c), c.req.param('reference'), c.req.param('attachment'), c.req.header('Range')));
  app.delete(`${BASE}/orders/:reference/attachments/:attachment`, uuidAttachment, noStore, requireAuth(), throttleRoute('DELETE /api/demo/staff/orders/{reference}/attachments/{attachment}'), async c =>
    c.json(await attachments.destroy(c.env, await viewer(c), c.req.param('reference'), c.req.param('attachment'))));

  const pass: MiddlewareHandler<AppEnv> = async (_c, next) => { await next(); };
  const methods: [string, string[], MiddlewareHandler<AppEnv>][] = [
    ['/api/demo/orders', ['GET', 'HEAD'], pass],
    [`${BASE}/orders`, ['GET', 'HEAD', 'POST'], pass],
    [`${BASE}/orders/options`, ['GET', 'HEAD'], pass],
    [`${BASE}/studio/orders`, ['POST'], pass],
    [`${BASE}/orders/:reference`, ['GET', 'HEAD'], pass],
    [`${BASE}/orders/:reference/workflow`, ['PATCH'], pass],
    [`${BASE}/orders/:reference/brief`, ['PATCH'], pass],
    [`${BASE}/orders/:reference/send-to-production`, ['POST'], pass],
    [`${BASE}/orders/:reference/needs-alteration`, ['POST'], pass],
    [`${BASE}/front-desk/alerts`, ['GET', 'HEAD'], pass],
    [`${BASE}/front-desk/seen`, ['POST'], pass],
    [`${BASE}/orders/:reference/attachments`, ['POST'], pass],
    [`${BASE}/orders/:reference/attachments/:attachment`, ['GET', 'HEAD', 'DELETE'], uuidAttachment],
  ];
  for (const [path, allowed, guard] of methods) {
    app.all(path, guard, (c): never => {
      throw new ApiError(405, `The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '')}. Supported methods: ${allowed.join(', ')}.`, { Allow: allowed.join(', ') });
    });
  }
}
