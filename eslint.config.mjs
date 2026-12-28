import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-e2e/**',
      'coverage/**',
      '.scannerwork/**',
      'node_modules/**',
      '.vscode-test/**',
      '.fixtures/**',
      '.npm-cache/**',
      '.opencode/**',
      '*.vsix',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.mts', '**/*.cts'],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      'no-console': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Build tooling and the CommonJS test helper run in Node, not in the
    // extension host, so they need the Node globals.
    files: ['**/*.mjs', '**/*.cjs', '**/*.mts', '**/*.cts'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // The bundle regression test drives the built artifact through a stubbed
    // vscode module, which needs loosely typed handlers.
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
