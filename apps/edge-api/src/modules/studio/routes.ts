import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { laravelInput, phpIntval } from '../../http/laravel-input';
import { validateOrThrow } from '../../http/laravel-validator';
import { allows } from '../../http/permissions';
import { throttleRoute } from '../../http/route-limits';
import type { Permission } from '../../../../../packages/shared/permissions';
import { noStore, unauthorized, viewer } from '../orders/routes';
import { UUID_PATTERN } from '../public/validation';
import { CATALOGUE_CHANGED, loadCatalogue, serializeCatalogue, validateCatalogue, writeCatalogue } from './catalogue';
import * as sales from './sales';
import * as sizeCharts from './size-charts';
import * as transfers from './transfer';

const STAFF = '/api/demo/staff', STUDIO = '/api/demo/staff/studio';
// staff.desk (NY Office or NY Studio), then each route's own permissions.
const desk = (...permissions: Permission[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const principal = c.get('principal');
  if (!allows(principal, 'office') && !allows(principal, 'studio')) throw unauthorized();
  if (permissions.some(permission => !allows(principal, permission))) throw unauthorized();
  await next();
};
// staff.catalogue: anyone who sells or manages the catalogue may read it.
const catalogueReader: MiddlewareHandler<AppEnv> = async (c, next) => {
  const principal = c.get('principal');
  if (!allows(principal, 'sales') && !allows(principal, 'catalogue.manage')) throw unauthorized();
  await next();
};
const UUID = new RegExp('^' + UUID_PATTERN + '$');
const uuid: MiddlewareHandler<AppEnv> = async (c, next) => { if (!UUID.test(c.req.param('id') ?? '')) return c.notFound(); await next(); };
const number: MiddlewareHandler<AppEnv> = async (c, next) => { if (!/^\d+$/.test(c.req.param('backup') ?? '')) return c.notFound(); await next(); };
const input = async (c: Context<AppEnv>) => { const who = await viewer(c); return { who, data: await laravelInput(c) }; };
const json = (c: Context<AppEnv>, body: unknown, status: 200 | 201 = 200) => c.json(body as object, status);
const unsupported = (allowed: string[]) => (c: Context<AppEnv>): never => {
  throw new ApiError(405, `The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g, '')}. Supported methods: ${allowed.join(', ')}.`, { Allow: allowed.join(', ') });
};

export function registerStudioRoutes(app: Hono<AppEnv>) {
  // The shared catalogue: read by anyone who sells or manages it; changed only by catalogue managers.
  app.get(`${STUDIO}/catalogue`, noStore, requireAuth(), desk(), catalogueReader, async c => {
    await viewer(c);
    const loaded = await loadCatalogue(c.env);
    return json(c, loaded ? serializeCatalogue(loaded) : { initialized: false });
  });
  app.post(`${STUDIO}/catalogue/initialize`, noStore, requireAuth(), desk('catalogue.manage'), catalogueReader, async c => {
    const { data } = await input(c);
    await writeCatalogue(c.env, await validateCatalogue(data), null);
    return json(c, serializeCatalogue((await loadCatalogue(c.env))!));
  });
  app.post(`${STUDIO}/catalogue`, noStore, requireAuth(), desk('catalogue.manage'), catalogueReader, async c => {
    const { data } = await input(c);
    await validateOrThrow([['revision', ['required', 'integer', 'min:1']]], { data });
    const catalogue = await validateCatalogue(data);
    // Only if nobody else saved (or sold) since this device loaded it.
    const saved = await writeCatalogue(c.env, catalogue, phpIntval(data.revision));
    if (saved.revision === null) throw new ApiError(409, CATALOGUE_CHANGED);
    return json(c, serializeCatalogue((await loadCatalogue(c.env))!));
  });

  // WordPress transfers: owners and managers who run the team.
  app.post(`${STUDIO}/catalogue/transfer`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/studio/catalogue/transfer'), desk('studio', 'sales', 'catalogue.manage', 'team'), async c => {
    const { who, data } = await input(c);
    return json(c, await transfers.store(c.env, who, data));
  });
  app.post(`${STUDIO}/catalogue/transfer/:backup/undo`, number, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/studio/catalogue/transfer/{backup}/undo'), desk('studio', 'sales', 'catalogue.manage', 'team'), async c => {
    await viewer(c);
    return json(c, await transfers.undo(c.env, Number(c.req.param('backup'))));
  });

  // Sales at the NY Studio till.
  app.get(`${STUDIO}/sales`, noStore, requireAuth(), desk('studio', 'sales'), async c => { const { data } = await input(c); return json(c, await sales.index(c.env, data)); });
  app.post(`${STUDIO}/sales`, noStore, requireAuth(), throttleRoute('POST /api/demo/staff/studio/sales'), desk('studio', 'sales'), async c => {
    const { who, data } = await input(c);
    const saved = await sales.store(c.env, who, data);
    return json(c, saved.body, saved.status);
  });
  app.post(`${STUDIO}/sales/quote`, noStore, requireAuth(), desk('studio', 'sales'), async c => { const { data } = await input(c); return json(c, await sales.quote(c.env, data)); });
  // Before sales/{id}, so other methods on sales/quote get 405 rather than a missing sale.
  app.all(`${STUDIO}/sales/quote`, unsupported(['POST']));
  app.get(`${STUDIO}/sales/:id`, uuid, noStore, requireAuth(), desk('studio', 'sales'), async c => { await viewer(c); return json(c, await sales.show(c.env, c.req.param('id'))); });

  // Size charts published from NY Office.
  app.put(`${STAFF}/size-charts`, noStore, requireAuth(), throttleRoute('PUT /api/demo/staff/size-charts'), desk('catalogue.manage'), async c => {
    const raw = await c.req.text();
    const { data } = await input(c);
    return json(c, await sizeCharts.update(c.env, raw, data));
  });

  const pass: MiddlewareHandler<AppEnv> = async (_c, next) => { await next(); };
  const methods: [string, string[], MiddlewareHandler<AppEnv>][] = [
    [`${STUDIO}/catalogue`, ['GET', 'HEAD', 'POST'], pass], [`${STUDIO}/catalogue/initialize`, ['POST'], pass],
    [`${STUDIO}/catalogue/transfer`, ['POST'], pass], [`${STUDIO}/catalogue/transfer/:backup/undo`, ['POST'], number],
    [`${STUDIO}/sales`, ['GET', 'HEAD', 'POST'], pass], [`${STUDIO}/sales/:id`, ['GET', 'HEAD'], uuid], [`${STAFF}/size-charts`, ['PUT'], pass],
  ];
  for (const [path, allowed, guard] of methods) app.all(path, guard, unsupported(allowed));
}
