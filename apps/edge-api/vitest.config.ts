import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';
import { execFileSync } from 'node:child_process';

// Generate an ephemeral token with Laravel itself, kept in memory and never committed.
const sanctumFixture = JSON.parse(execFileSync('php', ['../../scripts/contract-recorder/sanctum-fixture.php'], {
  env: { ...process.env, APP_ENV: 'testing', DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:', DB_URL: '' },
  stdio: ['ignore', 'pipe', 'ignore'],
}).toString());

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: { bindings: { TEST_MIGRATIONS: await readD1Migrations('./src/db/migrations'), APP_ENV: 'test', LARAVEL_SANCTUM_FIXTURE: sanctumFixture } },
  })],
  test: { setupFiles: ['./test/setup.ts'], fileParallelism: false, sequence: { concurrent: false } },
}));
