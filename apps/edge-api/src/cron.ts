import type { Env } from './env';
import { isoUtc } from './db/dates';
import { alertNotificationFailures } from './notify/failures';

// Foundation cleanup and pending staff delivery alerts. Full backups/retention remain M11.
export async function scheduled(_event: ScheduledController, env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM rate_limit_counters WHERE expires_at<=?').bind(isoUtc()).run();
  await env.DB.batch([env.DB.prepare('DELETE FROM customer_passkey_ceremonies WHERE expires_at<=?').bind(isoUtc()),env.DB.prepare('UPDATE customer_sign_in_challenges SET delivery_payload=NULL,password_hash=NULL WHERE expires_at<=? OR consumed_at IS NOT NULL').bind(isoUtc())]);
  await alertNotificationFailures(env);
}
