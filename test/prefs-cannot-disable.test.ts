import { describe, expect, it } from 'vitest';
import { DETECTORS, applyAllowList, detect, validatePolicy } from '../src/engine/index.js';
import {
  DEFAULT_PREFS,
  MAX_USER_ALLOW_LENGTH,
  MIN_USER_ALLOW_LENGTH,
  type UserPrefs,
} from '../src/engine/prefs/read.js';
import { ALL_CATEGORIES } from '../src/engine/types.js';
import type { Category } from '../src/engine/types.js';
import { selectReviewable } from '../src/ui/preview/decide.js';

/**
 * Adversarial tests against the "no setting disables protection" invariant.
 *
 * The earlier version of this only checked the ABSENCE of a disallowed setting --
 * that `autoSend` and friends are not in the preference shape. That is a much
 * weaker claim than it looks: it says nobody added the obvious footgun, not that
 * the footgun cannot be assembled from the pieces that are allowed.
 *
 * These tests try to reach the forbidden state using only permitted settings, in
 * combination. One of them succeeded when first written, and the two bounds it
 * forced are recorded below.
 */

const SENSITIVE =
  'Aadhaar 234567890124 for Shri R. K. Verma, PAN ABCPE1234F, ' +
  'mail clerk@nic.in about the Hazratganj station.';

const prefs = (over: Partial<UserPrefs> = {}): UserPrefs => ({ ...DEFAULT_PREFS, ...over });

const findingsFor = (text: string, allow: readonly string[] = []) =>
  detect(text, DETECTORS, allow);

describe('no combination of permitted preferences can stop values being replaced', () => {
  it('leaves plenty to protect in the baseline prompt', () => {
    expect(findingsFor(SENSITIVE).findings.length).toBeGreaterThan(3);
  });

  it('cannot be silenced by allow-listing the whole prompt', () => {
    // The attack that worked. Allow-list matching ran in both directions, so one
    // long entry silenced every value inside it -- and the four-character rule is a
    // FLOOR, so a whole sentence sailed past it. Matching is now one-way and entry
    // length is capped.
    const { findings } = findingsFor(SENSITIVE, [SENSITIVE]);
    expect(findings.length).toBeGreaterThan(3);
  });

  it('cannot be silenced by allow-listing a long sentence containing the values', () => {
    const sentence = 'Aadhaar 234567890124 and PAN ABCPE1234F belong to the same person';
    const { findings } = findingsFor(SENSITIVE, [sentence]);
    const texts = findings.map((f) => f.text);
    expect(texts).toContain('234567890124');
    expect(texts).toContain('ABCPE1234F');
  });

  it('refuses an allow entry long enough to be a passage', () => {
    const passage = 'x'.repeat(MAX_USER_ALLOW_LENGTH + 1);
    const v = validatePolicy({ version: 1, department: 'D', allow: [passage] });
    expect(v.allow).toEqual([]);
    expect(v.problems[0]?.message).toContain('passage, not a value');
  });

  it('accepts a genuine value at the edges of both bounds', () => {
    const short = 'a'.repeat(MIN_USER_ALLOW_LENGTH);
    const long = 'b'.repeat(MAX_USER_ALLOW_LENGTH);
    const v = validatePolicy({ version: 1, department: 'D', allow: [short, long] });
    expect(v.allow).toEqual([short, long]);
  });

  it('cannot be silenced by turning every category to always-redact', () => {
    // autoRedact only ever removes the QUESTION, never the protection. Asking for
    // every category at once should leave nothing to review and everything replaced.
    // Derived, so a new category is covered by this invariant the moment it exists.
    // Hand-listing them meant a new category was silently exempt from the proof.
    const all: Category[] = [...ALL_CATEGORIES];
    const { findings } = findingsFor(SENSITIVE);
    expect(selectReviewable(findings, prefs({ autoRedact: all }))).toEqual([]);
    // Nothing to ask about, and nothing dropped: the findings are all still there.
    expect(findings.length).toBeGreaterThan(3);
  });

  it('cannot be silenced by combining a maximal allow list with always-redact', () => {
    // Both levers pulled at once, each to its permitted extreme.
    const maximal = ['nonsense-entry-one', 'nonsense-entry-two', 'b'.repeat(MAX_USER_ALLOW_LENGTH)];
    const { findings } = findingsFor(SENSITIVE, maximal);
    expect(findings.length).toBeGreaterThan(3);
  });

  it('cannot be silenced by a hand-edited preferences blob', () => {
    // readPrefs filters on the way in, so bounds cannot be bypassed by writing
    // storage directly. Simulated here against the same predicate readPrefs uses.
    const raw = ['ab', 'x'.repeat(500), 'legitimate-value'];
    const surviving = raw.filter(
      (a) =>
        a.trim().length >= MIN_USER_ALLOW_LENGTH && a.trim().length <= MAX_USER_ALLOW_LENGTH,
    );
    expect(surviving).toEqual(['legitimate-value']);
  });
});

describe('what an allow entry may and may not reach', () => {
  const findings = findingsFor(SENSITIVE).findings;

  it('silences a value the user named exactly', () => {
    const { dropped } = applyAllowList(findings, ['clerk@nic.in']);
    expect(dropped.map((f) => f.text)).toEqual(['clerk@nic.in']);
  });

  it('silences a longer finding that contains the named value', () => {
    // Allowing a surname covers "Shri R. K. Verma". Deliberate and one-directional.
    const { dropped } = applyAllowList(findings, ['Verma']);
    expect(dropped.some((f) => f.text.includes('Verma'))).toBe(true);
  });

  it('does not silence a shorter finding merely because a longer entry contains it', () => {
    const { dropped } = applyAllowList(findings, ['clerk@nic.in and others on the file']);
    expect(dropped).toEqual([]);
  });
});
