/**
 * G3 — the false-positive report.
 *
 * Raw counts only. No headline percentage, because a rate computed from forty
 * documents is a claim wearing evidence's clothes: someone will read "4.7%" in a
 * procurement meeting as a property of the software. Counts plus the committed
 * corpus let a reader disagree with us using our own inputs.
 *
 * Every false positive and every miss is listed individually. The categories are
 * grouped by how much structural evidence stands behind them and the groups are
 * never summed together, because an aggregate that mixes Verhoeff-confirmed
 * Aadhaar with regex-only PAN describes neither and flatters the weaker one.
 */
import { alias } from './aliases.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import {
  COVERAGE_FLOOR,
  COVERED,
  EVIDENCE_CLASS,
  EVIDENCE_NOTE,
  isCleanDocument,
  loadCorpus,
  scoreCorpus,
} from './corpus.mjs';

const bundled = await build({
  entryPoints: ['src/engine/index.ts'],
  alias,
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
const { DETECTORS, PolicyDetector, detect, validatePolicy } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`
);

// Government Mode is scored like any other detector: the example department policy
// is loaded and appended to the stack, so the report shows what a department's own
// rules actually buy and what its allow list actually costs.
const policyRaw = JSON.parse(await readFile('policies/pwd-lucknow.example.json', 'utf8'));
const validatedPolicy = validatePolicy(policyRaw);
const policyDetector = new PolicyDetector(validatedPolicy);
const stack = [...DETECTORS, policyDetector];

const docs = await loadCorpus();

// Allow-list removals are collected per document as we score, because the report
// has to name what each entry took away.
const allowDropped = [];
const detectFn = (text) => {
  const doc = docs.find((d) => d.text === text);
  const { findings, allowListDropped } = detect(text, stack, policyDetector.allow);
  for (const f of allowListDropped) allowDropped.push({ doc: doc ? doc.name : '?', finding: f });
  return findings;
};

const { all, perDoc } = scoreCorpus(docs, detectFn);

const chars = docs.reduce((n, d) => n + d.text.length, 0);
const line = (n = 78) => '-'.repeat(n);
const out = [];
const say = (s = '') => out.push(s);

const countBy = (rows, pick) => {
  const m = new Map();
  for (const r of rows) m.set(pick(r), (m.get(pick(r)) ?? 0) + 1);
  return m;
};

const tpBy = countBy(all.tp, (r) => r.finding.category);
const fpBy = countBy(all.fp, (r) => r.finding.category);
// The number that actually measures annoyance. A false positive the user never
// sees costs nothing: it is substituted, the answer returns, the value is
// restored. Only a SURFACED false positive interrupts anybody.
const surfacedFp = all.fp.filter((r) => r.finding.severity !== 'low');
const fpShownBy = countBy(surfacedFp, (r) => r.finding.category);
const fnBy = countBy(all.fn, (r) => r.label.category);
const miscatBy = countBy(all.miscat, (r) => r.label.category);
const partialBy = countBy(all.partial, (r) => r.label.category);
const labelledBy = countBy(
  docs.flatMap((d) => d.spans),
  (s) => s.category,
);

say('CYPHER DETECTION REPORT');
say(line());
say(`corpus        ${docs.length} documents, ${chars.toLocaleString('en-IN')} characters`);
say('engine        Layer 1 (patterns + checksums) + Layer 2 (gazetteer + anchors)');
say(`              + Government Mode: ${policyDetector.ruleCount} rules from "${policyRaw.department}"`);
if (validatedPolicy.problems.length > 0) {
  say('');
  say('POLICY PROBLEMS — reported, never silently dropped');
  for (const pr of validatedPolicy.problems) say(`  x ${pr.where}: ${pr.message}`);
}
say(`clean docs    ${docs.filter(isCleanDocument).length} carry no labels and must produce nothing`);
say('');
say('No percentage is published. Counts are raw and the corpus is committed, so');
say('these numbers can be rerun and disputed. Every FP and every miss is listed.');
say('');
say('"FP" counts every false positive. "FP shown" counts the ones a human is');
say('actually interrupted by. The gap between the two columns is deliberate: a');
say('demoted finding is still substituted and still restored, so it costs the user');
say('nothing visible. Read the second column when judging noise.');
say('');
say('"mislab" means the value WAS substituted, under the wrong token name; it never');
say('left the machine. "partial" means a labelled span was only fractionally');
say(`covered (under ${Math.round(COVERAGE_FLOOR * 100)}%), which is a leak wearing the`);
say('clothes of a detection, and is counted as a miss rather than as protection.');
say('');

function group(title, cls, note) {
  const cats = [...COVERED].filter((c) => EVIDENCE_CLASS[c] === cls).sort();
  say(title);
  if (note) say(`  ${note}`);
  say(line());
  say('  category      labelled  correct  mislab  partial   FP  FP shown   missed   evidence');
  let agg = { labelled: 0, tp: 0, miscat: 0, partial: 0, fp: 0, fpShown: 0, fn: 0 };
  const row5 = (name, r, note) =>
    say(
      `  ${name.padEnd(12)}  ${String(r.labelled).padStart(8)}  ${String(r.tp).padStart(7)}  ` +
        `${String(r.miscat).padStart(6)}  ${String(r.partial).padStart(7)}  ` +
        `${String(r.fp).padStart(3)}  ${String(r.fpShown).padStart(8)}  ` +
        `${String(r.fn).padStart(6)}   ${note}`,
    );
  for (const c of cats) {
    const row = {
      labelled: labelledBy.get(c) ?? 0,
      tp: tpBy.get(c) ?? 0,
      miscat: miscatBy.get(c) ?? 0,
      partial: partialBy.get(c) ?? 0,
      fp: fpBy.get(c) ?? 0,
      fpShown: fpShownBy.get(c) ?? 0,
      fn: fnBy.get(c) ?? 0,
    };
    for (const k of Object.keys(agg)) agg[k] += row[k];
    row5(c, row, EVIDENCE_NOTE[c]);
  }
  row5('SUBTOTAL', agg, '');
  say('');
  return agg;
}

const checksum = group(
  'CHECKSUM-VALIDATED CATEGORIES',
  'checksum',
  'A structural check confirms or rejects every match.',
);
const structure = group(
  'STRUCTURE-ONLY CATEGORIES  — reported separately, never blended above',
  'structure-only',
  'No checksum exists for these. The regex, plus at most a documented format',
);
const selfId = group(
  'SELF-IDENTIFYING CATEGORIES',
  'self-identifying',
  'The format itself is the evidence (PEM armour, vendor prefix, base64url triple).',
);
const gazetteer = group(
  'GAZETTEER CATEGORIES  (Layer 2)  — reported separately again',
  'gazetteer',
  'No format at all. An anchor vouches for the span: honorific, designation, known',
);
const department = group(
  'DEPARTMENT-SUPPLIED CATEGORIES  (Government Mode)',
  'department',
  'Declared by the department in its own policy file. Its accuracy is the',
);
const entropy = group(
  'ENTROPY HEURISTIC  — the weakest evidence here, reported alone',
  'entropy',
  'No format and no checksum. A character-diversity score over a threshold, plus a',
);

say('WHY THESE SUBTOTALS ARE NOT ADDED TOGETHER');
say(line());
say('  Aadhaar false positives are bounded by Verhoeff: a wrong twelve-digit number');
say('  is rejected outright. PAN false positives are bounded by nothing comparable.');
say('  One number covering both would describe neither, and would make the weaker');
say('  detector look as good as the stronger one.');
say('');

// ---- PAN, on its own, because it is the weakest detector we ship -------------
const panFp = all.fp.filter((r) => r.finding.category === 'PAN');
const panTp = all.tp.filter((r) => r.finding.category === 'PAN');
say('PAN — REPORTED ON ITS OWN');
say(line());
const panFpShown = panFp.filter((r) => r.finding.severity !== 'low');
say(
  `  labelled ${labelledBy.get('PAN') ?? 0}   correct ${panTp.length}   ` +
    `false positives ${panFp.length}   of which surfaced ${panFpShown.length}`,
);
say('');
say('  PAN has no published checksum. The tenth character is a check digit but the');
say('  algorithm is not public, so the only structural evidence available is the 4th');
say('  character holder-type code (one of A B C F G H J L P T). A PAN-shaped string');
say('  whose 4th character is in that set is indistinguishable from a real PAN.');
say('');
const panValidated = panFp.filter((r) => r.finding.validated === true);
const panUnvalidated = panFp.filter((r) => r.finding.validated !== true);
say('  of those false positives, by the holder-type rule alone:');
say(`    ${panValidated.length} passed it  (indistinguishable from a real PAN on structure)`);
say(`    ${panUnvalidated.length} failed it  (4th character outside the documented set)`);
say('');
say('  Structure alone therefore could not have suppressed all of them. What does is');
say('  a nearby cue -- the word PAN, "permanent account", "assessee". Without one the');
say('  match is demoted to low: still substituted, still restored, never surfaced.');
say('  Protection is unchanged; the interruption is what goes away.');
if (panFp.length > 0) {
  say('');
  for (const r of panFp) {
    const tag = r.finding.validated === true ? 'holder-type OK ' : 'holder-type bad';
    const shown = r.finding.severity === 'low' ? 'silent ' : 'SHOWN  ';
    say(`    ${r.doc.padEnd(24)} ${shown} ${tag}  "${r.finding.text}"`);
  }
}
say('');

// ---- detection rules ---------------------------------------------------------
const realRows = [...all.tp, ...all.miscat, ...all.partial];
const ruleIds = [...new Set([...realRows, ...all.fp].map((r) => r.finding.detector))].sort();

say('DETECTION RULES — what each rule actually contributed');
say(line());
say('  rule                            matched  correct  mislab  partial   FP  FP shown');
for (const id of ruleIds) {
  const of = (rows) => rows.filter((r) => r.finding.detector === id).length;
  const fpRows = all.fp.filter((r) => r.finding.detector === id);
  say(
    `  ${id.padEnd(30)}  ${String(of(realRows) + fpRows.length).padStart(7)}  ` +
      `${String(of(all.tp)).padStart(7)}  ${String(of(all.miscat)).padStart(6)}  ` +
      `${String(of(all.partial)).padStart(7)}  ${String(fpRows.length).padStart(3)}  ` +
      `${String(fpRows.filter((r) => r.finding.severity !== 'low').length).padStart(8)}`,
  );
}
say('');

// ---- suppression rules -------------------------------------------------------
const suppressed = [...realRows, ...all.fp].filter((r) => r.finding.suppressedBy);
const suppressionIds = [...new Set(suppressed.map((r) => r.finding.suppressedBy))].sort();
const isNoise = (r) => all.fp.includes(r);

say('SUPPRESSION RULES — rules that lower severity instead of detecting');
say(line());
say('  Reported apart from detection rules, and held to a harder standard. A');
say('  detection rule that misfires produces noise, which is annoying. A suppression');
say('  rule that misfires hides a real finding from the person who needed to see it,');
say('  which is the failure this product exists to prevent. The last column is');
say('  therefore the one that matters, and it is expected to stay at zero.');
say('');
// Demoted is not the same as silenced. A high-to-medium demotion is still
// surfaced, so it hides nothing; only a demotion that lands on 'low' removes the
// finding from the user's view. Counting every demotion as a hidden finding
// overstates the cost, which is its own kind of dishonesty.
const isSilenced = (r) => r.finding.severity === 'low';

say('  Inferred suppressions: the engine decided, on its own, to demote. The last');
say('  column must be zero -- these are guesses, and a wrong guess hides a real value.');
say('');
say('  rule                                    demoted  still shown  noise silenced  REAL SILENCED');
if (suppressionIds.length === 0) say('  none in effect');
for (const id of suppressionIds) {
  const rows = suppressed.filter((r) => r.finding.suppressedBy === id);
  const shown = rows.filter((r) => !isSilenced(r)).length;
  const silenced = rows.filter(isSilenced);
  const noise = silenced.filter(isNoise).length;
  const real = silenced.length - noise;
  say(
    `  ${id.padEnd(38)}  ${String(rows.length).padStart(7)}  ${String(shown).padStart(11)}  ` +
      `${String(noise).padStart(14)}  ${String(real).padStart(13)}` +
      `${real > 0 ? '   <-- REVIEW' : ''}`,
  );
}
say('');
const realHidden = suppressed.filter((r) => !isNoise(r) && isSilenced(r));
if (realHidden.length > 0) {
  say('  Real findings a suppression rule silenced completely:');
  for (const r of realHidden) {
    say(
      `    ${r.doc.padEnd(24)} ${r.finding.category.padEnd(10)} "${r.finding.text}"` +
        `  (by ${r.finding.suppressedBy})`,
    );
  }
  say('');
  say('  Each is still substituted and still restored, so the value does not reach the');
  say('  provider. What is lost is the user being told about it. Whether that trade is');
  say('  acceptable is a judgement, and it belongs in the open rather than in a diff.');
  say('');
}

const demotedButShown = suppressed.filter((r) => !isSilenced(r) && !isNoise(r));
if (demotedButShown.length > 0) {
  say('  Real findings demoted but still surfaced (the cue was in the text, just not');
  say('  beside the match -- a table column header vouching for a distant row):');
  for (const r of demotedButShown) {
    say(
      `    ${r.doc.padEnd(24)} ${r.finding.category.padEnd(10)} "${r.finding.text}"` +
        `  -> ${r.finding.severity}  (by ${r.finding.suppressedBy})`,
    );
  }
  say('');
}

// ---- declared suppressions ---------------------------------------------------
// A department allow list is a different animal from a cue rule and must not be
// held to the same invariant. A cue rule GUESSES that a match does not matter; if
// it guesses wrong it hides something real, which is a defect. An allow list is a
// department naming an exact string on purpose, so removing that string is the
// intended behaviour, not a bug. What it still owes the reader is the consequence:
// exactly what disappeared, so an entry can be argued with when it is added rather
// than discovered months later.
say('  Declared suppressions: the department named an exact string in its policy.');
say('  Removing it is intended, so there is no invariant to violate here -- but what');
say('  each entry took away is listed, because "intended" is not the same as "free".');
say('');
if (policyDetector.allow.length === 0) {
  say('  no allow-list entries');
} else {
  for (const entry of policyDetector.allow) {
    const removed = allowDropped.filter(
      (r) =>
        r.finding.text.toLowerCase() === entry.toLowerCase() ||
        r.finding.text.toLowerCase().includes(entry.toLowerCase()) ||
        entry.toLowerCase().includes(r.finding.text.toLowerCase()),
    );
    say(`  allow "${entry}" — removed ${removed.length} finding(s)`);
    for (const r of removed) {
      say(`    ${r.doc.padEnd(24)} ${r.finding.category.padEnd(10)} "${r.finding.text}"`);
    }
  }
}
say('');

// ---- out of scope ------------------------------------------------------------
const outOfScope = [...new Set(docs.flatMap((d) => d.spans.map((s) => s.category)))]
  .filter((c) => !COVERED.has(c))
  .sort();
say('OUT OF SCOPE — labelled in the corpus with no detector at all');
say(line());
if (outOfScope.length === 0) {
  say('  none: every category this corpus labels now has a detector behind it.');
  say('  Layer 2 closed PERSON, ORG, PLACE and DESIGNATION; Government Mode closed');
  say('  FILE_NO through the department policy file rather than a shipped rule.');
} else {
  for (const c of outOfScope) {
    say(`  ${c.padEnd(14)} ${String(labelledBy.get(c) ?? 0).padStart(4)} labelled, 0 found`);
  }
  say('');
  say('  These are a scope gap, not a defect, and are listed apart from the misses');
  say('  above so that the two can never be confused.');
}
say('');

// ---- every false positive, and every in-scope miss ---------------------------
const inScopeFn = all.fn.filter((r) => COVERED.has(r.label.category));
say(`EVERY FALSE POSITIVE  (${all.fp.length})`);
say(line());
if (all.fp.length === 0) say('  none');
for (const r of all.fp) {
  const shown = r.finding.severity === 'low' ? 'silent' : 'SHOWN ';
  say(`  ${r.doc.padEnd(24)} ${shown} ${r.finding.category.padEnd(12)} "${r.finding.text}"`);
}
say('');
say(`  of these, ${surfacedFp.length} would interrupt a user; ${all.fp.length - surfacedFp.length} are substituted silently.`);
say('');

const allowedTexts = new Set(allowDropped.map((r) => r.finding.text.toLowerCase()));
say(`EVERY IN-SCOPE MISS  (${inScopeFn.length})`);
say(line());
if (inScopeFn.length === 0) say('  none');
for (const r of inScopeFn) {
  // A value the department allow-listed is a miss by its own instruction, not an
  // engine failure. Marked so the two can never be read as the same thing.
  const declared = allowedTexts.has(r.label.text.toLowerCase())
    ? '   <-- removed by the department allow list, not missed'
    : '';
  say(`  ${r.doc.padEnd(24)} ${r.label.category.padEnd(12)} "${r.label.text}"${declared}`);
}
say('');

if (all.partial.length > 0) {
  say(`UNDER-COVERED — detected, but most of the value still went out  (${all.partial.length})`);
  say(line());
  say('  Counted as misses above, never as protection.');
  for (const r of all.partial) {
    say(
      `  ${r.doc.padEnd(24)} ${r.label.category.padEnd(10)} "${r.label.text}"  ->  ` +
        `${Math.round(r.covered * 100)}% covered, as ${r.finding.category} "${r.finding.text}"`,
    );
  }
  say('');
}

if (all.miscat.length > 0) {
  say(`MISLABELLED BUT PROTECTED  (${all.miscat.length})`);
  say(line());
  say('  The value never left the machine. Only the token name is wrong.');
  for (const r of all.miscat) {
    say(
      `  ${r.doc.padEnd(24)} labelled ${r.label.category.padEnd(10)} ` +
        `detected as ${r.finding.category.padEnd(10)} "${r.label.text}"`,
    );
  }
  say('');
}

// ---- the annoy-nobody case --------------------------------------------------
const cleanDocs = perDoc.filter((p) => isCleanDocument(p.doc));
const noisyClean = cleanDocs.filter((p) => p.findings.length > 0);
say('THE USER WE MUST NOT ANNOY');
say(line());
say(`  ${cleanDocs.length} documents contain nothing sensitive. Several deliberately carry`);
say('  identifier-shaped decoys: twelve-digit challan and consignment numbers that fail');
say('  Verhoeff, PAN-shaped drawing sheet codes, IFSC-shaped part numbers, and a');
say('  Luhn-valid sixteen-digit account number that is not a card.');
say('');
if (noisyClean.length === 0) {
  say('  Findings surfaced in those documents: 0');
} else {
  for (const p of noisyClean) {
    const surfaced = p.findings.filter((f) => f.severity !== 'low');
    say(
      `  ${p.doc.name.padEnd(24)} ${p.findings.length} found, ${surfaced.length} surfaced: ` +
        surfaced.map((f) => `${f.category} "${f.text}"`).join(', '),
    );
  }
}
say('');

// ---- G5, on real documents rather than a synthetic repeat --------------------
say('LATENCY ON THIS CORPUS  (G5, per document)');
say(line());
const timings = docs.map((d) => {
  detectFn(d.text);
  const runs = [];
  for (let i = 0; i < 30; i++) {
    const t0 = performance.now();
    detectFn(d.text);
    runs.push(performance.now() - t0);
  }
  runs.sort((a, b) => a - b);
  return { kb: d.text.length / 1024, ms: runs[Math.floor(runs.length / 2)] };
});
const worst = [...timings].sort((a, b) => b.ms - a.ms)[0];
const totalKb = timings.reduce((n, t) => n + t.kb, 0);
const totalMs = timings.reduce((n, t) => n + t.ms, 0);
say(`  median per document   ${(totalMs / timings.length).toFixed(3)} ms`);
say(`  slowest document      ${worst.ms.toFixed(3)} ms at ${worst.kb.toFixed(2)} KB`);
say(`  per KB                ${(totalMs / totalKb).toFixed(3)} ms/KB`);
say(`  budget                Layer 1 under 5 ms  -> ${worst.ms < 5 ? 'MET' : 'MISSED'}`);
say('');

const text = out.join('\n');
console.log(text);

await writeFile('test/corpus/report.txt', `${text}\n`, 'utf8');
await writeFile(
  'test/corpus/report.json',
  `${JSON.stringify(
    {
      documents: docs.length,
      characters: chars,
      subtotals: {
        checksum,
        structureOnly: structure,
        selfIdentifying: selfId,
        gazetteer,
        department,
        entropy,
      },
      governmentMode: {
        department: policyRaw.department,
        rulesLoaded: policyDetector.ruleCount,
        problems: validatedPolicy.problems,
        allowList: policyDetector.allow.map((entry) => ({
          entry,
          removed: allowDropped
            .filter((r) => r.finding.text.toLowerCase().includes(entry.toLowerCase()))
            .map((r) => ({ doc: r.doc, category: r.finding.category, text: r.finding.text })),
        })),
      },
      pan: {
        labelled: labelledBy.get('PAN') ?? 0,
        correct: panTp.length,
        falsePositives: panFp.length,
        falsePositivesPassingHolderTypeRule: panValidated.length,
        falsePositivesFailingHolderTypeRule: panUnvalidated.length,
        falsePositivesSurfaced: panFpShown.length,
        note: 'No published checksum. Never blended into an aggregate.',
      },
      underCovered: all.partial.map((r) => ({
        doc: r.doc,
        labelled: r.label.category,
        text: r.label.text,
        coverage: Number(r.covered.toFixed(3)),
        detectedAs: r.finding.category,
      })),
      suppressionRules: suppressionIds.map((id) => {
        const rows = suppressed.filter((r) => r.finding.suppressedBy === id);
        const silenced = rows.filter(isSilenced);
        const noise = silenced.filter(isNoise).length;
        return {
          rule: id,
          demoted: rows.length,
          stillShown: rows.length - silenced.length,
          noiseSilenced: noise,
          realSilenced: silenced.length - noise,
        };
      }),
      surfacedFalsePositives: surfacedFp.length,
      silentFalsePositives: all.fp.length - surfacedFp.length,
      falsePositives: all.fp.map((r) => ({
        doc: r.doc,
        category: r.finding.category,
        text: r.finding.text,
        validated: r.finding.validated ?? null,
        surfaced: r.finding.severity !== 'low',
      })),
      inScopeMisses: inScopeFn.map((r) => ({
        doc: r.doc,
        category: r.label.category,
        text: r.label.text,
      })),
      outOfScope: outOfScope.map((c) => ({ category: c, labelled: labelledBy.get(c) ?? 0 })),
    },
    null,
    2,
  )}\n`,
  'utf8',
);
console.log('wrote test/corpus/report.txt and test/corpus/report.json');
