import { env, createScheduledController } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { scheduled } from '../src/cron';

it('prunes expired exact rate-limit rows and keeps active counters', async () => {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO rate_limit_counters (key,hits,expires_at) VALUES (?,?,?)').bind('expired', 5, '2000-01-01T00:00:00.000Z'),
    env.DB.prepare('INSERT INTO rate_limit_counters (key,hits,expires_at) VALUES (?,?,?)').bind('active', 2, '2999-01-01T00:00:00.000Z'),
  ]);
  await scheduled(createScheduledController({ cron: '0 2 * * *' }), env);
  const { results } = await env.DB.prepare('SELECT key,hits FROM rate_limit_counters').all();
  expect(results).toEqual([{ key: 'active', hits: 2 }]);
});
