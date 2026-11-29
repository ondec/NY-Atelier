import type { Env } from './env';
import { isoUtc } from './db/dates';
import { alertNotificationFailures } from './notify/failures';

// Foundation cleanup and pending staff delivery alerts. Full backups/retention remain M11.
export async function scheduled(_event: ScheduledController, env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM rate_limit_counters WHERE expires_at<=?').bind(isoUtc()).run();
  await alertNotificationFailures(env);
}
