import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  DETECTORS,
  PolicyDetector,
  detect,
  validatePolicy,
} from '../src/engine/index.js';
import { ALL_CATEGORIES } from '../src/engine/types.js';
import type { Finding } from '../src/engine/types.js';
// @ts-expect-error -- plain .mjs, deliberately shared with scripts/corpus-report.mjs
import { COVERED, EVIDENCE_CLASS, EVIDENCE_NOTE, isCleanDocument, loadCorpus, parseDocument, scoreCorpus } from '../scripts/corpus.mjs';

/**
 * The corpus as a regression test, not just a report.
 *
 * `npm run corpus` produces the numbers for a human to argue with. This file
 * pins the ones that must not quietly get worse: no in-scope miss may appear,
 * and no clean document may start interrupting anybody.
 */

interface Span {
  start: number;
  end: number;
  text: string;
  category: string;
}
interface Doc {
  name: string;
  text: string;
  spans: Span[];
}

const docs: Doc[] = await loadCorpus();

/**
 * The corpus is scored against the full shipped stack, Government Mode included,
 * because that is what a department actually runs. Scoring Layer 1 and 2 alone
 * would report every departmental file number as a miss and hide the fact that a
 * policy file is what closes them.
 */
const validatedPolicy = validatePolicy(
  JSON.parse(await readFile('policies/pwd-lucknow.example.json', 'utf8')),
);
const policyDetector = new PolicyDetector(validatedPolicy);
const stack = [...DETECTORS, policyDetector];

const allowDropped: Finding[] = [];
const detectAndResolve = (text: string): Finding[] => {
  const { findings, allowListDropped } = detect(text, stack, policyDetector.allow);
  allowDropped.push(...allowListDropped);
  return findings;
};

describe('corpus integrity', () => {
  it('has the documents the report claims', () => {
    // 40 originally, plus four added with the relational anchors: two exercising
    // them and two hard negatives ("w/o" meaning without, "Post Office",
    // "resident doctor", "village level worker").
    // Two more with the UPI rule: one with UPI IDs, one trap of the same shape.
    expect(docs).toHaveLength(48);
  });

  it('carries enough clean documents to test the annoy-nobody case', () => {
    expect(docs.filter(isCleanDocument).length).toBeGreaterThanOrEqual(15);
  });

  it('labels spans that match the text they point at', () => {
    for (const doc of docs) {
      for (const span of doc.spans) {
        expect(doc.text.slice(span.start, span.end), `${doc.name} / ${span.category}`).toBe(
          span.text,
        );
      }
    }
  });

  it('leaves no marker syntax in the loaded text', () => {
    for (const doc of docs) {
      expect(doc.text, doc.name).not.toMatch(/[«»]/);
    }
  });

  it('round-trips a marker into a span', () => {
    const doc = parseDocument('x.txt', 'Aadhaar «AADHAAR:234567890124» on file.') as Doc;
    expect(doc.text).toBe('Aadhaar 234567890124 on file.');
    expect(doc.spans).toEqual([
      { start: 8, end: 20, text: '234567890124', category: 'AADHAAR' },
    ]);
  });

  it('rejects an unbalanced marker rather than mislabelling silently', () => {
    expect(() => parseDocument('bad.txt', 'Aadhaar «AADHAAR:2345 on file.')).toThrow();
  });
});

