/**
 * Base-rate probe for sub-problem (b): negative-event + org/place co-occurrence.
 *
 * This is a measurement, not a detector. It makes NO judgement about whether any
 * firing is correct -- which is exactly why it needs no annotators and can be run
 * today, while the labelled evaluation in docs/layer3-scope.md cannot.
 *
 * The one question it answers: how often would such a rule fire on ordinary office
 * text? If the answer is "constantly", (b) is dead before anyone is asked to label
 * three hundred passages, and the probe has saved that entire cost.
 *
 * The decisive statistic is not the total. It is the share of documents containing
 * NOTHING SENSITIVE that would nevertheless fire. Those are the users the product
 * must not annoy, and a rule that reaches them is noise regardless of how well it
 * does on the positives.
 */
import { alias } from './aliases.mjs';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { isCleanDocument, loadCorpus } from './corpus.mjs';

// ---- pre-registered decision thresholds -------------------------------------
// Written down before the run, because a threshold chosen after seeing the number
// is not a threshold. Stated as kill conditions, so the probe is able to end (b)
// rather than merely describe it.
const KILL_IF_CLEAN_DOC_FIRING_RATE_ABOVE = 0.25;
const KILL_IF_FIRINGS_PER_KB_ABOVE = 1.0;

/** Characters either side of an ORG/PLACE span that count as "nearby". */
const WINDOW = 120;

/**
 * Candidate event lexicon.
 *
 * Deliberately the list a department would plausibly write, including the words
 * that are obviously common in office prose -- "inquiry", "audit", "recovery",
 * "penalty". Excluding them because they look risky would be tuning the probe to
 * produce the answer I expect, which is the opposite of the point.
 */
const EVENTS = [
  // employment
  'layoff', 'layoffs', 'retrenchment', 'termination', 'terminated', 'dismissal',
  'dismissed', 'suspension', 'suspended', 'resignation', 'absconding',
  // discipline
  'disciplinary', 'chargesheet', 'charge sheet', 'misconduct', 'censure',
  'inquiry', 'enquiry', 'investigation', 'show cause', 'explanation called',
  // legal and criminal
  'FIR', 'arrest', 'arrested', 'raid', 'seizure', 'prosecution', 'conviction',
  'custody', 'bail', 'summons', 'warrant',
  // financial
  'misappropriation', 'embezzlement', 'fraud', 'default', 'defaulted',
  'insolvency', 'bankruptcy', 'audit objection', 'recovery', 'penalty',
  'blacklist', 'blacklisted', 'debarment', 'debarred', 'irregularity',
  // clinical
  'diagnosis', 'diagnosed', 'admitted', 'terminal', 'psychiatric', 'positive',
  // security
  'breach', 'leak', 'leaked', 'compromise', 'compromised', 'unauthorised',
  'unauthorized', 'intrusion',
  // corruption
  'bribe', 'bribery', 'corruption', 'vigilance', 'trap',
];

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EVENT_RE = new RegExp(`\\b(?:${EVENTS.map(escape).join('|')})\\b`, 'gi');

