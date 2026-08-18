/**
 * C1 enforcement, run against the BUILT bundle rather than the source, because
 * the built bundle is what ships and a dependency can add egress that no source
 * file of ours ever mentions.
 *
 * Detection never touches the network: no telemetry, no runtime model fetch, no
 * error reporting. This script is what makes that claim checkable by someone who
 * does not trust us, which is the only kind of claim worth making.
 *
 * The rules live in egress-rules.mjs so that every one of them has a
 * planted-violation test. See test/egress-gate.test.ts.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { scanHtml, scanManifest, scanSource } from './egress-rules.mjs';

const OUT = 'dist';
const failures = [];

const files = (await readdir(OUT)).filter((f) => f.endsWith('.js'));
if (files.length === 0) {
  console.error('ci:no-egress: no built JavaScript found. Run npm run build first.');
  process.exit(1);
}

for (const file of files) {
  failures.push(...scanSource(file, await readFile(join(OUT, file), 'utf8')));
}

// HTML too, since the dashboard shipped. A stylesheet link is egress.
const pages = (await readdir(OUT)).filter((f) => f.endsWith('.html'));
for (const file of pages) {
  failures.push(...scanHtml(file, await readFile(join(OUT, file), 'utf8')));
}
failures.push(...scanManifest(JSON.parse(await readFile(join(OUT, 'manifest.json'), 'utf8'))));

if (failures.length > 0) {
  console.error('\nci:no-egress FAILED\n');
  for (const f of failures) console.error(`  x ${f}`);
  console.error('');
  process.exit(1);
}

console.log(
  `ci:no-egress OK -- ${files.length} bundles, ${pages.length} page(s) and the manifest are egress-free`,
);
