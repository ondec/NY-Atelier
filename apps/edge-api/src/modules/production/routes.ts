import type { Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { laravelInput } from '../../http/laravel-input';
import { allows } from '../../http/permissions';
import { throttleRoute } from '../../http/route-limits';
import type { Permission } from '../../../../../packages/shared/permissions';
import { markSeen } from '../orders/production';
import { noStore, unauthorized, viewer } from '../orders/routes';
import * as production from './service';

const BASE = '/api/demo/staff/production';
// NY Production has no NY Office access: the group needs staff.production, and changes need production.manage.
const can = (...permissions: Permission[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (permissions.some(permission => !allows(c.get('principal'), permission))) throw unauthorized();
  await next();
};
const desk = [noStore, requireAuth()] as const;

export function registerProductionRoutes(app: Hono<AppEnv>) {
  app.get(BASE, ...desk, can('production'), async c => c.json(await production.index(c.env, await viewer(c))));
  app.post(`${BASE}/seen`, ...desk, throttleRoute('POST /api/demo/staff/production/seen'), can('production'), async c => c.json(await markSeen(c.env, await viewer(c), 'production_seen_at')));
  app.get(`${BASE}/:reference`, ...desk, can('production'), async c => c.json(await production.show(c.env, await viewer(c), c.req.param('reference'))));
  app.patch(`${BASE}/:reference/tailor`, ...desk, throttleRoute('PATCH /api/demo/staff/production/{reference}/tailor'), can('production', 'production.manage'), async c => {
    const who = await viewer(c);
    return c.json(await production.assign(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  app.patch(`${BASE}/:reference/workflow`, ...desk, throttleRoute('PATCH /api/demo/staff/production/{reference}/workflow'), can('production', 'production.manage'), async c => {
    const who = await viewer(c);
    return c.json(await production.workflow(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  app.post(`${BASE}/:reference/return`, ...desk, throttleRoute('POST /api/demo/staff/production/{reference}/return'), can('production', 'production.manage'), async c => {
    const who = await viewer(c);
    return c.json(await production.sendBack(c.env, who, c.req.param('reference'), await laravelInput(c)));
  });
  app.post(`${BASE}/:reference/to-reception`, ...desk, throttleRoute('POST /api/demo/staff/production/{reference}/to-reception'), can('production', 'production.manage'), async c =>
    c.json(await production.handToFrontDesk(c.env, await viewer(c), c.req.param('reference'))));

  const methods: [string, string[]][] = [
    [BASE, ['GET', 'HEAD']], [`${BASE}/seen`, ['POST']], [`${BASE}/:reference`, ['GET', 'HEAD']], [`${BASE}/:reference/tailor`, ['PATCH']],
    [`${BASE}/:reference/workflow`, ['PATCH']], [`${BASE}/:reference/return`, ['POST']], [`${BASE}/:reference/to-reception`, ['POST']],
  ];
  for (const [path, allowed] of methods) {
    app.all(path, (c): never => {
      throw new ApiError(405, `The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '')}. Supported methods: ${allowed.join(', ')}.`, { Allow: allowed.join(', ') });
    });
  }
}
