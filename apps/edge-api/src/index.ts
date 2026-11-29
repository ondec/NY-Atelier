import { Hono } from 'hono';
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
