import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { laravelInput } from '../../http/laravel-input';
import { allows } from '../../http/permissions';
import { throttleRoute } from '../../http/route-limits';
import type { Permission } from '../../../../../packages/shared/permissions';
import { noStore, unauthorized, viewer } from '../orders/routes';
import * as deliveries from './service';

const STAFF = '/api/demo/staff', COURIER = '/api/demo/staff/deliveries', SETTINGS = '/api/demo/staff/delivery-settings';
// The order desk is inside NY Office or NY Studio (staff.desk); couriers have neither, only staff.deliveries.
const desk = (...permissions: Permission[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const principal = c.get('principal');
  if (!allows(principal, 'office') && !allows(principal, 'studio')) throw unauthorized();
  if (permissions.some(permission => !allows(principal, permission))) throw unauthorized();
  await next();
};
const courier: MiddlewareHandler<AppEnv> = async (c, next) => { if (!allows(c.get('principal'), 'deliveries')) throw unauthorized(); await next(); };
const number = (name: string): MiddlewareHandler<AppEnv> => async (c, next) => { if (!/^\d+$/.test(c.req.param(name) ?? '')) return c.notFound(); await next(); };
const input = async (c: Context<AppEnv>) => { const who = await viewer(c); return { who, data: await laravelInput(c) }; };

export function registerDeliveryRoutes(app: Hono<AppEnv>) {
  // The order desk.
  app.get(`${STAFF}/couriers`, noStore, requireAuth(), desk('orders.read'), async c => { await viewer(c); return c.json(await deliveries.couriers(c.env)); });
  app.patch(`${STAFF}/orders/:reference/courier`, noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/orders/{reference}/courier'), desk('orders.read'), async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.assign(c.env, who, c.req.param('reference'), data));
  });
  app.patch(`${STAFF}/orders/:reference/delivery-zone`, noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/orders/{reference}/delivery-zone'), desk('orders.manage'), async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.setOrderZone(c.env, who, c.req.param('reference'), data));
  });
  app.get(SETTINGS, noStore, requireAuth(), desk('orders.manage'), async c => { await viewer(c); return c.json(await deliveries.settings(c.env)); });
  app.post(`${SETTINGS}/zones`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/delivery-settings/zones'), desk('orders.manage'), async c => {
    const { data } = await input(c);
    const saved = await deliveries.saveZone(c.env, data, null);
    return c.json(saved.body, saved.status);
  });
  // Route binding finds the zone or point before the permission checks, as Laravel's middleware order does.
  app.patch(`${SETTINGS}/zones/:zone`, number('zone'), noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/delivery-settings/zones/{zone}'), async (c, next) => {
    c.set('zone' as never, await deliveries.findZone(c.env, c.req.param('zone')) as never); await next();
  }, desk('orders.manage'), async c => {
    const { data } = await input(c);
    const saved = await deliveries.saveZone(c.env, data, c.get('zone' as never));
    return c.json(saved.body, saved.status);
  });
  app.post(`${SETTINGS}/start-points`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/delivery-settings/start-points'), desk('orders.manage'), async c => {
    const { data } = await input(c);
    const saved = await deliveries.saveStartPoint(c.env, data, null);
    return c.json(saved.body, saved.status);
  });
  app.patch(`${SETTINGS}/start-points/:point`, number('point'), noStore, requireAuth(), throttleRoute('PATCH /api/demo/staff/delivery-settings/start-points/{point}'), async (c, next) => {
    c.set('point' as never, await deliveries.findPoint(c.env, c.req.param('point')) as never); await next();
  }, desk('orders.manage'), async c => {
    const { data } = await input(c);
    const saved = await deliveries.saveStartPoint(c.env, data, c.get('point' as never));
    return c.json(saved.body, saved.status);
  });

  // The courier's own deliveries.
  app.get(COURIER, noStore, requireAuth(), courier, async c => c.json(await deliveries.index(c.env, await viewer(c))));
  app.post(`${COURIER}/route`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/deliveries/route'), courier, async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.route(c.env, who, data));
  });
  app.post(`${COURIER}/start`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/deliveries/start'), courier, async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.start(c.env, who, data));
  });
  app.post(`${COURIER}/:reference/delivered`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/deliveries/{reference}/delivered'), courier, async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.delivered(c.env, who, c.req.param('reference'), data));
  });
  app.post(`${COURIER}/:reference/claim`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/deliveries/{reference}/claim'), courier, async c =>
    c.json(await deliveries.claim(c.env, await viewer(c), c.req.param('reference'))));
  app.post(`${COURIER}/:reference/postpone`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/deliveries/{reference}/postpone'), courier, async c => {
    const { who, data } = await input(c);
    return c.json(await deliveries.postpone(c.env, who, c.req.param('reference'), data));
  });

  const pass: MiddlewareHandler<AppEnv> = async (_c, next) => { await next(); };
  const methods: [string, string[], MiddlewareHandler<AppEnv>][] = [
    [`${STAFF}/couriers`, ['GET', 'HEAD'], pass], [`${STAFF}/orders/:reference/courier`, ['PATCH'], pass], [`${STAFF}/orders/:reference/delivery-zone`, ['PATCH'], pass],
    [SETTINGS, ['GET', 'HEAD'], pass], [`${SETTINGS}/zones`, ['POST'], pass], [`${SETTINGS}/zones/:zone`, ['PATCH'], number('zone')],
    [`${SETTINGS}/start-points`, ['POST'], pass], [`${SETTINGS}/start-points/:point`, ['PATCH'], number('point')],
    [COURIER, ['GET', 'HEAD'], pass], [`${COURIER}/route`, ['POST'], pass], [`${COURIER}/start`, ['POST'], pass],
    [`${COURIER}/:reference/delivered`, ['POST'], pass], [`${COURIER}/:reference/claim`, ['POST'], pass], [`${COURIER}/:reference/postpone`, ['POST'], pass],
  ];
  for (const [path, allowed, guard] of methods) {
    app.all(path, guard, (c): never => {
      throw new ApiError(405, `The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '')}. Supported methods: ${allowed.join(', ')}.`, { Allow: allowed.join(', ') });
    });
  }
}
