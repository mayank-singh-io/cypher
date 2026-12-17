/**
 * Corpus loading and scoring.
 *
 * Documents carry their labels inline as «CATEGORY:text», so ground truth cannot
 * drift out of step with the text the way a separate offsets file always does.
 * The loader strips the markers and reports the resulting spans.
 *
 * No document here is a real record. Collecting real notings or case notes to
 * test a tool that exists to stop them leaving the machine would refute the
 * product's own thesis. These are synthetic, written to the shape of the real
 * thing, and committed so that anyone can rerun the numbers and disagree.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const MARKER = /«([A-Z_]+):([\s\S]*?)»/g;

/**
 * Categories the shipped engine can detect at all. A label outside this set is
 * a scope gap, not a defect, and the report must not let the two look alike.
 */
export const COVERED = new Set([
  'AADHAAR',
  'PAN',
  'CARD',
  'GSTIN',
  'IFSC',
  'UPI',
  'API_KEY',
  'PRIVATE_KEY',
  'JWT',
  'SECRET',
  'EMAIL',
  'PHONE',
  // Layer 2
  'PERSON',
  'ORG',
  'PLACE',
  'DESIGNATION',
  // Government Mode (M6): supplied by the department, not shipped by us.
  'FILE_NO',
]);

/**
 * How much structural evidence exists behind each category, which is the only
 * honest way to group false-positive counts.
 *
 * Blending PAN into one overall number hides the fact that PAN cannot be
 * checksum-confirmed at all: its check digit exists but the algorithm is not
 * public. An aggregate that mixes Verhoeff-confirmed Aadhaar with regex-only PAN
 * describes neither, and it flatters the weaker one.
 */
export const EVIDENCE_CLASS = {
  AADHAAR: 'checksum',
  CARD: 'checksum',
  GSTIN: 'checksum',
  PAN: 'structure-only',
  IFSC: 'structure-only',
  UPI: 'structure-only',
  PHONE: 'structure-only',
  PRIVATE_KEY: 'self-identifying',
  API_KEY: 'self-identifying',
  JWT: 'self-identifying',
  EMAIL: 'self-identifying',
  // Its own class on purpose. An entropy guess must never be reported under a heading
  // that claims the format itself is the evidence, and its false positives must never
  // be averaged with the vendor rules' clean record.
  SECRET: 'entropy',
  PERSON: 'gazetteer',
  ORG: 'gazetteer',
  PLACE: 'gazetteer',
  DESIGNATION: 'gazetteer',
  FILE_NO: 'department',
};

export const EVIDENCE_NOTE = {
  AADHAAR: 'Verhoeff + never starts 0/1',
  CARD: 'Luhn',
  GSTIN: 'mod-36 check character',
  PAN: 'NO PUBLISHED CHECKSUM — holder-type code only',
  IFSC: 'no checksum exists — regex only',
  UPI: 'no checksum exists — known suffix, or a required nearby cue',
  PHONE: 'regex only; low severity, never surfaced',
  PRIVATE_KEY: 'literal PEM armour',
  API_KEY: 'vendor-specific prefix',
  JWT: 'three base64url segments',
  SECRET: 'NO FORMAT AT ALL — entropy over a threshold, and a required nearby cue',
  EMAIL: 'regex only',
  PERSON: 'anchor + surname list',
  ORG: 'org tail or known name',
  PLACE: 'place list or admin suffix',
  DESIGNATION: 'closed vocabulary',
  FILE_NO: 'department-supplied pattern',
};

/** Parse one document, returning clean text plus labelled spans. */
export function parseDocument(name, raw) {
  const spans = [];
  let text = '';
  let cursor = 0;
  MARKER.lastIndex = 0;

  for (let m = MARKER.exec(raw); m !== null; m = MARKER.exec(raw)) {
    text += raw.slice(cursor, m.index);
    const start = text.length;
    text += m[2];
    spans.push({ start, end: text.length, text: m[2], category: m[1] });
    cursor = m.index + m[0].length;
  }
  text += raw.slice(cursor);

  const stray = text.match(/[«»]/g);
  if (stray) throw new Error(`${name}: unbalanced label marker`);

  return { name, text, spans };
}

export async function loadCorpus(dir = 'test/corpus/docs') {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.txt')).sort();
  return Promise.all(
    files.map(async (f) => parseDocument(f, await readFile(join(dir, f), 'utf8'))),
  );
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const overlapLength = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/**
 * How much of a labelled span a finding has to cover before the value counts as
 * protected.
 *
 * Mere overlap is not enough and claiming otherwise flatters the engine. A file
 * number like PWD/LKO/EST/2024/0871 overlaps an ORG finding of "PWD" -- three
 * characters out of twenty-one. Reporting that as "protected, only mislabelled"
 * would describe an eighteen-character leak as a naming problem.
 */
export const COVERAGE_FLOOR = 0.5;

/**
 * Score one document.
 *
 * Four outcomes, not three, because for a privacy tool they are genuinely
 * different things:
 *
 *   tp       labelled span covered, correct category   — protected, correctly
 *   miscat   labelled span covered, wrong category     — PROTECTED, mislabelled
 *   partial  labelled span touched but under-covered   — TREAT AS A LEAK
 *   fp       finding over nothing labelled             — noise
 *   fn       labelled span not found at all            — a leak
 *
 * Collapsing miscat into fp+fn would report a value that never left the machine
 * as both a leak and a false alarm, which is wrong twice. Keeping `partial` apart
 * from `miscat` stops a three-character overlap being counted as protection.
 */
export function scoreDocument(doc, findings) {
  const labels = doc.spans.map((s) => ({ ...s, taken: false }));
  const tp = [];
  const miscat = [];
  const partial = [];
  const fp = [];

  const coverage = (label, f) => overlapLength(label, f) / (label.end - label.start);

  for (const f of findings) {
    const touching = labels.filter((l) => !l.taken && overlaps(l, f));
    // Prefer a same-category label, then the best-covered one.
    const best = touching.sort(
      (a, b) =>
        Number(b.category === f.category) - Number(a.category === f.category) ||
        coverage(b, f) - coverage(a, f),
    )[0];

    if (!best) {
      fp.push({ doc: doc.name, finding: f });
      continue;
    }

    best.taken = true;
    const covered = coverage(best, f);
    const row = { doc: doc.name, finding: f, label: best, covered };

    if (covered < COVERAGE_FLOOR) partial.push(row);
    else if (best.category === f.category) tp.push(row);
    else miscat.push(row);
  }

  const fn = labels.filter((l) => !l.taken).map((l) => ({ doc: doc.name, label: l }));
  return { tp, miscat, partial, fp, fn };
}

export function scoreCorpus(docs, detect) {
  const all = { tp: [], miscat: [], partial: [], fp: [], fn: [] };
  const perDoc = [];

  for (const doc of docs) {
    const findings = detect(doc.text);
    const scored = scoreDocument(doc, findings);
    perDoc.push({ doc, findings, ...scored });
    for (const key of ['tp', 'miscat', 'partial', 'fp', 'fn']) all[key].push(...scored[key]);
  }

  return { all, perDoc };
}

/** Documents with no labels at all must produce no findings. */
export const isCleanDocument = (doc) => doc.spans.length === 0;