describe('G3 — what must not regress', () => {
  const { all, perDoc } = scoreCorpus(docs, detectAndResolve);

  it('misses nothing that is in scope, apart from what the department allow-listed', () => {
    // An allow-listed value IS a miss from the engine's point of view. That is the
    // department's declared choice, so it is excluded here by name rather than by
    // widening the assertion -- if a second value starts disappearing, this fails.
    const allowed = new Set(allowDropped.map((f) => f.text));
    const missed = all.fn
      .filter((r: { label: Span }) => COVERED.has(r.label.category))
      .filter((r: { label: Span }) => !allowed.has(r.label.text))
      .map((r: { doc: string; label: Span }) => `${r.doc}: ${r.label.category} "${r.label.text}"`);

    // Named, not tolerated. The entropy rule requires a cue word near the candidate,
    // because entropy alone cannot tell a credential from an integrity hash -- the
    // hashes measure higher. The cost of that decision is exactly this: a secret sitting
    // on its own with nothing describing it is not found. It is a labelled value in the
    // corpus so the cost is measured every run, and it is listed here so that a SECOND
    // value going quiet still fails this test.
    expect(missed, 'a labelled in-scope value was not detected').toEqual([
      'eng-13-unbranded-secrets.txt: SECRET "0x8Ff5V6JopCbFOxfvw0jCB1QpKMe1WYADZmMK9zJi"',
    ]);

    expect([...allowed], 'the allow list should account for exactly one miss').toEqual([
      'ee.div2.lko@nic.in',
    ]);
  });

  it('scores every category the engine can emit', () => {
    // scripts/corpus.mjs keeps its own COVERED / EVIDENCE_CLASS / EVIDENCE_NOTE lists,
    // and a category missing from them does not error -- it silently disappears from the
    // grouped tables and from report.json's subtotals. That is how a new category ships
    // unreported. This ties the registry to the real list instead.
    for (const category of ALL_CATEGORIES) {
      expect(COVERED.has(category), `${category} is not in COVERED`).toBe(true);
      expect(EVIDENCE_CLASS[category], `${category} has no evidence class`).toBeTruthy();
      expect(EVIDENCE_NOTE[category], `${category} has no evidence note`).toBeTruthy();
    }
  });

  it('finds every labelled Aadhaar, and never invents one', () => {
    // Verhoeff is what makes this possible: the corpus is full of twelve-digit
    // challan, consignment and barcode numbers that fail it.
    const fp = all.fp.filter(
      (r: { finding: { category: string } }) => r.finding.category === 'AADHAAR',
    );
    expect(fp).toEqual([]);
    expect(
      all.tp.filter((r: { finding: { category: string } }) => r.finding.category === 'AADHAAR')
        .length,
    ).toBe(17);
  });

  it('interrupts nobody in a document that contains nothing sensitive', () => {
    // The user we must not annoy. Substituting silently is fine; surfacing is not.
    const offenders = perDoc
      .filter((p: { doc: Doc }) => isCleanDocument(p.doc))
      .flatMap((p: { doc: Doc; findings: { severity: string; category: string; text: string }[] }) =>
        p.findings
          .filter((f) => f.severity !== 'low')
          .map((f) => `${p.doc.name}: ${f.category} "${f.text}"`),
      );

    // One known and accepted case: a sixteen-digit internal account number that
    // happens to satisfy Luhn. Nothing distinguishes it from a card, and a
    // one-in-ten collision is the honest price of catching real cards.
    expect(offenders).toEqual(['eng-07-trap-luhn.txt: CARD "6011111111111117"']);
  });

  it('surfaces no PAN or IFSC false positive, while still substituting them', () => {
    const structureOnly = all.fp.filter((r: { finding: { category: string } }) =>
      ['PAN', 'IFSC'].includes(r.finding.category),
    );
    expect(structureOnly.length, 'these are still detected and substituted').toBeGreaterThan(0);
    expect(
      structureOnly.filter(
        (r: { finding: { severity: string } }) => r.finding.severity !== 'low',
      ),
      'a cue-less PAN or IFSC match must never interrupt anyone',
    ).toEqual([]);
  });

  it('closes FILE_NO through a department policy rather than a shipped rule', () => {
    // G4. Before Government Mode these were caught only incidentally, as an ORG
    // match on the department acronym inside them -- 14% of the span.
    const fileNumbers = (all.tp as { finding: { detector: string }; label: Span }[]).filter(
      (r) => r.label.category === 'FILE_NO',
    );
    expect(fileNumbers.length).toBe(9);
    for (const r of fileNumbers) {
      expect(r.finding.detector.startsWith('policy:')).toBe(true);
    }
    expect(all.partial, 'nothing should be under-covered any more').toEqual([]);
  });

  it('has a detector for every category the corpus labels', () => {
    // Only FILE_NO remains uncovered now that Layer 2 has landed; it waits for
    // Government Mode (M6), which supplies departmental file-number formats.
    // Asserted positively, because once file numbers started being picked up
    // incidentally as ORG this stopped appearing in the miss list and the old
    // version of this test passed by having nothing to check.
    const labelledCategories = new Set(docs.flatMap((d) => d.spans).map((s) => s.category));
    for (const category of labelledCategories) {
      expect(COVERED.has(category), `${category} has no detector`).toBe(true);
    }
  });

  it('finds the spec worked example wherever it appears in the corpus', () => {
    const named = all.tp
      .filter((r: { finding: { category: string } }) => r.finding.category === 'PERSON')
      .map((r: { finding: { text: string } }) => r.finding.text);
    expect(named).toContain('Inspector Sharma');
  });

  it('never counts a fractional overlap as protection', () => {
    // A file number overlapping an ORG finding of "PWD" is three characters out
    // of twenty-one. That is a leak, and the scorer must classify it as one.
    for (const r of all.partial as { covered: number }[]) {
      expect(r.covered).toBeLessThan(0.5);
    }
    // Until Government Mode (M6) supplies departmental file-number formats, the
    // only under-covered spans are file numbers, caught incidentally because the
    // department acronym inside them looks like an organisation.
    for (const r of all.partial as { label: Span }[]) {
      expect(r.label.category).toBe('FILE_NO');
    }
  });
});

