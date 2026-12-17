import { describe, expect, it } from 'vitest';
import { LAYER1_CATEGORIES, PATTERNS } from 'india-pii';
import { ALL_CATEGORIES } from '../src/engine/types.js';

const duplicates = (xs: readonly string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

describe('category lists', () => {
  it('has no duplicate in the combined list', () => {
    // ALL_CATEGORIES is built by spreading the package's list and adding the
    // extension's own. If someone adds a category to both, the type would still be
    // fine and every Set built from it would silently collapse -- this is the only
    // thing that notices.
    expect(duplicates(ALL_CATEGORIES)).toEqual([]);
  });

  it('has no duplicate in the package list', () => {
    expect(duplicates(LAYER1_CATEGORIES)).toEqual([]);
  });

  it('contains every package category, in the package order, ahead of the extension additions', () => {
    expect(ALL_CATEGORIES.slice(0, LAYER1_CATEGORIES.length)).toEqual([...LAYER1_CATEGORIES]);
  });

  it('names categories so restore.ts can match their tokens', () => {
    // restore.ts matches /\[[A-Z][A-Z_]*_\d+\]/ -- a digit in a name would be
    // substituted and then never restored.
    for (const c of ALL_CATEGORIES) expect(c).toMatch(/^[A-Z][A-Z_]*$/);
  });

  it('lets Layer 1 emit only categories the package declares', () => {
    const declared = new Set<string>(LAYER1_CATEGORIES);
    for (const rule of PATTERNS) {
      expect(declared.has(rule.category), `${rule.id} emits ${rule.category}`).toBe(true);
    }
  });
});
