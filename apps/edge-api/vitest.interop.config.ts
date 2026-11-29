import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import { workersConfig } from './vitest.config';

export default defineConfig(async () => {
  // Only this opt-in suite needs PHP/composer. Its token stays in memory, outside test reports.
  const fixture = JSON.parse(execFileSync('php', ['../../scripts/contract-recorder/sanctum-fixture.php'], {
    env: { ...process.env, APP_ENV: 'testing', DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:', DB_URL: '' },
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString());
  const config = await workersConfig({ LARAVEL_SANCTUM_FIXTURE: fixture });
  return { ...config, test: { ...config.test, include: ['test/sanctum-interop.test.ts'], exclude: [] } };
});
