import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { DETECTORS, PolicyDetector, applyAllowList, detect, validatePolicy } from '../src/engine/index.js';
import type { Finding } from '../src/engine/types.js';

const EXAMPLE = JSON.parse(
  await readFile('policies/pwd-lucknow.example.json', 'utf8'),
) as Record<string, unknown>;

const base = (over: Record<string, unknown> = {}) => ({
  version: 1,
  department: 'Test Division',
  ...over,
});

const problemsAt = (input: unknown, fragment: string) =>
  validatePolicy(input).problems.filter((p) => p.where.includes(fragment));

describe('G4 — a department rule written live is caught', () => {
  it('detects a file-number format that no shipped rule knows', () => {
    // The whole point of Government Mode: this format exists only in one
    // department's filing system and could never have been shipped.
    const validated = validatePolicy(
      base({
        rules: [
          {
            id: 'live-file-no',
            category: 'FILE_NO',
            severity: 'high',
            pattern: '\\bZP/BLK/\\d{2}/\\d{4}\\b',
          },
        ],
      }),
    );
    expect(validated.problems).toEqual([]);

    const stack = [...DETECTORS, new PolicyDetector(validated)];
    const { findings } = detect('Please refer file ZP/BLK/07/2026 before replying.', stack);

    const hit = findings.find((f) => f.category === 'FILE_NO');
    expect(hit?.text).toBe('ZP/BLK/07/2026');
    expect(hit?.severity).toBe('high');
    expect(hit?.detector).toBe('policy:live-file-no');
  });

  it('detects a departmental codename supplied as a literal term', () => {
    const validated = validatePolicy(
      base({
        terms: [
          { id: 'codename', category: 'ORG', severity: 'high', literal: 'Project Silver Kite' },
        ],
      }),
    );
    const stack = [new PolicyDetector(validated)];
    const { findings } = detect('Status update on Project Silver Kite for the review.', stack);
    expect(findings.map((f) => f.text)).toContain('Project Silver Kite');
  });

  it('loads the shipped example policy without complaint', () => {
    const validated = validatePolicy(EXAMPLE);
    expect(validated.problems, JSON.stringify(validated.problems)).toEqual([]);
    expect(new PolicyDetector(validated).ruleCount).toBeGreaterThan(0);
  });
});

describe('policy validation refuses, and says why', () => {
  it('rejects a policy that is not an object', () => {
    expect(validatePolicy('nope').problems[0]?.message).toContain('not a JSON object');
    expect(validatePolicy([]).problems[0]?.message).toContain('not a JSON object');
  });

  it('rejects the wrong version and a missing department', () => {
    expect(problemsAt({ version: 9, department: '' }, 'version')).not.toEqual([]);
    expect(problemsAt({ version: 1, department: '' }, 'department')).not.toEqual([]);
  });

  const badRule = (over: Record<string, unknown>) =>
    validatePolicy(
      base({
        rules: [
          { id: 'a-rule', category: 'FILE_NO', severity: 'high', pattern: '\\bXX/\\d+\\b', ...over },
        ],
      }),
    );

  it('rejects a pattern that does not compile', () => {
    expect(badRule({ pattern: '([unclosed' }).problems[0]?.message).toContain('does not compile');
  });

  it('rejects a pattern that matches the empty string', () => {
    // Would otherwise spin the scan loop forever.
    expect(badRule({ pattern: 'a*' }).problems[0]?.message).toContain('empty string');
  });

  it('rejects nested unbounded quantifiers before ever running them', () => {
    // A department cannot be expected to reason about catastrophic backtracking,
    // so the engine refuses the pattern rather than hanging the composer.
    const p = badRule({ pattern: '(\\d+)+X' }).problems[0]?.message;
    expect(p).toContain('unbounded quantifier');
  });

  it('rejects a pattern that is too broad to be a detection', () => {
    expect(badRule({ pattern: '\\w' }).problems[0]?.message).toContain('too broad');
  });

  it('rejects an over-long pattern', () => {
    expect(badRule({ pattern: `a${'b'.repeat(400)}` }).problems[0]?.message).toContain('over the');
  });

  it('rejects an unknown category and a bad severity', () => {
    expect(badRule({ category: 'SECRET_SAUCE' }).problems[0]?.message).toContain('category');
    expect(badRule({ severity: 'urgent' }).problems[0]?.message).toContain('severity');
  });

  it('rejects a duplicate id rather than silently keeping one', () => {
    const v = validatePolicy(
      base({
        rules: [
          { id: 'dup', category: 'FILE_NO', severity: 'high', pattern: '\\bA/\\d+\\b' },
          { id: 'dup', category: 'FILE_NO', severity: 'high', pattern: '\\bB/\\d+\\b' },
        ],
      }),
    );
    expect(v.problems.some((p) => p.message.includes('duplicate id'))).toBe(true);
    expect(v.rules).toHaveLength(1);
  });

  it('keeps the good rules when one rule is bad', () => {
    // One typo must not disable a department's whole protection.
    const v = validatePolicy(
      base({
        rules: [
          { id: 'good', category: 'FILE_NO', severity: 'high', pattern: '\\bOK/\\d{4}\\b' },
          { id: 'bad', category: 'FILE_NO', severity: 'high', pattern: '([unclosed' },
        ],
      }),
    );
    expect(v.rules.map((r) => r.id)).toEqual(['good']);
    expect(v.problems).not.toEqual([]);
  });
});

