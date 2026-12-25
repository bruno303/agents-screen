import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const vscodeStub = fileURLToPath(new URL('./test/helpers/vscodeStub.cjs', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      vscode: vscodeStub,
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/helpers/isolateUserConfig.ts', 'test/helpers/resetVscodeStub.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage',
      include: ['src/**/*.ts'],
    },
  },
});
