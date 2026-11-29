import tseslint from 'typescript-eslint';
export default tseslint.config(
  { ignores: ['.wrangler/**', 'node_modules/**', 'src/db/migrations/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } },
);
