import type { D1Migration } from '@cloudflare/vitest-pool-workers';
import type { Env } from '../src/env';
declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env { TEST_MIGRATIONS: D1Migration[];
    LARAVEL_SANCTUM_FIXTURE: {
      bearer: string;
      user: { id: number; staff_role: string; staff_active: boolean };
      token: { id: number; tokenable_type: string; tokenable_id: number; token: string; abilities: string[]; expires_at: string };
    } }
}