describe('sub-problem (3): classification-adjacent phrasing needs no new detector', () => {
  // The Layer 3 brief placed this in the policy layer. It is already there: terms match
  // literal phrases, so "shouldn't leave the department" works with no new code. These
  // tests exist to prove that claim rather than assert it.
  const validated = validatePolicy(EXAMPLE);
  const stack = [new PolicyDetector(validated)];
  const hit = (text: string) =>
    detect(text, stack).findings.map((f) => `${f.detector}:${f.text}`);

  it('catches phrasing that implies restriction with no marking present', () => {
    expect(hit("Note that this shouldn't leave the department under any circumstances.")).toEqual(
      expect.arrayContaining([expect.stringContaining("shouldn't leave the department")]),
    );
    expect(hit('Draft attached, for internal circulation only.')).toEqual(
      expect.arrayContaining([expect.stringContaining('for internal circulation only')]),
    );
    expect(hit('Please keep this between us for now.')).toEqual(
      expect.arrayContaining([expect.stringContaining('keep this between us')]),
    );
  });

  it('catches a formal marking too, at higher severity', () => {
    const found = detect('OFFICIAL USE ONLY — draft noting attached', stack).findings;
    expect(found.find((f) => /official use only/i.test(f.text))?.severity).toBe('high');
  });

  it('surfaces the phrase, so a person can send it as typed', () => {
    // The action is admittedly wrong-shaped -- redacting the words protects nothing --
    // so medium severity is the honest setting: it appears in the pre-send preview,
    // where one click sends it as typed. It is never silently mangled.
    const found = detect("this shouldn't leave the department", stack).findings;
    expect(found[0]?.severity).toBe('medium');
  });

  it('matches exact wording only, which is the limitation to know about', () => {
    // A paraphrase is not caught. Departments add their own wording; the breadth check
    // refuses anything common enough to be noise.
    expect(hit('this must not leave this office')).toEqual([]);
  });

  it('does not fire on ordinary prose that merely mentions departments', () => {
    expect(hit('The department will circulate the agenda to all sections.')).toEqual([]);
  });
});

describe('term and allow-list floors are separate, and asymmetric on purpose', () => {
  const term = (literal: string, over: Record<string, unknown> = {}) =>
    validatePolicy(
      base({ terms: [{ id: 'cn', category: 'ORG', severity: 'high', literal, ...over }] }),
    );

  it('accepts a genuinely short codename that the allow-list floor would refuse', () => {
    // "Setu" is four characters and a plausible project codename. It goes through
    // the TERM path, which has its own floor, so the suppression floor never
    // applies to it.
    const v = term('Setu');
    expect(v.problems).toEqual([]);
    expect(v.terms.map((t) => t.literal)).toEqual(['Setu']);
  });

  it('accepts a two-character codename, the detection floor', () => {
    expect(term('K9').problems).toEqual([]);
  });

  it('refuses a one-character codename', () => {
    expect(term('X').problems[0]?.message).toContain('at least 2 characters');
  });

  it('refuses a codename common enough to be a highlighter', () => {
    // The gap this closes: terms used to bypass the breadth check that rules get,
    // so a short case-insensitive literal could match ordinary prose everywhere.
    const v = term('the', { ignoreCase: true });
    expect(v.problems[0]?.message).toContain('too common to be a codename');
    expect(v.problems[0]?.message).toContain('per KB');
    expect(v.terms).toEqual([]);
  });

  it('holds the suppression floor higher than the detection floor', () => {
    // Same string: fine as a detection, refused as a suppression.
    expect(term('Setu').problems).toEqual([]);
    expect(validatePolicy(base({ allow: ['Set'] })).allow).toEqual([]);
  });
});

describe('the allow list is a suppression, and a bounded one', () => {
  it('refuses an entry short enough to blank the engine', () => {
    // "PWD" would silence every finding containing those three letters.
    const v = validatePolicy(base({ allow: ['PWD'] }));
    expect(v.allow).toEqual([]);
    expect(v.problems[0]?.message).toContain('suppress far more than intended');
  });

  it('removes a named finding and reports exactly what it removed', () => {
    const findings: Finding[] = [
      { start: 0, end: 18, text: 'ee.div2.lko@nic.in', category: 'EMAIL', severity: 'medium', detector: 'layer1:email' },
      { start: 30, end: 42, text: 'clerk@nic.in', category: 'EMAIL', severity: 'medium', detector: 'layer1:email' },
    ];
    const { kept, dropped } = applyAllowList(findings, ['ee.div2.lko@nic.in']);
    expect(kept.map((f) => f.text)).toEqual(['clerk@nic.in']);
    expect(dropped.map((f) => f.text)).toEqual(['ee.div2.lko@nic.in']);
  });

  it('is a no-op when the department declared nothing', () => {
    const findings: Finding[] = [
      { start: 0, end: 4, text: 'x@y.z', category: 'EMAIL', severity: 'medium', detector: 'd' },
    ];
    expect(applyAllowList(findings, []).dropped).toEqual([]);
  });
});

describe('policy rules honour the same cue tiers as the built-in rules', () => {
  const validated = validatePolicy(
    base({
      rules: [
        {
          id: 'measurement-book',
          category: 'FILE_NO',
          severity: 'high',
          pattern: '\\bMB[- ]?\\d{3,6}\\b',
          context: { pattern: 'measurement|running bill', window: 60 },
        },
      ],
    }),
  );
  const stack = [new PolicyDetector(validated)];
  const severityOf = (text: string) =>
    detect(text, stack).findings.find((f) => f.category === 'FILE_NO')?.severity;

  it('keeps full severity with the cue beside the match', () => {
    expect(severityOf('See measurement book MB 4211 for the abstract.')).toBe('high');
  });

  it('demotes to medium with the cue elsewhere in the text', () => {
    expect(severityOf(`Running bill enclosed.${' '.repeat(200)}Entry MB 4211 refers.`)).toBe(
      'medium',
    );
  });

  it('demotes to low with no cue anywhere', () => {
    expect(severityOf('Part MB 4211 was replaced last week.')).toBe('low');
  });
});
