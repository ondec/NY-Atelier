import { Hono } from 'hono';
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './env';
import { trustedBindingRequest } from './http/client-ip';
import type { AppEnv } from './env';
import { registerErrors } from './http/errors';
import { scheduled } from './cron';
import { consumeNotifications } from './notify/consumer';

const app = new Hono<AppEnv>();
registerErrors(app);
app.get('/healthz', c => c.json({ status: 'ok' }));

// Domain routes arrive one reviewed module at a time; no placeholder success responses.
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
