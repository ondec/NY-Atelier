import type { Env } from './env';
import { isoUtc } from './db/dates';

// Only foundation-owned cleanup is active. Full D1 export/retention and domain cleanup are M11.
export async function scheduled(_event: ScheduledController, env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM rate_limit_counters WHERE expires_at<=?').bind(isoUtc()).run();
}
