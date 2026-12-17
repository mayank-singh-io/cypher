/**
 * Is the entropy threshold measured, or guessed?
 *
 * The Layer 2 density threshold started as a guess and calibration showed there was no
 * clean gap to find, so it became a stated coverage choice instead of a pretend
 * boundary. This does the same job for the secret-entropy rule, and reaches a harder
 * conclusion: for entropy the two populations are not merely overlapping, they are
 * INVERTED. Integrity hashes score higher than real secrets. So the honest output is not
 * a threshold that separates them -- no such number exists -- but a measurement of what
 * the cue requirement has to do on top of it.
 *
 * Populations, and why these:
 *
 *   NEGATIVES are real committed files, not invented text. Office prose is the wrong
 *   place to look for entropy false positives; code and lockfiles are where they live,
 *   and both are in this repository already.
 *
 *   POSITIVES are synthetic secret SHAPES. This is the honest weakness of the exercise
 *   and it is printed with the results: a randomly generated string is high-entropy by
 *   construction, so the positive side flatters the rule. It bounds the threshold from
 *   above (a real secret of that shape must not be rejected); it is not evidence that
 *   real secrets in the wild look like this.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

const ROOT = process.cwd();

// Reuse the shipped implementation rather than restating it, so the two cannot drift.
const bundled = await build({
  entryPoints: [join(ROOT, 'packages/detect/src/entropy.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
});
const { looksHex, secretCandidateRe, shannon } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

// The shipped numbers are scraped from source, so a stale verdict is impossible.
const patternsSource = await readFile(join(ROOT, 'packages/detect/src/patterns.ts'), 'utf8');
const scrape = (name) => {
  const m = patternsSource.match(new RegExp(`const ${name} = ([\\d.]+);`));
  if (!m) throw new Error(`could not find ${name} in patterns.ts`);
  return Number(m[1]);
};
const SHIPPED = {
  minLength: scrape('SECRET_MIN_LENGTH'),
  base64: scrape('SECRET_ENTROPY_MIN'),
  hex: scrape('SECRET_ENTROPY_MIN_HEX'),
};
const cueMatch = patternsSource.match(/const SECRET_CUE =\s*\n?\s*(\/.*\/i);/);
if (!cueMatch) throw new Error('could not find SECRET_CUE in patterns.ts');
// eslint-disable-next-line no-eval
const CUE = eval(cueMatch[1]);
const WINDOW = 60;

/** Deterministic, so this script's output is reproducible and reviewable. */
let seed = 20260819;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (alphabet, n) =>
  Array.from({ length: n }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const HEX = '0123456789abcdef';

const POSITIVES = [
  ['base64 32', pick(B64, 32)],
  ['base64 40', pick(B64, 40)],
  ['base64url 43', pick(B64URL, 43)],
  ['base64url 64', pick(B64URL, 64)],
  ['hex 32 (md5-shaped)', pick(HEX, 32)],
  ['hex 40 (sha1-shaped)', pick(HEX, 40)],
  ['hex 64 (sha256-shaped)', pick(HEX, 64)],
  ['alnum 30', pick('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 30)],
];

/** Strings that are not secrets and that a naive rule flags anyway. */
const KNOWN_TRAPS = [
  ['mod-36 alphabet (in checksums.ts)', '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  ['repeated pair', 'abababababababababababababababab'],
  ['single character', 'a'.repeat(32)],
  ['ascending digits', '0123456789012345678901234567890123'],
];

async function walk(dir, exts, out = []) {
  for (const e of await readdir(join(ROOT, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist'].includes(e.name)) continue;
    const rel = join(dir, e.name);
    if (e.isDirectory()) await walk(rel, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(rel);
  }
  return out;
}

/**
 * Only CLEAN corpus documents count as negatives.
 *
 * The first run of this script reported three false positives in office prose and
 * failed its own verdict. All three were the labelled secrets in eng-01 and eng-02 --
 * true positives being counted as noise. A document carrying a «CATEGORY:…» marker
 * contains something that is supposed to be found, so it cannot measure false
 * positives; the corpus already defines a clean document as one with no markers.
 */
const cleanCorpusDocs = [];
for (const f of await walk('test/corpus/docs', ['.txt'])) {
  const text = await readFile(join(ROOT, f), 'utf8');
  if (!text.includes('«')) cleanCorpusDocs.push(f);
}

const NEGATIVES = {
  'office prose (clean corpus docs)': cleanCorpusDocs,
  'repo source (src, scripts)': [...(await walk('src', ['.ts'])), ...(await walk('scripts', ['.mjs']))],
  'package-lock.json': ['package-lock.json'],
};

// Imported, not restated -- see secretCandidateRe in entropy.ts for why.
const candidateRe = secretCandidateRe;

async function collect(files, minLength) {
  const re = candidateRe(minLength);
  const out = [];
  let bytes = 0;
  for (const f of files) {
    const text = await readFile(join(ROOT, f), 'utf8');
    bytes += text.length;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const from = Math.max(0, m.index - WINDOW);
      const to = Math.min(text.length, m.index + m[0].length + WINDOW);
      out.push({ s: m[0], h: shannon(m[0]), hex: looksHex(m[0]), cue: CUE.test(text.slice(from, to)), file: f });
    }
  }
  return { candidates: out, kb: bytes / 1024 };
}

const passesEntropy = (c, base64Bar, hexBar) => c.h >= (c.hex ? hexBar : base64Bar);

const say = (s = '') => console.log(s);
const line = () => '-'.repeat(78);

say('ENTROPY CALIBRATION');
say(line());
say(`shipped   min length ${SHIPPED.minLength}, base64 bar ${SHIPPED.base64}, hex bar ${SHIPPED.hex}`);
say(`cue       ${CUE} within ${WINDOW} characters, REQUIRED`);
say('');
say('No percentage is invented. Negatives are real committed files; positives are');
say('synthetic shapes, which is stated as a limit rather than hidden.');
say('');

// ---------------------------------------------------------------- positives --
say('POSITIVE SHAPES — a real secret of this shape must not be rejected');
say(line());
for (const [name, value] of POSITIVES) {
  const h = shannon(value);
  const hex = looksHex(value);
  const bar = hex ? SHIPPED.hex : SHIPPED.base64;
  const admitted = value.length >= SHIPPED.minLength && h >= bar;
  say(
    `  ${(admitted ? 'admitted' : 'REJECTED').padEnd(9)} ${name.padEnd(24)} ` +
      `len ${String(value.length).padStart(3)}  ${h.toFixed(2)} bits/char  bar ${bar}${hex ? '  (hex)' : ''}`,
  );
}
const rejected = POSITIVES.filter(
  ([, v]) => !(v.length >= SHIPPED.minLength && shannon(v) >= (looksHex(v) ? SHIPPED.hex : SHIPPED.base64)),
);
say('');
say(`  ${POSITIVES.length - rejected.length} of ${POSITIVES.length} shapes admitted at the shipped bars`);
say('');

say('KNOWN TRAPS — high character diversity, not secret');
say(line());
for (const [name, value] of KNOWN_TRAPS) {
  const h = shannon(value);
  const overBar = h >= (looksHex(value) ? SHIPPED.hex : SHIPPED.base64);
  say(
    `  ${(overBar ? 'OVER the bar' : 'under').padEnd(13)} ${name.padEnd(34)} ${h.toFixed(2)} bits/char`,
  );
}
say('');
say('  Entropy does not stop the ones marked OVER. The cue requirement does, which is');
say('  the point: this rule is a cue rule with an entropy filter, not the reverse.');
say('');

// ---------------------------------------------------------------- negatives --
say('NEGATIVE POPULATIONS — real files, and what the rule would flag in them');
say(line());
let worst = 0;
for (const [name, files] of Object.entries(NEGATIVES)) {
  const { candidates, kb } = await collect(files, SHIPPED.minLength);
  const overBar = candidates.filter((c) => passesEntropy(c, SHIPPED.base64, SHIPPED.hex));
  const flagged = overBar.filter((c) => c.cue);
  worst = Math.max(worst, flagged.length);
  say(`  ${name}  —  ${files.length} file(s), ${kb.toFixed(0)} KB`);
  say(`    candidates at length >= ${SHIPPED.minLength} : ${candidates.length}`);
  say(`    ... over the entropy bar            : ${overBar.length}`);
  const share = overBar.length ? (100 * (1 - flagged.length / overBar.length)).toFixed(1) : '—';
  say(`    ... AND with a cue nearby = FLAGGED : ${flagged.length}`);
  say(`    the cue requirement removed         : ${share}% of what entropy admitted`);
  for (const f of flagged.slice(0, 5)) {
    say(`        ${f.h.toFixed(2)}  ${f.s.slice(0, 40)}${f.s.length > 40 ? '…' : ''}  [${f.file}]`);
  }
  say('');
}

// ------------------------------------------------------------ coverage curve --
say('COVERAGE CURVE — what the entropy bar alone buys, before the cue');
say(line());
say('  Read this as the reason the cue is required, not as a menu of good thresholds.');
say('');
const allNeg = [];
for (const files of Object.values(NEGATIVES)) {
  allNeg.push(...(await collect(files, SHIPPED.minLength)).candidates);
}
say('    bar   negatives over bar   of which cue-adjacent   positive shapes admitted');
for (const bar of [3.0, 3.2, 3.5, 4.0, 4.5, 5.0, 5.5]) {
  const over = allNeg.filter((c) => c.h >= bar);
  const withCue = over.filter((c) => c.cue);
  const pos = POSITIVES.filter(([, v]) => shannon(v) >= bar).length;
  say(
    `   ${bar.toFixed(1)}   ${String(over.length).padStart(17)}   ${String(withCue.length).padStart(20)}   ` +
      `${pos} of ${POSITIVES.length}`,
  );
}
say('');

// ------------------------------------------------------------------ verdict --
say('VERDICT');
say(line());
const criteria = [
  [`every positive shape admitted (${POSITIVES.length - rejected.length}/${POSITIVES.length})`, rejected.length === 0],
  [`nothing flagged in any negative population (${worst} flagged)`, worst === 0],
];
for (const [what, ok] of criteria) say(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`);
if (rejected.length) {
  for (const [name] of rejected) say(`        rejected shape: ${name}`);
}
say('');
say('LIMITS, stated rather than hidden');
say(line());
say('  1. There is no gap between the populations, and they are inverted: lockfile');
say('     integrity hashes measure ABOVE every real secret shape here. No entropy');
say('     threshold can separate them, so the threshold is not a boundary -- it is a');
say('     filter that reduces how much work the cue has to do.');
say('  2. The positives are synthetic. A generated random string is high-entropy by');
say('     construction, so the positive column is an upper bound on this rule, not');
say('     evidence about secrets in the wild.');
say('  3. A secret with no cue word near it is not detected at all, by design. The');
say('     corpus names that miss so the cost of the decision stays visible.');
say('  4. The negatives are this repository. They are real and committed, which beats');
say('     invented text, but they are three files-worth of one project.');

process.exitCode = criteria.every(([, ok]) => ok) ? 0 : 1;
