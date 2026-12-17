/**
 * Resolve `india-pii` to its source, for every esbuild call that bundles the engine.
 *
 * The package is a workspace member and the extension imports it by its published name,
 * but nothing here goes through its built `dist`: building and testing need no
 * pre-build step, and the shipped bundle is compiled from the source a reader can see.
 * `dist` exists for `npm pack` and publishing only. tsconfig.json and vitest.config.ts
 * carry the same mapping and must stay in step with this one.
 */
import { fileURLToPath } from 'node:url';

export const alias = {
  'india-pii': fileURLToPath(new URL('../packages/detect/src/index.ts', import.meta.url)),
};
