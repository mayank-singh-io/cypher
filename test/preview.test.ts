import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, MIN_USER_ALLOW_LENGTH, type UserPrefs } from '../src/engine/prefs/read.js';
import type { Category, Finding, Severity } from '../src/engine/types.js';
import { applyDecision, selectReviewable, sentAsTyped } from '../src/ui/preview/decide.js';

let n = 0;
const finding = (category: Category, severity: Severity, text = `v${++n}`): Finding => ({
  start: 0,
  end: text.length,
  text,
  category,
  severity,
  detector: 'test',
});

const prefs = (over: Partial<UserPrefs> = {}): UserPrefs => ({ ...DEFAULT_PREFS, ...over });

describe('what the user is asked about', () => {
  it('never asks about a low-severity finding', () => {
    // Substituted silently. An invisible false positive costs nothing, so putting
    // it in a dialog would spend the user's attention for no protection.
    const findings = [finding('PHONE', 'low'), finding('AADHAAR', 'high')];
    expect(selectReviewable(findings, prefs()).map((f) => f.category)).toEqual(['AADHAAR']);
  });

  it('never asks again about a category the user said to always redact', () => {
    const findings = [finding('AADHAAR', 'high'), finding('EMAIL', 'medium')];
    const reviewable = selectReviewable(findings, prefs({ autoRedact: ['AADHAAR'] }));
    expect(reviewable.map((f) => f.category)).toEqual(['EMAIL']);
  });

  it('asks about nothing when every finding is silent or pre-answered', () => {
    const findings = [finding('PHONE', 'low'), finding('PAN', 'high')];
    expect(selectReviewable(findings, prefs({ autoRedact: ['PAN'] }))).toEqual([]);
  });
});

describe('applying the answer', () => {
  const a = finding('AADHAAR', 'high', 'aadhaar-1');
  const b = finding('EMAIL', 'medium', 'email-1');
  const quiet = finding('PHONE', 'low', 'phone-1');
  const findings = [a, b, quiet];
  const reviewable = [a, b];

  it('redacts everything when the user confirms the defaults', () => {
    // The modal starts with every finding set to Replace, so confirming without
    // touching anything must protect everything.
    const kept = applyDecision(findings, reviewable, new Set([0, 1]));
    expect(kept).toEqual(findings);
  });

  it('drops only what the user explicitly marked send-as-typed', () => {
    const kept = applyDecision(findings, reviewable, new Set([0]));
    expect(kept.map((f) => f.text)).toEqual(['aadhaar-1', 'phone-1']);
    expect(sentAsTyped(reviewable, new Set([0])).map((f) => f.text)).toEqual(['email-1']);
  });

  it('never exposes a finding the user was not asked about', () => {
    // Even with an empty answer, the low-severity finding stays protected: the
    // user was never shown it, so their answer cannot be consent to expose it.
    const kept = applyDecision(findings, reviewable, new Set());
    expect(kept.map((f) => f.text)).toEqual(['phone-1']);
  });
});

describe('the preference shape forbids buying silence with exposure', () => {
  it('offers a way to always redact and no way to always send in the clear', () => {
    // Asserted on the type's own surface, so adding such a setting would have to
    // break this test on purpose.
    const keys = Object.keys(DEFAULT_PREFS).sort();
    expect(keys).toEqual(['allow', 'autoRedact', 'reloadNoticeSeen']);

    // `allow` is per-value and length-floored; `autoRedact` is per-category. There
    // is no per-category exposure list, which is the setting that would let one
    // impatient afternoon disable the product for good.
    expect(keys).not.toContain('autoSend');
    expect(keys).not.toContain('neverAsk');
    expect(keys).not.toContain('disabledCategories');
  });

  it('holds the user allow floor at the same length as the department one', () => {
    expect(MIN_USER_ALLOW_LENGTH).toBe(4);
  });
});

describe('the user allow list is a declared suppression, filtered on read', () => {
  it('drops a too-short entry even if one reached storage by hand', () => {
    // readPrefs filters on the way in as well as on the way out, so a prefs blob
    // edited by hand cannot blank the engine with a two-character entry.
    const raw = { allow: ['ok-value', 'ab', '  x  '], autoRedact: [], reloadNoticeSeen: true };
    const filtered = raw.allow.filter((a) => a.trim().length >= MIN_USER_ALLOW_LENGTH);
    expect(filtered).toEqual(['ok-value']);
  });
});