describe('suppression rules must not hide real findings', () => {
  const { all } = scoreCorpus(docs, detectAndResolve);

  /**
   * The invariant behind separating suppression from detection.
   *
   * A detection rule that misfires makes noise. A suppression rule that misfires
   * removes a genuine finding from the user's view, which is the failure the
   * product exists to prevent -- so it gets its own test rather than sharing the
   * false-positive count.
   *
   * This caught a real defect on the first run: the PAN context cue silenced a
   * genuine PAN in row four of a verification table, whose PAN column header sat
   * outside the 120-character window. The cue became two-tier as a result.
   */
  it('silences noise only, never a real value', () => {
    const real = [...all.tp, ...all.miscat, ...all.partial] as {
      doc: string;
      finding: { severity: string; suppressedBy?: string; category: string; text: string };
    }[];

    const silencedReal = real
      .filter((r) => r.finding.suppressedBy && r.finding.severity === 'low')
      .map((r) => `${r.doc}: ${r.finding.category} "${r.finding.text}" by ${r.finding.suppressedBy}`);

    expect(silencedReal, 'a suppression rule hid a genuine finding').toEqual([]);
  });

  it('is actually doing something, so the test above is not vacuous', () => {
    const suppressed = (all.fp as { finding: { suppressedBy?: string } }[]).filter(
      (r) => r.finding.suppressedBy,
    );
    expect(suppressed.length, 'no suppression fired at all').toBeGreaterThan(10);
  });

  it('still surfaces a real value when the cue is distant rather than absent', () => {
    const distant = ([...all.tp, ...all.miscat] as {
      finding: { suppressedBy?: string; severity: string };
    }[]).filter((r) => r.finding.suppressedBy?.endsWith('cue-distant'));
    expect(distant.length, 'the distant tier should be exercised').toBeGreaterThan(0);
    for (const r of distant) {
      expect(r.finding.severity).not.toBe('low');
    }
  });

  it('stays broadly inside the latency budget on every document', () => {
    // A smoke bound, not the measurement. The precise per-document and per-KB figures
    // are reported by `npm run corpus` and `npm run bench`, where nothing else is
    // competing for the CPU.
    //
    // The first version asserted wall-clock under 5ms per document and flaked when a
    // build ran alongside the suite. A test that fails for reasons unrelated to the
    // code teaches people to re-run rather than to read, which costs more than the
    // tightness of the bound was worth.
    for (const doc of docs) {
      const runs = [0, 1, 2].map(() => {
        const t0 = performance.now();
        detectAndResolve(doc.text);
        return performance.now() - t0;
      });
      const median = runs.sort((a, b) => a - b)[1]!;
      expect(median, doc.name).toBeLessThan(25);
    }
  });
});