// ---- load the engine --------------------------------------------------------
const bundled = await build({
  entryPoints: ['src/engine/index.ts'],
  alias,
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
const { detectAndResolve } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

// ---- gather ordinary text ---------------------------------------------------
const docs = await loadCorpus();

// The validator's sample is representative office prose at natural word
// frequencies, written for a different purpose, which makes it a useful second
// source that was not authored with this probe in mind.
const sampleSrc = await readFile('src/engine/policy/sample-text.ts', 'utf8');
const sampleBundle = await build({
  entryPoints: ['src/engine/policy/sample-text.ts'],
  alias,
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
const { SAMPLE_TEXT } = await import(
  `data:text/javascript;base64,${Buffer.from(sampleBundle.outputFiles[0].text).toString('base64')}`
);
void sampleSrc;

/**
 * Ordinary office prose that NAMES organisations and places.
 *
 * Added after the first run, which reported a 0% firing rate on clean sources and
 * meant nothing by it: 20 of 21 of those sources contained no ORG or PLACE at all,
 * because documents written to hold nothing sensitive turned out to hold no anchors
 * either. A denominator of two cannot measure a false-positive surface.
 *
 * This is the surface. Every passage names divisions, districts, courts, hospitals
 * or firms, and none contains anything that identifies a person.
 */
const proseFile = await readFile('test/probe/ordinary-office-prose.txt', 'utf8');
const ordinary = proseFile
  .split('---8<---')
  .slice(1)
  .map((t, i) => ({ name: `ordinary-prose-${String(i + 1).padStart(2, '0')}`, text: t.trim() }))
  .filter((d) => d.text.length > 0);

const sources = [
  ...docs.map((d) => ({
    name: d.name,
    text: d.text,
    bucket: isCleanDocument(d) ? 'corpus-clean' : 'corpus-labelled',
  })),
  { name: 'validator-sample-text', text: SAMPLE_TEXT, bucket: 'corpus-clean' },
  ...ordinary.map((d) => ({ ...d, bucket: 'ordinary-prose' })),
];

// ---- the probe --------------------------------------------------------------
const sentenceAround = (text, at) => {
  const start = Math.max(0, text.lastIndexOf('.', at) + 1, text.lastIndexOf('\n', at) + 1);
  const dot = text.indexOf('.', at);
  const nl = text.indexOf('\n', at);
  const ends = [dot, nl].filter((n) => n !== -1);
  const end = ends.length ? Math.min(...ends) : text.length;
  return text.slice(start, end);
};

const eventsIn = (s) => {
  EVENT_RE.lastIndex = 0;
  return [...new Set((s.match(EVENT_RE) ?? []).map((w) => w.toLowerCase()))];
};

let anchors = 0;
let firedWindow = 0;
let firedSentence = 0;
let chars = 0;
const byEvent = new Map();
const perDoc = [];
const examples = [];

for (const src of sources) {
  chars += src.text.length;
  const spans = detectAndResolve(src.text).filter(
    (f) => f.category === 'ORG' || f.category === 'PLACE',
  );

  let docWindow = 0;
  let docSentence = 0;

  for (const span of spans) {
    anchors += 1;
    const from = Math.max(0, span.start - WINDOW);
    const to = Math.min(src.text.length, span.end + WINDOW);
    const near = eventsIn(src.text.slice(from, to));
    const same = eventsIn(sentenceAround(src.text, span.start));

    if (near.length > 0) {
      firedWindow += 1;
      docWindow += 1;
      for (const w of near) byEvent.set(w, (byEvent.get(w) ?? 0) + 1);
    }
    if (same.length > 0) {
      firedSentence += 1;
      docSentence += 1;
      if (examples.length < 14) {
        examples.push({
          doc: src.name,
          bucket: src.bucket,
          anchor: `${span.category} "${span.text}"`,
          events: same.join(', '),
          sentence: sentenceAround(src.text, span.start).trim().replace(/\s+/g, ' ').slice(0, 118),
        });
      }
    }
  }

  perDoc.push({ ...src, spans: spans.length, docWindow, docSentence });
}

// ---- report -----------------------------------------------------------------
const kb = chars / 1024;
const bucketOf = (b) => perDoc.filter((d) => d.bucket === b);
const ordinaryDocs = bucketOf('ordinary-prose');
const corpusClean = bucketOf('corpus-clean');
const labelledDocs = bucketOf('corpus-labelled');
const fired = (list) => list.filter((d) => d.docSentence > 0);
const firedW = (list) => list.filter((d) => d.docWindow > 0);
const labelledFiring = fired(labelledDocs);

const line = (n = 78) => '-'.repeat(n);
const pct = (a, b) => (b === 0 ? '—' : `${Math.round((a / b) * 100)}%`);
const out = [];
const say = (s = '') => out.push(s);

say('CO-OCCURRENCE BASE-RATE PROBE  (sub-problem b)');
say(line());
say(`text scanned          ${kb.toFixed(1)} KB across ${sources.length} sources`);
say(`  ordinary prose      ${ordinaryDocs.length} passages naming orgs and places, nothing sensitive`);
say(`  corpus clean        ${corpusClean.length} sources with no labels`);
say(`  corpus labelled     ${labelledDocs.length} sources containing identifiers`);
say(`event lexicon         ${EVENTS.length} terms`);
say(`ORG/PLACE anchors     ${anchors}`);
say('');
say('No judgement is made here about whether any firing is correct. This counts.');
say('');

say('FIRING RATE');
say(line());
say(`  same sentence as an ORG/PLACE   ${firedSentence} of ${anchors} anchors  (${pct(firedSentence, anchors)})`);
say(`  within ${WINDOW} characters            ${firedWindow} of ${anchors} anchors  (${pct(firedWindow, anchors)})`);
say(`  firings per KB (sentence)       ${(firedSentence / kb).toFixed(2)}`);
say(`  firings per KB (window)         ${(firedWindow / kb).toFixed(2)}`);
say('');

// Diagnostic added after the first run returned a suspiciously clean result: a low
// firing rate means nothing if there are almost no anchors to fire on. The
// false-positive surface for this rule is ordinary text that NAMES organisations
// and places, so if the clean sources contain none, they cannot test it.
const anchorsIn = (list) => list.reduce((n, d) => n + d.spans, 0);
say('ANCHOR SUPPLY — can each bucket test the question at all?');
say(line());
say(`  ordinary prose      ${String(anchorsIn(ordinaryDocs)).padStart(3)} anchors across ${ordinaryDocs.length} passages`);
say(`  corpus clean        ${String(anchorsIn(corpusClean)).padStart(3)} anchors across ${corpusClean.length} sources   <- too few to measure anything`);
say(`  corpus labelled     ${String(anchorsIn(labelledDocs)).padStart(3)} anchors across ${labelledDocs.length} sources`);
say('');

say('THE DECISIVE NUMBER — ordinary prose that names orgs and places');
say(line());
say(`  ordinary passages that would fire, same sentence   ${fired(ordinaryDocs).length} of ${ordinaryDocs.length}  (${pct(fired(ordinaryDocs).length, ordinaryDocs.length)})`);
say(`  ordinary passages that would fire, ${WINDOW}-char window   ${firedW(ordinaryDocs).length} of ${ordinaryDocs.length}  (${pct(firedW(ordinaryDocs).length, ordinaryDocs.length)})`);
say(`  ordinary ANCHORS that would fire, same sentence    ${ordinaryDocs.reduce((n, d) => n + d.docSentence, 0)} of ${anchorsIn(ordinaryDocs)}  (${pct(ordinaryDocs.reduce((n, d) => n + d.docSentence, 0), anchorsIn(ordinaryDocs))})`);
say('');
say(`  labelled sources that would fire                   ${labelledFiring.length} of ${labelledDocs.length}  (${pct(labelledFiring.length, labelledDocs.length)})`);
say('');
say('  A rule is only worth building if these two rates separate. If ordinary work');
say('  fires as readily as sensitive work, the rule carries no information.');
say('');

if (byEvent.size > 0) {
  say('WHICH TERMS CARRY THE FIRINGS');
  say(line());
  for (const [word, n] of [...byEvent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    say(`  ${word.padEnd(22)} ${String(n).padStart(4)}`);
  }
  say('');
}

if (examples.length > 0) {
  say('A LOOK AT ACTUAL FIRINGS  (same-sentence)');
  say(line());
  for (const e of examples) {
    say(`  ${e.bucket.padEnd(15)} ${e.anchor}  <- ${e.events}`);
    say(`         ${e.doc}: ${e.sentence}`);
  }
  say('');
}

say('VERDICT AGAINST THE PRE-REGISTERED THRESHOLDS');
say(line());

// Both formulations are judged, which the first version of this failed to do: it
// computed the window rate and then applied the threshold only to the same-sentence
// rate, so an 80% figure passed without comment. The thresholds were registered in
// advance; applying them to both variants is not moving them.
const ordinaryFiredSentence = fired(ordinaryDocs).length;
const ordinaryFiredWindow = firedW(ordinaryDocs).length;
const rateSentence = ordinaryDocs.length === 0 ? 0 : ordinaryFiredSentence / ordinaryDocs.length;
const rateWindow = ordinaryDocs.length === 0 ? 0 : ordinaryFiredWindow / ordinaryDocs.length;

const verdictFor = (label, rate, perKbRate) => {
  const killRate = rate > KILL_IF_CLEAN_DOC_FIRING_RATE_ABOVE;
  const killDensity = perKbRate > KILL_IF_FIRINGS_PER_KB_ABOVE;
  say(`  ${label}`);
  say(
    `    ordinary-prose firing rate  ${(rate * 100).toFixed(0)}%  threshold ${
      KILL_IF_CLEAN_DOC_FIRING_RATE_ABOVE * 100
    }%   ${killRate ? 'EXCEEDED' : 'within'}`,
  );
  say(
    `    firings per KB              ${perKbRate.toFixed(2)}  threshold ${KILL_IF_FIRINGS_PER_KB_ABOVE.toFixed(
      2,
    )}   ${killDensity ? 'EXCEEDED' : 'within'}`,
  );
  say(`    -> ${killRate || killDensity ? 'CLOSED by the registered thresholds' : 'not closed'}`);
  say('');
  return killRate || killDensity;
};

const windowClosed = verdictFor(
  `${WINDOW}-character window`,
  rateWindow,
  firedWindow / kb,
);
const sentenceClosed = verdictFor('same sentence', rateSentence, firedSentence / kb);

// ---- added after the run, and labelled as such ------------------------------
say('DISCRIMINATION — a criterion I failed to pre-register');
say(line());
say('  The report text above has always said a rule is only worth building if the');
say('  two rates separate, but the registered thresholds only bounded absolute');
say('  noise. That omission is recorded rather than quietly corrected: the figures');
say('  below are post-hoc and are not being presented as a passed pre-registration.');
say('');
const ordAnchors = anchorsIn(ordinaryDocs);
const labAnchors = anchorsIn(labelledDocs);
const ordHitRate = ordAnchors === 0 ? 0 : ordinaryDocs.reduce((n, d) => n + d.docSentence, 0) / ordAnchors;
const labHitRate = labAnchors === 0 ? 0 : labelledDocs.reduce((n, d) => n + d.docSentence, 0) / labAnchors;
say(`  per-anchor firing, ordinary prose    ${(ordHitRate * 100).toFixed(1)}%  (${ordinaryDocs.reduce((n, d) => n + d.docSentence, 0)} of ${ordAnchors})`);
say(`  per-anchor firing, sensitive corpus  ${(labHitRate * 100).toFixed(1)}%  (${labelledDocs.reduce((n, d) => n + d.docSentence, 0)} of ${labAnchors})`);
say('');
if (ordHitRate >= labHitRate) {
  say('  Ordinary prose fires at least as often as sensitive prose. On this sample the');
  say('  signal carries no information, or carries it backwards.');
} else {
  say('  Sensitive prose fires more often, which is the direction a useful rule needs.');
}
say('');
say('  POWER: the firing counts are single digits in both buckets. Nothing here can');
say('  separate 5% from 2%. The same-sentence variant is therefore not vindicated by');
say('  escaping the thresholds -- it is unmeasured at this scale, which is a');
say('  different and less comfortable result than passing.');
say('');

say('WHAT THIS PROBE SETTLES');
say(line());
if (windowClosed) {
  say(`  The ${WINDOW}-character window formulation is CLOSED on real evidence: ${(rateWindow * 100).toFixed(0)}% of`);
  say('  ordinary office passages fire, carried by routine administrative vocabulary');
  say('  -- vigilance clearance, audit objection, recovery of advance, no inquiry');
  say('  pending. That is a gross result and needs no statistics.');
} else {
  say(`  The ${WINDOW}-character window formulation is not closed by these thresholds.`);
}
say('');
if (!sentenceClosed) {
  say('  The same-sentence formulation survives the thresholds but is UNEVALUATED: one');
  say('  firing in each bucket, and no discrimination visible. Settling it needs the');
  say('  labelled corpus in docs/layer3-scope.md, which needs annotators that are not');
  say('  available. So (b) stays closed -- now narrowed to a much smaller claim, and');
  say('  with a design constraint for anyone who revisits it: same sentence only,');
  say('  never a character window.');
}
say('');

say('LIMITS OF THIS PROBE');
say(line());
say(`  ${kb.toFixed(1)} KB is a small sample, and all of it is prose I wrote myself, so the`);
say('  absolute rates are indicative rather than reliable. What it can establish is a');
say('  gross result: a rule firing on most ordinary documents is not a marginal call.');
say('  The lexicon is also one plausible list, not the list; a department would write');
say('  its own, and a narrower one would fire less.');

const text = out.join('\n');
console.log(text);
