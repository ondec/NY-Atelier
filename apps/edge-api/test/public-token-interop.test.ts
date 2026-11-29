import { env } from 'cloudflare:test';
import { expect,it } from 'vitest';
import { replyToken } from '../src/modules/public/notice';
it('preserves existing Laravel appointment HMAC links using the literal base64-prefixed app key',async()=>{
  const fixture=env.LARAVEL_SANCTUM_FIXTURE.appointment;
  const generated=await replyToken(fixture.id,fixture.key);
  // Never include the generated link token or key in assertion diffs/reports.
  expect(generated===fixture.token).toBe(true);
});
