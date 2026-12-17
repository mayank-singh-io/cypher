import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Same mapping as tsconfig.json and scripts/aliases.mjs: india-pii is read from
    // source, so nothing has to be built before the tests run.
    alias: {
      'india-pii': fileURLToPath(new URL('./packages/detect/src/index.ts', import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
