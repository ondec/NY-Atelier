import { Hono } from 'hono';
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env, AppEnv } from './env';
import { registerCustomerRoutes } from './modules/customers/routes';
import { registerConsultationRoutes } from './modules/consultations/routes';
import { registerFinanceRoutes } from './modules/finance/routes';
import { registerPublicRoutes } from './modules/public/routes';
import { registerStaffRoutes } from './modules/staff/routes';
import { registerRecordRoutes } from './modules/records/routes';
import { registerOrderRoutes } from './modules/orders/routes';
import { registerProductionRoutes } from './modules/production/routes';
import { registerDeliveryRoutes } from './modules/deliveries/routes';
import { registerStudioRoutes } from './modules/studio/routes';
import { trustedBindingRequest } from './http/client-ip';
import { registerErrors } from './http/errors';
import { scheduled } from './cron';
import { consumeNotifications } from './notify/consumer';

const app = new Hono<AppEnv>();
registerErrors(app);
app.get('/healthz', c => c.json({ status: 'ok' }));

registerPublicRoutes(app);
registerCustomerRoutes(app);
registerStaffRoutes(app);
registerRecordRoutes(app);
registerOrderRoutes(app);
registerProductionRoutes(app);
registerDeliveryRoutes(app);
registerStudioRoutes(app);
registerConsultationRoutes(app);
registerFinanceRoutes(app);
export default Object.assign(app, { scheduled, queue: consumeNotifications });
export { StockLedger } from './stock/StockLedger';

// This named entrypoint has no public URL; only explicit service bindings can reach it.
export class InternalApi extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const trusted = trustedBindingRequest(request);
    if (!trusted) return Response.json({ message: 'Client identity unavailable.' }, { status: 503 });
    return app.fetch(trusted, this.env, this.ctx);
  }
}
