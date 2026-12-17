import { alias } from './aliases.mjs';
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const OUT = 'dist';

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const common = {
  bundle: true,
  target: 'chrome111',
  logLevel: 'info',
  // C1: models and data ship bundled. Nothing is ever fetched at runtime, so
  // there is no external entry point to leave unmarked.
  external: [],
  alias,
  legalComments: 'none',
};

// Content scripts cannot be ES modules, so both worlds build as IIFEs.
await build({
  ...common,
  entryPoints: { 'main-world': 'src/interceptor/main-world.ts' },
  outdir: OUT,
  format: 'iife',
});

await build({
  ...common,
  entryPoints: { content: 'src/content/index.ts' },
  outdir: OUT,
  format: 'iife',
});

// The preview bundle: dialog and user rules only. Never holds the vault, and is
// the one bundle permitted to write to storage.
await build({
  ...common,
  entryPoints: { preview: 'src/content/preview.ts' },
  outdir: OUT,
  format: 'iife',
});

// The stats bundle: counts only. Writes to storage, never holds the vault.
await build({
  ...common,
  entryPoints: { stats: 'src/content/stats.ts' },
  outdir: OUT,
  format: 'iife',
});

// The dashboard page script. An extension page, not a content script.
await build({
  ...common,
  entryPoints: { dashboard: 'src/dashboard/main.ts' },
  outdir: OUT,
  format: 'iife',
});

// Warn-only bundle for recognised hosts we do not cover. No hook, no engine.
await build({
  ...common,
  entryPoints: { 'warn-only': 'src/content/warn-only.ts' },
  outdir: OUT,
  format: 'iife',
});

// The service worker is declared type: module, so it may be ESM.
await build({
  ...common,
  entryPoints: { background: 'src/background/service-worker.ts' },
  outdir: OUT,
  format: 'esm',
});

await cp('public', OUT, { recursive: true });

console.log(`\nbuilt -> ${OUT}/  (load unpacked from there)`);
