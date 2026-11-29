import { createRequire } from 'node:module';
const require = createRequire(new URL('./apps/edge-api/package.json', import.meta.url));
const tseslint = require('typescript-eslint');

// This root config includes shared code in the same ESLint base path as the API.
export default tseslint.config(
  { ignores: ['**/node_modules/**', 'apps/edge-api/.wrangler/**', 'apps/edge-api/src/db/migrations/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } },
);
