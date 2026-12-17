/**
 * Calibration for the codename-breadth threshold.
 *
 * The threshold started as a guess: 2 hits per KB, chosen after noticing that
 * "the" appeared about five times per KB in one hand-written sample. That is one
 * data point against one string, which is not calibration.
 *
 * This measures the actual separation. A usable threshold has to sit in a gap
 * between two populations -- plausible codenames, which should appear ~0 times per
 * KB of unrelated office text, and ordinary words, which should appear far above.
 * It reports the frequency of both in the validator's own sample AND in the 40
 * document corpus, because the validator ships with the sample and has to behave
 * the same way on real text.
 */
import { alias } from './aliases.mjs';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { loadCorpus } from './corpus.mjs';

const bundled = await build({
  entryPoints: ['src/engine/policy/validate.ts'],
  alias,
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

// The validator's own sample, imported rather than re-parsed so the two cannot drift.
const sampleBundle = await build({
  entryPoints: ['src/engine/policy/sample-text.ts'],
  alias,
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
const { SAMPLE_TEXT: SMOKE } = await import(
  `data:text/javascript;base64,${Buffer.from(sampleBundle.outputFiles[0].text).toString('base64')}`
);
const source = await readFile('src/engine/policy/validate.ts', 'utf8');

const docs = await loadCorpus();
const CORPUS = docs.map((d) => d.text).join('\n\n');

/** Words a department would never use as a codename. Must be well above threshold. */
const COMMON = [
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'been', 'have', 'will',
  'file', 'office', 'order', 'number', 'dated', 'reference', 'against', 'report',
];

/** Plausible real codenames. Must be at or near zero. */
const CODENAMES = [
  'Setu', 'Kite', 'Hansa', 'Riverfront', 'Silver Kite', 'Gomti Riverfront',
  'Chakra', 'Vajra', 'Prayaas', 'Udaan', 'Sankalp', 'Nirman', 'K9', 'Zephyr',
];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function perKb(literal, text, ignoreCase) {
  const re = new RegExp(`\\b${escape(literal)}\\b`, ignoreCase ? 'gi' : 'g');
  const hits = (text.match(re) ?? []).length;
  return hits / (text.length / 1024);
}

function summarise(label, words, text, ignoreCase) {
  const rows = words
    .map((w) => ({ w, rate: perKb(w, text, ignoreCase) }))
    .sort((a, b) => a.rate - b.rate);
  const rates = rows.map((r) => r.rate);
  return {
    label,
    rows,
    min: Math.min(...rates),
    max: Math.max(...rates),
  };
}

const report = [];
const say = (s = '') => report.push(s);

say('TERM BREADTH CALIBRATION');
say('-'.repeat(78));
say(`validator sample   ${(SMOKE.length / 1024).toFixed(2)} KB`);
say(`corpus             ${(CORPUS.length / 1024).toFixed(2)} KB across ${docs.length} documents`);
say('');
say('Case-insensitive throughout, since that is the worst case for a short literal.');
say('');

for (const [name, text] of [
  ['VALIDATOR SAMPLE', SMOKE],
  ['CORPUS', CORPUS],
]) {
  const common = summarise('common words', COMMON, text, true);
  const codenames = summarise('codenames', CODENAMES, text, true);

  say(name);
  say('-'.repeat(78));
  say(`  codenames      max ${codenames.max.toFixed(2)} per KB   (want ~0)`);
  say(`  common words   min ${common.min.toFixed(2)} per KB   max ${common.max.toFixed(2)} per KB`);
  // There is no clean gap to find, so the honest output is a coverage curve: how
  // many ordinary words each candidate threshold would refuse. Reporting a
  // "separates: YES" against a population that includes words absent from the text
  // would be a made-up verdict.
  say('  threshold      common words caught');
  for (const t of [0.5, 1, 2, 3]) {
    const caught = common.rows.filter((r) => r.rate > t).length;
    say(`    ${String(t).padStart(4)}/KB      ${caught} of ${common.rows.length}`);
  }
  say('');
  say('  quietest common words present (nothing below these can be caught):');
  for (const r of common.rows.filter((r) => r.rate > 0).slice(0, 4)) {
    say(`    ${r.w.padEnd(12)} ${r.rate.toFixed(2)} per KB`);
  }
  const absent = common.rows.filter((r) => r.rate === 0);
  if (absent.length > 0) {
    say(`  common words ABSENT from this text, so uncatchable at any threshold:`);
    say(`    ${absent.map((r) => r.w).join(', ')}`);
  }
  const noisy = codenames.rows.filter((r) => r.rate > 0);
  if (noisy.length > 0) {
    say('  codenames that are NOT absent (these bound the threshold from below):');
    for (const r of noisy) say(`    ${r.w.padEnd(16)} ${r.rate.toFixed(2)} per KB`);
  } else {
    say('  every codename tested is absent from this text (rate 0.00).');
  }
  say('');
}

// The shipped threshold, read from source so this cannot drift either.
const thresholdMatch = source.match(/const MAX_TERM_HITS_PER_KB = ([\d.]+);/);
const shipped = Number(thresholdMatch?.[1] ?? NaN);

const smokeCommonMin = summarise('c', COMMON, SMOKE, true).min;
const corpusCommonMin = summarise('c', COMMON, CORPUS, true).min;
const smokeCodeMax = summarise('n', CODENAMES, SMOKE, true).max;
const corpusCodeMax = summarise('n', CODENAMES, CORPUS, true).max;

const smokeCommon = summarise('c', COMMON, SMOKE, true);
const caught = smokeCommon.rows.filter((r) => r.rate > shipped);
const missed = smokeCommon.rows.filter((r) => r.rate <= shipped);

say('VERDICT');
say('-'.repeat(78));
say(`  shipped threshold        ${shipped} per KB`);
say(`  codename rate (max)      ${Math.max(smokeCodeMax, corpusCodeMax).toFixed(2)} per KB`);
say(`  common words caught      ${caught.length} of ${smokeCommon.rows.length}`);
say(`  common words missed      ${missed.map((r) => r.w).join(', ') || 'none'}`);
say('');
const aboveCodenames = shipped > Math.max(smokeCodeMax, corpusCodeMax);
say(`  above every codename     ${aboveCodenames ? 'YES' : 'NO'}   (a codename must never be refused)`);
say('');
say('  Two limits worth stating rather than hiding:');
say('');
say('  1. There is no clean gap between the populations. Codenames measure exactly');
say('     zero and ordinary words run continuously upward, so the threshold is a');
say('     coverage choice and the number above is what that choice buys.');
say('  2. Only this sample is consulted at runtime. A literal common in the world');
say('     but absent here cannot be caught at any threshold. The check is a net,');
say('     not a proof; the allow-list floor guards the direction where being wrong');
say('     costs protection rather than noise.');

const ok = aboveCodenames;

const text = report.join('\n');
console.log(text);
await readFile('package.json'); // keep the import list honest
process.exitCode = ok ? 0 : 1;
