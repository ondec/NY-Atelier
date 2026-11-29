import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export async function workersConfig(bindings: Record<string, unknown> = {}) {
  return {
    plugins: [cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: { bindings: { TEST_MIGRATIONS: await readD1Migrations('./src/db/migrations'), APP_ENV: 'test', ...bindings } },
    })],
    test: {
      include: ['test/**/*.test.ts'],
      exclude: ['test/sanctum-interop.test.ts'],
      setupFiles: ['./test/setup.ts'], fileParallelism: false, sequence: { concurrent: false },
    },
  };
}

// Core Worker tests never spawn PHP or load the Laravel application.
export default defineConfig(() => workersConfig());
