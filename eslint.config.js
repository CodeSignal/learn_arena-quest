import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'spikes/**',
      'design-system/**',
      'apps/workspace/public/design-system/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    files: [
      'apps/game/**/*.{ts,tsx}',
      'apps/workspace/**/*.{ts,tsx}',
      'snapshots/*/src/**/*.ts',
      'infrastructure/nginx/tool-hooks/*.js',
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // The server module's files are plain scripts that share one global scope:
    // a function defined in one is used in another, and Nakama finds some by name.
    files: ['packages/nakama-runtime/src/[0-9]*.ts'],
    languageOptions: { sourceType: 'script' },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { vars: 'local' }],
    },
  },
  {
    files: [
      'apps/workspace-api/**/*.ts',
      'packages/**/*.ts',
      'tests/**/*.ts',
      'snapshots/*/*.config.ts',
      'scripts/**/*.js',
      'infrastructure/**/*.mjs',
      '*.config.ts',
      '*.config.js',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
);
