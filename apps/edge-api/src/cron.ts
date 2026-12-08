import type { Env } from './env';
import { isoUtc } from './db/dates';
import { alertNotificationFailures } from './notify/failures';
import { backupD1 } from './modules/operations/backup';

// Nightly housekeeping, opt-in D1 export/90-day R2 retention, and opaque failure alerts.
export async function scheduled(_event: ScheduledController, env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM rate_limit_counters WHERE expires_at<=?').bind(isoUtc()).run();
  await env.DB.prepare('DELETE FROM staff_sign_in_challenges WHERE expires_at<=?').bind(isoUtc()).run();
  await env.DB.batch([env.DB.prepare('DELETE FROM customer_passkey_ceremonies WHERE expires_at<=?').bind(isoUtc()),env.DB.prepare('UPDATE customer_sign_in_challenges SET delivery_payload=NULL,password_hash=NULL WHERE expires_at<=? OR consumed_at IS NOT NULL').bind(isoUtc())]);
  await env.DB.batch([env.DB.prepare('DELETE FROM staff_password_resets WHERE expires_at<=?').bind(isoUtc()),env.DB.prepare('DELETE FROM staff_mail_deliveries WHERE expires_at<=? OR NOT EXISTS (SELECT 1 FROM staff_activation_tokens a WHERE a.user_id=staff_mail_deliveries.user_id AND a.hash=staff_mail_deliveries.token_hash) AND NOT EXISTS (SELECT 1 FROM staff_password_resets r WHERE r.user_id=staff_mail_deliveries.user_id AND r.hash=staff_mail_deliveries.token_hash)').bind(isoUtc())]);
  try{await backupD1(env);}catch{console.error('D1 backup failed; operator alert pending.');}
  await alertNotificationFailures(env);
}
