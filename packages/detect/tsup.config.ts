import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'es2022',
  // Detection must be byte-for-byte what the source says. No minifying, no renaming.
  minify: false,
  splitting: false,
  sourcemap: false,
});
